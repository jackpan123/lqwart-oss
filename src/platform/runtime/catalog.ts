/**
 * 运行时名录投影 —— 编译产物(定义侧)× registry 三表 + tool 覆盖(名录侧)
 * → 一份带版本的、可发到浏览器的 `RuntimeCatalogSnapshot`。
 *
 * 这个模块回答的是一句话:**「用户在面板上能点的,内核一定受理」**。做法不是
 * 「大概照着写一遍」,而是把内核 `resolveModel`(src/platform/kernel/accept.ts)
 * 的六道闸按同一顺序、同一判据重放一遍:
 *
 *   ① 有名录行吗           → MODEL_NOT_FOUND
 *   ② status='live' 吗     → MODEL_NOT_LIVE
 *   ③ capabilities 声明了这条 lane 吗(坏 JSON/缺声明的宽容度也一致)
 *                          → CAPABILITY_UNSUPPORTED
 *   ④ 有 effective_at ≤ now 的最新价吗 → NO_ACTIVE_PRICE
 *   ⑤ tool 级供应商覆盖先把候选路由收窄(绝不回落)
 *   ⑥ 该能力恰好一条最高优先级启用路由吗
 *                          → NO_ENABLED_ROUTE / AMBIGUOUS_ENABLED_ROUTES
 *
 * 与内核只有两处**刻意**的不同:
 * - 内核短路返回第一个原因(它只要拒单);这里六道闸全跑完,把每条适用原因都
 *   列出来 —— 快照是诊断面,「补了价才发现还差路由」这种一轮一轮试的返工,
 *   靠的就是这份完整清单来避免。
 * - 多一道定义闸:compatibility ≠ 'native' → DEFINITION_INCOMPATIBLE。名录全绿
 *   但编译器说接不住时,可以预览、不可以提交。
 *
 * 纯函数,零 IO:行由 Task 7 的 server-only 加载器喂进来。之所以是 async,只因为
 * 哈希走 Web Crypto(`requestHash`)—— 本文件要能在 Cloudflare Worker 运行时里
 * 跑,不能出现 `node:crypto`。
 */
import { requestHash } from '@/platform/kernel/ids';
import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';

import {
  RUNTIME_CATALOG_SCHEMA_VERSION,
  type RuntimeBlockReason,
  type RuntimeCatalogModel,
  type RuntimeCatalogPrice,
  type RuntimeCatalogSnapshot,
  type RuntimeLifecycle,
} from '@/shared/contracts/runtime-catalog';
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
} from '@/shared/contracts/tool-definition';

/* ------------------------------------------------------------------ *
 * 输入行(列名 = DB 列名,Task 7 可以直接 select 进来)
 * ------------------------------------------------------------------ */

/** `canonical_model` 的四列。 */
export interface RuntimeCatalogModelRow {
  id: string;
  displayName: string;
  /** DB check 约束只有 live | hidden | deprecated;其余值按 draft 处理。 */
  status: string;
  /** JSON 对象字符串,如 `{"t2v":true}`;NULL/坏 JSON = 未声明。 */
  capabilities: string | null;
}

/** `model_price` 的五列。 */
export interface RuntimeCatalogPriceRow {
  id: string;
  canonicalModelId: string;
  credits: number;
  unit: string;
  /**
   * 档位(0074)。`null` / 缺省 = 不分档 —— 这份快照的 `activePrice`
   * **只认这一组**(报的是价血统,不是这一单收多少)。
   */
  variant?: string | null;
  effectiveAt: Date;
}

/** `model_provider_route` 的六列(provider_model_id 不取:快照不需要,也不该有)。 */
export interface RuntimeCatalogRouteRow {
  id: string;
  canonicalModelId: string;
  providerSlug: string;
  constraints: string | null;
  priority: number;
  enabled: boolean;
}

/** `tool_provider_override` 的三列。 */
export interface RuntimeCatalogOverrideRow {
  toolSlug: string;
  canonicalModelId: string;
  providerSlug: string;
}

