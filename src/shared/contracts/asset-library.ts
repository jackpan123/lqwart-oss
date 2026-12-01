/**
 * 资产库读面契约(工作台右面板 / `/media` 全宽页 / Image History 弹层的数据源)。
 *
 * 端点:GET /api/assets → itemEnvelope(AssetLibraryPage)。
 * 分页形状跟 credits.ts 的 CreditLedgerPage 一致({items, nextCursor}),
 * 不是 http-envelope 的 listEnvelope({data[], hasMore}) —— 两种形态本仓库
 * 并存,由端点自己定。这里选前者是因为游标由服务端生成:客户端不需要知道
 * token 怎么编,换编码方式也不会破坏已发出去的前端。
 *
 * (created_at, id) 倒序混排 —— 这正是它们必须同表的原因。
 *
 * ## 这个文件是查询串的唯一真相源(fe-M8)
 *
 * 历史上同一份查询参数写了四遍:契约、`route.ts` 的逐 key safeParse、hook 里
 * 映射。加一维筛选要同时改四处,漏一处**不报错**,只是那一维静默失效。
 * 收口办法是把 wire key 表 `ASSET_LIBRARY_QUERY_KEYS` 从 schema 派生,
 * 序列化(`assetLibraryQueryString`)与反序列化(`parseAssetLibraryQuery`)
 * 都只按这张表循环,一行 per-field 代码都不写;模型层再用一个
 * `Record<全部筛选 key, 谓词>` 兜底(见 models/media-asset.ts),于是
 * 「加了 key 但没人消费」变成 tsc 编译错误而不是运行时的沉默。
 */
import { z } from 'zod';

/** UI 侧形态。3d 只渲染缩略图 + 标签,不渲染点云本身。 */
export const AssetKind = z.enum(['image', 'video', 'audio', '3d']);
export type AssetKind = z.infer<typeof AssetKind>;

/**
 * 分辨率角标档位。按长边算,与卡片左下角显示的一致。
 *
 * ⚠️ 这是**图片**档位。视频形态一律不渲染它(dm-M4 / api-m10 的显式降级):
 * 640×360 的 360p 视频套进来会被标成 `1K`,那是在撒谎。详情弹层 SETTINGS
 * 区块的处置见 contracts/asset-mutations.ts 与方案 §2.6。
 */
export const ResolutionLabel = z.enum(['1K', '2K', '3K', '4K']);
export type ResolutionLabel = z.infer<typeof ResolutionLabel>;

/**
 * **提交**时可选的分辨率档 —— 与上面的 `ResolutionLabel` 是两件事,别再混用。
 *
 * ResolutionLabel 是**产物标签**:拿已生成图的尺寸算出来的「这张是几 K」,
 * 值域只能是按边长的 K 档。本枚举是**用户在面板上选的档**,除 K 档外还有
 *
 * 两者此前共用一个 enum,于是 executor 的派发白名单(从它 .options 派生)
 * 只认 K 档 —— 新加的 MP 档会在派发口被静默剥掉,面板选了等于没选。
 */
export const SubmitResolutionTier = z.enum([
  '1K',
  '2K',
  '3K',
  '4K',
  '1MP',
  '2.3MP',
  '4MP',
]);
export type SubmitResolutionTier = z.infer<typeof SubmitResolutionTier>;

export const AssetLibraryItem = z.object({
  id: z.string(),
  /** epoch ms。与 http-envelope 的 CursorableView 对齐。 */
  createdAt: z.number().int(),
  /**
   * 'YYYY-MM'(UTC)。月份分组的唯一依据 —— **服务端出 key,前端出 label**。
   * 让前端从 createdAt 自己分组的话,游标分页下按客户端时区切分,跨页边界
   * 会把同一个月的组头渲染两次。
   */
  groupKey: z.string().regex(/^\d{4}-\d{2}$/),
  kind: AssetKind,
  contentType: z.string(),
  /** 公开 URL,服务端拼好,不让每个调用方各拼一份。 */
  url: z.string().url(),
  /** 缩略图 URL;音频没有缩略图,前端退回 url。 */
  thumbUrl: z.string().url().nullable(),
  /**
   * justified 装箱只取 width/height 之商,但两者必须有值,否则整行算不出来。
   * 音频等无天然画幅的资源在种子阶段已合成过比例。
   */
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  resolutionLabel: ResolutionLabel.nullable(),
  prompt: z.string().nullable(),
  title: z.string().nullable(),
  modelSlug: z.string().nullable(),
  toolSlug: z.string().nullable(),
  favorite: z.boolean(),
  /**
   * 该用户给这条资产打的标签 id,由分页后的水合查询填,无标签为 `[]`。
   *
   * 字段留在列表项里是给乐观补丁一个落点(打标后不重拉整页),但它**不是**
   * 主查询 join 出来的 —— `asset_label_link` 是 M:N,leftJoin 进主查询会让
   * 一条资产复制成 N 行,`limit+1` 的 hasMore 探测立刻从「数资产」变成
   * 「数标签」,翻页边界静默丢行(fe-M7)。
   */
  labelIds: z.array(z.string()),
  /** 所属文件夹;单属,同一水合查询填。null = Unsorted。 */
  folderId: z.string().nullable(),
  jobId: z.string().nullable(),
  source: z.enum(['kernel', 'library-mirror', 'upload']),
});
export type AssetLibraryItem = z.infer<typeof AssetLibraryItem>;

