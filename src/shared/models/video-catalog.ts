import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';

/**
 * 视频模型目录投影 —— registry 三表 → `animate-video` 面的名录。
 *
 * 与 `model-catalog.ts`(图像域)同一套口径,只是池小得多(三个模型)所以
 * 单独一个薄模块,而不是把那边那份已经很长的投影再撑一圈。四道闸逐条同款:
 * `status='live'` → 有现行价 → 该能力有唯一最高优先级启用路由 → capabilities
 * 声明了该能力。**前端显示的 = 内核会受理的**。
 *
 * 装饰缺条的模型**不上架**(与 create 面的兜底卡不同):视频面只有三个模型,
 * 一张没有时长档的兜底卡在这里没有任何可用形态 —— 用户点进去连「生成几秒」
 * 都选不了。
 */
import 'server-only';

import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  modelPrice,
  modelProviderRoute,
} from '@/config/db/schema';
import {
  VIDEO_REFERENCE_SUPPORT,
  type VideoReferenceSupport,
} from '@/config/tools/video-references';
import {
  EDIT_VIDEO_MODEL_DECOR,
  EXTEND_VIDEO_MODEL_DECOR,
  LIPSYNC_MODEL_DECOR,
  MOTION_MODEL_DECOR,
  REPLACE_CHARACTER_MODEL_DECOR,
  UPSCALE_MODEL_DECOR,
  VIDEO_MODEL_DECOR,
  type MotionModelDecor,
  type VideoModelDecor,
  type VideoModeTierModel,
} from '@/shared/blocks/image-suite/video-decor';
import {
  newestPriceByVariant,
  pickVariantPrice,
} from '@/shared/models/price-variant';

export interface VideoModel extends VideoModelDecor {
  /** Present only when reference generation has a live, unambiguous provider route. */
  referenceVideo?: VideoReferenceSupport;
  /** canonicalModelId —— 提交 formId 的模型段。 */
  slug: string;
  name: string;
  /**
   * 现行价。unit='second'(迁移 0049,时长档模型)时是**每秒积分**,
   * 价签 = credits × 所选时长;unit='job' 时即单次全价。与内核实扣同源。
   */
  credits: number;
  /** model_price.unit —— 'second' 按秒乘,其余按次。 */
  unit: string;
  /**
   * 分档价(0074):`{ '1080p': 965, '4k': 2200 }`,键是**小写**的档名。
   * 空对象 = 这条模型不分档(现状:全目录都是),`credits` 就是它的唯一价。
   *
   * 价签必须用 `pickVariantPrice`(shared/models/price-variant.ts)按当前选中的
   * 分辨率从这里取,**与内核实扣是同一只函数** —— 各写一份就会「面上写 A、
   * 扣的是 B」。
   *
   * 可选:缺省即「不分档」,`credits` 就是唯一价(今天全目录都是这样)。
   */
  creditsByVariant?: Record<string, number>;
  /**
   * Mode 卡的第二档影子条(decor.proSlug 过闸后的解析:wan-3.0 的 Prime
   * 0054、seedance-2.0 的 Fast 0064)。缺省 = 这条模型不摆 Mode 卡,或影子条
   * 闸不过(下架/缺价)—— 工作台据此把第二档回落主档,而不是摆一档提交必
   * 400 的选项。
   *
   * `resolutions` 只在**两档值域不同**时给(decor.proResolutions):seedance
   * 的 fast 端点只吃 480p|720p,主档还有 1080p|4k。不带这一位的话,用户在
   * Fast 档上选得到 4k,提交到 fal 是 422 —— 假开关的经典形状。
   */
  pro?: {
    referenceVideo?: VideoReferenceSupport;
    slug: string;
    credits: number;
    unit: string;
    /** 影子条自己的分档价(与主条同一套 newestPriceByVariant 分组)。 */
    creditsByVariant?: Record<string, number>;
    resolutions?: VideoModelDecor['resolutions'];
  };
  /**
   * 多档 Mode 卡的影子档(decor.modeTiers 过闸后的解析,LQW-74 Veo 3.1 的 Lite /
   * Fast)。只列有影子 slug 且闸过了的档;主条那一档(Quality)不在这里。某档闸
   * 不过就整档不摆 —— 工作台据此把 Mode 卡那一段藏掉,而不是摆一档提交必 400 的选项。
   */
  tiers?: VideoModeTierModel[];
}

