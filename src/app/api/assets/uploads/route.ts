/**
 * GET /api/assets/uploads —— 上传历史读面(Image History 弹层「Uploads」页签)。
 *
 * 与 GET /api/assets 平行而不是它的一维筛选:资产库读 media_asset(内核产物 +
 * 登记在 schema 的 assetUpload 头注。分页形状与游标编码与资产库同构。
 *
 * 缓存:itemJson 恒发 no-store —— 刚上传的图必须即时可见。
 */
import { parseUploadHistoryQuery } from '@/shared/contracts/upload-history';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { decodeCursor, encodeCursor } from '@/shared/lib/cursor';
import { listUploadHistory } from '@/shared/models/asset-upload';
import { getSignUser } from '@/shared/models/user';

export async function GET(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const parsed = parseUploadHistoryQuery(new URL(request.url).searchParams);
    if (!parsed.success) {
      return errorJson('validation', 'invalid upload history query');
    }

    // 坏 token 是客户端输入问题,回 validation 不是 500。
    const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : undefined;
    if (parsed.data.cursor && !cursor) {
      return errorJson('validation', 'invalid cursor token');
    }

    const { items, hasMore } = await listUploadHistory(user.id, {
      cursor: cursor ?? undefined,
      limit: parsed.data.limit,
    });

    const last = items.at(-1);
    const nextCursor =
      hasMore && last
        ? encodeCursor({ createdAt: last.createdAt, id: last.id })
        : null;

    return itemJson({ items, nextCursor });
  } catch (err) {
    // 刻意不退化成空数组:那会把故障伪装成「你还没上传过任何图」。
    console.error('[api/assets/uploads] list failed', err);
    return errorJson('internal', 'upload history list failed');
  }
}