export const AssetLibraryPage = z.object({
  items: z.array(AssetLibraryItem),
  /** opaque base64url 游标;null = 到底。 */
  nextCursor: z.string().nullable(),
});
export type AssetLibraryPage = z.infer<typeof AssetLibraryPage>;

/**
 * 查询串布尔。
 *
 * **禁止 `z.coerce.boolean()`** —— 它走的是 JS 真值语义,实跑
 * `z.coerce.boolean().parse('false') === true`,于是 `?favorite=false`
 * 会被解析成「只看收藏」,正好是用户意图的反面(api-m9 / 方案 §9-⑥)。
 * ⚠️ 只用于 query string;JSON body 里的布尔用 `z.boolean()`。
 */
export const QueryBool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

/** UTC 日界。Date Range 两端都按 UTC 天算,与 groupKey 同一套时区口径。 */
export const QueryDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * 集合视图。
 *
 * wire 默认是 `'all'` 而不是 `'unsorted'`(dm-m6 裁决):`ImageHistoryDialog`
 * 等既有消费方压根不传这个参数,默认成 unsorted 会让它们在用户归档过资产之后
 * 突然少一批 —— 一个纯读面的新参数不该改变老调用方看到的集合。
 * 右面板要 Unsorted 语义就**显式**传 `scope=unsorted`。
 *
 * Ori 会话产出的作业落下来的资产。它与 `sessionId` 绑成一对(见下面的
 * refine),归属判定走 `ori_generation` 反查 job_id(0066 迁移头注写好的路径,
 * 不给 media_asset_meta 加列、不动 executor)。
 */
export const AssetLibraryScope = z.enum([
  'unsorted',
  'all',
  'folder',
  'upload',
  'chat',
]);
export type AssetLibraryScope = z.infer<typeof AssetLibraryScope>;

/** 一页默认 30 条,上限 60。与 http-envelope 的 ListQuery 同量级。 */
export const ASSET_PAGE_SIZE_DEFAULT = 30;
export const ASSET_PAGE_SIZE_MAX = 60;

/**
 * 工具条的筛选面(12 维 + 游标)。
 *
 * Tool / Model 收的是**自由 slug 而不是枚举**(api-B1):库里真实出现的
 * tool_slug(`text-to-image` / `create-character` / `create-pano` /
 * `image-variants` …)与前端 `data.ts` 那套工具 slug 的交集只有 `edit-image`,
 * 照规格抄一张静态全量表会造出一堆「选了就永远 0 结果」的假档位。真实档位
 * 由 `GET /api/assets/facets` 取 DISTINCT 现算,所以这里不能是 z.enum。
 */
const AssetLibraryQueryObject = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ASSET_PAGE_SIZE_MAX)
    .default(ASSET_PAGE_SIZE_DEFAULT),
  kind: AssetKind.optional(),
  favorite: QueryBool.optional(),
  scope: AssetLibraryScope.default('all'),
  folderId: z.string().min(1).optional(),
  /** Ori 会话 id;只与 scope=chat 成对出现(refine 钉死),语义同 folderId 之于 folder。 */
  sessionId: z.string().min(1).max(120).optional(),
  labelId: z.string().min(1).optional(),
  tool: z.string().min(1).max(64).optional(),
  model: z.string().min(1).max(64).optional(),
  dateFrom: QueryDate.optional(),
  dateTo: QueryDate.optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

export type AssetLibraryQueryKey = keyof z.input<
  typeof AssetLibraryQueryObject
