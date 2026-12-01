/**
 * GET /api/director/stories/[id]/tracks —— 时间轴四条轨的开关(0077)。
 *
 * 恒返回四条(库里没有的补默认),调用方不必自己知道"没行 = 全开"。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { listDirectorTimelineTracks } from '@/shared/models/director-timeline-track';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const tracks = await listDirectorTimelineTracks(user.id, id);
    if (!tracks) return errorJson('validation', 'story not found');
    return itemJson({ tracks });
  } catch (err) {
    console.error('[api/director/stories/:id/tracks] get failed', err);
    return errorJson('internal', 'tracks load failed');
  }
}
