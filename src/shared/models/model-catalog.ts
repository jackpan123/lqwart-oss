/**
 * 图像模型目录投影 —— registry 三表(canonical_model / model_provider_route /
 * model_price)→ 前端 ImageModel/EditImageModel 名录。
 *
 * 这是「前端名录改从数据库投影」的落点(PR #122 拆解 §8 欠账):此前
 * IMAGE_MODELS/EDIT_IMAGE_MODELS 是 data.ts 里的手抄副本,价格/清单与
 * kernel 靠人肉同步。本模块后:**上下架 = 改 status/route、改价 = 插
 * model_price 行,前端与内核同一份真相**;UI 修饰(文案/徽章/比例档)留在
 * model-decor.ts 装饰表,DB 有行而装饰缺条时给兜底卡。
 *
 * 口径与 kernel resolveModel(src/platform/kernel/accept.ts)逐条对齐——
 * **前端显示的 = 内核会受理的**,四道闸同款:
 *   status='live' → 有效价格(effective_at<=now 最新一行) → 该能力有唯一
 *   最高优先级启用路由(resolveCapabilityRoute;同 priority 并列=配置歧义,
 *   内核拒、前端不摆) → capabilities 归池(t2i:true 进生图池;仅 i2i 进
 *   编辑池;validation_only 滤除——stub-pixel 是 live+t2i 的验证桩,绝不能
 *   上架)。
 *
 * 缓存:模块级 60s TTL(注册表小表,查询 ~3 趟索引扫);查询失败时若有
 * 过期缓存则**降级用旧值**(生产 Worker 冷启偶发 DB 瞬断的已知观察项),
 * 冷缓存失败先隔 300ms 重试一次,仍失败才向上抛。
 */
import { traceRead } from '@/platform/performance/response-timing';
import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';
import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  modelPrice,
  modelProviderRoute,
} from '@/config/db/schema';
import {
  CREATE_MODEL_DECOR,
  CREATE_MODEL_PRESENTATION,
  CREATE_RATIOS,
  EDIT_MODEL_DECOR,
  featureTagsForModel,
  providerForFamily,
  routeSlugForModel,
  UPSCALE_MODEL_PRESENTATION,
  variantShadowIds,
  VARIATION_MODEL_PRESENTATION,
  vendorFilterForModel,
} from '@/shared/blocks/image-suite/model-decor';
import type {
  EditImageModel,
  ImageModel,
} from '@/shared/blocks/image-suite/types';
import {
  newestPriceByVariant,
  pickVariantPrice,
} from '@/shared/models/price-variant';

export type ImageModelCatalog = {
  /** Create Image 系(t2i)模型池,装饰表序 */
  createModels: ImageModel[];
  variationModels: ImageModel[];
  upscaleModels: ImageModel[];
  /** Edit Image 编辑池(i2i-only),装饰表序 */
  editModels: EditImageModel[];
};

// —— 投影纯函数(可单测;IO 只在 fetchImageModelCatalog)——

export type CatalogModelRow = {
  id: string;
  family: string;
  displayName: string;
  mediaType: string;
  capabilities: string | null;
  status: string;
};
export type CatalogPriceRow = {
  canonicalModelId: string;
  credits: number;
  effectiveAt: Date;
  /**
   * 档名(0074;图像域自 0105 gpt-image-2 起有分档行)。查询**必须**取这一列:
   * 漏了它分档行全落进不分档组,面上按某一档报、内核按另一档收(#538 教训)。
   */
  variant?: string | null;
};
export type CatalogRouteRow = {
  canonicalModelId: string;
  constraints: string | null;
  /** model_provider_route.priority:选路与 kernel 同款「最高优先级取首」。 */
  priority: number;
};
export type ImageCatalogMode = 'legacy' | 'catalog-v2';

/**
 * Models introduced only for the parity release must never leak into the
 * DB-first legacy catalog while its rollout flag is off. Generic future
 * models still retain the legacy fallback-card behavior.
 */