/** 目录缓存 TTL,与图像目录同值(注册表是小表,60s 足够挡住热点)。 */
const CACHE_TTL_MS = 60_000;

/**
 * 池能力(2026-08-19,0046 起 i2v / t2v 模型集合分叉):animate-video 取
 * i2v 池,create-video / smart-shot 取 t2v 池。此前两池同集,只有 i2v 一份。
 */
export type VideoPoolCapability = 'video.i2v' | 'video.t2v';

const cacheByCapability = new Map<
  VideoPoolCapability,
  { value: VideoModel[]; at: number }
>();

type ModelRow = {
  id: string;
  displayName: string;
  capabilities: string | null;
  status: string;
};
type PriceRow = {
  canonicalModelId: string;
  credits: number;
  unit: string;
  /**
   * 档位(0074)。null/缺省 = 不分档,适用于该模型的所有请求。
   * 写成可选是为了**不打红既有调用方与 fixture**:全目录今天没有一行分档价,
   * 少这个键的行与写 null 的行语义相同。
   */
  variant?: string | null;
  effectiveAt: Date;
};
type RouteRow = {
  canonicalModelId: string;
  constraints: string | null;
  priority: number;
};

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

// defaultResolutionOf 住在 video-resolution.ts(客户端可用;本文件带 @/core/db,
// 不能被客户端组件 import —— 2026-09-09 #507 栽过,CF 前端因此停摆一小时)。
export { defaultResolutionOf } from './video-resolution';

