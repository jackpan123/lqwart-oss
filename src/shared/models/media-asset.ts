/**
 * 资产库读面(工作台右面板 + `/media` 全宽页 + Image History 弹层共用)。
 *
 * 在 Next 侧直读内核表,不经 platform-api —— 与 models/credit.ts 的钱包读面
 * 同构。上游 /rpc/assets.signed 存在的唯一理由是 R2 签名,而这批对象走公开域
 * 直链(与 image-suite/asset-url.ts 同一条拼接规则),那一跳没有承载;加上去
 * 反而会造出第二个授权点 —— platform-api 的注释明写属主判定归 BFF。
 *
 * organization 属主上(owner_id 无外键),一份数据全体登录用户共见,新用户
 * 注册后零动作即可见;收藏态按用户存在 media_asset_favorite。
 *
 * ## 四条不许被「顺手优化」掉的纪律
 *
 * 1. **可见性只有 `visibleAssetWhere()` 一个判据**。读面、写面、下载、facets
 *    全部经它,不许各写一份 WHERE —— 属主判定散成 N 份就一定会有一份忘了
 *    带某个条件,而那一份就是越权。
 * 2. **`asset_label_link` / `asset_folder_item` 绝不 leftJoin 进主查询**。
 *    前者是 M:N,一条资产带 3 个标签就复制成 3 行,`limit + 1` 的 hasMore
 *    探测立刻从「数资产」变成「数标签」,翻页边界静默丢行。筛选一律走
 *    EXISTS 子查询,展示值走分页**之后**的 `asset_id IN (…)` 水合查询(fe-M7)。
 * 3. **`media_asset` / `media_asset_meta` 在本文件(读面)只读**。所有用户态
 *    (收藏/隐藏/标签/归档)都写 `(user_id, asset_id)` 侧表,于是「镜像资产
 *    能不能被删/打标」这个问题结构性不存在,不需要任何 if 特判(方案 §2.8)。
 *    唯一登记在案的 BFF 写面是 `media-asset-upload.ts`(上传件入库,0018 起,
 *    合规论证见 schema 的 mediaAsset 头注)—— 新写面必须走同样的登记流程。
 * 4. **展示筛选与授权判据是两条谓词,不许合并**。**活着的** Director story 的
 *    生成件被 `notDirectorStoryAssetWhere()` 从列表 / facets / 分类计数里排掉
 *    —— 详情弹层、下载、分享、Recreate 回填走 `getLibraryAsset` /
 *    `getAssetDownloadTarget` / `resolveVisibleAssetIds`,它们只经
 *    `visibleAssetWhere()`。这是**有意的取舍不是漏网**:把排除写进可见性判据
 *    会让已归档/收藏过的 Director 资产不可撤销(撤销归档正是走那条读回路径)。
 *    新读面该不该带这条谓词,判据只有一句:**这个面是「浏览全库」还是「按已知
 *    id 取一条」**。前者(列表、facets、分类计数、任何把资产平铺给用户挑的
 *    网格)必须带;后者(详情、下载、批量写鉴权、IP 扫描、Brand Kit)一律不带。
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  or,
  sql,
  type Column,
  type SQL,
} from 'drizzle-orm';

import { db } from '@/core/db';
import {
  assetFolderItem,
  assetLabelLink,
  directorStory,
  job,
  mediaAsset,
  mediaAssetFavorite,
  mediaAssetHidden,
  mediaAssetMeta,
  oriGeneration,
} from '@/config/db/schema';
import {
  assetUrl,
  mediaBaseConfigured,
} from '@/shared/blocks/image-suite/asset-url';
import { mediaTransformUrl } from '@/shared/lib/media-transform';
import { worldIdOfJobInput } from '@/shared/lib/world-shot-input';
import {
  ASSET_PAGE_SIZE_DEFAULT,
  type AssetKind,
  type AssetLibraryFilter,
  type AssetLibraryItem,
  type AssetLibraryScope,
  type ResolutionLabel,
} from '@/shared/contracts/asset-library';
import type { Cursor } from '@/shared/contracts/http-envelope';

/** 与 scripts/library-assets/seed-rows.ts 的常量同值,改一处要改两处。 */
export const LIBRARY_OWNER_ID = 'org_library_mirror';

/** content_type 前缀 → 形态;meta.kind 只在推不出来时覆盖(目前只有 3d)。 */
function kindOf(contentType: string, override: string | null): AssetKind {
  if (override === '3d') return '3d';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  return 'image';
}

/**
 * 卡片左下角的分辨率角标,按**总像素面积**分档(档心 1K≈1MP、2K≈4MP、
 * 3K≈9MP、4K≈16MP,界取相邻档几何中点)。此前按长边分档,与生成方言的
 * 面积语义打架:2K 16:9 出 2720×1536(≈4.2MP,货真价实的 2K)会因长边
 * ≥2560 被错标 3K。
 */
export function resolutionLabelOf(
  width: number | null,
  height: number | null
): ResolutionLabel | null {
  if (!width || !height) return null;
  const megapixels = (width * height) / 1e6;
  if (megapixels >= 12.5) return '4K';
  if (megapixels >= 6.5) return '3K';
  if (megapixels >= 2) return '2K';
  return '1K';
}

/** 'YYYY-MM'(UTC)。分组键必须在服务端定,理由见 contracts/asset-library。 */
export function groupKeyOf(createdAt: Date): string {
  return createdAt.toISOString().slice(0, 7);
}