export interface RuntimeCatalogRows {
  models: readonly RuntimeCatalogModelRow[];
  prices: readonly RuntimeCatalogPriceRow[];
  routes: readonly RuntimeCatalogRouteRow[];
  overrides: readonly RuntimeCatalogOverrideRow[];
}

export interface RuntimeCatalogProjectionOptions {
  /**
   * **产物级**定义版本(`CompiledClientArtifact.definitionVersion`,如
   * 全部取它。
   *
   * 为什么不取 `tool.definitionVersion`:那是**这一个工具定义自己**的版本
   * (pilot 里是 `2026-08-20`),两者语义不同且会各自演进。拿工具版本当身份,
   * 缓存标签就会在「产物换了但这个工具没改」时不失效 —— 表现是发了新产物、
   * 页面却还是旧的,而且没有任何报错。
   */
  definitionVersion: string;
  /** 判「现行价」的时刻。 */
  now: Date;
  /** 快照落款时间,缺省取 now。**不参与 catalogVersion**。 */
  generatedAt?: Date;
  /**
   * 按哪个能力判路由与声明。缺省从绑定里那条**无条件** capabilityRule 取
   * (create-video → video.t2v);同一模型池按 i2v/t2v 分叉时由调用方显式指定。
   */
  capability?: string;
}

/* ------------------------------------------------------------------ *
 * 缓存标签
 * ------------------------------------------------------------------ */

/** 全局失效标签:任何一次供应商路由/覆盖变更都打它。 */
export const RUNTIME_CATALOG_TAG = 'runtime-catalog';

export function runtimeCatalogCacheTag(
  toolId: string,
  definitionVersion: string
): string {
  return `${RUNTIME_CATALOG_TAG}:${toolId}:${definitionVersion}`;
}

/** 一份快照挂的两个标签:全局的 + 这个工具/这版定义专属的。 */
export function runtimeCatalogCacheTags(
  toolId: string,
  definitionVersion: string
): string[] {
  return [
    RUNTIME_CATALOG_TAG,
    runtimeCatalogCacheTag(toolId, definitionVersion),
  ];
}

/* ------------------------------------------------------------------ *
 * 内部:确定性排序
 * ------------------------------------------------------------------ */

/** 字符串序(不用 localeCompare:它随 ICU/locale 变,哈希会跟着漂)。 */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * 行进来先排定序 —— 输入顺序**不得**影响输出或哈希。查询少写一个 ORDER BY、
 * 或 PG 换个执行计划,都会让行序变;若判定跟着变,快照版本就会无缘无故翻新,
 * 缓存全部作废,而且没人看得出为什么。
 */
function sortRows(rows: RuntimeCatalogRows) {
  return {
    models: [...rows.models].sort((a, b) => byText(a.id, b.id)),
    prices: [...rows.prices].sort(
      (a, b) =>
        byText(a.canonicalModelId, b.canonicalModelId) ||
        a.effectiveAt.getTime() - b.effectiveAt.getTime() ||
        byText(a.id, b.id)
    ),
    routes: [...rows.routes].sort(
      (a, b) =>
        byText(a.canonicalModelId, b.canonicalModelId) ||
        a.priority - b.priority ||
        byText(a.id, b.id)
    ),
    overrides: [...rows.overrides].sort(
      (a, b) =>
        byText(a.toolSlug, b.toolSlug) ||
        byText(a.canonicalModelId, b.canonicalModelId) ||
        byText(a.providerSlug, b.providerSlug)
    ),
  };
}

type SortedRows = ReturnType<typeof sortRows>;

/* ------------------------------------------------------------------ *
 * 内部:六道闸
 * ------------------------------------------------------------------ */

const LIFECYCLE_BY_STATUS: Record<string, RuntimeLifecycle> = {
  live: 'live',
  hidden: 'draft',
  deprecated: 'retired',
};

/**
 * 与内核 S9 同一张表:这些 lane **声明缺失即拒**(登记新模型漏写 capabilities
 * 的那一行,在受理期就被拦下,而不是一路放行到端点必失败)。
 */
