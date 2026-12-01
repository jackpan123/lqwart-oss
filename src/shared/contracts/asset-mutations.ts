/**
 * 资产库写面契约 —— 一条判别式批量端点 + 标签/文件夹的名字面。
 *
 * 端点:POST /api/assets/batch → itemEnvelope(AssetBatchResult)。
 * 读面(查询串)的契约在 contracts/asset-library.ts,两边**布尔不能共用一份
 * schema**:那边收的是 URL 里的 `'true'`/`'false'` 字符串(`QueryBool`),这边
 * 收的是 JSON body 里的真布尔(`z.boolean()`)。把 `QueryBool` 搬过来会让
 * `{value:true}` 直接校验失败;把 `z.boolean()` 搬过去会让 `?favorite=false`
 * 被当成「只看收藏」——正好是用户意图的反面。两处各用各的,别合并。
 *
 * ## 一条端点承载八个 UI 动作
 *
 * | 卡片 ⋮ / 批量条上的动作     | wire                                     |
 * |---|---|
 * | ☆ 收藏 / 取消收藏           | `favorite` + `value: true｜false`        |
 * | 🗑 Delete / 撤销删除        | `hide` + `value: true｜false`            |
 * | 🏷 Add Label / 去掉标签     | `label` + `labelId` + `value: true｜false` |
 * | 📁 Move to Folder / 移出    | `folder` + `folderId: string｜null`      |
 *
 * UI 文案是 `Delete`,wire 名是 `hide`,因为它真实做的是**按用户软隐藏**
 * (`media_asset_hidden` 加一行),既不 DELETE 也不改 `media_asset.state` ——
 * 理由见 schema.postgres.ts 上 `mediaAssetHidden` 的表头注三条。
 *
 * 为什么不是六个端点:`src/middleware.ts:85` 的 matcher 把整个 `/api` 排除在
 * 中间件之外,每个 handler 必须自己鉴权 —— 于是每多一个 handler 就多一处能
 * 忘写属主校验的地方。收敛成一条之后越权检查物理上只有一份,单卡操作就是
 * 「数组长度 1」走同一条码,结构性排除「单个有校验、批量忘了」这一经典洞;
 * 18 项批删也从 18 次 Hyperdrive 往返压成 1 次。
 *
 * ## 四个动作收的都是「绝对目标态」,不是 toggle
 *
 * `value: boolean` / `folderId: string | null` —— 重放 N 次 ≡ 1 次。toggle
 * 语义只要遇到一次网络重试就把状态翻回去,而重试恰恰是最常见的重放来源。
 * 也因此**不需要** Idempotency-Key、不建去重表:`POST /api/jobs` 需要那一套
 * 是因为它花钱且创建内核行,而这四个动作只写 `(user_id, asset_id)` 侧表。
 *
 * 幂等的另一半在服务端:写入语句一律 `ON CONFLICT DO NOTHING` / `DELETE`,
 * 它们的 rowCount **不承担任何鉴权语义**(dm-M1)——鉴权在写之前由
 * `resolveVisibleAssetIds()` 一次性判完。所以第二次收藏同一条资产照样回
 * 200 且 id 在 `applied` 里,不会退化成 404。见 models/asset-user-state.ts。
 *
 * 收藏/隐藏/打标/归档全部允许,不需要任何 if 特判:BFF 对资产的一切写操作
 * 写的都是 `(user_id, asset_id)` 侧表,`media_asset` / `media_asset_meta` 在
 * BFF 侧只读。那 19 行是全体用户共享的同一份行,「删除」对它们物理上也只能
 * 是按用户软隐藏 —— 于是「镜像资产能不能被删」这个问题结构性不存在(§2.8)。
 *
 * ## 调用方须知(路由侧,不在本文件实现)
 *
 * - `await request.json()` 会对坏 JSON / 空 body 抛异常,必须 try/catch 并回
 *   `validation`(400),不能让它冒到外层 catch 变成 500。
 * - `applied` 为空(一个 id 都不可见)时回 `not_found`(404),且**越权 404 与
 * - batch 默认不限流(`ASSETS_BATCH_MIN_INTERVAL_MS` 默认 0,api-M5):
 *   `rate-limit.ts` 的 key 含 pathname 但不含 body,四个动作会共用一个窗。
 */
import { z } from 'zod';

import {
  AssetLibraryItem,
  ResolutionLabel,
} from '@/shared/contracts/asset-library';