const CATALOG_V2_ONLY_MODEL_IDS = new Set([
  'seedream-5.0-pro',
  'gpt-image-1.5',
  'qwen-image-max',
  'qwen-image',
  'flux-2-klein-9b',
  'juggernaut-xl',
  'dynavision-xl',
  'wai-ani-ponyxl',
  /*
   * LQW-56 影子档(0100):Recraft V4 的 Mode × Format、Wan 2.7 的 Pro 档。
   * 它们只作为父条 Mode / Format 组合的提交目标存在,选择器里永远不单列;
   * 不登记在这里,legacy 投影会把它们漏成兜底卡。
   */
  'recraft-v4-vector',
  'recraft-v4-pro',
  'recraft-v4-pro-vector',
  'wan-2.7-image-pro',
]);

function parseFlags(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    // 坏 JSON 视同未声明(与 resolveModel 同款宽容):不因脏数据整池消失。
    return {};
  }
}

export function projectImageCatalog(
  models: readonly CatalogModelRow[],
  prices: readonly CatalogPriceRow[],
  routes: readonly CatalogRouteRow[],
  now: Date = /* @__PURE__ */ new Date(),
  mode: ImageCatalogMode = 'legacy'
): ImageModelCatalog {
  /*
   * 每模型的现行价,与内核 `resolveModel` 同口径 —— 0074 起那口径是
   * `pickVariantPrice(rows, null)`:`null` = 「不给档时该收多少」,有分档价就取
   * 最贵那档(fail-closed),没有就取那条不分档的行。
   *
   * 老写法「取 effective_at 最新一行」在分档价落库后会随机挑到某一档,报出来
   * 的价和实扣对不上。分档价(0105 起 gpt-image-2 的 Quality 档)另铺进
   * `creditsByVariant`,价签按提交体取档(creditsForVariant),与内核同一份规则;
   * 规则只有 shared/models/price-variant 一份,别在这儿再写第二遍。
   */
  const rowsByModel = new Map<string, CatalogPriceRow[]>();
  for (const price of prices) {
    const group = rowsByModel.get(price.canonicalModelId) ?? [];
    group.push(price);
    rowsByModel.set(price.canonicalModelId, group);
  }
  const activeCredits = new Map<string, ActivePrice>();
  for (const [modelId, rows] of rowsByModel) {
    const picked = pickVariantPrice(rows, null, now);
    if (!picked) continue;
    const byVariant: Record<string, number> = {};
    for (const [key, row] of newestPriceByVariant(rows, now)) {
      if (key !== '') byVariant[key] = row.credits;
    }
    activeCredits.set(modelId, {
      credits: picked.credits,
      at: picked.effectiveAt.getTime(),
      ...(Object.keys(byVariant).length > 0 ? { byVariant } : {}),
    });
  }
  const routesByModel = new Map<string, CatalogRouteRow[]>();
  for (const route of routes) {
    const group = routesByModel.get(route.canonicalModelId) ?? [];
    group.push(route);
    routesByModel.set(route.canonicalModelId, group);
  }

  const createModels =
    mode === 'catalog-v2'
      ? projectCatalogV2CreateCatalog(models, activeCredits, routesByModel)
      : projectLegacyCreateCatalog(models, activeCredits, routesByModel);
  const variationModels = projectVariationCatalog(
    models,
    activeCredits,
    routesByModel
  );
  const upscaleModels = projectUpscaleCatalog(
    models,
    activeCredits,
    routesByModel
  );

  const editModels: EditImageModel[] = [];
  for (const model of models) {
    if (model.mediaType !== 'image' || model.status !== 'live') continue;
    const price = activeCredits.get(model.id);
    if (
      !price ||
      !hasUniquelyRoutableCapability(routesByModel, model.id, 'image.i2i')
    ) {
      continue;
    }

    const flags = parseFlags(model.capabilities);
    if (flags.validation_only === true || flags.t2i === true) continue;
    // 通用编辑模型 —— 不摘出去就会混进 Edit Image 的模型选择器当假选项。
    if (flags.upscale === true) continue;
    if (flags.i2i !== true) continue;

    const decor = EDIT_MODEL_DECOR[model.id];
    editModels.push({
      slug: model.id,
      name: model.displayName,
      tagline: decor?.tagline ?? '',
      provider: providerForFamily(model.family),
      credits: price.credits,
      disabledModes: decor?.disabledModes ?? [],
    });
  }

  editModels.sort(
    (a, b) =>
      orderOf(EDIT_MODEL_DECOR, a.slug) - orderOf(EDIT_MODEL_DECOR, b.slug)
  );

  return { createModels, variationModels, upscaleModels, editModels };
}

