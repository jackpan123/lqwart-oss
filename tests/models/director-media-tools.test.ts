import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

/**
 * Director agent「手」的 SQL 半边(GAP-1 P1,PGlite 跑真实迁移链)。
 *
 * 只测**靠数据库背书才成立**的那几条,typecheck 与人眼都看不出来的:
 * - 0064 两列真建出来了,且补丁只写给出的那一列(另一列不被顺手清空);
 * - `uq_director_shot_version_job`(0056)真的让重复落版变成 0 行 →
 *   `created:false` 且**不动** activeVersionId(重复调用不该多出一个版本);
 * - 音频产物在落版口被结构性拒绝(挂到镜头上会变成一条播不了的假 video 版本);
 * - 落轨按 resourceUrl 幂等,时长读不出来时**拒绝**而不是编一个;
 * - 读盘给出的是 clip 的真实起止毫秒(agent 要靠它报「旁白 2s→27.2s」),
 *   目录来自 registry 投影而不是硬编码名单。
 *
 * 提交口(submitDirectorGeneration)不在这里:它的两条要害是「按秒计价缺
 * duration 就拒单」与「上游状态码映射」,要 mock platform-client,与本文件
 * 的 SQL 基座是两码事,随 P2 的工具环一起测。
 *
 * 加载期纪律同 director-generation.test.ts:`db()` 单例 + schema 按 postgres
 * mock;NEXT_PUBLIC_MEDIA_BASE_URL 必须在 asset-url 首次 import 前设好。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { createDirectorStory, getDirectorStory, patchDirectorStoryRenderLock } =
  await import('@/shared/models/director');
const { ensureDirectorBoardSeed, getDirectorBoard } = await import(
  '@/shared/models/director-board'
);
const {
  landShotVersionFromJob,
  landTrackClipFromJob,
  readDirectorProjectState,
} = await import('@/shared/models/director-media-tools');
const { createTurnJobWaiter } = await import(
  '@/shared/models/director-turn-jobs'
);

let userId: string;
let storyId: string;
let shotId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'a test brief' });
  storyId = created!.story.id;
  await ensureDirectorBoardSeed(userId, storyId);
  const board = await getDirectorBoard(userId, storyId);
  shotId = board!.scenes[0].shots[0].id;
});

async function seedJob(state: string, mediaType = 'video'): Promise<string> {
  const values = jobValues(userId, {
    state,
    capability: 'video.t2v',
    mediaType,
    input: JSON.stringify({ toolParams: { directorStoryId: storyId } }),
  });
  await testDb.insert(schema.job).values(values);
  return values.id!;
}

/** 打标到某镜头的失败单(照 submitDirectorGeneration 写 input 的形状)。 */
async function seedShotJob(
  state: string,
  over: Partial<typeof schema.job.$inferInsert> = {}
): Promise<string> {
  const values = jobValues(userId, {
    state,
    capability: 'video.i2v',
    mediaType: 'video',
    input: JSON.stringify({
      toolParams: { directorStoryId: storyId, directorShotId: shotId },
    }),
    ...over,
  });
  await testDb.insert(schema.job).values(values);
  return values.id!;
}

async function seedAsset(
  jobId: string,
  over: Partial<typeof schema.mediaAsset.$inferInsert> = {}
): Promise<void> {
  await testDb.insert(schema.mediaAsset).values({
    id: testId('asset'),
    jobId,
    ownerType: 'user',
    ownerId: userId,
    r2Key: `gen/${jobId}/a1/o0.mp4`,
    contentType: 'video/mp4',
    width: 1280,
    height: 720,
    durationMs: 5000,
    ...over,
  });
}

describe('0064 render lock', () => {
  it('只写给出的列,另一列不动;未锁读回 null', async () => {
    const before = await getDirectorStory(userId, storyId);
    expect(before!.aspectRatio).toBeNull();
    expect(before!.renderTier).toBeNull();

    const a = await patchDirectorStoryRenderLock(userId, storyId, {
      aspectRatio: '9:16',
    });
    expect(a!.aspectRatio).toBe('9:16');
    expect(a!.renderTier).toBeNull();

    const b = await patchDirectorStoryRenderLock(userId, storyId, {
      renderTier: '720p',
    });
    expect(b!.aspectRatio).toBe('9:16');
    expect(b!.renderTier).toBe('720p');

    const other = await seedUser(testDb);
    expect(
      await patchDirectorStoryRenderLock(other, storyId, { renderTier: '480p' })
    ).toBeNull();
  });
});