/** 纯函数投影(可单测;IO 只在 fetchVideoModelCatalog)。 */
export function projectVideoCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date(),
  capability: VideoPoolCapability = 'video.i2v'
): VideoModel[] {
  const lane = capability.split('.').pop() as string;

  /*
   * 现行价(0074 起分档)。分组规则住在 shared/models/price-variant.ts ——
   * **与内核实扣同一只函数**,两边各写一份就会「面上写 A、扣的是 B」。
   *
   * `credits` 仍是「不给档时该收多少」(= pickVariantPrice 传 null 的结果:
   * 有分档行就取最贵那档,没有就取不分档那行)—— 于是不带分辨率的模型
   * 用户选定某档后价签只会往下走,不会往上跳。
   */
  const rowsByModel = new Map<string, PriceRow[]>();
  for (const price of prices) {
    const group = rowsByModel.get(price.canonicalModelId) ?? [];
    group.push(price);
    rowsByModel.set(price.canonicalModelId, group);
  }

  const activeCredits = new Map<
    string,
    { credits: number; unit: string; byVariant: Record<string, number> }
  >();
  for (const [modelId, rows] of rowsByModel) {
    const fallback = pickVariantPrice(rows, null, now);
    if (!fallback) continue;
    const byVariant: Record<string, number> = {};
    for (const [key, row] of newestPriceByVariant(rows, now)) {
      if (key !== '') byVariant[key] = row.credits;
    }
    activeCredits.set(modelId, {
      credits: fallback.credits,
      unit: fallback.unit,
      byVariant,
    });
  }

  const routesByModel = new Map<string, RouteRow[]>();
  for (const route of routes) {
    const group = routesByModel.get(route.canonicalModelId) ?? [];
    group.push(route);
    routesByModel.set(route.canonicalModelId, group);
  }

  /**
   * 四道闸抽成可复用判定(projectToolPool 同款):status='live' → 该能力
   * 声明为 true 且非验证桩 → 有现行价 → 唯一最高优先级启用路由(同 priority
   * 并列是配置歧义,内核会拒,这里就不摆 —— 否则用户点了才发现提交必失败)。
   * pro 影子条(0054 wan-3.0 Prime)与主条走同一道闸。
   */
  const byId = new Map(models.map((model) => [model.id, model]));
  const passesGates = (
    id: string,
    requiredCapability: string = capability
  ): {
    credits: number;
    unit: string;
    byVariant: Record<string, number>;
  } | null => {
    const model = byId.get(id);
    if (!model || model.status !== 'live') return null;
    const flags = parseFlags(model.capabilities);
    // 验证桩绝不上架(与图像目录同款:stub 是 live 的,但它不是产品)。
    if (
      flags[requiredCapability.split('.').pop()!] !== true ||
      flags.validation_only === true
    )
      return null;
    const price = activeCredits.get(id);
    if (!price) return null;
    const resolved = resolveCapabilityRoute(
      routesByModel.get(id) ?? [],
      requiredCapability
    );
    if (resolved.outcome !== 'selected') return null;
    return {
      credits: price.credits,
      unit: price.unit,
      byVariant: price.byVariant,
    };
  };

  const out: VideoModel[] = [];
  for (const model of models) {
    const decor = VIDEO_MODEL_DECOR[model.id];
    if (!decor) continue;
    if (
      decor.retired === true ||
      (Array.isArray(decor.retired) &&
        decor.retired.includes(lane as 'i2v' | 't2v'))
    )
      continue;
    /*
     * `a2v` —— t2v 池按 video.a2v 过闸(路由 / 价 / 声明都挂在这个键上),
     * i2v 池不收(decor.retired 也写了,这里再兜一道)。
     */
    if (decor.audioInput && lane !== 't2v') continue;
    const gateCapability = decor.audioInput ? 'video.a2v' : capability;
    const main = passesGates(model.id, gateCapability);
    if (!main) continue;
    const pro = decor.proSlug
      ? passesGates(decor.proSlug, gateCapability)
      : null;
    /*
     * 多档 Mode 卡的影子档(LQW-74):逐档走同一套四道闸,参考图通道同 pro 那样按
     * ref2v 路由再过一道。主条那一档(没有 slug)不进列表。
     */
    const tiers: VideoModeTierModel[] = [];
    for (const tier of decor.modeTiers ?? []) {
      if (!tier.slug) continue;
      const gated = passesGates(tier.slug, gateCapability);
      if (!gated) continue;
      tiers.push({
        value: tier.value,
        slug: tier.slug,
        credits: gated.credits,
        unit: gated.unit,
        creditsByVariant: gated.byVariant,
        ...(tier.resolutions ? { resolutions: tier.resolutions } : {}),
        ...(tier.durations ? { durations: tier.durations } : {}),
        ...(VIDEO_REFERENCE_SUPPORT[tier.slug] &&
        passesGates(tier.slug, 'video.ref2v')
          ? { referenceVideo: VIDEO_REFERENCE_SUPPORT[tier.slug] }
          : {}),
      });
    }
    out.push({
      ...decor,
      slug: model.id,
      name: model.displayName,
      credits: main.credits,
      unit: main.unit,
      /*
       * 分档价必须随模型进前端(2026-09-08 #474 上线当晚生产实测:这里漏挂,
       * 价签只拿得到 fail-closed 的上界 619,Kling 3.0 Omni 面上写 ✦3714、
       * 内核实扣 1062 —— 正是 0074 头注里说的「面上写 A、扣的是 B」)。
       */
      creditsByVariant: main.byVariant,
      ...(VIDEO_REFERENCE_SUPPORT[model.id] &&
      passesGates(model.id, 'video.ref2v')
        ? { referenceVideo: VIDEO_REFERENCE_SUPPORT[model.id] }
        : {}),
      // 影子条闸不过就整键不给 —— 工作台据此把 Mode 高档回落 Standard。
      ...(pro && decor.proSlug
        ? {
            pro: {
              slug: decor.proSlug,
              credits: pro.credits,
              unit: pro.unit,
              creditsByVariant: pro.byVariant,
              ...(VIDEO_REFERENCE_SUPPORT[decor.proSlug] &&
              passesGates(decor.proSlug, 'video.ref2v')
                ? { referenceVideo: VIDEO_REFERENCE_SUPPORT[decor.proSlug] }
                : {}),
              ...(decor.proResolutions
                ? { resolutions: decor.proResolutions }
                : {}),
            },
          }
        : {}),
      ...(tiers.length > 0 ? { tiers } : {}),
    });
  }

  // t2vOrder 注),覆盖只对 Text to Video 面生效。
  const orderOf = (model: VideoModel) =>
    lane === 't2v' ? (model.t2vOrder ?? model.order) : model.order;
  return out.sort((a, b) => orderOf(a) - orderOf(b));
}