const KNOWN_LANES = [
  't2i',
  'i2i',
  't2v',
  'i2v',
  'tts',
  'music',
  'sfx',
  'clone',
  'sts',
];

/**
 * 内核同款宽容度:NULL / 坏 JSON / 标量 = 未声明,不因脏数据拒单。
 *
 * `in`,而 `'t2v' in ['t2v']` 恒为 false(数组只有下标键),于是走「已知 lane
 * 声明缺失即拒」那一支 → CAPABILITY_UNSUPPORTED。这里若把数组当「未声明」放行,
 * 快照就比内核**松**,面板会摆出一个提交必被拒的模型 —— 正是本模块要消灭的偏差。
 * 标量/null 则相反:内核对它们用 `in` 会抛 TypeError,被它自己的 catch 吞掉 =
 * 放行,所以这里也放行。
 */
function capabilityBlocked(
  capabilities: string | null,
  capability: string
): boolean {
  if (!capabilities) return false;
  const wanted = capability.split('.').pop() ?? capability;
  let parsed: unknown;
  try {
    parsed = JSON.parse(capabilities);
  } catch {
    return false;
  }
  // 内核里这一步是 `in` 抛错被 catch;这里显式写出来,语义相同。
  if (parsed === null || typeof parsed !== 'object') return false;
  const flags = parsed as Record<string, unknown>;
  if (wanted in flags) return flags[wanted] !== true;
  return KNOWN_LANES.includes(wanted);
}

/**
 * effective_at ≤ now 的最新一版;**同刻并列取 id 大的**。
 *
 * 这一条比内核**更严**:内核那边是 `ORDER BY effective_at DESC LIMIT 1`,并列
 * 时取哪一行由 DB 的返回序说了算(实践中稳定,但不是承诺)。这里在内存里排,
 * 没有 DB 序可借,所以必须自己指定一条确定的次序,否则同一份数据在两次投影里
 * 可能给出两个价 —— 那是这张面板最难查的一种坏法。
 *
 * 两侧只在「同一个模型有两行 effective_at 完全相同的价」时才可能分岔,而那本
 * 身就是一条不该出现的数据(改价的纪律是 INSERT 一行,且 effective_at 严格晚
 * 于上一批)。真出现了,这里报的价可能不是内核受理时用的那一版 —— 结论:
 * **别让它出现**,而不是让两边各自去猜。
 */
function activePriceOf(
  prices: readonly RuntimeCatalogPriceRow[],
  modelId: string,
  now: Date
): RuntimeCatalogPriceRow | null {
  let winner: RuntimeCatalogPriceRow | null = null;
  for (const price of prices) {
    if (price.canonicalModelId !== modelId) continue;
    /*
     * **只看不分档的那一组**(0074)。这份快照报的是这条模型的价**血统**
     * (`priceVersionId` + credits),不是「这一单会被收多少」—— 同一个模型
     * 0074 起可以有多档价(每档一行),按老写法「取最新一行」会让它在分档价
     * 落库后突然改口报某一档的价。计价与价签一律走
     * `shared/models/price-variant` 的 pickVariantPrice / creditsForVariant。
     */
    if (price.variant != null) continue;
    if (price.effectiveAt.getTime() > now.getTime()) continue;
    if (
      !winner ||
      price.effectiveAt.getTime() > winner.effectiveAt.getTime() ||
      (price.effectiveAt.getTime() === winner.effectiveAt.getTime() &&
        byText(price.id, winner.id) > 0)
    ) {
      winner = price;
    }
  }
  return winner;
}

/**
 * 定义侧能不能露出来。`runtime-required` / `unsupported` 一律不露:前者是名录/
 * 计价这一侧还差东西,后者是当前运行时根本接不住 —— 摆出来只会得到一张点不动
 * (或点了必炸)的卡。
 */
const PREVIEWABLE_COMPATIBILITY = new Set([
  'native',
  'renderer-required',
  'adapter-required',
]);