describe('TurnJobWaiter', () => {
  it('still reads terminal failures after the shared polling budget is exhausted', async () => {
    const running = await seedJob('RUNNING');
    const waiter = createTurnJobWaiter(userId);
    for (let i = 0; i < 60; i++) await waiter.peek([running]);
    await testDb
      .update(schema.job)
      .set({
        state: 'FAILED',
        errorCode: 'PROVIDER_FAILED',
        errorMessage: 'content_policy_violation: supplier refusal',
      })
      .where(eq(schema.job.id, running));
    expect(await waiter.wait(running, 20000)).toMatchObject({
      status: 'FAILED',
      terminal: true,
      error: 'PROVIDER_FAILED',
      errorMessage: expect.stringContaining('content policy'),
    });
  });
  it('终态即返回,产物带 URL;单次 tick', async () => {
    const jobId = await seedJob('SUCCEEDED');
    await seedAsset(jobId);
    const waiter = createTurnJobWaiter(userId);
    const snap = await waiter.wait(jobId, 20_000);
    expect(snap.terminal).toBe(true);
    expect(snap.status).toBe('SUCCEEDED');
    expect(snap.assets[0].url).toBe(
      `https://media.test/gen/${jobId}/a1/o0.mp4`
    );
    expect(snap.assets[0].durationMs).toBe(5000);
    expect(waiter.ticks()).toBe(1);
    // 终态缓存:第二次 wait 不再查库。
    await waiter.wait(jobId, 20_000);
    expect(waiter.ticks()).toBe(1);
  });

  it('失败终态带 error;预算耗尽以非终态兑现;别人的单 not_found', async () => {
    const failed = await seedJob('FAILED');
    const running = await seedJob('RUNNING');
    const waiter = createTurnJobWaiter(userId);
    const [f, r] = await Promise.all([
      waiter.wait(failed, 20_000),
      waiter.wait(running, 2_500),
    ]);
    expect(f.terminal).toBe(true);
    expect(f.error).toBe('FAILED');
    expect(r.terminal).toBe(false);
    expect(r.status).toBe('RUNNING');

    const peeked = await waiter.peek(['job_does_not_exist']);
    expect(peeked[0]).toMatchObject({ terminal: true, error: 'not_found' });
  });
});

describe('landShotVersionFromJob', () => {
  it('首次落版并前移激活指针;重复调用幂等且不动指针', async () => {
    const jobId = await seedJob('SUCCEEDED');
    await seedAsset(jobId);
    const waiter = createTurnJobWaiter(userId);
    const snap = await waiter.wait(jobId, 20_000);

    const first = await landShotVersionFromJob(userId, shotId, jobId, snap);
    expect(first!.created).toBe(true);
    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes[0].shots[0].activeVersionId).toBe(first!.versionId);

    const second = await landShotVersionFromJob(userId, shotId, jobId, snap);
    expect(second).toEqual({
      versionId: first!.versionId,
      created: false,
      active: true,
      placement: 'active',
      activationReason: 'activated',
    });
    const after = await getDirectorBoard(userId, storyId);
    expect(after!.scenes[0].shots[0].versions).toHaveLength(1);
  });

  it('音频产物结构性拒绝落版', async () => {
    const jobId = await seedJob('SUCCEEDED', 'audio');
    await seedAsset(jobId, { contentType: 'audio/mpeg' });
    const waiter = createTurnJobWaiter(userId);
    const snap = await waiter.wait(jobId, 20_000);
    expect(
      await landShotVersionFromJob(userId, shotId, jobId, snap)
    ).toBeNull();
  });
});

describe('landTrackClipFromJob', () => {
  it('按产物时长落轨,重复调用按 URL 幂等;时长未知拒绝', async () => {
    const jobId = await seedJob('SUCCEEDED', 'audio');
    await seedAsset(jobId, {
      contentType: 'audio/mpeg',
      durationMs: 27_200,
      r2Key: `gen/${jobId}/a1/o0.mp3`,
    });
    const waiter = createTurnJobWaiter(userId);
    const snap = await waiter.wait(jobId, 20_000);

    const first = await landTrackClipFromJob(
      userId,
      storyId,
      'vo',
      jobId,
      snap,
      {
        startMs: 2000,
      }
    );
    expect(first!.created).toBe(true);
    const again = await landTrackClipFromJob(
      userId,
      storyId,
      'vo',
      jobId,
      snap,
      {
        startMs: 2000,
      }
    );
    expect(again).toEqual({ clipId: first!.clipId, created: false });

    const noDuration = {
      ...snap,
      assets: [
        {
          ...snap.assets[0],
          durationMs: null,
          url: 'https://media.test/x.mp3',
        },
      ],
    };
    expect(
      await landTrackClipFromJob(userId, storyId, 'bgm', jobId, noDuration, {
        startMs: 0,
      })
    ).toBeNull();
  });
});