export async function fetchVideoModelCatalog(
  capability: VideoPoolCapability = 'video.i2v'
): Promise<VideoModel[]> {
  const now = Date.now();
  const cache = cacheByCapability.get(capability);
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.value;

  const database = db();
  const [models, prices, routes] = await Promise.all([
    database
      .select({
        id: canonicalModel.id,
        displayName: canonicalModel.displayName,
        capabilities: canonicalModel.capabilities,
        status: canonicalModel.status,
      })
      .from(canonicalModel)
      .where(eq(canonicalModel.mediaType, 'video')),
    database
      .select({
        canonicalModelId: modelPrice.canonicalModelId,
        credits: modelPrice.credits,
        unit: modelPrice.unit,
        variant: modelPrice.variant,
        effectiveAt: modelPrice.effectiveAt,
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

  const value = projectVideoCatalog(
    models as ModelRow[],
    prices as PriceRow[],
    routes as RouteRow[],
    new Date(),
    capability
  );
  cacheByCapability.set(capability, { value, at: now });
  return value;
}

/* ------------------------------------------------------------------ *
 * Motion Sync 模型池投影(2026-08-19,迁移 0047)
 *
 * 与上面 i2v/t2v 池同一套四道闸,差别只在两处:装饰表换 MOTION_MODEL_DECOR
 * 的 Pro 影子模型解析出来 —— Pro 条不进选择器(装饰表没有它),但它的价签
 * 与可提交性得跟主条一起过闸:Pro 摆出来了却提交 400,比不摆更糟。
 * ------------------------------------------------------------------ */

/**
 * `pro` 键自 0054(wan-3.0 Prime 的 Mode 卡)起上移到 VideoModel —— 主池与
 * 小池同一套影子条机制,类型也就同一个。名字留着:小池的调用方读它更达意。
 */
export type MotionSyncModel = VideoModel;

/** 纯函数投影(可单测;IO 只在 fetch*Catalog)。lipsync 池(0048)同一套
 *  四道闸与 pro 影子解析,只差 capability 与装饰表 —— 参数化而不是复制。 */
function projectToolPool(
  capability: string,
  decorTable: Record<string, MotionModelDecor>,
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date
): MotionSyncModel[] {
  const lane = capability.split('.').pop() as string;
  /*
   * 分档价与主池同一套聚合(0090 起小池也有分档:Edit Video 的 Kling O1
   * 720p / 1080p)。此前这里按 effectiveAt 取「最新一行」—— 分档行落库后
   * 会取到最后插入的那一档,与内核 pickVariantPrice 的 fail-closed 上界
   * 不同源(#474「面上写 3714 实扣 1062」那类事故的形状)。
   */
  const rowsByModel = new Map<string, PriceRow[]>();
  for (const price of prices) {
    const group = rowsByModel.get(price.canonicalModelId) ?? [];
    group.push(price);
    rowsByModel.set(price.canonicalModelId, group);
  }
  const activeCredits = new Map<
    string,
    { credits: number; unit: string; byVariant: Record<string, number> }
  >();
  for (const [modelId, rows] of rowsByModel) {
    const fallback = pickVariantPrice(rows, null, now);
    if (!fallback) continue;
    const byVariant: Record<string, number> = {};
    for (const [key, row] of newestPriceByVariant(rows, now)) {
      if (key !== '') byVariant[key] = row.credits;
    }
    activeCredits.set(modelId, {
      credits: fallback.credits,
      unit: fallback.unit,
      byVariant,
    });
  }

  const routesByModel = new Map<string, RouteRow[]>();
  for (const route of routes) {
    const group = routesByModel.get(route.canonicalModelId) ?? [];
    group.push(route);
    routesByModel.set(route.canonicalModelId, group);
  }

  const byId = new Map(models.map((model) => [model.id, model]));
  const passesGates = (
    id: string
  ): {
    credits: number;
    unit: string;
    byVariant: Record<string, number>;
  } | null => {
    const model = byId.get(id);
    if (!model || model.status !== 'live') return null;
    const flags = parseFlags(model.capabilities);
    if (flags[lane] !== true || flags.validation_only === true) return null;
    const price = activeCredits.get(id);
    if (!price) return null;
    const resolved = resolveCapabilityRoute(
      routesByModel.get(id) ?? [],
      capability
    );
    if (resolved.outcome !== 'selected') return null;
    return {
      credits: price.credits,
      unit: price.unit,
      byVariant: price.byVariant,
    };
  };

  const out: MotionSyncModel[] = [];
  for (const [id, decor] of Object.entries(decorTable)) {
    const main = passesGates(id);
    if (!main) continue;
    const model = byId.get(id);
    const pro = decor.proSlug ? passesGates(decor.proSlug) : null;
    out.push({
      ...decor,
      slug: id,
      name: model?.displayName ?? id,
      credits: main.credits,
      unit: main.unit,
      // 分档价只在真有分档行时才带键(缺省 = 不分档,见 VideoModel 注)。
      ...(Object.keys(main.byVariant).length > 0
        ? { creditsByVariant: main.byVariant }
        : {}),
      // Pro 影子条闸不过就整键不给 —— 工作台据此把 Pro 档回落 Standard。
      ...(pro && decor.proSlug
        ? {
            pro: {
              slug: decor.proSlug,
              credits: pro.credits,
              unit: pro.unit,
              ...(Object.keys(pro.byVariant).length > 0
                ? { creditsByVariant: pro.byVariant }
                : {}),
              ...(decor.proResolutions
                ? { resolutions: decor.proResolutions }
                : {}),
            },
          }
        : {}),
    });
  }
  return out.sort((a, b) => a.order - b.order);
}

/** motion 池投影(0047)。导出签名保持 —— 单测直调 fixture。 */
export function projectMotionSyncCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): MotionSyncModel[] {
  return projectToolPool(
    'video.motion',
    MOTION_MODEL_DECOR,
    models,
    prices,
    routes,
    now
  );
}

/** lipsync 池投影(0048)。 */
export function projectLipSyncCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): MotionSyncModel[] {
  return projectToolPool(
    'video.lipsync',
    LIPSYNC_MODEL_DECOR,
    models,
    prices,
    routes,
    now
  );
}

/**
 * Body / Face),我们上两条 —— 同一套四道闸,装饰表换 REPLACE_CHARACTER_MODEL_DECOR。
 */
export function projectReplaceCharacterCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): MotionSyncModel[] {
  return projectToolPool(
    'video.actor',
    REPLACE_CHARACTER_MODEL_DECOR,
    models,
    prices,
    routes,
    now
  );
}

let motionCache: { value: MotionSyncModel[]; at: number } | null = null;

export async function fetchMotionSyncCatalog(): Promise<MotionSyncModel[]> {
  const now = Date.now();
  if (motionCache && now - motionCache.at < CACHE_TTL_MS) {
    return motionCache.value;
  }
  const rows = await loadToolRows();
  const value = projectMotionSyncCatalog(rows.models, rows.prices, rows.routes);
  motionCache = { value, at: now };
  return value;
}

let replaceCharacterCache: { value: MotionSyncModel[]; at: number } | null =
  null;

export async function fetchReplaceCharacterCatalog(): Promise<
  MotionSyncModel[]
> {
  const now = Date.now();
  if (replaceCharacterCache && now - replaceCharacterCache.at < CACHE_TTL_MS) {
    return replaceCharacterCache.value;
  }
  const rows = await loadToolRows();
  const value = projectReplaceCharacterCatalog(
    rows.models,
    rows.prices,
    rows.routes
  );
  replaceCharacterCache = { value, at: now };
  return value;
}

/**
 * 11 条,这一批先上 Kling O1 —— 同一套四道闸,装饰表换 EDIT_VIDEO_MODEL_DECOR。
 */
export function projectEditVideoCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): MotionSyncModel[] {
  return projectToolPool(
    'video.edit',
    EDIT_VIDEO_MODEL_DECOR,
    models,
    prices,
    routes,
    now
  );
}

