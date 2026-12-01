/**
 * 上传历史读面契约(Image History 弹层「Uploads」页签的数据源)。
 *
 * 端点:GET /api/assets/uploads → itemEnvelope(UploadHistoryPage)。
 *
 * 与 asset-library.ts 的关系:**平行而不是子集**。资产库读的是 media_asset
 * 不进资产库(表侧理由见 schema 的 assetUpload 头注),所以 Uploads 页签
 * 不能靠往资产库查询里加一维筛选来实现。分页形状({items, nextCursor}、
 * opaque 游标、(createdAt, id) keyset)与资产库完全同构,客户端可以用同一套
 * 翻页心智消费。
 */
import { z } from 'zod';

/** 弹层缩略格渲染所需的最小集;宽高一概不存(方格是 cover 裁切,用不上)。 */
export const UploadHistoryItem = z.object({
  id: z.string(),
  /** epoch ms。与 asset-library 的列表项同口径。 */
  createdAt: z.number().int(),
  /** 上传当时算出的公开 URL,原样落库原样吐出(理由见 schema 头注)。 */
  url: z.string().url(),
  contentType: z.string(),
});
export type UploadHistoryItem = z.infer<typeof UploadHistoryItem>;

export const UploadHistoryPage = z.object({
  items: z.array(UploadHistoryItem),
  /** opaque base64url 游标(lib/cursor.ts);null = 到底。 */
  nextCursor: z.string().nullable(),
});
export type UploadHistoryPage = z.infer<typeof UploadHistoryPage>;

/** 与资产库同量级:默认 30,上限 60。 */
export const UPLOAD_PAGE_SIZE_DEFAULT = 30;
export const UPLOAD_PAGE_SIZE_MAX = 60;

export const UploadHistoryQuery = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(UPLOAD_PAGE_SIZE_MAX)
    .default(UPLOAD_PAGE_SIZE_DEFAULT),
});
export type UploadHistoryQuery = z.infer<typeof UploadHistoryQuery>;

/**
 * URLSearchParams → 校验后的查询。空串 ≡ 缺省(与 parseAssetLibraryQuery 同一
 * 条理由:清空态自然产出 `?cursor=`,不该 400)。返回 safeParse 结果,由 route
 * 把失败翻译成 errorJson('validation')。
 */
export function parseUploadHistoryQuery(
  params: URLSearchParams
): ReturnType<typeof UploadHistoryQuery.safeParse> {
  const raw: Record<string, string> = {};
  for (const key of ['cursor', 'limit'] as const) {
    const value = params.get(key);
    if (value === null || value === '') continue;
    raw[key] = value;
  }
  return UploadHistoryQuery.safeParse(raw);
}