describe('readDirectorProjectState', () => {
  it('板面 + 时间线真实起止 + 锁 + 余额', async () => {
    await patchDirectorStoryRenderLock(userId, storyId, {
      aspectRatio: '16:9',
      renderTier: '720p',
    });
    const jobId = await seedJob('SUCCEEDED');
    await seedAsset(jobId);
    const waiter = createTurnJobWaiter(userId);
    const snap = await waiter.wait(jobId, 20_000);
    await landShotVersionFromJob(userId, shotId, jobId, snap);
    await landTrackClipFromJob(
      userId,
      storyId,
      'vo',
      jobId,
      { ...snap, assets: [{ ...snap.assets[0], durationMs: 8_000 }] },
      { startMs: 1_000 }
    );

    const state = await readDirectorProjectState(userId, storyId);
    expect(state!.story.aspectRatio).toBe('16:9');
    expect(state!.story.renderTier).toBe('720p');
    expect(state!.scenes[0].shots[0].label).toBe('1.1');
    expect(state!.scenes[0].shots[0].activeVersion!.durationMs).toBe(5000);

    expect(state!.timeline.clips).toHaveLength(2);
    expect(state!.timeline.clips.find((c) => c.track === 'vo')).toMatchObject({
      track: 'vo',
      kind: 'resource',
      startMs: 1_000,
      endMs: 9_000,
    });
    expect(state!.timeline.totalMs).toBe(9_000);
    expect(state!.credits.available).toBe(0);
    // 目录来自 registry 投影(迁移链里有真数据):四字段齐、按秒的带 second。
    expect(state!.catalog.videoT2V.length).toBeGreaterThan(0);
    for (const model of state!.catalog.videoT2V) {
      expect(typeof model.slug).toBe('string');
      expect(typeof model.name).toBe('string');
      expect(typeof model.credits).toBe('number');
      expect(['job', 'image', 'second']).toContain(model.unit);
    }
    expect(state!.catalog.image.length).toBeGreaterThan(0);
    expect(state!.catalog.image.every((m) => m.unit === 'job')).toBe(true);
    expect(state!.catalog.music?.unit).toBe('job');
    expect(state!.catalog.tts?.unit).toBe('job');
  });

  it('带上每镜头终态失败的尝试(引擎 + 错误码),让导演分出旧引擎与当前设置', async () => {
    /* 三条旧 Seedance 2.5 失败单(生产实录:content_policy_violation)+ 一条
       别人的失败单 + 一条已成功单 —— 只有本片本镜头的失败该进这栏。 */
    const stale = await seedShotJob('FAILED', {
      canonicalModelId: 'seedance-2.5',
      errorCode: 'PROVIDER_REFUSED',
    });
    await seedShotJob('CANCELED', { canonicalModelId: 'seedance-2.5' });
    await seedShotJob('EXPIRED', { canonicalModelId: 'seedance-2.5' });
    const succeeded = await seedShotJob('SUCCEEDED', {
      canonicalModelId: 'seedance-1.5-pro',
    });
    const otherUser = await seedUser(testDb);
    await testDb.insert(schema.job).values(
      jobValues(otherUser, {
        state: 'FAILED',
        input: JSON.stringify({
          toolParams: { directorStoryId: storyId, directorShotId: shotId },
        }),
      })
    );

    const state = await readDirectorProjectState(userId, storyId);
    const attempts = state!.scenes[0].shots[0].failedAttempts;
    expect(attempts).toHaveLength(3);
    expect(attempts.every((a) => a.modelSlug === 'seedance-2.5')).toBe(true);
    /* 当前设置指定的引擎不在失败栏里 = 它从没试过,不是「已经失败」。 */
    expect(attempts.some((a) => a.modelSlug === 'seedance-1.5-pro')).toBe(
      false
    );
    /* 错误码原样带出(PROVIDER_REFUSED = 供应商内容政策拒绝)。 */
    expect(attempts.find((a) => a.jobId === stale)?.errorCode).toBe(
      'PROVIDER_REFUSED'
    );
    /* 成功的单不进这栏(失败 = 内核终态词表,与 reconcile 同口径)。 */
    expect(attempts.some((a) => a.jobId === succeeded)).toBe(false);
  });
});
