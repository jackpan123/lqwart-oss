/**
 * PATCH /api/director/tracks/[trackId] —— 拨一条轨的开关(0077)。
 *
 * trackId 就是 `{storyId}:{video|bgm|vo|captions}`(URL 里冒号合法,
 * 不必转义;客户端仍走 encodeURIComponent 保守处理)。属主校验在模型层
 * 靠 storyId 反解 + getDirectorStory 做,路由不重复。
 */
import { DirectorTimelineTrackPatchInput } from '@/shared/contracts/director';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { patchDirectorTimelineTrack } from '@/shared/models/director-timeline-track';
import { getSignUser } from '@/shared/models/user';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ trackId: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = DirectorTimelineTrackPatchInput.safeParse(
      await request.json()
    );
    if (!parsed.success) return errorJson('validation', 'invalid track patch');
    const { trackId } = await params;
    const track = await patchDirectorTimelineTrack(
      user.id,
      decodeURIComponent(trackId),
      parsed.data
    );
    if (!track) return errorJson('validation', 'track not found');
    return itemJson({ track });
  } catch (err) {
    console.error('[api/director/tracks/:trackId] patch failed', err);
    return errorJson('internal', 'track patch failed');
  }
}