let editVideoCache: { value: MotionSyncModel[]; at: number } | null = null;

export async function fetchEditVideoCatalog(): Promise<MotionSyncModel[]> {
  const now = Date.now();
  if (editVideoCache && now - editVideoCache.at < CACHE_TTL_MS) {
    return editVideoCache.value;
  }
  const rows = await loadToolRows();
  const value = projectEditVideoCatalog(rows.models, rows.prices, rows.routes);
  editVideoCache = { value, at: now };
  return value;
}

/**
 * 两条 + 0032 的 Grok 扩展 —— 同一套四道闸,装饰表换 EXTEND_VIDEO_MODEL_DECOR。
 */
export function projectExtendVideoCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): MotionSyncModel[] {
  return projectToolPool(
    'video.extend',
    EXTEND_VIDEO_MODEL_DECOR,
    models,
    prices,
    routes,
    now
  );
}

let extendVideoCache: { value: MotionSyncModel[]; at: number } | null = null;

export async function fetchExtendVideoCatalog(): Promise<MotionSyncModel[]> {
  const now = Date.now();
  if (extendVideoCache && now - extendVideoCache.at < CACHE_TTL_MS) {
    return extendVideoCache.value;
  }
  const rows = await loadToolRows();
  const value = projectExtendVideoCatalog(
    rows.models,
    rows.prices,
    rows.routes
  );
  extendVideoCache = { value, at: now };
  return value;
}

