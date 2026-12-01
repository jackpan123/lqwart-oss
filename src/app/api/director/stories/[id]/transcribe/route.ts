/**
 * POST /api/director/stories/[id]/transcribe —— Auto captions 下单(0109)。
 *
 * 每条 clip 一单 whisper-1(逐 clip 独立计价/独立成败):submit 失败
 * (余额不足、clip 不可转写、镜头悬空…)逐条进 `failed`,**不进 failed 的
 * 就一定受理成功**。回 `{jobs, failed}`,弹层按 jobs 轮询 /api/jobs/[id],
 * 终态后再来 GET transcribe/[jobId] 取 cue。
 */
import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getDirectorStory } from '@/shared/models/director';
import { submitDirectorTranscribe } from '@/shared/models/director-transcribe';
import { getSignUser } from '@/shared/models/user';

const BodySchema = z.object({
  sources: z
    .array(z.object({ clipId: z.string().min(1).max(80) }))
    .min(1)
    .max(24)
    .refine(
      (sources) =>
        new Set(sources.map((source) => source.clipId)).size === sources.length,
      'duplicate clips'
    ),
  requestId: z.string().min(1).max(80).optional(),
  /* ISO-639-1 小写码(fal whisper 枚举形);'auto' = 端点自动检测,不落键。 */
  language: z
    .union([z.literal('auto'), z.string().regex(/^[a-z]{2,3}$/)])
    .optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = BodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return errorJson('validation', 'invalid transcribe input');
    }
    const { id } = await params;
    const story = await getDirectorStory(user.id, id);
    if (!story) return errorJson('validation', 'story not found');

    const language =
      parsed.data.language && parsed.data.language !== 'auto'
        ? parsed.data.language
        : undefined;
    const jobs: { clipId: string; jobId: string }[] = [];
    const failed: string[] = [];
    /* 串行逐条下:submitDirectorGeneration 内部本就有串行余额闸,并行也省不了
       时间,反而把失败归因搅浑(哪条 clip 对应哪个错)。 */
    for (const source of parsed.data.sources) {
      const outcome = await submitDirectorTranscribe({
        userId: user.id,
        storyId: id,
        clipId: source.clipId,
        language,
        idempotencySeed: parsed.data.requestId,
      });
      if (outcome.ok && outcome.jobId) {
        jobs.push({ clipId: source.clipId, jobId: outcome.jobId });
      } else {
        failed.push(source.clipId);
      }
    }
    return itemJson({ jobs, failed });
  } catch (err) {
    console.error('[api/director/stories/:id/transcribe] submit failed', err);
    return errorJson('internal', 'transcribe submit failed');
  }
}
