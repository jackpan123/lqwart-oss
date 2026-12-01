import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';
import { seedGrant } from '../services/helpers';

/**
 * Director 语音转写(0109)的 SQL 半边(PGlite,真实迁移链 —— 含 0109 的
 * whisper-1 registry 三行,所以**提交链也真跑**):
 *
 * - submitDirectorTranscribe:视频轨镜头解激活版 URL 送 videoUrl、音频资源
 *   送 audioUrl、durationMs→durationSec、toolParams 钉 directorClipId;
 *   不可转写的 clip(悬空镜头 / 字幕条 / 没时长)在下单前就拒,不碰内核;
 * - readDirectorTranscript:属主 / story 作用域收口,responseSnapshot 的
 *   词级数组按 clip 窗口偏移出 cue(偏移数学的全链版,纯函数半边在
 *   tests/lib/subtitles.test.ts)。
 *
 * 加载期纪律同 director-media-tools.test.ts;platform-client 的 submitJob
 * 打桩(它是对 platform-api 的 HTTP 客户端,不进单测)。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const probeSpy = vi.hoisted(() => vi.fn());
vi.mock('@/shared/lib/media-duration-probe', () => ({
  probeMediaDuration: probeSpy,
}));

const submitSpy = vi.fn();
vi.mock('@/shared/lib/platform-client', () => ({
  submitJob: (...args: unknown[]) => submitSpy(...args),
}));

const schema = await import('@/config/db/schema.postgres');
const { createDirectorStory } = await import('@/shared/models/director');
const { ensureDirectorBoardSeed, getDirectorBoard } = await import(
  '@/shared/models/director-board'
);
const { createDirectorClip, softDeleteDirectorClip } = await import(
  '@/shared/models/director-clip'
);
const { readDirectorTranscript, submitDirectorTranscribe } = await import(
  '@/shared/models/director-transcribe'
);

let userId: string;
let otherUserId: string;
let storyId: string;
let shotId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  await seedGrant(testDb, userId);
  const created = await createDirectorStory(userId, {
    brief: 'transcribe test',
  });
  storyId = created!.story.id;
  await ensureDirectorBoardSeed(userId, storyId);
  const board = await getDirectorBoard(userId, storyId);
  shotId = board!.scenes[0].shots[0].id;
  probeSpy.mockReset();
  probeSpy.mockResolvedValue({ ok: true, seconds: 12.4, format: 'mp3' });
  submitSpy.mockReset();
  submitSpy.mockResolvedValue({ status: 202, body: { jobId: 'job-stub-1' } });
});

/** 给镜头落一条激活视频版(转写视频源的 URL 来源)。 */
async function activateVideoVersion(url = 'https://media.test/shot.mp4') {
  const versionId = testId('dsv');
  await testDb.insert(schema.directorShotVersion).values({
    id: versionId,
    userId,
    storyId,
    shotId,
    type: 'video',
    source: 'generated',
    resourceUrl: url,
  });
  await testDb
    .update(schema.directorShot)
    .set({ activeVersionId: versionId })
    .where(eq(schema.directorShot.id, shotId));
  return versionId;
}