/**
 * 上 vCube(主条 + Pro 影子条)—— 同一套四道闸,装饰表换 UPSCALE_MODEL_DECOR。
 * 分档价(分辨率 × 帧率,'2k@30fps')随 projectToolPool 铺进 creditsByVariant;
 * 价表查询带 variant 列(loadToolRows,#538 的教训)。
 */
export function projectUpscaleCatalog(
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): MotionSyncModel[] {
  return projectToolPool(
    'video.upscale',
    UPSCALE_MODEL_DECOR,
    models,
    prices,
    routes,
    now
  );
}

let upscaleCache: { value: MotionSyncModel[]; at: number } | null = null;

export async function fetchUpscaleCatalog(): Promise<MotionSyncModel[]> {
  const now = Date.now();
  if (upscaleCache && now - upscaleCache.at < CACHE_TTL_MS) {
    return upscaleCache.value;
  }
  const rows = await loadToolRows();
  const value = projectUpscaleCatalog(rows.models, rows.prices, rows.routes);
  upscaleCache = { value, at: now };
  return value;
}

let lipsyncCache: { value: MotionSyncModel[]; at: number } | null = null;

export async function fetchLipSyncCatalog(): Promise<MotionSyncModel[]> {
  const now = Date.now();
  if (lipsyncCache && now - lipsyncCache.at < CACHE_TTL_MS) {
    return lipsyncCache.value;
  }
  const rows = await loadToolRows();
  const value = projectLipSyncCatalog(rows.models, rows.prices, rows.routes);
  lipsyncCache = { value, at: now };
  return value;
}

/* ------------------------------------------------------------------ *
 * 视频**工具面**的单模型投影(2026-08-17)
 *
 * 上面那份目录是给 Frame to Video / Text to Video 用的:一个池、可切换、
 * 每条模型有时长与分辨率档。视频工具面(Edit Video / Lip-Sync / Upscale …)
 * 是另一种形状 —— **一面一条模型、不可切换、没有档位**,面上那张 Model 卡
 * 只是把它的名字与价签摆出来。
 *
 * 所以不复用 VideoModel:那个类型要求 durations/resolutions/audio/routeSlug,
 * 给一条超分模型编一组假档位,只会让下一个人以为那面能选时长。
 * ------------------------------------------------------------------ */

/** 一个工具面背后的那条模型。价签与内核实扣同源。 */
export interface VideoToolModel {
  /** canonicalModelId —— 提交 formId 的模型段。 */
  slug: string;
  name: string;
  /** 现行价(积分/单次;unit='second' 时为每秒积分)。 */
  credits: number;
  /** model_price.unit —— 今天工具面全是 'job',带上以免未来错读每秒价。 */
  unit: string;
}