type ActivePrice = {
  credits: number;
  at: number;
  /** 分档价(键 = 小写档名);没有分档行的模型不带这个键。 */
  byVariant?: Record<string, number>;
};
type ActiveCredits = ReadonlyMap<string, ActivePrice>;

/**
 * 生图 / 变体 / 超分池条目的价字段:`credits` + 有分档价时的 `creditsByVariant`。
 * 没有分档行的模型只出 `credits`,条目与此前逐键相同。
 */
function priceFields(price: ActivePrice): {
  credits: number;
  creditsByVariant?: Record<string, number>;
} {
  return {
    credits: price.credits,
    ...(price.byVariant ? { creditsByVariant: price.byVariant } : {}),
  };
}
type RoutesByModel = ReadonlyMap<string, readonly CatalogRouteRow[]>;

/**
 * 与 kernel resolveModel 同口径:该能力存在**唯一最高优先级**的启用路由
 * (更低优先级的休眠逃生行不碍事;同 priority 并列 = 配置歧义,内核会拒,
 * 前端也不摆)。
 */
function hasUniquelyRoutableCapability(
  routesByModel: RoutesByModel,
  canonicalModelId: string,
  capability: string
): boolean {
  return (
    resolveCapabilityRoute(
      routesByModel.get(canonicalModelId) ?? [],
      capability
    ).outcome === 'selected'
  );
}

/**
 * 父条上挂的 Mode / Format 影子条(LQW-56,照 video-catalog 的 pro 写法):
 * 影子过与父条相同的闸 —— live、有现行价、t2i 唯一可路由;父条吃参考图
 * (i2i)的,影子的 i2i 也必须唯一可路由(带图提交走的就是那条)。过不了闸
 * 的影子整个不挂,面板里对应组合就不出现。
 */
function projectShadows(
  parentId: string,
  parentI2i: boolean,
  rowsById: ReadonlyMap<string, CatalogModelRow>,
  activeCredits: ActiveCredits,
  routesByModel: RoutesByModel
): { slug: string; credits: number }[] {
  const shadows: { slug: string; credits: number }[] = [];
  for (const id of variantShadowIds(parentId)) {
    const row = rowsById.get(id);
    const price = activeCredits.get(id);
    if (!row || row.mediaType !== 'image' || row.status !== 'live' || !price) {
      continue;
    }
    const flags = parseFlags(row.capabilities);
    if (flags.t2i !== true || flags.validation_only === true) continue;
    if (!hasUniquelyRoutableCapability(routesByModel, id, 'image.t2i'))
      continue;
    if (
      parentI2i &&
      !(
        flags.i2i === true &&
        hasUniquelyRoutableCapability(routesByModel, id, 'image.i2i')
      )
    ) {
      continue;
    }
    shadows.push({ slug: id, credits: price.credits });
  }
  return shadows;
}

