/**
 * GET /api/community/posts —— 灵感墙的帖子（公共只读，游标翻页）。
 *
 * `director:short-film`）/ `pageSize` / `cursor`；响应也同形
 * `{data, pagination:{hasMore, nextCursor}}`，前端的无限翻页直接照用。
 *
 * 面维度决定放行哪些帖种（`POST_KINDS_BY_SURFACE`），在 queries 层收口。
 * 公开可缓存：边缘 60s + 过期 5 分钟内先回旧值再刷新。
 */
import { z } from 'zod';

import { errorJson } from '@/shared/lib/bff-envelope';
import { COMMUNITY_SURFACES } from '@/shared/contracts/community';

import {
  COMMUNITY_CACHE_CONTROL,
  COMMUNITY_SECTION_PAGE_SIZE,
  decodeCommunityCursor,
  listCommunityPosts,
} from '../queries';

const Query = z.object({
  surface: z.enum(COMMUNITY_SURFACES).default('director'),
  category: z.string().max(200).optional(),
  cursor: z.string().max(400).optional(),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(COMMUNITY_SECTION_PAGE_SIZE),
});

export async function GET(request: Request) {
  try {
    const params = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const parsed = Query.safeParse(params);
    if (!parsed.success) {
      return errorJson('validation', 'invalid community posts query');
    }
    const { cursor: token, category, surface, pageSize } = parsed.data;
    const cursor = token ? decodeCommunityCursor(token) : undefined;
    if (token && !cursor) return errorJson('validation', 'invalid cursor token');

    const page = await listCommunityPosts({
      surface,
      categoryId: category,
      cursor: cursor ?? undefined,
      pageSize,
    });
    return Response.json(
      {
        data: page.items,
        pagination: { hasMore: page.hasMore, nextCursor: page.nextCursor },
      },
      { headers: { 'Cache-Control': COMMUNITY_CACHE_CONTROL } }
    );
  } catch (err) {
    console.error('[api/community/posts] list failed', err);
    return errorJson('internal', 'community posts list failed');
  }
}