/** content_type 前缀匹配。'3d' 没有独立 MIME,它落在 image/webp 上。 */
function kindPredicate(kind: AssetKind) {
  if (kind === '3d') return eq(mediaAssetMeta.kind, '3d');
  if (kind === 'video') return sql`${mediaAsset.contentType} LIKE 'video/%'`;
  if (kind === 'audio') return sql`${mediaAsset.contentType} LIKE 'audio/%'`;
  // Images 这一档要排掉 3D —— 它的对象也是一张 webp,不排会混进图片筛选。
  return and(
    sql`${mediaAsset.contentType} LIKE 'image/%'`,
    or(sql`${mediaAssetMeta.kind} IS NULL`, sql`${mediaAssetMeta.kind} <> '3d'`)
  );
}

/**
 * LIKE 通配符转义。**顺序不能换**:先补反斜杠自身,再补 `%` / `_`,否则第二步
 * 补进去的反斜杠会被第一步再转义一次。
 *
 * 不转义的后果是用户输一个 `%` 就匹配全库(搜索框里这是极常见的输入),
 * 输 `a_b` 会连 `axb` 一起命中。
 */
export function escapeLikePattern(keyword: string): string {
  return keyword
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

/**
 * `ESCAPE '\'` 子句是硬要求(api-M6):**SQLite 的 LIKE 没有默认转义字符**,
 * 省掉子句时上面转义出来的 `\%` 在 PG 里是「一个字面百分号」,在 SQLite 里
 * 是「一个反斜杠 + 任意串」—— 两条 e2e 车道恰好一 pg 一 sqlite,结果集会分叉。
 *
 * 只搜 prompt + title(tool/model 有自己的 Filters 维度),不引入相关度排序:
 * 排序键恒为 (created_at DESC, id DESC),keyset 游标才不会被搜索打乱。
 * 升级阈值(单用户 > 5 万行 或 p95 > 300ms)与 pg_trgm 的取舍见迁移头注;
 * 选 LIKE 的关键理由是**升级只改快慢、不改结果**。
 */
function keywordPredicate(keyword: string): SQL {
  const pattern = escapeLikePattern(keyword);
  return sql`lower(coalesce(${mediaAssetMeta.prompt}, '') || ' ' || coalesce(${mediaAssetMeta.title}, '')) LIKE '%' || lower(${pattern}) || '%' ESCAPE '\\'`;
}

/** UTC 日界。Date Range 与 groupKey 必须同一套时区口径,否则组头和筛选对不上。 */
function utcDayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/**
 * 唯一可见性判据 —— 任何新读面/写面都必须经由它。
 *
 * `owner_id ∈ {userId, LIBRARY_OWNER_ID}` AND `state='STORED'` AND
 * 「该用户没把它软隐藏」。软隐藏用 NOT EXISTS 而不是 leftJoin + IS NULL:
 * 前者语义只有「有没有」,不会因为侧表将来加行而复制主行。
 *
 * `includeHidden: true` 的唯一消费者是「撤销删除」(batch 的
 * `{action:'hide', value:false}`)—— 要撤销一条已隐藏的资产,当然得先看得见它。
 */
/**
 * 可见性选项:`ownerId` = 当前归属主体(团队工作区第二期):Personal 时就是
 * userId(缺省),工作区时是 organization.id —— 六个 suite 面 / Director 导入 /
 * `/api/assets/*` 全走这一个判据,切工作区就只见工作区的。收藏 / 隐藏 / 标签 /
 * 文件夹仍按 userId(共享资产上的个人标注)。
 */
export type AssetVisibilityOpts = {
  includeHidden?: boolean;
  ownerId?: string;
};

export function visibleAssetWhere(
  userId: string,
  opts?: AssetVisibilityOpts
): SQL {
  // and() 的返回类型是 SQL | undefined(全部入参都 undefined 时为 undefined),
  // 这里前两条恒定存在,故断言成 SQL。
  return and(
    inArray(mediaAsset.ownerId, [opts?.ownerId ?? userId, LIBRARY_OWNER_ID]),
    // 只出可见资产:审核下架/已删的行不进读面。
    eq(mediaAsset.state, 'STORED'),
    opts?.includeHidden
      ? undefined
      : sql`NOT EXISTS (SELECT 1 FROM ${mediaAssetHidden} WHERE ${mediaAssetHidden.userId} = ${userId} AND ${mediaAssetHidden.assetId} = ${mediaAsset.id})`
  ) as SQL;
}

/**
 * 「不是**活着的** Director story 内生成的资产」—— 资产库**读面**在
 * `visibleAssetWhere()` 之外**并列**加的一条筛选(2026-09-07)。
 *
 *   - 库端点 `GET /suite/api/resources?projectId=…` 默认只回
 *     `outputLevel:'primary'` —— 51 条,全是 primary;同一端点显式带
 *     `outputLevel=intermediate` 回 24 条,全是 intermediate。
 *   - 6 个 Director story 的 `GET /suite/api/stories/{id}/resources` 共 20 条,
 *     **全部**是 `outputLevel:'intermediate'` + `storySource:'generated'`,与库
 *     里那 51 条按 id 与 url 双向比对**零交集** —— 连 story 的 final_video 都
 *     不在库里。
 *     Current chat / Create New Folder,**没有 Director 档**;Director 右栏那个
 *     SOURCE 筛选(All / Generated / Uploaded)是 story 池自己的维度。
 *
 * 自己发明的形态),而是把 Director 生成件从**每一档**里一律排掉:
 * `AssetLibraryScope` 全集(all / upload / unsorted / chat / folder)同一口径,
 * kind / favorite / labelId 那些叠加维度也一样带着它。正因为要全档一致,它才没
 * 被塞进 `scopePredicate()` —— 那个函数是分档的,写进去必然漏档。
 * (upload 档是唯一一档「谓词生效但一条都不该排」的:上传件 job_id 恒 NULL,
 * 走的是下面 NOT EXISTS 的放行侧,不要因为它看起来多余就把这条摘掉。)
 *
 * 的 jobId 能被 Director story 资源库认领(只统计了每个 project 的
 * latestStory,真实数字更大)。
 *
 * ## 为什么**不**写进 `visibleAssetWhere()`
 *
 * `visibleAssetWhere()` 是**授权判据**,不是展示筛选:详情弹层、下载、批量写
 * 的鉴权(`resolveVisibleAssetIds`)、IP 扫描、Brand Kit 全部经它。把排除条件
 * 写进去,这些面会对 Director 资产整批 404,而且**已经归档/收藏过的 Director
 * 资产会变成不可撤销的孤儿** —— 撤销归档走的正是 `includeHidden` 那条读回
 * 路径,读不回来就永远撤不回来。展示与授权必须是两条谓词,别顺手合并。
 *
 * ## 为什么是 NOT EXISTS,不是 innerJoin(job)
 *
 * NULL**,`innerJoin(job)` 会把它们整批静默抹掉 —— 不报错,就是少几百条。
 * NOT EXISTS 在 job_id 为 NULL 时子查询无行 → 谓词为真 → 资产保留,语义只有
 * 「有没有」。
 *
 * 另一条同等重要的:这一条**必须 100% 落在 SQL 的 WHERE 里**,不许「SQL 粗筛
 * + JS 后过滤」。列表靠 `limit + 1` 探 hasMore,JS 后过滤会让每页少几条、
 * hasMore 时真时假(下一页按钮忽有忽无)。本文件末尾 `listWorldShotAssets`
 * 那个代价。
 *
 * ## 为什么还要 join `director_story`:只排**活着的** story 的产物
 *
 * 光看「job 上打没打标」不够 —— 那样一来,用户在 Director 里点一次「删除
 * 项目」,这个项目生成过的每一张图 / 每一段视频就从全站**每一个浏览面**永久
 * 消失,只剩当初存下的直链还打得开。这正是上一节说要避免的那件事,只是从
 * 授权面挪到了展示面。链路:
 *   - `softDeleteDirectorProject()`(models/director.ts)给 project 与其下
 *     **全部 story** 一起置 `deleted_at`;
 *   - `getDirectorStory` / `getDirectorBoard` 恒带 `isNull(deletedAt)`,于是
 *     `/api/director/stories/{id}/resources` 之后回 validation(story not
 *     found),故事面板再也进不去;
 *   - 而资产库这三面照排不误,且**没有任何一个列表面**能放宽它 ——
 *     `includeHidden` 那种撤销入口只长在按 id 的三条路径上(`getLibraryAsset` /
 *     `resolveVisibleAssetIds` / `getAssetDownloadTarget`),列表上没有。
 * 隔离的语义是「这些产物归 story 池管」,不是「谁都别管」:story 没了,产物
 * 就该落回资产库 —— 那也正是这批改动之前它们待的地方,所以这条 join 不是
 * 新形态,是不制造回归。
 *
 * 代价是每行多一次 `director_story` 主键查(NOT EXISTS 里先按主键把 job 定位
 * 出来,命中了才会去查 story),换掉一条不可撤销的数据黑洞,值。方向也记一笔:
 * job 没打标 ⇒ substring 回 NULL ⇒ `id = NULL` 恒为 NULL ⇒ 子查询无行 ⇒ 资产
 * 保留,与上一节的 NULL 语义一致;打了标但 story 行压根不存在(将来真删)也走
 * 同一侧 —— **落回资产库永远是安全的那一侧**,排掉才是不可逆的。
 *
 * `substring(input from '"directorStoryId":"([^"]{1,100})"')` 这串必须与下面
 *   - `models/director-resources.ts` 的 `loadTaggedJobs()`(等值谓词);
 *   - 迁移 `0076_director_story_resources.sql` 的 `idx_job_director_story`
 *     (索引键与 `WHERE … IS NOT NULL` 那条部分条件里各出现一次,是两行);
 *   - `models/active-jobs.ts` 的 `NOT_DIRECTOR_JOB`(在途侧,取它的补集)。
 * 规划器按**表达式文本**匹配表达式索引,改一个字这条索引就白建 —— 0076 的
 * 头注写的就是这句。改任意一处,四处一起改。
 *
 * ## 同一个打标位还有两处,形态不同,**不在**上面那四处里
 *
 * grep `directorStoryId` 会捞到六处,别把多出来的两处当成漏改的 SQL —— 它们
 *   - `models/director-board.ts` 的 `reconcileDirectorGenerations()`:
 *     `job.input LIKE '%"directorStoryId":"<id>"%'` **粗筛** + JS 精筛。前置
 *     通配注定全扫,0076 那条建在 substring 表达式上的索引它**吃不到**;它靠
 *     `owner_id` + 7 天 `created_at` 窗收窄,是有意的两段式(world-shots 同款),
 *     不是忘了跟着换。想「顺手统一成 substring 等值」之前先看那边的注:粗筛
 *     只允许放宽不允许漏(storyId 里的 `_` 是 LIKE 通配),精筛在 JS 里。
 *   - `models/director-anchors.ts` 的 `adoptableAnchorJobs()`:
 *     `row.input.includes('"directorStoryId":"<id>"')` —— **JS 侧**预筛,不进
 *     SQL(理由见该函数注:input 是 TEXT 列,名字里可能含引号,LIKE 救不了)。
 * 一句话:**改这串正则,同步的是那四处 SQL;这两处只在打标位本身(键名
 * `directorStoryId`、或它挂在 `toolParams` 下的位置)变动时才要跟着改。**
 *
 * ## 已知缺口(本批不做,不是忘了)
 *
 * Director 内的**上传件**抓不到:它走 `/api/assets/upload`,`job_id` 恒 NULL,
 * 没有任何 job.input 可供打标。补它需要新建归属表 + 改上传端点,而且上传件按
 * `(userId, md5)` 去重,导致「归属」不是纯函数 —— 同一个文件先全局传、后在
 * Director 里传,会把它从全局库里抹掉。生产库当前 upload 档 0 条,先留缺口。
 */
export function notDirectorStoryAssetWhere(): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${job}
    JOIN ${directorStory}
      ON ${directorStory.id} = substring(${job.input} from '"directorStoryId":"([^"]{1,100})"')
     AND ${directorStory.deletedAt} IS NULL
    WHERE ${job.id} = ${mediaAsset.jobId}
  )`;
}

/**
 * 集合视图谓词。
 *
 * `all` = 生成物全集(**排除上传件**);`unsorted` = 生成物里不在任何文件夹的;
 * `upload` = 只看上传件;`folder` = 在指定文件夹里(**不排上传件** —— 用户把
 * 上传件归进文件夹之后必须在文件夹里看得见)。
 *
 * all/unsorted 排除上传件的理由:「All Creations」语义是生成物,且
 * ImageHistoryDialog 走默认 scope=all,上传件漏进去会与它自己的 Uploads 页签
 * 重复。谓词用 IS DISTINCT FROM:meta 是 leftJoin,kernel 老行可能没有 meta
 * 行(source 为 NULL),NULL 必须算「非上传」,`!=` 会把它们整批漏掉。
 *
 * 注意 folder 那条**不校验文件夹属主** —— 不需要:`asset_folder_item` 的行
 * 本身带 user_id,别人的 folderId 在这个用户的行里根本不存在,结果自然为空。
 *
 * `chat` = 「Current chat」:只看某条 Ori 会话产出的作业落下来的资产。归属
 * 靠 `ori_generation`(session_id → job_id)反查 `media_asset.job_id`,与
 * 0066 迁移头注写好的路径一致 —— 不给 media_asset_meta 加列、不动 executor
 * (meta 的写入方在 Cloud Run,动它要多跑一条部署面)。`user_id` 放进子查询
 * 与 folder 同一套属主收口:别人的 sessionId 在我的归属行里根本不存在,查
 * 不到东西也不报错,不泄露「这个会话存在但不是你的」。上传件没有 job_id,
 * 天然不进这一档,不用再排一次。
 */
function scopePredicate(
  userId: string,
  scope: AssetLibraryScope,
  folderId: string | undefined,
  sessionId: string | undefined
): SQL | undefined {
  const notUpload = sql`${mediaAssetMeta.source} IS DISTINCT FROM 'upload'`;
  if (scope === 'all') return notUpload;
  if (scope === 'upload') return eq(mediaAssetMeta.source, 'upload');
  if (scope === 'unsorted') {
    return and(
      notUpload,
      sql`NOT EXISTS (SELECT 1 FROM ${assetFolderItem} WHERE ${assetFolderItem.userId} = ${userId} AND ${assetFolderItem.assetId} = ${mediaAsset.id})`
    ) as SQL;
  }
  if (scope === 'chat') {
    if (!sessionId) {
      // 与下面 folder 缺 folderId 同一做法:契约 refine 已把 scope=chat 与
      // sessionId 绑成一对,走到这里是有调用方绕开了契约;抛(→ 500,日志里
      // 看得见)而不是退化成全库/空集。
      throw new Error('listLibraryAssets: scope=chat requires sessionId');
    }
    return sql`EXISTS (SELECT 1 FROM ${oriGeneration} WHERE ${oriGeneration.userId} = ${userId} AND ${oriGeneration.sessionId} = ${sessionId} AND ${oriGeneration.jobId} = ${mediaAsset.jobId})`;
  }
  if (!folderId) {
    /*
     * 契约的 refine 已经保证 scope=folder 与 folderId 成对(不成对回 400),
     * 走到这里说明有调用方绕开了契约。宁可抛(→ 500,日志里看得见)也不要
     * 退化成「全库」或「空集」:前者是越权级的错,后者会让用户以为文件夹空了。
     */
    throw new Error('listLibraryAssets: scope=folder requires folderId');
  }
  return sql`EXISTS (SELECT 1 FROM ${assetFolderItem} WHERE ${assetFolderItem.userId} = ${userId} AND ${assetFolderItem.assetId} = ${mediaAsset.id} AND ${assetFolderItem.folderId} = ${folderId})`;
}

/** 按标签筛:走 (label_id, asset_id) 覆盖索引的 EXISTS,不 join(见文件头注 2)。 */
function labelPredicate(userId: string, labelId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${assetLabelLink} WHERE ${assetLabelLink.userId} = ${userId} AND ${assetLabelLink.assetId} = ${mediaAsset.id} AND ${assetLabelLink.labelId} = ${labelId})`;
}