/** DB-first legacy projection: unknown live models remain visible as fallback cards. */
function projectLegacyCreateCatalog(
  models: readonly CatalogModelRow[],
  activeCredits: ActiveCredits,
  routesByModel: RoutesByModel
): ImageModel[] {
  const rowsById = new Map(models.map((model) => [model.id, model]));
  const createModels: ImageModel[] = [];
  for (const model of models) {
    if (model.mediaType !== 'image' || model.status !== 'live') continue;
    if (CATALOG_V2_ONLY_MODEL_IDS.has(model.id)) continue;
    const price = activeCredits.get(model.id);
    if (
      !price ||
      !hasUniquelyRoutableCapability(routesByModel, model.id, 'image.t2i')
    ) {
      continue; // 内核会拒的,前端不摆
    }

    const flags = parseFlags(model.capabilities);
    if (flags.validation_only === true) continue; // stub 桩,永不上架

    if (flags.t2i === true) {
      const decor = CREATE_MODEL_DECOR[model.id];
      const shadows = projectShadows(
        model.id,
        flags.i2i === true,
        rowsById,
        activeCredits,
        routesByModel
      );
      createModels.push({
        slug: model.id,
        routeSlug: decor?.routeSlug ?? routeSlugForModel(model.id),
        name: model.displayName,
        tagline: decor?.tagline ?? '',
        description: decor?.tagline ?? '',
        provider: providerForFamily(model.family),
        // 选择器筛选词必须来自 PROVIDER_MENU 词表(menu-cased):此前塞的是
        // providerForFamily 的小写图标 slug('google'/'bfl'),与菜单项
        // ('Google'/'Flux')恒不相等,legacy 下所有厂商筛选都是空结果。
        vendorFilter: vendorFilterForModel(model.id, model.family),
        badges: decor?.badges ?? [],
        // 展示/筛选标签走 presentation 词表(含 Variations/SVG/Open-source,
        // legacy 徽章表达不了);badges 仍由装饰表管表单字段门控。
        featureTags: featureTagsForModel(model.id) ?? decor?.badges ?? [],
        ...(decor?.flags ? { flags: decor.flags } : {}),
        // DB capabilities.ref_images_max 优先(seedream 已入库),装饰次之。
        refImagesMax:
          typeof flags.ref_images_max === 'number'
            ? flags.ref_images_max
            : (decor?.refImagesMax ?? 10),
        refImageMaxMb: decor?.refImageMaxMb ?? 20,
        ...priceFields(price),
        ratios: decor?.ratios ?? CREATE_RATIOS,
        ...(decor?.recommended ? { recommended: true } : {}),
        ...(decor?.extras ? { extras: decor.extras } : {}),
        ...(decor?.countMax ? { countMax: decor.countMax } : {}),
        ...(decor?.resolutionTiers
          ? { resolutionTiers: decor.resolutionTiers }
          : {}),
        ...(flags.i2i === true ? { i2i: true } : {}),
        ...(decor?.refTotalMaxMb ? { refTotalMaxMb: decor.refTotalMaxMb } : {}),
        ...(decor?.brandKit ? { brandKit: true } : {}),
        ...(decor?.autoPolishDefault
          ? { autoPolishDefault: decor.autoPolishDefault }
          : {}),
        ...(decor?.promptPlaceholder
          ? { promptPlaceholder: decor.promptPlaceholder }
          : {}),
        ...(shadows.length > 0 ? { shadows } : {}),
      });
    }
  }
  createModels.sort(
    (a, b) =>
      orderOf(CREATE_MODEL_DECOR, a.slug) - orderOf(CREATE_MODEL_DECOR, b.slug)
  );

  return createModels;
}

/** Presentation-first projection: no DB display-name, provider, or fallback card leaks in. */
function projectCatalogV2CreateCatalog(
  models: readonly CatalogModelRow[],
  activeCredits: ActiveCredits,
  routesByModel: RoutesByModel
): ImageModel[] {
  const rowsById = new Map(models.map((model) => [model.id, model]));

  return CREATE_MODEL_PRESENTATION.flatMap((presentation) => {
    const model = rowsById.get(presentation.canonicalModelId);
    if (!model || model.mediaType !== 'image') {
      return [];
    }
    const price = activeCredits.get(model.id);
    const controls = CREATE_MODEL_DECOR[model.id];
    if (!price || !controls) {
      return [];
    }

    const flags = parseFlags(model.capabilities);
    if (flags.t2i !== true || flags.validation_only === true) return [];
    const available =
      model.status === 'live' &&
      hasUniquelyRoutableCapability(routesByModel, model.id, 'image.t2i');
    if (!available) return [];
    const shadows = projectShadows(
      model.id,
      flags.i2i === true,
      rowsById,
      activeCredits,
      routesByModel
    );

    return [
      {
        slug: model.id,
        routeSlug: presentation.routeSlug,
        name: presentation.name,
        tagline: presentation.description,
        description: presentation.description,
        provider: providerForFamily(model.family),
        vendorFilter: presentation.vendorFilter,
        badges: [...presentation.featureTags],
        featureTags: [...presentation.featureTags],
        flags: [...presentation.flags],
        refImagesMax:
          typeof flags.ref_images_max === 'number'
            ? flags.ref_images_max
            : controls.refImagesMax,
        refImageMaxMb: controls.refImageMaxMb,
        ...priceFields(price),
        ratios: [...controls.ratios],
        ...(presentation.recommended ? { recommended: true } : {}),
        ...(flags.i2i === true ? { i2i: true } : {}),
        ...(controls.refTotalMaxMb
          ? { refTotalMaxMb: controls.refTotalMaxMb }
          : {}),
        ...(controls.brandKit ? { brandKit: true } : {}),
        ...(controls.autoPolishDefault ? { autoPolishDefault: true } : {}),
        ...(controls.promptPlaceholder
          ? { promptPlaceholder: controls.promptPlaceholder }
          : {}),
        ...(controls.resolutionTiers
          ? { resolutionTiers: [...controls.resolutionTiers] }
          : {}),
        ...(controls.extras ? { extras: { ...controls.extras } } : {}),
        ...(controls.countMax ? { countMax: controls.countMax } : {}),
        ...(shadows.length > 0 ? { shadows } : {}),
      } satisfies ImageModel,
    ];
  });
}