/** 纯函数投影(可单测;IO 只在 fetchVideoToolModel)。四道闸与上面同款。 */
export function projectVideoToolModel(
  capability: string,
  models: readonly ModelRow[],
  prices: readonly PriceRow[],
  routes: readonly RouteRow[],
  now: Date = /* @__PURE__ */ new Date()
): VideoToolModel | null {
  const lane = capability.split('.').pop();
  if (!lane) return null;

  const activeCredits = new Map<
    string,
    { credits: number; unit: string; at: number }
  >();
  for (const price of prices) {
    const at = price.effectiveAt.getTime();
    if (at > now.getTime()) continue;
    const prev = activeCredits.get(price.canonicalModelId);
    if (!prev || at > prev.at) {
      activeCredits.set(price.canonicalModelId, {
        credits: price.credits,
        unit: price.unit,
        at,
      });
    }
  }

  const routesByModel = new Map<string, RouteRow[]>();
  for (const route of routes) {
    const group = routesByModel.get(route.canonicalModelId) ?? [];
    group.push(route);
    routesByModel.set(route.canonicalModelId, group);
  }

  for (const model of models) {
    // The dedicated Reference Video page has Wan-specific fields; Seedance refs
    // belong to the create-video model pool, not this single-model tool form.
    if (capability === 'video.ref2v' && model.id !== 'wan-ref2v') continue;
    /*
     * video.extend 自 0102 起是模型池(FLUX 3 Video / LTX 2.3 / Grok,Extend Video
     * 面走 fetchExtendVideoCatalog)。单模型投影的唯一调用方是 Director 的 Extend
     * 动作:它的面板只有 2–10 s 滑杆、按 grok 的一口价报价,钉死 grok-extend-video,
     * 不随行序漂到新上的两条(LQW-61)。
     */
    if (capability === 'video.extend' && model.id !== 'grok-extend-video')
      continue;
    if (model.status !== 'live') continue;
    const flags = parseFlags(model.capabilities);
    // 能力尾段即 capabilities 里的键(迁移 0032 就是这么写的)。
    if (flags[lane] !== true) continue;
    if (flags.validation_only === true) continue;

    const price = activeCredits.get(model.id);
    if (!price) continue;

    const resolved = resolveCapabilityRoute(
      routesByModel.get(model.id) ?? [],
      capability
    );
    if (resolved.outcome !== 'selected') continue;

    return {
      slug: model.id,
      name: model.displayName,
      credits: price.credits,
      unit: price.unit,
    };
  }
  return null;
}

/**
 * 按能力取那一面的模型。**查不到 = 那一面这一轮不上架**(前端据此把
 * Generate 闸死),而不是回落到别的模型 —— 回落等于让用户点了必失败。
 */
export async function fetchVideoToolModel(
  capability: string
): Promise<VideoToolModel | null> {
  const rows = await loadToolRows();
  return projectVideoToolModel(
    capability,
    rows.models,
    rows.prices,
    rows.routes
  );
}

/**
 * 批量版 —— 注册表装配要一次拿齐 11 个面的模型。逐个 await 单个版也对
 * (行缓存共享),但那是 11 次 map 遍历换一次网络,不如一次投影完。
 */
export async function fetchVideoToolModels(
  capabilities: readonly string[]
): Promise<Map<string, VideoToolModel>> {
  const rows = await loadToolRows();
  const out = new Map<string, VideoToolModel>();
  for (const capability of capabilities) {
    const model = projectVideoToolModel(
      capability,
      rows.models,
      rows.prices,
      rows.routes
    );
    if (model) out.set(capability, model);
  }
  return out;
}

async function loadToolRows(): Promise<{
  models: ModelRow[];
  prices: PriceRow[];
  routes: RouteRow[];
}> {
  const now = Date.now();
  if (!toolCache || now - toolCache.at >= CACHE_TTL_MS) {
    const database = db();
    const [models, prices, routes] = await Promise.all([
      database
        .select({
          id: canonicalModel.id,
          displayName: canonicalModel.displayName,
          capabilities: canonicalModel.capabilities,
          status: canonicalModel.status,
        })
        .from(canonicalModel)
        .where(eq(canonicalModel.mediaType, 'video')),
      database
        .select({
          canonicalModelId: modelPrice.canonicalModelId,
          credits: modelPrice.credits,
          unit: modelPrice.unit,
          /*
           * 档位列(0074)—— 2026-09-10 #537 上线当天在生产抓到的洞:小池的
           * 这条查询漏了它,分档行全落进「不分档」组,pickVariantPrice 按
           * effectiveAt 平手取到 720p 那行 → 面上 Kling O1 报 195/s、内核按
           * 1080p 收 248/s,面上写 A 扣的是 B。与 fetchVideoModelCatalog 那条
           * 查询同列。
           */
          variant: modelPrice.variant,
          effectiveAt: modelPrice.effectiveAt,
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
            inArray(modelProviderRoute.providerSlug, [
              ...PRODUCT_PROVIDER_SLUGS,
            ])
          )
        ),
    ]);
    toolCache = {
      rows: {
        models: models as ModelRow[],
        prices: prices as PriceRow[],
        routes: routes as RouteRow[],
      },
      at: now,
    };
  }
  return toolCache.rows;
}

/**
 * 工具面共用一份行缓存(而不是逐 capability 缓存结果):11 个面各查一次
 * 能力,若每次都打三张表,一个页面的首屏就是 33 次查询。
 */
let toolCache: {
  rows: { models: ModelRow[]; prices: PriceRow[]; routes: RouteRow[] };
  at: number;
} | null = null;