/** keyset 游标:(created_at, id) 复合,同毫秒并列时单列游标会丢行/重行。 */
function cursorPredicate(cursor: Cursor): SQL {
  return or(
    lt(mediaAsset.createdAt, new Date(cursor.createdAt)),
    and(
      eq(mediaAsset.createdAt, new Date(cursor.createdAt)),
      lt(mediaAsset.id, cursor.id)
    )
  ) as SQL;
}

/**
 * 除分页外的每一维筛选 → 一条谓词。
 *
 * 写成 `Record<全部筛选 key, …>` 而不是一串 `if`,是 fe-M8 的机器兜底:
 * 契约里加一个查询参数,这张表少一条就是**编译错误**;而 `if` 写法漏一条
 * 只是那一维静默失效 —— 前端筛了,后端当没看见,返回一整页不相干的资产。
 */
function filterPredicates(
  userId: string,
  filter: Omit<AssetLibraryFilter, 'limit'>
): Record<Exclude<keyof AssetLibraryFilter, 'limit'>, SQL | undefined> {
  return {
    kind: filter.kind ? (kindPredicate(filter.kind) as SQL) : undefined,
    /*
     * 没有那个档位,凭空造一个只会让 URL 里带 favorite=false 的深链回来时
     * 显示一个空库。真正被这个字段钉住的是 api-m9:它必须先被解析成布尔
     * false,而不是被 z.coerce.boolean() 变成 true。
     */
    favorite:
      filter.favorite === true
        ? isNotNull(mediaAssetFavorite.assetId)
        : undefined,
    scope: scopePredicate(
      userId,
      filter.scope,
      filter.folderId,
      filter.sessionId
    ),
    // folderId 由 scope 那条一并消费(两者被契约绑成一对),这里必须留一个
    // 显式 undefined —— 删掉它这张表就不完整了,Record 的编译期兜底也就废了。
    folderId: undefined,
    // sessionId 同 folderId:被 scope=chat 那条消费,这里只留占位。
    sessionId: undefined,
    labelId: filter.labelId
      ? labelPredicate(userId, filter.labelId)
      : undefined,
    tool: filter.tool ? eq(mediaAssetMeta.toolSlug, filter.tool) : undefined,
    model: filter.model
      ? eq(mediaAssetMeta.modelSlug, filter.model)
      : undefined,
    /*
     * 两端都走 drizzle 的 gte/lt 而不是 sql`… >= ${date}`:模板里插一个 Date
     * 会绕开列的 driver mapper,PG 侧看不出问题,SQLite 侧(created_at 是
     * integer timestamp_ms)会把 Date 原样递给 better-sqlite3 直接抛。
     */
    dateFrom: filter.dateFrom
      ? gte(mediaAsset.createdAt, utcDayStart(filter.dateFrom))
      : undefined,
    // dateTo 含当天:比的是「次日零点之前」而不是「当天零点之前」,否则用户
    // 选 8/10–8/10 会得到空集。
    dateTo: filter.dateTo
      ? lt(
          mediaAsset.createdAt,
          new Date(utcDayStart(filter.dateTo).getTime() + 86_400_000)
        )
      : undefined,
    q: filter.q ? keywordPredicate(filter.q) : undefined,
  };
}