describe('submitDirectorTranscribe', () => {
  it('音频资源 clip:audioUrl + duration 秒化 + clip 标钉进 toolParams', async () => {
    const clipId = await createDirectorClip(userId, storyId, {
      track: 'vo',
      kind: 'resource',
      resourceUrl: 'https://media.test/vo.mp3',
      resourceType: 'audio',
      timelineStartMs: 0,
      durationMs: 12_400,
      speed: 1,
      volume: 1,
    });
    const outcome = await submitDirectorTranscribe({
      userId,
      storyId,
      clipId: clipId!,
      language: 'zh',
    });
    expect(outcome.ok).toBe(true);
    const submitted = submitSpy.mock.calls[0][0] as {
      capability: string;
      canonicalModelId: string;
      tool: string;
      input: Record<string, unknown>;
    };
    expect(submitted.capability).toBe('audio.transcribe');
    expect(submitted.canonicalModelId).toBe('whisper-1');
    expect(submitted.tool).toBe('transcribe-audio');
    expect(submitted.input.audioUrl).toBe('https://media.test/vo.mp3');
    expect(submitted.input.videoUrl).toBeUndefined();
    /* 12.4s → 13s(ceil),按秒计价的计费秒数。 */
    expect(submitted.input.duration).toBe(13);
    expect(submitted.input.toolParams).toMatchObject({
      directorStoryId: storyId,
      directorClipId: clipId,
      language: 'zh',
    });
  });

  it('视频轨镜头:解激活版 URL;剪短到 5s 仍按完整 12.4s 素材计费', async () => {
    await activateVideoVersion();
    const clipId = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 5_000,
      sourceInMs: 1_000,
      sourceOutMs: 6_000,
      speed: 1,
      volume: 1,
    });
    const outcome = await submitDirectorTranscribe({
      userId,
      storyId,
      clipId: clipId!,
    });
    expect(outcome.ok).toBe(true);
    const submitted = submitSpy.mock.calls[0][0] as {
      input: Record<string, unknown>;
    };
    expect(submitted.input.videoUrl).toBe('https://media.test/shot.mp4');
    expect(submitted.input.audioUrl).toBeUndefined();
    expect(submitted.input.duration).toBe(13);
  });

  it('a retry of the same batch and clip reuses the kernel idempotency key', async () => {
    const clipId = await createDirectorClip(userId, storyId, {
      track: 'vo',
      kind: 'resource',
      resourceUrl: 'https://media.test/vo.mp3',
      resourceType: 'audio',
      timelineStartMs: 0,
      durationMs: 5000,
      speed: 1,
      volume: 1,
    });
    const params = {
      userId,
      storyId,
      clipId: clipId!,
      idempotencySeed: 'batch-retry-1',
    };
    await submitDirectorTranscribe(params);
    await submitDirectorTranscribe(params);
    expect(submitSpy.mock.calls[0][0].idempotencyKey).toBe(
      submitSpy.mock.calls[1][0].idempotencyKey
    );
  });

  it('unknown or >600s full source is rejected before reserving credits', async () => {
    const clipId = await createDirectorClip(userId, storyId, {
      track: 'vo',
      kind: 'resource',
      resourceUrl: 'https://media.test/long.mp3',
      resourceType: 'audio',
      timelineStartMs: 0,
      durationMs: 5000,
      speed: 1,
      volume: 1,
    });
    probeSpy.mockResolvedValueOnce({ ok: true, seconds: 601, format: 'mp3' });
    expect(
      (await submitDirectorTranscribe({ userId, storyId, clipId: clipId! })).ok
    ).toBe(false);
    probeSpy.mockResolvedValueOnce({ ok: false, reason: 'timeout' });
    expect(
      (await submitDirectorTranscribe({ userId, storyId, clipId: clipId! })).ok
    ).toBe(false);
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('不可转写的 clip 在下单前拒:悬空镜头 / 字幕条 / 无时长 / 别人的 clip', async () => {
    /* 镜头没有激活版(种子镜头没产物)。 */
    const dangling = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 0,
      sourceInMs: 0,
      sourceOutMs: 5_000,
      speed: 1,
      volume: 1,
    });
    expect(
      (await submitDirectorTranscribe({ userId, storyId, clipId: dangling! }))
        .error
    ).toBe('invalid_input');

    const textClip = await createDirectorClip(userId, storyId, {
      track: 'captions',
      kind: 'text',
      text: 'not media',
      timelineStartMs: 0,
      durationMs: 2_000,
      speed: 1,
      volume: 1,
    });
    expect(
      (await submitDirectorTranscribe({ userId, storyId, clipId: textClip! }))
        .error
    ).toBe('invalid_input');

    const noDuration = await createDirectorClip(userId, storyId, {
      track: 'vo',
      kind: 'resource',
      resourceUrl: 'https://media.test/vo.mp3',
      resourceType: 'audio',
      timelineStartMs: 0,
      speed: 1,
      volume: 1,
    });
    expect(
      (await submitDirectorTranscribe({ userId, storyId, clipId: noDuration! }))
        .error
    ).toBe('invalid_input');

    expect(
      (
        await submitDirectorTranscribe({
          userId: otherUserId,
          storyId,
          clipId: dangling!,
        })
      ).error
    ).toBe('not_found');
    /* 预拒全部发生在 platform-client 之前。 */
    expect(submitSpy).not.toHaveBeenCalled();
  });
});