/**
 * 这个面的主能力:绑定里第一条**无条件**规则 → 任意规则 → 工具声明。
 *
 * **只对单 lane 的池安全**(create-video 全是 video.t2v)。一个面若按条件在
 * t2i/i2i 或 t2v/i2v 之间分叉,这里推出来的只是「没有参考图时」那一条,拿它
 * 判另一条 lane 的路由与声明会得到错误的可选性;那种调用方必须显式传
 * `options.capability`(i2v 池就传 video.i2v),不要依赖这个缺省。
 */
function inferCapability(definition: CompiledClientToolDefinition): string {
  for (const model of definition.models) {
    for (const rule of model.binding.capabilityRules) {
      if (rule.when === undefined) return rule.capability;
    }
  }
  for (const model of definition.models) {
    const first = model.binding.capabilityRules[0];
    if (first) return first.capability;
  }
  return definition.tool.capabilities[0] ?? '';
}

interface ModelVerdict {
  model: RuntimeCatalogModel;
  /** 参与哈希、**不进快照**:换了哪条路由要让下游失效,但不能让下游看见换到哪。 */
  resolvedRouteId: string | null;
}

function evaluateModel(
  compiled: CompiledClientModelDefinition,
  rows: SortedRows,
  toolSlug: string,
  capability: string,
  now: Date
): ModelVerdict {
  const modelId = compiled.definition.canonicalModelId;
  const blockReasons: RuntimeBlockReason[] = [];

  // ① 名录行 / ② 上架状态 / ③ 能力声明
  const row = rows.models.find((candidate) => candidate.id === modelId);
  let lifecycle: RuntimeLifecycle = 'draft';
  if (!row) {
    blockReasons.push('MODEL_NOT_FOUND');
  } else {
    lifecycle = LIFECYCLE_BY_STATUS[row.status] ?? 'draft';
    if (row.status !== 'live') blockReasons.push('MODEL_NOT_LIVE');
    if (capability && capabilityBlocked(row.capabilities, capability)) {
      blockReasons.push('CAPABILITY_UNSUPPORTED');
    }
  }

  // ④ 现行价
  const priceRow = activePriceOf(rows.prices, modelId, now);
  if (!priceRow) blockReasons.push('NO_ACTIVE_PRICE');
  const activePrice: RuntimeCatalogPrice | null = priceRow
    ? {
        priceVersionId: priceRow.id,
        credits: priceRow.credits,
        unit: priceRow.unit,
        effectiveAt: priceRow.effectiveAt.toISOString(),
      }
    : null;

  // ⑤ tool 级供应商覆盖:钉的是 provider,不是 provider_model_id;覆盖的
  //    供应商没有可执行路由时**拒**,绝不静默回落到模型默认路由。
  const overrideProviderSlug = rows.overrides.find(
    (override) =>
      override.toolSlug === toolSlug && override.canonicalModelId === modelId
  )?.providerSlug;

  const candidates = rows.routes.filter(
    (route) =>
      route.canonicalModelId === modelId &&
      route.enabled &&
      (!overrideProviderSlug || route.providerSlug === overrideProviderSlug)
  );
  const resolution = resolveCapabilityRoute(
    candidates,
    capability || undefined
  );
  if (resolution.outcome === 'none') blockReasons.push('NO_ENABLED_ROUTE');
  if (resolution.outcome === 'ambiguous') {
    blockReasons.push('AMBIGUOUS_ENABLED_ROUTES');
  }
  const routeReady = resolution.outcome === 'selected';
  const resolvedRouteId =
    resolution.outcome === 'selected' ? resolution.route.id : null;

  // ⑦ 定义闸(内核没有这一道:它信任提交上来的模型已经编得出命令)
  if (compiled.compatibility !== 'native') {
    blockReasons.push('DEFINITION_INCOMPATIBLE');
  }

  const previewable =
    lifecycle === 'live' &&
    PREVIEWABLE_COMPATIBILITY.has(compiled.compatibility);
  /*
   * 可选 = 内核会受理。除了「native + 有价 + 唯一路由」,还要求没有任何一条
   * **内核侧**拦截原因 —— 少了最后这一条,一个 capabilities 声明为
   * `{"t2v":false}` 但路由 constraints 为 NULL(不限)的模型会被摆成可点,
   * 而内核会以 CAPABILITY_UNSUPPORTED 当场拒单。那正是这个模块要消灭的偏差。
   */
  const kernelBlocked = blockReasons.some(
    (reason) => reason !== 'DEFINITION_INCOMPATIBLE'
  );
  const selectable =
    previewable &&
    compiled.compatibility === 'native' &&
    activePrice !== null &&
    routeReady &&
    !kernelBlocked;

  return {
    model: {
      modelId,
      routeSlug: compiled.definition.referenceSlugs[0] ?? modelId,
      displayName: compiled.definition.display.name,
      lifecycle,
      compatibility: compiled.compatibility,
      previewable,
      selectable,
      routeReady,
      activePrice,
      blockReasons,
      definition: compiled,
    },
    resolvedRouteId,
  };
}