/**
 * 主查询的取列面。列表与详情共用同一份投影,详情弹层才能在 detail 端点
 * 回来之前先用手上的列表项整屏渲染(媒体区永不出现 spinner,方案 §2.4)。
 */
const assetSelection = {
  id: mediaAsset.id,
  jobId: mediaAsset.jobId,
  r2Key: mediaAsset.r2Key,
  contentType: mediaAsset.contentType,
  width: mediaAsset.width,
  height: mediaAsset.height,
  durationMs: mediaAsset.durationMs,
  createdAt: mediaAsset.createdAt,
  source: mediaAssetMeta.source,
  thumbR2Key: mediaAssetMeta.thumbR2Key,
  metaKind: mediaAssetMeta.kind,
  title: mediaAssetMeta.title,
  prompt: mediaAssetMeta.prompt,
  modelSlug: mediaAssetMeta.modelSlug,
  toolSlug: mediaAssetMeta.toolSlug,
  favoriteAt: mediaAssetFavorite.createdAt,
};

/** db() 是 any(它要在四种方言里返回四种 builder),所以行形状在这里显式钉住。 */
interface AssetRow {
  id: string;
  jobId: string | null;
  r2Key: string;
  contentType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  createdAt: Date;
  source: string | null;
  thumbR2Key: string | null;
  metaKind: string | null;
  title: string | null;
  prompt: string | null;
  modelSlug: string | null;
  toolSlug: string | null;
  favoriteAt: Date | null;
}

