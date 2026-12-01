/**
 * GET /api/director/stories/[id]/captions?format=srt|vtt —— 字幕轨导出。
 *
 * 字幕轨(kind='text' 的 clip)按 timelineStartMs 升序编成 SRT/VTT 文本,
 * Content-Disposition attachment 直接下载(与 exports/[id]/download 同款
 * 双写文件名)。空轨也照出文件(空 SRT / 只有头的 VTT)—— 用户点导出时
 * 轨道状态以文件内容为准,不在这一层替他判「没有字幕」。
 */
import { errorJson } from '@/shared/lib/bff-envelope';
import { formatSrt, formatVtt } from '@/shared/lib/subtitles/srt';
import { listDirectorClips } from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const format = new URL(request.url).searchParams.get('format') ?? 'srt';
    if (format !== 'srt' && format !== 'vtt') {
      return errorJson('validation', 'format must be srt or vtt');
    }
    const clips = await listDirectorClips(user.id, id);
    if (!clips) return errorJson('validation', 'story not found');

    const cues = clips
      .filter(
        (clip) =>
          clip.kind === 'text' && clip.text !== null && clip.durationMs !== null
      )
      .sort((a, b) => a.timelineStartMs - b.timelineStartMs)
      .map((clip) => ({
        startMs: clip.timelineStartMs,
        endMs: clip.timelineStartMs + (clip.durationMs ?? 0),
        text: clip.text ?? '',
      }));
    const body = format === 'vtt' ? formatVtt(cues) : formatSrt(cues);
    const filename = `${id}.${format}`;
    return new Response(body, {
      status: 200,
      headers: {
        'content-type':
          format === 'vtt' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[api/director/stories/:id/captions] export failed', err);
    return errorJson('internal', 'captions export failed');
  }
}