/**
 * Presentation-first Variations projection. Unlike Create Image, eligibility
 * is decided by a real i2i route. This keeps unsupported presentation rows
 * (currently Z-Image and the disabled checkpoint lanes) out of the UI instead
 * of offering a model that the submission kernel must reject.
 */
function projectVariationCatalog(
  models: readonly CatalogModelRow[],
  activeCredits: ActiveCredits,
  routesByModel: RoutesByModel
): ImageModel[] {
  const rowsById = new Map(models.map((model) => [model.id, model]));

  return VARIATION_MODEL_PRESENTATION.flatMap((presentation) => {
    const model = rowsById.get(presentation.canonicalModelId);
    const controls = CREATE_MODEL_DECOR[presentation.canonicalModelId];
    const price = activeCredits.get(presentation.canonicalModelId);
    if (
      !model ||
      model.mediaType !== 'image' ||
      model.status !== 'live' ||
      !controls ||
      !price
    ) {
      return [];
    }

    const flags = parseFlags(model.capabilities);
    if (
      flags.i2i !== true ||
      flags.validation_only === true ||
      !hasUniquelyRoutableCapability(
        routesByModel,
        presentation.canonicalModelId,
        'image.i2i'
      )
    ) {
      return [];
    }

    return [
      {
        slug: presentation.canonicalModelId,
        routeSlug: presentation.routeSlug,
        name: presentation.name,
        tagline: presentation.description,
        description: presentation.description,
        provider: providerForFamily(model.family),
        vendorFilter: presentation.vendorFilter,
        badges: [...presentation.featureTags],
        featureTags: [...presentation.featureTags],
        flags: [...presentation.flags],
        refImagesMax:
          typeof flags.ref_images_max === 'number'
            ? flags.ref_images_max
            : controls.refImagesMax,
        refImageMaxMb: controls.refImageMaxMb,
        ...priceFields(price),
        ratios: [...controls.ratios],
        i2i: true,
        ...(controls.refTotalMaxMb
          ? { refTotalMaxMb: controls.refTotalMaxMb }
          : {}),
        ...(controls.resolutionTiers
          ? { resolutionTiers: [...controls.resolutionTiers] }
          : {}),
        ...(controls.extras ? { extras: { ...controls.extras } } : {}),
        ...(controls.countMax ? { countMax: controls.countMax } : {}),
      } satisfies ImageModel,
    ];
  });
}

/**
 * Image Upscale 池 —— 与 variations 同款「展示白名单 × registry 可用性」,
 * 区别是这批模型**没有 CREATE_MODEL_DECOR 条目**(它们不进生图选择器,也没有
 * 比例档/参考图这类生图控件),所以档位在这里给中性缺省,不去查装饰表。
 */