/** 分页后水合出来的用户态。 */
interface AssetCollections {
  labelIds: Map<string, string[]>;
  folderIds: Map<string, string>;
}

const EMPTY_COLLECTIONS: AssetCollections = {
  labelIds: new Map(),
  folderIds: new Map(),
};

/*
 * 媒体基址没配 ⇒ 一条 URL 都拼不出来。这里必须抛而不是逐条跳过 ——
 * 跳过会让整库看起来是空的,把**配置故障伪装成「你还没有任何资产」**。
 * 2026-08-10 实测代价:cf:deploy 没内联 NEXT_PUBLIC_MEDIA_BASE_URL,
 * 生产资产库静默全空,查了一圈才定位到构建期 env。
 */
function assertMediaBaseConfigured(): void {
  if (!mediaBaseConfigured) {
    throw new Error(
      'NEXT_PUBLIC_MEDIA_BASE_URL is not configured; asset URLs cannot be built'
    );
  }
}

/** 行 → 列表项。url 拼不出来(r2Key 为空的脏数据)时返回 null,由调用方跳过。 */
function rowToItem(
  row: AssetRow,
  collections: AssetCollections
): AssetLibraryItem | null {
  const url = assetUrl(row.r2Key);
  if (!url) return null;

  const createdAt = new Date(row.createdAt);
  return {
    id: row.id,
    createdAt: createdAt.getTime(),
    groupKey: groupKeyOf(createdAt),
    kind: kindOf(row.contentType, row.metaKind),
    contentType: row.contentType,
    url,
    // 真缩略图优先(生成管线补上后自动接管),其次边缘变换,都没有则回 null
    // —— 消费方 `item.thumbUrl ?? item.url` 会落回原图,与引入前同形。
    thumbUrl: row.thumbR2Key ? assetUrl(row.thumbR2Key) : mediaTransformUrl(url),
    width: row.width,
    height: row.height,
    durationMs: row.durationMs,
    resolutionLabel: resolutionLabelOf(row.width, row.height),
    prompt: row.prompt,
    title: row.title,
    modelSlug: row.modelSlug,
    toolSlug: row.toolSlug,
    favorite: row.favoriteAt !== null,
    labelIds: collections.labelIds.get(row.id) ?? [],
    folderId: collections.folderIds.get(row.id) ?? null,
    jobId: row.jobId,
    source:
      row.source === 'library-mirror'
        ? 'library-mirror'
        : row.source === 'upload'
          ? 'upload'
          : 'kernel',
  };
}

