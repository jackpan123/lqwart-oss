/**
 * GET /api/community/categories?surface=director —— 灵感墙的品类清单（公共只读）。
 *
 * 零帖的品类既不出胶囊也不画段（空品类比少一个品类更糟）。
 *
 * 公开可缓存：边缘 60s + 过期 5 分钟内先回旧值再刷新（与 /api/templates 同档）。
 */
import { z } from 'zod';

import { errorJson } from '@/shared/lib/bff-envelope';
import { COMMUNITY_SURFACES } from '@/shared/contracts/community';

import { COMMUNITY_CACHE_CONTROL, listCommunityCategories } from '../queries';

const Query = z.object({
  surface: z.enum(COMMUNITY_SURFACES).default('director'),
});

export async function GET(request: Request) {
  try {
    const params = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const parsed = Query.safeParse(params);
    if (!parsed.success) {
      return errorJson('validation', 'invalid community categories query');
    }
    const data = await listCommunityCategories(parsed.data.surface);
    return Response.json(
      { data },
      { headers: { 'Cache-Control': COMMUNITY_CACHE_CONTROL } }
    );
  } catch (err) {
    console.error('[api/community/categories] list failed', err);
    return errorJson('internal', 'community categories list failed');
  }
}