describe('readDirectorTranscript', () => {
  /** 建一条带激活版的镜头 clip + 一单 SUCCEEDED 转写 job。 */
  async function seedTranscriptJob(opts?: {
    owner?: string;
    storyTag?: string;
    clipId?: string;
    state?: string;
  }) {
    await activateVideoVersion();
    const clipId =
      opts?.clipId ??
      (await createDirectorClip(userId, storyId, {
        track: 'video',
        kind: 'shot',
        shotId,
        timelineStartMs: 10_000,
        sourceInMs: 2_000,
        sourceOutMs: 6_000,
        speed: 1,
        volume: 1,
      }))!;
    const jobId = testId('job');
    await testDb.insert(schema.job).values(
      jobValues(opts?.owner ?? userId, {
        id: jobId,
        state: opts?.state ?? 'SUCCEEDED',
        capability: 'audio.transcribe',
        mediaType: 'audio',
        canonicalModelId: 'whisper-1',
        input: JSON.stringify({
          tool: 'transcribe-audio',
          videoUrl: 'https://media.test/shot.mp4',
          duration: 4,
          toolParams: {
            directorStoryId: opts?.storyTag ?? storyId,
            directorClipId: clipId,
          },
        }),
      })
    );
    const stepId = testId('step');
    await testDb
      .insert(schema.jobStep)
      .values({ id: stepId, jobId, stepNo: 1, state: 'SUCCEEDED' });
    await testDb.insert(schema.jobAttempt).values({
      id: testId('att'),
      jobId,
      stepId,
      attemptNo: 1,
      providerSlug: 'fal',
      providerRoute: 'fal-ai/whisper',
      state: 'SUCCEEDED',
      responseSnapshot: JSON.stringify({
        status: 'completed',
        costUsd: null,
        transcript: {
          text: 'before. hello world. after.',
          language: 'en',
          words: [
            { startMs: 0, endMs: 500, text: 'before.' },
            { startMs: 2_100, endMs: 2_400, text: 'hello' },
            { startMs: 2_400, endMs: 2_700, text: 'world.' },
            { startMs: 7_000, endMs: 7_500, text: 'after.' },
          ],
        },
      }),
    });
    return { jobId, clipId };
  }

  it('词级裁进 clip 源窗口并平移到时间轴(偏移数学全链)', async () => {
    const { jobId } = await seedTranscriptJob();
    const transcript = await readDirectorTranscript(userId, storyId, jobId);
    expect(transcript).not.toBeNull();
    expect(transcript!.language).toBe('en');
    expect(transcript!.text).toContain('hello world.');
    /* 窗外(0-500 与 7000-7500)的两个词不进;窗内 cue 平移 10000−2000,
       且 600ms 的原始长度被 800ms 下限补足(10100+800=10900)。 */
    expect(transcript!.cues).toEqual([
      { startMs: 10_100, endMs: 10_900, text: 'hello world.' },
    ]);
  });

  it('别人的单 / 别的 story 标 / 未成功 / clip 已删:一律 null', async () => {
    const { jobId, clipId } = await seedTranscriptJob();
    expect(
      await readDirectorTranscript(otherUserId, storyId, jobId)
    ).toBeNull();

    const wrongStory = await seedTranscriptJob({ storyTag: 'dst_other' });
    expect(
      await readDirectorTranscript(userId, storyId, wrongStory.jobId)
    ).toBeNull();

    const running = await seedTranscriptJob({ state: 'RUNNING' });
    expect(
      await readDirectorTranscript(userId, storyId, running.jobId)
    ).toBeNull();

    await softDeleteDirectorClip(userId, clipId);
    expect(await readDirectorTranscript(userId, storyId, jobId)).toBeNull();
  });
});