>;

/**
 * wire key 全集 —— 从 schema 派生,**不手写**。
 *
 * 序列化与反序列化都只按这张表循环,所以往 schema 里加一维筛选,查询串两头
 * 自动跟上。`tests/platform/asset-library.test.ts` 有一条冻结字面量的绊线:
 * 加/删 key 会红,提醒去补模型层的谓词和前端的 Filters 面。
 */
export const ASSET_LIBRARY_QUERY_KEYS = Object.keys(
  AssetLibraryQueryObject.shape
) as AssetLibraryQueryKey[];

export const AssetLibraryQuery = AssetLibraryQueryObject
  // scope=folder 与 folderId 必须成对:少了 folderId 的 folder 视图会退化成
  // 全库,多了 folderId 的 all 视图则是调用方自以为在筛而其实没筛。两种都是
  // 「看起来正常、结果是错的」,回 400 比默默给一堆行安全。
  .refine((v) => (v.scope === 'folder') === (v.folderId !== undefined), {
    path: ['folderId'],
    message: 'folderId is required by (and only by) scope=folder',
  })
  // scope=chat 与 sessionId 同理:少了 sessionId 的 chat 视图没有可反查的会话
  // (只能退化成全库或空集,两种都是骗人的),多了 sessionId 的其它视图则是
  // 调用方以为在按会话筛而其实没筛。客户端在「chat 作用域但还没建会话」时
  // 必须自己不发请求,而不是把没有 sessionId 的 scope=chat 递过来。
  .refine((v) => (v.scope === 'chat') === (v.sessionId !== undefined), {
    path: ['sessionId'],
    message: 'sessionId is required by (and only by) scope=chat',
  })
  // 反向日期区间恒空集,回 400 而不是回一个空页 —— 空页会被当成「这段时间
  // 你什么都没生成」。
  .refine((v) => !(v.dateFrom && v.dateTo) || v.dateFrom <= v.dateTo, {
    path: ['dateFrom'],
    message: 'dateFrom must not be later than dateTo',
  });
export type AssetLibraryQuery = z.infer<typeof AssetLibraryQuery>;

/**
 * 序列化入参:每个 key 都可缺省,布尔/数字同时吃「原生值」与「wire 串」。
 *
 * 由输出类型映射而来而不是另写一份:前端 reducer 手上的 filter 是解析后的
 * 形态(`favorite: boolean`),而测试与深链拼装用的是 wire 形态
 * (`favorite: 'false'`),两者都得能喂给 `assetLibraryQueryString`。
 */
type WireValue<V> = [V] extends [boolean | undefined]
  ? boolean | 'true' | 'false'
  : [V] extends [number | undefined]
    ? number | string
    : V;
export type AssetLibraryQueryInput = {
  [K in keyof AssetLibraryQuery]?: WireValue<AssetLibraryQuery[K]>;
};

/**
 * 「每个 key 都得写出来,原本可选的写 undefined 也行」。
 *
 * 两处 TS 细节都是踩出来的:① 约束必须写成 `keyof T & string` 而不是
 * `keyof T` —— 后者是同态映射,`-?` 会**连带把 undefined 从值类型里剥掉**,
 * 于是 `kind: undefined` 反倒报错;② 剥掉之后再 `| undefined` 并回去也不行
 * (它会把本来必填的 limit/scope 也放成可空),所以按 key 原本是否可选分流。
 */
type Complete<T> = {
  [K in keyof T & string]-?: undefined extends T[K] ? T[K] | undefined : T[K];
};

/**
 * 前端持有的筛选态 = 查询契约减去游标(12 维)。
 *
 * 游标不属于筛选:它由上一页的响应给出,而筛选变了游标必须作废。分开之后
 * 「filter 变化 ⇒ 重新从头拉」就是一条纯粹的引用比较,不用再判 cursor。
 */
export type AssetLibraryFilter = Omit<AssetLibraryQuery, 'cursor'>;

/**
 * 空筛选。**永远只读** —— reducer 一律 `{ ...EMPTY_FILTER, … }` 出新对象。
 *
 * 十二个 key 一个不少地写全(靠 `Complete<>` 强制),而不是只写有值的两个:
 * 新 key 而这里忘了给初值也会当场 tsc 报错。
 */