/**
 * 标签/归档的水合 —— **分页之后**按 id 批量取,一页最多 60 个 id(fe-M7)。
 *
 * 两条查询都走各自主键的前缀 (user_id, asset_id),方言中立:
 * 不用 `array_agg`(PG 独有)也不用 `group_concat`(SQLite 独有),不用生成列。
 * 聚合放在 TS 里做,两条车道拿到的字节完全一样。
 */
async function hydrateCollections(
  userId: string,
  assetIds: string[]
): Promise<AssetCollections> {
  if (assetIds.length === 0) return EMPTY_COLLECTIONS;

  const labelQuery = db()
    .select({
      assetId: assetLabelLink.assetId,
      labelId: assetLabelLink.labelId,
    })
    .from(assetLabelLink)
    .where(
      and(
        eq(assetLabelLink.userId, userId),
        inArray(assetLabelLink.assetId, assetIds)
      )
    )
    // 打标先后就是展示顺序;并列时用 label_id 兜底,免得同一份数据两次请求
    // 给出不同的排列(前端 key 会跳)。
    .orderBy(asc(assetLabelLink.createdAt), asc(assetLabelLink.labelId));

  const folderQuery = db()
    .select({
      assetId: assetFolderItem.assetId,
      folderId: assetFolderItem.folderId,
    })
    .from(assetFolderItem)
    .where(
      and(
        eq(assetFolderItem.userId, userId),
        inArray(assetFolderItem.assetId, assetIds)
      )
    );

  const [labelRows, folderRows] = (await Promise.all([
    labelQuery,
    folderQuery,
  ])) as [
    { assetId: string; labelId: string }[],
    { assetId: string; folderId: string }[],
  ];

  const labelIds = new Map<string, string[]>();
  for (const row of labelRows) {
    const bucket = labelIds.get(row.assetId);
    if (bucket) bucket.push(row.labelId);
    else labelIds.set(row.assetId, [row.labelId]);
  }

  const folderIds = new Map<string, string>();
  // 单属由 (user_id, asset_id) 主键结构性保证,这里不会有第二行覆盖第一行。
  for (const row of folderRows) folderIds.set(row.assetId, row.folderId);

  return { labelIds, folderIds };
}

/**
 * 列表入参 = 契约的筛选面 + 属主 + 解码后的游标。
 *
 * 类型**从契约派生**而不是另抄一份(fe-M8):route 直接
 * 于是「契约加了参数但模型没消费」在 `filterPredicates` 那张 Record 上编译报错。
 *
 * `limit` / `scope` 放宽成可选并在这里给默认值:模型不该要求调用方替它决定
 * 页大小;而契约层的 `.default()` 保证了走 HTTP 进来的请求永远是有值的。
 */
export type ListLibraryAssetsParams = Omit<
  AssetLibraryFilter,
  'limit' | 'scope'
> &
  Partial<Pick<AssetLibraryFilter, 'limit' | 'scope'>> & {
    userId: string;
    /** 当前归属主体(缺省 = userId;工作区时 organization.id)。 */
    ownerId?: string;
    cursor?: Cursor;
  };

