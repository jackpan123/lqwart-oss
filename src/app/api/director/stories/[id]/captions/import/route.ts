/**
 * POST /api/director/stories/[id]/captions/import —— SRT/VTT 字幕导入。
 *
 * `{content}` 嗅探格式(WEBVTT 头 → vtt;`-->` 时间轴 → srt)→ parse →
 * 逐条 createDirectorClip 落 captions 轨。单条 clip 契约的硬闸
 * (text ≤500、ms ≤24h,见 DirectorClipCreateInput)过不了的 cue 计入
 * `skipped`,其余照落 —— 与 resources 导入同款的「部分成功也是 200」。
 * 回 `{created, skipped}`(都是条数)。
 */
import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  parseSrt,
  parseVtt,
  sniffSubtitleFormat,
} from '@/shared/lib/subtitles/srt';
import { createDirectorClip } from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';

const BodySchema = z.object({
  content: z.string().min(1).max(512_000),
});

/** 与 DirectorClipCreateInput 同两张闸:text 500、ms 24h。 */
const TEXT_MAX = 500;
const MS_MAX = 86_400_000;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = BodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid import input');
    }
    const { id } = await params;

    const format = sniffSubtitleFormat(parsed.data.content);
    if (!format) {
      return errorJson('validation', 'content is neither SRT nor VTT');
    }
    const cues =
      format === 'vtt'
        ? parseVtt(parsed.data.content)
        : parseSrt(parsed.data.content);
    if (cues.length === 0) {
      return errorJson('validation', 'no cues found in the file');
    }

    let created = 0;
    let skipped = 0;
    for (const cue of cues) {
      const durationMs = cue.endMs - cue.startMs;
      if (
        cue.text.length === 0 ||
        cue.text.length > TEXT_MAX ||
        cue.startMs < 0 ||
        cue.endMs > MS_MAX ||
        durationMs <= 0
      ) {
        skipped += 1;
        continue;
      }
      const clipId = await createDirectorClip(user.id, id, {
        track: 'captions',
        kind: 'text',
        text: cue.text,
        timelineStartMs: cue.startMs,
        durationMs,
        speed: 1,
        volume: 1,
      });
      /* null = story 不存在 / clip 上限打满:后面的也都落不了,整批收尾。 */
      if (!clipId) {
        skipped += cues.length - created - skipped;
        break;
      }
      created += 1;
    }
    if (created === 0 && skipped === cues.length) {
      /* 一条都没落进去:story 不存在,或全部 cue 越界 —— 告诉调用方原因侧。 */
      return errorJson('validation', 'story not found or every cue was invalid');
    }
    return itemJson({ created, skipped });
  } catch (err) {
    console.error('[api/director/stories/:id/captions/import] failed', err);
    return errorJson('internal', 'captions import failed');
  }
}
