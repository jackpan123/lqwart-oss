/**
 * GET /api/director/stories/[id]/transcribe/[jobId] —— 读一条转写单的 cue。
 *
 * 弹层在 /api/jobs/[id] 轮到 SUCCEEDED 后来取:回 `{cues, language, text}`,
 * cues 已按 clip 当下的时间轴窗口偏移好(models/director-transcribe.ts
 * 头注)。单还没成功 / 不属于这条 story / clip 已删 → 404,弹层把那条
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { readDirectorTranscript } from '@/shared/models/director-transcribe';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; jobId: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id, jobId } = await params;
    const transcript = await readDirectorTranscript(user.id, id, jobId);
    if (!transcript) return errorJson('not_found', 'transcript not found');
    return itemJson(transcript);
  } catch (err) {
    console.error('[api/director/stories/:id/transcribe/:jobId] read failed', err);
    return errorJson('internal', 'transcript read failed');
  }
}