export async function listLibraryAssets({
  userId,
  ownerId,
  cursor,
  limit = ASSET_PAGE_SIZE_DEFAULT,
  scope = 'all',
  ...rest
}: ListLibraryAssetsParams): Promise<{
  items: AssetLibraryItem[];
  hasMore: boolean;
}> {
  assertMediaBaseConfigured();

  const filter: Omit<AssetLibraryFilter, 'limit'> = {
    ...rest,
    scope,
  };

  const rows = (await db()
    .select(assetSelection)
    .from(mediaAsset)
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    .leftJoin(
      mediaAssetFavorite,
      and(
        eq(mediaAssetFavorite.assetId, mediaAsset.id),
        eq(mediaAssetFavorite.userId, userId)
      )
    )
    .where(
      and(
        visibleAssetWhere(userId, { ownerId }),
        // 与可见性判据**并列**、在 scope 之外 —— `AssetLibraryScope` 的每一档
        // (all / upload / unsorted / chat / folder)都排掉 Director story 的
        // 生成件,口径唯一。
        // 塞进 scopePredicate() 就是按档写,一定会漏档;放进 filterPredicates
        // 的 Record 也不行,那张表的每一条都对应契约里的一个查询参数,而这条
        // 谓词不是用户能关掉的筛选。理由见 notDirectorStoryAssetWhere() 头注。
        notDirectorStoryAssetWhere(),
        ...Object.values(filterPredicates(userId, filter)),
        cursor ? cursorPredicate(cursor) : undefined
      )
    )
    .orderBy(desc(mediaAsset.createdAt), desc(mediaAsset.id))
    // 多取一行探测 hasMore,省一次 count。
    .limit(limit + 1)) as AssetRow[];

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const collections = await hydrateCollections(
    userId,
    page.map((row) => row.id)
  );

  const items: AssetLibraryItem[] = [];
  for (const row of page) {
    const item = rowToItem(row, collections);
    // 到这里只可能因 r2Key 为空而失败 —— 那是脏数据,单条跳过是对的。
    if (item) items.push(item);
  }

  return { items, hasMore };
}

/**
 * 单条详情用的列表项。找不到 / 不可见一律返回 null,**两者不可区分** ——
 * 调用方对它们回同一个 404,不泄露「这个 id 存在但不是你的」。
 */
export async function getLibraryAsset(
  userId: string,
  assetId: string,
  opts?: AssetVisibilityOpts
): Promise<AssetLibraryItem | null> {
  assertMediaBaseConfigured();

  const rows = (await db()
    .select(assetSelection)
    .from(mediaAsset)
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    .leftJoin(
      mediaAssetFavorite,
      and(
        eq(mediaAssetFavorite.assetId, mediaAsset.id),
        eq(mediaAssetFavorite.userId, userId)
      )
    )
    .where(and(visibleAssetWhere(userId, opts), eq(mediaAsset.id, assetId)))
    .limit(1)) as AssetRow[];

  const row = rows[0];
  if (!row) return null;

  return rowToItem(row, await hydrateCollections(userId, [row.id]));
}

/**
 * 批量鉴权判定点 —— **写面唯一的授权判据**(dm-M1)。
 *
 * 写入语句一律 `ON CONFLICT DO NOTHING` / `DO UPDATE`,它们的 rowCount 在
 * 幂等重放时天然是 0,所以**不能**用「影响行数为 0 ⇒ 404」当鉴权:那会让
 * 第二次收藏同一条资产回 404。把「你能看见哪些」先在这里查清,写入之后
 * 就不再承担任何鉴权语义。
 *
 * 返回值**保持入参顺序并去重**:它直接变成响应里的 `applied` 数组,顺序稳定
 * 前端才好和自己的乐观补丁对齐。
 */
export async function resolveVisibleAssetIds(
  userId: string,
  assetIds: string[],
  opts?: AssetVisibilityOpts
): Promise<string[]> {
  const unique = [...new Set(assetIds)].filter((id) => id.length > 0);
  if (unique.length === 0) return [];

  const rows = (await db()
    .select({ id: mediaAsset.id })
    .from(mediaAsset)
    .where(
      and(visibleAssetWhere(userId, opts), inArray(mediaAsset.id, unique))
    )) as { id: string }[];

  const found = new Set(rows.map((row) => row.id));
  return unique.filter((id) => found.has(id));
}

/**
 * 下载端点要的最小行。
 *
 * 只取拼一次同源转发所必需的东西 —— 端点收的是 asset id 而不是 URL,
 * SSRF 面为零(所以绝不接受客户端给的任意 URL,那个收客户端任意 URL)。
 */
export interface AssetDownloadTarget {
  id: string;
  r2Key: string;
  contentType: string;
  title: string | null;
  /** epoch ms,与列表项同口径。 */
  createdAt: number;
}

export async function getAssetDownloadTarget(
  userId: string,
  assetId: string,
  opts?: AssetVisibilityOpts
): Promise<AssetDownloadTarget | null> {
  const rows = (await db()
    .select({
      id: mediaAsset.id,
      r2Key: mediaAsset.r2Key,
      contentType: mediaAsset.contentType,
      createdAt: mediaAsset.createdAt,
      title: mediaAssetMeta.title,
    })
    .from(mediaAsset)
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    .where(and(visibleAssetWhere(userId, opts), eq(mediaAsset.id, assetId)))
    .limit(1)) as {
    id: string;
    r2Key: string;
    contentType: string;
    createdAt: Date;
    title: string | null;
  }[];

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    r2Key: row.r2Key,
    contentType: row.contentType,
    title: row.title,
    createdAt: new Date(row.createdAt).getTime(),
  };
}

/** Filters 的一个真实档位。label 由 route 侧的显式映射表补,查不到就显示 slug。 */
export interface AssetFacet {
  value: string;
  count: number;
}