/* ------------------------------------------------------------------ *
 * 投影
 * ------------------------------------------------------------------ */

export async function projectRuntimeCatalog(
  definition: CompiledClientToolDefinition,
  rows: RuntimeCatalogRows,
  options: RuntimeCatalogProjectionOptions
): Promise<RuntimeCatalogSnapshot> {
  const { now, definitionVersion } = options;
  const sorted = sortRows(rows);
  const capability = options.capability ?? inferCapability(definition);
  const toolId = definition.tool.toolId;

  // 顺序取**编译产物**的模型顺序:面板按它渲染,名录行的顺序与它无关。
  const verdicts = definition.models.map((compiled) =>
    evaluateModel(compiled, sorted, toolId, capability, now)
  );
  const models = verdicts.map((verdict) => verdict.model);

  /*
   * 默认选中:声明的 defaultModelRef 优先,它不合格时顺位取定义顺序里第一个
   * 合格的。**绝不**回落到一个不可选的模型 —— 那等于把「点了必拒」设成默认。
   */
  const declaredRef = definition.tool.selector.defaultModelRef;
  const pick = (
    eligible: (model: RuntimeCatalogModel) => boolean
  ): string | null => {
    const declared = models.find(
      (model) => model.modelId === declaredRef && eligible(model)
    );
    if (declared) return declared.modelId;
    return models.find(eligible)?.modelId ?? null;
  };

  /*
   * 版本哈希只装**判定**:定义版本 + 每个模型的身份/兼容度/预览可选/价版本/
   * 解析出的路由 id/拦截原因。
   *
   * 不装 credits 与 unit 是刻意的,不是漏了:`model_price` 是**只增不改**的表
   * (改价 = 插一条新的 effective_at 更晚的行,迁移纪律),所以「价变了」必然
   * 表现为 priceVersionId 变了 —— 再哈一遍金额是同一件事哈两次。反过来说,若
   * 哪天有人 UPDATE 了一条既有价行,那是纪律被破坏,该修的是那条 UPDATE。
   *
   * generatedAt 不在里面:否则每次投影都换值,缓存与「到底有没有变」的比对全废。
   */
  const catalogVersion = await requestHash({
    definitionVersion,
    models: verdicts.map(({ model, resolvedRouteId }) => ({
      modelId: model.modelId,
      compatibility: model.compatibility,
      previewable: model.previewable,
      selectable: model.selectable,
      priceVersionId: model.activePrice?.priceVersionId ?? null,
      resolvedRouteId,
      blockReasons: model.blockReasons,
    })),
  });

  return {
    schemaVersion: RUNTIME_CATALOG_SCHEMA_VERSION,
    toolId,
    capability,
    definitionVersion,
    catalogVersion,
    generatedAt: (options.generatedAt ?? now).toISOString(),
    cacheTag: runtimeCatalogCacheTag(toolId, definitionVersion),
    defaultModelId: pick((model) => model.selectable),
    defaultPreviewModelId: pick((model) => model.previewable),
    toolDefinition: definition,
    models,
  };
}