function projectUpscaleCatalog(
  models: readonly CatalogModelRow[],
  activeCredits: ActiveCredits,
  routesByModel: RoutesByModel
): ImageModel[] {
  const rowsById = new Map(models.map((model) => [model.id, model]));

  return UPSCALE_MODEL_PRESENTATION.flatMap((presentation) => {
    const model = rowsById.get(presentation.canonicalModelId);
    const price = activeCredits.get(presentation.canonicalModelId);
    if (
      !model ||
      model.mediaType !== 'image' ||
      model.status !== 'live' ||
      !price
    ) {
      return [];
    }

    const flags = parseFlags(model.capabilities);
    if (
      flags.i2i !== true ||
      flags.validation_only === true ||
      !hasUniquelyRoutableCapability(
        routesByModel,
        presentation.canonicalModelId,
        'image.i2i'
      )
    ) {
      return []; // 内核会拒的,前端不摆
    }

    return [
      {
        slug: presentation.canonicalModelId,
        routeSlug: presentation.routeSlug,
        name: presentation.name,
        tagline: presentation.description,
        description: presentation.description,
        provider: providerForFamily(model.family),
        vendorFilter: presentation.vendorFilter,
        badges: [],
        featureTags: [],
        // 超分只吃一张源图,没有「参考图」这回事 —— 0 会让 workbench 的参考图
        refImagesMax: 0,
        refImageMaxMb: 20,
        ...priceFields(price),
        // 输出比例由源图决定,面上没有比例控件;给 Original 一档占位。
        ratios: ['Original'],
        countMax: 1,
        i2i: true,
      } satisfies ImageModel,
    ];
  });
}

function orderOf(
  table: Record<string, { order: number }>,
  slug: string
): number {
  return table[slug]?.order ?? Number.MAX_SAFE_INTEGER;
}

// —— IO 壳:查询 + TTL 缓存 + stale-on-error ——

const CACHE_TTL_MS = 60_000;

const cache = new Map<
  ImageCatalogMode,
  { value: ImageModelCatalog; at: number }
>();

async function queryCatalog(
  mode: ImageCatalogMode
): Promise<ImageModelCatalog> {
  const database = db();
  // 三张小表(<50 行)全取内存合成——避免每模型 N 趟查询;price 不在 SQL 里
  // 过滤 effective_at,由纯函数按 now 挑现行价(逻辑与测试共用一份)。
  const [models, prices, routes] = await Promise.all([
    database
      .select({
        id: canonicalModel.id,
        family: canonicalModel.family,
        displayName: canonicalModel.displayName,
        mediaType: canonicalModel.mediaType,
        capabilities: canonicalModel.capabilities,
        status: canonicalModel.status,
      })
      .from(canonicalModel)
      .where(eq(canonicalModel.mediaType, 'image')),
    database
      .select({
        canonicalModelId: modelPrice.canonicalModelId,
        credits: modelPrice.credits,
        effectiveAt: modelPrice.effectiveAt,
        // 分档价(0105 起)必须随查询带出,见 CatalogPriceRow.variant 注。
        variant: modelPrice.variant,
      })
      .from(modelPrice),
    database
      .select({
        canonicalModelId: modelProviderRoute.canonicalModelId,
        constraints: modelProviderRoute.constraints,
        priority: modelProviderRoute.priority,
      })
      .from(modelProviderRoute)
      .where(
        and(
          eq(modelProviderRoute.enabled, true),
          inArray(modelProviderRoute.providerSlug, [...PRODUCT_PROVIDER_SLUGS])
        )
      ),
  ]);
  return projectImageCatalog(models, prices, routes, undefined, mode);
}

/** 页面(RSC)/提交总线共用的目录入口。 */
export async function fetchImageModelCatalog(): Promise<ImageModelCatalog> {
  const mode: ImageCatalogMode =
    process.env.CREATE_IMAGE_CATALOG_V2 === '0'
      ? 'legacy'
      : 'catalog-v2';
  const now = Date.now();
  const cached = cache.get(mode);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.value;
  try {
    const value = await traceRead('catalog.image-query', () =>
      queryCatalog(mode)
    );
    cache.set(mode, { value, at: now });
    return value;
  } catch (err) {
    if (cached) {
      // DB 瞬断降级:宁可用最长 TTL 外的旧目录,不把工具页整页打成 500。
      console.error('[model-catalog] query failed, serving stale', err);
      return cached.value;
    }
    // 冷缓存无可降级(部署后新 isolate 的首查正是瞬断高发面):隔 300ms 再
    // 试一次,仍失败才抛 500。冷启瞬断通常一两秒内自愈,这一步挡掉大半。
    console.error('[model-catalog] cold query failed, retrying once', err);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const value = await traceRead('catalog.image-retry', () =>
      queryCatalog(mode)
    );
    cache.set(mode, { value, at: Date.now() });
    return value;
  }
}
