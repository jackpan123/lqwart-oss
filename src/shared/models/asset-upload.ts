/**
 * 上传历史(asset_upload)的读写面 —— Image History 弹层「Uploads」页签背后的
 * 全部数据逻辑。
 *
 * 写面(`recordUploads`)有**两个**入口,别再照旧注当成一条(那句「唯一入口」
 * 已经不成立,2026-09-07 订正):
 *   - `/api/storage/upload-image` 的 `history=1` 旗标(显式 opt-in):那条路由
 *     还有表单/头像等别的消费方,不能一刀切把所有上传都记进历史,所以这里
 *     必须 opt-in;
 *   - `/api/assets/upload`(资产库上传端点):**没有旗标**,每个成功入库的
 *     **图片**都顺带记一行。它不需要 opt-in —— 这条路由只有资产库上传一个
 *     消费方,上传件本来就该出现在 Uploads 页签里。**视频不记**
 *     (`stored.url && !isVideo`):视频档的 Uploads 页签读的是资产库
 *     `scope=upload`,不是这张表,记进来只会多出一条谁都不读的行。
 * 两处都是「失败只记日志、不拦响应」:文件已经落桶(assets/upload 还已经入了
 * media_asset),因为记账失败让用户重传是更坏的结果。加第三个入口前先想清楚
 * 它属于这两种姿态里的哪一种。
 *
 * 与 media_asset 无任何外键/查询交集:上传件不是资产(建模理由见 schema 的
 * assetUpload 头注),这里也就不经 visibleAssetWhere —— 行本身就按 user_id
 */
import { and, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { assetUpload } from '@/config/db/schema';
import type { UploadHistoryItem } from '@/shared/contracts/upload-history';
import { UPLOAD_PAGE_SIZE_DEFAULT } from '@/shared/contracts/upload-history';
import type { Cursor } from '@/shared/contracts/http-envelope';
import { getUuid } from '@/shared/lib/hash';

export interface RecordUploadInput {
  /** 上传桶的内容寻址 key(`{md5}.{ext}`),与 (user_id) 一起构成唯一键。 */
  r2Key: string;
  url: string;
  contentType: string;
}

/**
 * 把一批刚落桶的上传件记入该用户的历史。
 *
 * (user_id, r2_key) 冲突时不是跳过而是把 created_at 顶到当前时刻:同一张图
 * 再次上传,历史里它应当回到最前,而不是停在第一次上传的位置(桶侧的 md5
 * 去重已经保证对象只存一份,这里对齐同一语义)。url/content_type 一并刷新,
 * 上传路径配置变更后以最近一次为准。
 */
export async function recordUploads(
  userId: string,
  uploads: RecordUploadInput[]
): Promise<void> {
  if (uploads.length === 0) return;

  // 同批内按 key 去重:route 收到重复文件时,一条 INSERT 里出现两行同键
  // 在 PG 上是 “cannot affect row a second time” 错误,不是幂等。
  const unique = new Map<string, RecordUploadInput>();
  for (const upload of uploads) unique.set(upload.r2Key, upload);

  const now = new Date();
  await db()
    .insert(assetUpload)
    .values(
      [...unique.values()].map((upload) => ({
        id: `upl_${getUuid()}`,
        userId,
        r2Key: upload.r2Key,
        url: upload.url,
        contentType: upload.contentType,
        createdAt: now,
      }))
    )
    .onConflictDoUpdate({
      target: [assetUpload.userId, assetUpload.r2Key],
      set: {
        url: sql`excluded.url`,
        contentType: sql`excluded.content_type`,
        createdAt: now,
      },
    });
}

/** keyset 游标:(created_at, id) 复合,与资产库同构(单列同毫秒会丢行/重行)。 */
function cursorPredicate(cursor: Cursor): SQL {
  return or(
    lt(assetUpload.createdAt, new Date(cursor.createdAt)),
    and(
      eq(assetUpload.createdAt, new Date(cursor.createdAt)),
      lt(assetUpload.id, cursor.id)
    )
  ) as SQL;
}

export async function listUploadHistory(
  userId: string,
  options?: { cursor?: Cursor; limit?: number }
): Promise<{ items: UploadHistoryItem[]; hasMore: boolean }> {
  const limit = options?.limit ?? UPLOAD_PAGE_SIZE_DEFAULT;

  const rows = (await db()
    .select({
      id: assetUpload.id,
      url: assetUpload.url,
      contentType: assetUpload.contentType,
      createdAt: assetUpload.createdAt,
    })
    .from(assetUpload)
    .where(
      and(
        eq(assetUpload.userId, userId),
        options?.cursor ? cursorPredicate(options.cursor) : undefined
      )
    )
    .orderBy(desc(assetUpload.createdAt), desc(assetUpload.id))
    // 多取一行探测 hasMore,省一次 count(与 listLibraryAssets 同一手法)。
    .limit(limit + 1)) as {
    id: string;
    url: string;
    contentType: string;
    createdAt: Date;
  }[];

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map((row) => ({
      id: row.id,
      url: row.url,
      contentType: row.contentType,
      createdAt: new Date(row.createdAt).getTime(),
    })),
    hasMore,
  };
}
