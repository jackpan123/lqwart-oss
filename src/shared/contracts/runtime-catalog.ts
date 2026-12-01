/**
 * 运行时名录快照契约 —— 「一个工具面此刻能摆出哪些模型、哪些真能点」的
 * **客户端可见**形状。
 *
 * 为什么是 `src/shared/contracts/` 而不是投影器旁边:读这份快照的是 RSC 与
 * 浏览器组件,那条链上不能出现 `src/platform/**`(node:crypto 会被拖进包)。
 * 与 `CompiledClientModelDefinition` 同一条纪律(见 tool-definition.ts 顶部)。
 *
 * 这个形状里**没有**供应商 slug、供应商模型 id、路由 id、路由 constraints、
 * 覆盖行、凭据、服务端校验规则。它是发到浏览器的东西:一旦装了这些,我们的
 * 供给结构就等于公开了。判定结果(能不能点、为什么不能)是能露的,判定**依据**
 * 里属于供给侧的那半不是。
 */
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
  DefinitionCompatibilityStatus,
} from './tool-definition';

/** 快照结构版本。形状不兼容地变一次就 +1(消费方据此拒读旧快照)。 */
export const RUNTIME_CATALOG_SCHEMA_VERSION = 1;

/**
 * 运行时生命周期。注意它**不是** DB 的 `canonical_model.status`(那一列只有
 * live/hidden/deprecated 三档,建表 check 约束钉死):
 *
 * - `live`     ← status='live'
 * - `draft`    ← status='hidden',或名录里根本没有这一行(定义先落地、登记没跟上)
 * - `retired`  ← status='deprecated'
 * - `paused`   ← 一期不产出;留在这里是给「临时下架但不算退役」预的位
 *
 * `retired` 的行**照样列出来**:深链要靠它把老 URL 重定向到带 `retired` 提示的
 * 默认模型,删掉这一行只会让老链接 404。
 */
export type RuntimeLifecycle = 'draft' | 'live' | 'paused' | 'retired';

/**
 * 拦住一个模型的原因。前六个与内核 `resolveModel`(accept.ts)的拒单原因
 *
 * - `DEFINITION_INCOMPATIBLE`:编译产物说当前运行时接不住这条绑定
 *   (compatibility ≠ 'native')。名录可能全绿,但我们不敢让用户提交。
 *
 * 与内核的差别只有一处:内核短路返回**第一个**原因(它只需要拒单),快照
 * 把每一条适用的原因都列出来 —— 它是诊断面,「修好价还差路由」这种事必须一眼
 * 看全,否则运维会一轮一轮试。
 */
export type RuntimeBlockReason =
  | 'MODEL_NOT_FOUND'
  | 'MODEL_NOT_LIVE'
  | 'CAPABILITY_UNSUPPORTED'
  | 'NO_ACTIVE_PRICE'
  | 'NO_ENABLED_ROUTE'
  | 'AMBIGUOUS_ENABLED_ROUTES'
  | 'DEFINITION_INCOMPATIBLE';

/**
 * 现行价 —— 与内核受理时会钉上 job 的那一版**同一行**(model_price 里
 * effective_at ≤ now 的最新一版)。`unit='second'` 时 credits 是每秒积分。
 */
export interface RuntimeCatalogPrice {
  priceVersionId: string;
  credits: number;
  unit: string;
  /** ISO 8601。Date 过不了 RSC → client 的序列化边界。 */
  effectiveAt: string;
}

export interface RuntimeCatalogModel {
  /** canonical_model.id —— 提交时送给内核的那个 id。 */
  modelId: string;
  /** 深链段:`ModelDefinition.referenceSlugs[0]`。 */
  routeSlug: string;
  displayName: string;
  lifecycle: RuntimeLifecycle;
  compatibility: DefinitionCompatibilityStatus;
  /** 能不能进面板露出(暗发布下可预览)。 */
  previewable: boolean;
  /** 能不能真被选中提交(= 内核会受理)。 */
  selectable: boolean;
  /** 该能力恰好解析出唯一可执行路由。**路由身份本身不出现在快照里。** */
  routeReady: boolean;
  activePrice: RuntimeCatalogPrice | null;
  blockReasons: RuntimeBlockReason[];
  definition: CompiledClientModelDefinition;
}

export interface RuntimeCatalogSnapshot {
  schemaVersion: 1;
  toolId: string;
  /** 本快照按哪个能力判的路由与声明(如 `video.t2v`)。 */
  capability: string;
  definitionVersion: string;
  /**
   * 判定内容的哈希:定义版本 + 每个模型的 (id, 兼容度, 预览/可选, 价版本,
   * 解析出的路由 id, 拦截原因)。**不含 generatedAt** —— 否则每次投影都换值,
   * 缓存与「有没有真的变」的比对全废。路由 id 参与哈希但不进快照:换路由要
   * 让下游失效,但不能让下游看见换到了哪。
   */
  catalogVersion: string;
  generatedAt: string;
  /** `runtime-catalog:{toolId}:{definitionVersion}`。 */
  cacheTag: string;
  /** 默认选中(只在 selectable 里挑),一个都没有时为 null。 */
  defaultModelId: string | null;
  /** 默认预览(只在 previewable 里挑),一个都没有时为 null。 */
  defaultPreviewModelId: string | null;
  toolDefinition: CompiledClientToolDefinition;
  /** 顺序 = 编译产物里的模型顺序(与名录行的顺序无关)。 */
  models: RuntimeCatalogModel[];
}