/**
 * 服务端硬上限:一次批量最多 200 个 id,超了回 `validation`(400)。
 *
 * 与 ASSET_BATCH_CLIENT_CHUNK **故意不相等**:服务端这个是防御(再往上单条
 * SQL 的 IN 列表会顶到语句体积,而这个端点没有分页语义可退),客户端那个是
 * 纪律。防御松一档,客户端才不会「刚好踩线」变成 400。
 */
export const ASSET_BATCH_MAX_IDS = 200;

/** 客户端分片粒度(api-M7):按 100 切片 + 单条串行队列,合并结果后只弹一个 toast。 */
export const ASSET_BATCH_CLIENT_CHUNK = 100;

/**
 * 一次批量的 id 数组。
 *
 * `min(1)`:空数组不是「什么都不做」,是调用方拼错了 —— 回 400 比回一个
 * `applied: []` 好,后者会被前端当成「一个都没成功」而弹错误 toast。
 * 元素 `min(1)` 挡空串:空串 id 在 SQL 里是一次必然的空命中,让它进到
 * `skipped` 只会给用户一条无从解释的失败项。
 * **去重在服务端做**(见 models/asset-user-state.ts),这里不管重复。
 */
const AssetIds = z.array(z.string().min(1)).min(1).max(ASSET_BATCH_MAX_IDS);

export const AssetBatchRequest = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('favorite'),
    assetIds: AssetIds,
    value: z.boolean(),
  }),
  /**
   * UI 文案是 `Delete`;wire 名是 `hide`,因为它真实做的是按用户软隐藏。
   * `value:false` = 撤销删除(撤销时服务端必须带 `includeHidden` 才看得见
   * 已隐藏的行,见 models/asset-user-state.ts 的 setAssetsHidden)。
   */
  z.object({
    action: z.literal('hide'),
    assetIds: AssetIds,
    value: z.boolean(),
  }),
  /** `value:true` = 打标,`false` = 去标。labelId 是否属于本人由写面校验,不属于回 404。 */
  z.object({
    action: z.literal('label'),
    assetIds: AssetIds,
    labelId: z.string().min(1),
    value: z.boolean(),
  }),
  /**
   * 归档是**单属**:一个资产对同一用户只能在一个文件夹里,所以这里没有
   * `value` 而是直接给目标 —— `folderId: null` = 移出文件夹(回 Unsorted)。
   * `.nullable()` 不等于 `.optional()`:key 必须出现,漏写 folderId 是 400,
   * 不会被静默当成「移出」。
   */
  z.object({
    action: z.literal('folder'),
    assetIds: AssetIds,
    folderId: z.string().min(1).nullable(),
  }),
]);
export type AssetBatchRequest = z.infer<typeof AssetBatchRequest>;

/** wire 动作词表(`switch (body.action)` 的穷尽依据)。 */
export type AssetBatchAction = AssetBatchRequest['action'];

/**
 * 动作词表的运行时形态 —— **从判别联合派生,不手写第二份**。
 *
 * 手写一份的失败形态是:往联合里加了第五个动作,这张表忘了跟,于是
 * `AssetBatchResult` 校验不过而请求本身是合法的,报错点离病灶十万八千里。
 */
export const ASSET_BATCH_ACTIONS = AssetBatchRequest.options.map(
  (option) => option.shape.action.value
);

/**
 * 被跳过的 id。
 *
 * 一旦分出 `forbidden` / `not_mine` 之类的第二个原因,这个数组就成了一个
 * 「这个 id 存在但不是你的」的存在性探针。
 */
export const AssetBatchSkip = z.object({
  id: z.string(),
  reason: z.literal('not_found'),
});
export type AssetBatchSkip = z.infer<typeof AssetBatchSkip>;

/**
 * 批量结果。
 *
 * `applied` 保持**入参顺序并已去重**,前端据此对齐自己的乐观补丁;
 * `applied` + `skipped` 覆盖去重后的全部入参 id,不多不少。
 * 注意 `applied` 表示的是「这条 id 已处于目标态」,不是「本次真的改了一行」
 * —— 幂等重放时一行都没改,它照样在 `applied` 里(dm-M1)。
 */
export const AssetBatchResult = z.object({
  action: z.enum(ASSET_BATCH_ACTIONS),
  applied: z.array(z.string()),
  skipped: z.array(AssetBatchSkip),
});
export type AssetBatchResult = z.infer<typeof AssetBatchResult>;