/**
 * Tool / Model 两维的**真实** DISTINCT(api-B1)。
 *
 * tool_slug 与前端 `data.ts` 那套的交集只有 `edit-image`,model 只有
 * `nano-banana` / `lyria-3-clip-preview`。用户选中一个我们根本没有的档位,
 * 得到的永远是 0 结果 —— 那比少一个档位糟得多。
 *
 * 两条查询共用 `visibleAssetWhere` + `notDirectorStoryAssetWhere`(与列表主查询
 * 逐条同口径),所以隐藏掉的资产、以及 Director story 里生成的资产都不会给档位
 * 贡献计数,也就不会让一个「选了就 0 结果」的档位留在下拉里。
 */
export async function listAssetFacets(
  userId: string,
  opts?: AssetVisibilityOpts
): Promise<{
  tools: AssetFacet[];
  models: AssetFacet[];
}> {
  // 参数类型取 drizzle 的基类 Column:toolSlug 与 modelSlug 的具体类型带各自
  // 的列名字面量,互不兼容,用其中一个当形参另一个就传不进来。
  const facetsFor = async (column: Column) =>
    (await db()
      .select({ value: column, count: count() })
      .from(mediaAsset)
      .innerJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
      .where(
        and(
          visibleAssetWhere(userId, opts),
          // 档位与列表必须同口径(就是本函数头注那句话的另一面):列表排掉了
          // Director story 的生成件,档位这边不排,就会留下一批**只有 Director
          // 才产生**的 tool/model 档 —— 用户选中它得到的永远是 0 结果。
          notDirectorStoryAssetWhere(),
          isNotNull(column)
        )
      )
      .groupBy(column)
      // 计数降序是 Filters 的展示序;并列时按 slug 升序兜底,保证同一份数据
      // 两次请求给出同一个排列。
      .orderBy(desc(count()), asc(column))) as {
      value: string | null;
      count: number;
    }[];

  const [toolRows, modelRows] = await Promise.all([
    facetsFor(mediaAssetMeta.toolSlug),
    facetsFor(mediaAssetMeta.modelSlug),
  ]);

  const toFacets = (rows: { value: string | null; count: number }[]) =>
    rows
      .filter((row): row is { value: string; count: number } => !!row.value)
      .map((row) => ({ value: row.value, count: Number(row.count) }));

  return { tools: toFacets(toolRows), models: toFacets(modelRows) };
}

/**
 * 世界 shots:3D World Cam「Take Shot」的产物 → 所属世界(2026-08-22,
 * `/suite/characters-and-worlds` 世界卡脚注 / Show all World Shots / 画廊)。
 *
 * 归属关系不在任何表里 —— world-cam 提交 take-photo 时把 `toolParams.worldId`
 * 放进了 job.input(config/tools/world-forms.ts 的 looseObject 原样透传),
 * 这里 join 回 job 按 input 文本过滤再解析。不读 media_asset_meta.tool_slug 当
 * 主谓词:meta 是产物落库后补写的侧表,老行可能没有;而 input 是受理时写死、
 * 之后零 UPDATE 的事实源。
 *
 * 上限 300 条:世界卡只要计数 + 最近一张头像,画廊与 World shots 区再多也只是
 * 一屏屏的方格;超出的那部分用户去资产库看。
 *
 * **本面豁免 `notDirectorStoryAssetWhere()`**(文件头注纪律 4 说「平铺网格必须
 * 带」,这里是唯一的例外,写在这儿免得下一个人以为是漏改):它已经被
 * `tool="take-photo"` + 能解析出 `toolParams.worldId` 双重钳死,而 Director 能
 * 提交的 tool 只有 create-image / animate-video / create-video / modify-video /
 * extend-video / video-upscale / create-music / create-voice-over —— 没有
 * take-photo,结果集里不可能出现 Director 产物。哪天 Director 能调 world-cam,
 * 这条豁免立刻失效,要把谓词补进下面的 `and(...)`。
 */
const WORLD_SHOTS_MAX = 300;

export async function listWorldShotAssets(
  userId: string,
  opts?: AssetVisibilityOpts
): Promise<{ worldId: string; item: AssetLibraryItem }[]> {
  assertMediaBaseConfigured();

  const rows = (await db()
    .select({ ...assetSelection, jobInput: job.input })
    .from(mediaAsset)
    .innerJoin(job, eq(job.id, mediaAsset.jobId))
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    .leftJoin(
      mediaAssetFavorite,
      and(
        eq(mediaAssetFavorite.assetId, mediaAsset.id),
        eq(mediaAssetFavorite.userId, userId)
      )
    )
    .where(
      and(
        visibleAssetWhere(userId, opts),
        eq(mediaAsset.ownerId, opts?.ownerId ?? userId),
        sql`${job.input} LIKE '%"tool":"take-photo"%'`
      )
    )
    .orderBy(desc(mediaAsset.createdAt), desc(mediaAsset.id))
    .limit(WORLD_SHOTS_MAX)) as (AssetRow & { jobInput: string })[];

  const kept = rows
    .map((row) => ({ row, worldId: worldIdOfJobInput(row.jobInput) }))
    .filter((entry): entry is { row: AssetRow & { jobInput: string }; worldId: string } =>
      entry.worldId !== null
    );

  const collections = await hydrateCollections(
    userId,
    kept.map((entry) => entry.row.id)
  );

  const shots: { worldId: string; item: AssetLibraryItem }[] = [];
  for (const entry of kept) {
    const item = rowToItem(entry.row, collections);
    if (item) shots.push({ worldId: entry.worldId, item });
  }
  return shots;
}