export const EMPTY_FILTER: Complete<AssetLibraryFilter> = {
  limit: ASSET_PAGE_SIZE_DEFAULT,
  scope: 'all',
  kind: undefined,
  favorite: undefined,
  folderId: undefined,
  sessionId: undefined,
  labelId: undefined,
  tool: undefined,
  model: undefined,
  dateFrom: undefined,
  dateTo: undefined,
  q: undefined,
};

/**
 * URLSearchParams → 校验后的查询。
 *
 * **空串 ≡ 缺省**:搜索框清空、Filters 重置都会自然产出 `?q=&tool=`,而
 * `z.string().min(1)` 会把它判成 400 —— 用户看到的是「清空搜索后整个库报错」。
 * 逐 key 走 `ASSET_LIBRARY_QUERY_KEYS`,不写任何 per-field 代码。
 *
 * 返回 safeParse 结果而不是直接 parse:调用方(route)要把校验失败翻译成
 * `errorJson('validation')`,抛异常会被外层 catch 吞成 500。
 */
export function parseAssetLibraryQuery(
  params: URLSearchParams
): ReturnType<typeof AssetLibraryQuery.safeParse> {
  const raw: Record<string, string> = {};
  for (const key of ASSET_LIBRARY_QUERY_KEYS) {
    const value = params.get(key);
    if (value === null || value === '') continue;
    raw[key] = value;
  }
  return AssetLibraryQuery.safeParse(raw);
}

/**
 * 筛选态 → 查询串(不带前导 `?`)。
 *
 * 键序恒等于 `ASSET_LIBRARY_QUERY_KEYS`,所以同一份筛选永远拼出同一个字符串
 * —— hook 拿它当 `useCallback` 的**单个**依赖 key,顺带把「12 个依赖项写漏
 * 一个就少一次重取」这类 bug 整类消掉。
 *
 * `false` 会被保留成 `favorite=false`(不是丢掉):丢掉就区分不出「星标关闭」
 * 与「从没设过」,而往返一致性测试正是钉这一条。
 */
export function assetLibraryQueryString(input: AssetLibraryQueryInput): string {
  const params = new URLSearchParams();
  const scope = input.scope ?? 'all';
  for (const key of ASSET_LIBRARY_QUERY_KEYS) {
    const value = input[key];
    if (value === undefined || value === '') continue;
    const owner = SCOPE_PAIRED_KEYS[key];
    if (owner !== undefined && owner !== scope) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

/**
 * 只跟某一种 scope 成对的键(与上面两条 refine 一一对应)。
 *
 * 序列化时不在它的 scope 下就**不上 wire**:客户端的筛选态是 reducer 打补丁
 * 出来的,切作用域的每一处(点文件夹、点标签、删当前文件夹……)都要记得把
 * 另一对的值清掉,漏一处就会拼出 `scope=all&sessionId=…` 这种被 refine 判
 * 400 的串 —— 整个右栏因此进读取失败态。这类「漏清一处」在契约加 chat 这对
 * 时已经被审查抓到过,所以把守门放在唯一的出口而不是指望每个补丁点自觉;
 * reducer 那边照旧该清就清(它还影响 isNarrowed 之类的本地判定),这里只是
 * 兜底,不替它背状态。
 */
const SCOPE_PAIRED_KEYS: Partial<
  Record<AssetLibraryQueryKey, AssetLibraryScope>
> = {
  folderId: 'folder',
  sessionId: 'chat',
};

/**
 * Recreate(重建)回填包 —— `GET /api/assets/[id]/generation-input` 的响应。
 *
 * 数据源优先级:`job.input`(受理时写死的完整用户请求)> `media_asset_meta`
 * 消费方(工作台 handoff)拿到多少填多少,缺的保持表单默认值。
 */
export const AssetGenerationInput = z.object({
  prompt: z.string().nullable(),
  canonicalModelId: z.string().nullable(),
  aspectRatio: z.string().nullable(),
  /** 提交体词表('1k'|'2k'|'4k'),不是 UI 档位。 */
  resolutionTier: z.string().nullable(),
  quality: z.string().nullable(),
  outputFormat: z.string().nullable(),
  /** 单次上限 8(与 accept.ts MAX_BILLABLE_IMAGE_COUNT 同值)。 */
  imageCount: z.number().int().min(1).max(8).nullable(),
  /** 参考图 URL(visualReferences;对象数组与字符串数组两种历史形态都归一到 URL)。 */
  refs: z.array(z.string()).nullable(),
});
export type AssetGenerationInput = z.infer<typeof AssetGenerationInput>;