/**
 * 客户端分片(api-M7)。保序、不产空片,`ids` 为空时返回空数组(调用方据此
 * 直接跳过整次请求,而不是发一条注定 400 的空 batch)。
 */
export function chunkAssetIds(
  assetIds: string[],
  size: number = ASSET_BATCH_CLIENT_CHUNK
): string[][] {
  // 0 或负数会让下面的循环永不前进 —— 与其信调用方,不如钳一下。
  const step = Math.max(1, Math.floor(size));
  const chunks: string[][] = [];
  for (let i = 0; i < assetIds.length; i += step) {
    chunks.push(assetIds.slice(i, i + step));
  }
  return chunks;
}

// ———————————————— 标签 / 文件夹的名字面(端点 6-9 共用) ————————————————

/**
 * 落库侧另有 `ck_asset_label_name` / `ck_asset_folder_name` 两条 CHECK
 * (`length(trim(name)) BETWEEN 1 AND 100`)。两处的计数单位其实不同:
 * JS 的 `.length` 数 UTF-16 码元,PG/SQLite 的 `length()` 数字符,于是
 * 50 个 emoji 在 zod 侧是 100、在库里是 50 —— **zod 恒为更严的那一侧**,
 * 所以 CHECK 永远不会先于 zod 触发,用户拿到的是 400 而不是 500。
 */
export const ASSET_TAXON_NAME_MAX = 100;

/**
 * 每用户 200 个标签 / 200 个文件夹,超出回 `conflict`(409)。
 *
 * 这条上限**不落库**:计数约束要触发器,两方言各写一份必然漂移(而 e2e
 * 恰好一条 pg 车道一条 sqlite 车道)。由写面在应用层查一次 count 拦下。
 */
export const ASSET_TAXON_MAX_PER_USER = 200;

/**
 * 名称输入。`.trim()` 在 `.min(1)` 之前:校验与落库的都是修剪后的值,
 * —— 否则两者会同时存在,列表里看起来是两个一模一样的标签。
 */
export const TaxonName = z.string().trim().min(1).max(ASSET_TAXON_NAME_MAX);

/** POST / PATCH 的 body:`{ name }`。 */
export const TaxonMutation = z.object({ name: TaxonName });
export type TaxonMutation = z.infer<typeof TaxonMutation>;

/**
 * 端点路径本身已经区分了族,再往 body 里塞一个 `kind` 只会多一处能写错的地方。
 *
 * `createdAt` 是 epoch ms,与 `AssetLibraryItem.createdAt` 同口径:
 * 列表序由服务端定(`idx_asset_label_user` 就是 `(user_id, created_at)`),
 * 客户端拿它做稳定 key 与本地重排,不必再解析 ISO 串。
 */
export const Taxon = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number().int(),
});
export type Taxon = z.infer<typeof Taxon>;

/**
 * 列表端点(GET /api/assets/{labels,folders})的条目形态:Taxon + 该集合里
 * **对当前用户可见且未软隐藏**的资产数。口径与网格/facets 一致(经
 * `visibleAssetWhere`),否则会出现「卡上写 5 items、点进去只有 3 张」。
 * create/rename/delete 的返回体仍是 `Taxon` —— 写操作不改归属,计数由
 * 客户端沿用列表里的旧值。
 */
export const TaxonWithCount = Taxon.extend({
  count: z.number().int().nonnegative(),
});
export type TaxonWithCount = z.infer<typeof TaxonWithCount>;

/** DELETE 的成功返回:只回 id,调用方据此从本地列表里摘掉。 */
export const TaxonDeleted = z.object({ id: z.string() });
export type TaxonDeleted = z.infer<typeof TaxonDeleted>;

/**
 * 判重键 —— `name.trim().toLowerCase()`,落 `asset_label.name_key` /
 * `asset_folder.name_key`,由 `uq_asset_*_user_name` 唯一索引兜底。
 *
 * 为什么归一化提到 TS 里做,而不是对 `lower(name)` 建表达式唯一索引:
 * PG 的 `lower()` 吃 locale、SQLite 的 `lower()` 只认 ASCII,同一个「Ä」两
 * 方言判重结果会分叉,而 e2e 恰好一条 pg 车道一条 sqlite 车道。在 TS 里
 * 归一化,两边落库的就是同一个字节串。
 *
 * 用 `toLowerCase()` 而**不是** `toLocaleLowerCase()`:后者吃运行环境的
 * locale(土耳其语的 `I` → `ı`),同一个名字在开发机和 Worker 上会算出两个 key。
 */
export function taxonNameKey(name: string): string {
  return name.trim().toLowerCase();
}

// ———————————————— 详情弹层(端点 3:GET /api/assets/[id]) ————————————————

/*
 * 为什么一个**读面**契约住在名叫 mutations 的文件里:读面契约的正宗归宿是
 * contracts/asset-library.ts,但那个文件属于上一张工单且已交付冻结,而本轮
 * 工单(方案 §6 T6)的文件清单里只有本文件一个 contracts 条目 —— 详情端点、
 * models/asset-detail.ts、前端弹层三方都得从某处 import 同一份形状,再开第二个
 * 契约文件只会让「资产库的 wire 形状」散成三处。asset-library.ts:35 那句
 * 「SETTINGS 区块的处置见 contracts/asset-mutations.ts」正是指这一节。
 */

/**
 * 详情里的一张参考图。
 *
 * 判别的是**点不点得开**:`asset` 是库里真有其行的资产(可以点进它自己的详情、
 * 可以下载),`upload` 是一次性上传件 —— 它从没变成 media_asset 行,只有一个
 * 绝对 URL,所以既没有 assetId 也没有缩略图。
 *
 * 解析规则(服务端 models/asset-detail.ts,三个零依赖纯函数):按 URL 前缀分流,
 * 媒体域的剥出 r2_key 一次批量反查、命中即 `asset`,未命中与上传域一律 `upload`,
 * **其它任何 host 整条丢弃**(input_refs 是历史数据,里面可能留着任何东西)。
 */
export const AssetReference = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('asset'),
    assetId: z.string(),
    url: z.string().url(),
    thumbUrl: z.string().url().nullable(),
  }),
  z.object({ kind: z.literal('upload'), url: z.string().url() }),
]);
export type AssetReference = z.infer<typeof AssetReference>;

/**
 * 详情弹层 SETTINGS 区块 —— **诚实降级**(dm-M4 / api-m10,方案 §2.6)。
 *
 * 只出五行,砍掉的两行不是漏做:
 *
 * | chip | 本轮 | 理由 |
 * |---|---|---|
 * | 分辨率(视频 p 制) | ❌ 不渲染 | `ResolutionLabel` 是按面积的**图片**档位,640×360 会被标成 `1K` |
 * | Audio On | ❌ 不渲染 | `media_asset` 没有任何音轨信息,凭空造一行就是撒谎 |
 *
 * 宁可少一行也不显示一个编出来的值:用户拿这块面板复现自己的生成参数,
 * 一个错的比一个缺的伤害大得多。
 */
export const AssetSettings = z.object({
  modelSlug: z.string().nullable(),
  toolSlug: z.string().nullable(),
  /**
   * 只由**实产** width/height 化简(贴合十档比例,2% 容差;化简在服务端
   * models/asset-detail.ts 做)。任一为 null → null。
   *
   * **绝不用 job.input.aspectRatio**:`fal/images.ts:52-62` 的提交体压根不带
   * 它 —— 存「用户请求值」而不是「产物事实」,等于把一个从未生效过的参数
   * 当成事实展示。
   */
  aspectRatio: z.string().nullable(),
  /** 图片形态的 K 档;**视频形态恒为 null**(理由见本 schema 头注的表)。 */
  resolutionLabel: ResolutionLabel.nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  createdAt: z.number().int(),
});
export type AssetSettings = z.infer<typeof AssetSettings>;

/**
 * `GET /api/assets/[id]` 的成功体。
 *
 * `‹ ›` 翻页都不等这个端点:先用手上的列表项整屏渲染,媒体区永不出现 spinner,
 * detail 回来之后只补 REFERENCES。端点仍必须存在 —— 深链/刷新进来时列表项
 * 不在手上。
 */
export const AssetDetail = z.object({
  item: AssetLibraryItem,
  settings: AssetSettings,
  /**
   * `null` = 无从得知(`input_refs` 是 NULL,老数据);`[]` = 已知这次生成没用
   * 参考图。UI 上两者都是整块隐藏,但语义不同,**不许在读面上合并成一个分支**
   * —— 一旦合并,将来想给前者补一句「这条产物早于参考图留档」就再也分不出来了。
   */
  references: z.array(AssetReference).nullable(),
});
export type AssetDetail = z.infer<typeof AssetDetail>;
