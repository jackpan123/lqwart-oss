import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  expectRejects,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

/**
 * Director P3 生成接线的 SQL 半边(PGlite,真实迁移链):
 * reconcile 落版本(幂等、软删不复活、镜头已删不落、跨 story/跨用户隔离、
 * image 产物落 image 版本)+ createDirectorShotVersion 的 generated 扩点
 * + directorShotOfJobInput 解析器。
 *
 * 加载期纪律同 director-board.test.ts;NEXT_PUBLIC_MEDIA_BASE_URL 必须在
 * asset-url 首次 import 前设好(模块加载期读进常量)。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { directorShotOfJobInput } = await import(
  '@/shared/lib/director-shot-input'
);
const { createDirectorStory } = await import('@/shared/models/director');
const {
  createDirectorShotVersion,
  ensureDirectorBoardSeed,
  getDirectorBoard,
  reconcileDirectorGenerations,
  softDeleteDirectorShot,
  softDeleteDirectorShotVersion,
} = await import('@/shared/models/director-board');

let userId: string;
let otherUserId: string;
let storyId: string;
let shotId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'test brief' });
  storyId = created!.story.id;
  await ensureDirectorBoardSeed(userId, storyId);
  const board = await getDirectorBoard(userId, storyId);
  shotId = board!.scenes[0].shots[0].id;
});

const taggedInput = (over: Partial<Record<string, unknown>> = {}) =>
  JSON.stringify({
    tool: 'create-video',
    prompt: 'a test shot',
    toolParams: {
      directorStoryId: storyId,
      directorShotId: shotId,
      ...(over.toolParams as Record<string, unknown> | undefined),
    },
    ...over,
  });

async function seedJob(
  state: string,
  input?: string,
  owner = userId
): Promise<string> {
  const values = jobValues(owner, {
    state,
    capability: 'video.t2v',
    mediaType: 'video',
    input: input ?? taggedInput(),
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

describe('directorShotOfJobInput 解析器', () => {
  it('合法打标解析出 story/shot', () => {
    expect(directorShotOfJobInput(taggedInput())).toEqual({
      storyId,
      shotId,
    });
  });

  it('缺标 / 坏 JSON / 超长 id 一律 null', () => {
    expect(directorShotOfJobInput('{"tool":"create-video"}')).toBeNull();
    expect(directorShotOfJobInput('not json')).toBeNull();
    expect(
      directorShotOfJobInput(
        JSON.stringify({
          toolParams: { directorStoryId: 'x'.repeat(101), directorShotId: 's' },
        })
      )
    ).toBeNull();
  });
});

describe('reconcileDirectorGenerations', () => {
  it('SUCCEEDED 打标 job 落成 generated 激活版本(元数据齐)', async () => {
    const jobId = await seedJob('SUCCEEDED');
    await seedAsset(jobId);

    const result = await reconcileDirectorGenerations(userId, storyId);
    expect(result).toMatchObject({
      landed: 1,
      active: [],
      failed: [],
      placements: [
        {
          jobId,
          shotId,
          active: true,
          placement: 'active',
          activationReason: 'activated',
        },
      ],
    });

    const board = await getDirectorBoard(userId, storyId);
    const shot = board!.scenes[0].shots[0];
    expect(shot.versions).toHaveLength(1);
    const version = shot.versions[0];
    expect(shot.activeVersionId).toBe(version.id);
    expect(version.source).toBe('generated');
    expect(version.type).toBe('video');
    expect(version.resourceUrl).toBe(
      `https://media.test/gen/${jobId}/a1/o0.mp4`
    );
    expect(version.resourceMetadata).toMatchObject({
      mediaType: 'video',
      width: 1280,
      height: 720,
      duration: 5,
    });

    const rows = await testDb
      .select({ jobId: schema.directorShotVersion.jobId })
      .from(schema.directorShotVersion);
    expect(rows[0].jobId).toBe(jobId);
  });

  it('幂等:第二次对账不再落、不复活软删的生成版本', async () => {
    const jobId = await seedJob('SUCCEEDED');
    await seedAsset(jobId);
    await reconcileDirectorGenerations(userId, storyId);

    const again = await reconcileDirectorGenerations(userId, storyId);
    expect(again!.landed).toBe(0);

    const board = await getDirectorBoard(userId, storyId);
    const versionId = board!.scenes[0].shots[0].versions[0].id;
    await softDeleteDirectorShotVersion(userId, versionId);

    const afterDelete = await reconcileDirectorGenerations(userId, storyId);
    expect(afterDelete!.landed).toBe(0);
    const after = await getDirectorBoard(userId, storyId);
    expect(after!.scenes[0].shots[0].versions).toHaveLength(0);
  });

  it('在途进 active、终态失败进 failed;别的 story 的不掺和', async () => {
    const running = await seedJob('RUNNING');
    const failedJob = await seedJob('FAILED');
    await seedJob(
      'SUCCEEDED',
      JSON.stringify({
        tool: 'create-video',
        toolParams: {
          directorStoryId: 'dst_someone_else',
          directorShotId: shotId,
        },
      })
    );

    const result = await reconcileDirectorGenerations(userId, storyId);
    expect(result!.landed).toBe(0);
    expect(result!.active).toEqual([
      { jobId: running, shotId, modelName: expect.any(String) },
    ]);
    expect(result!.failed).toEqual([
      {
        jobId: failedJob,
        shotId,
        modelName: expect.any(String),
        errorCode: null,
      },
    ]);
  });

  it('job_id 唯一索引(0056)背书:同 job 落第二个版本被拒', async () => {
    const jobId = await seedJob('SUCCEEDED');
    await seedAsset(jobId);
    await reconcileDirectorGenerations(userId, storyId);
    await expectRejects(
      testDb.insert(schema.directorShotVersion).values({
        id: testId('dsv'),
        userId,
        storyId,
        shotId,
        type: 'video',
        source: 'generated',
        resourceUrl: 'https://media.test/dupe.mp4',
        jobId,
      }),
      /uq_director_shot_version_job|duplicate key/i
    );
  });

  it('镜头已删 / 产物行未见 → 不落;image 产物落 image 版本', async () => {
    const noAsset = await seedJob('SUCCEEDED');
    void noAsset;
    let result = await reconcileDirectorGenerations(userId, storyId);
    expect(result!.landed).toBe(0);

    const imageJob = await seedJob('SUCCEEDED');
    await seedAsset(imageJob, {
      r2Key: `gen/${imageJob}/a1/o0.png`,
      contentType: 'image/png',
      durationMs: null,
    });
    result = await reconcileDirectorGenerations(userId, storyId);
    expect(result!.landed).toBe(1);
    const board = await getDirectorBoard(userId, storyId);
    const version = board!.scenes[0].shots[0].versions[0];
    expect(version.type).toBe('image');

    await softDeleteDirectorShot(userId, shotId);
    const deadShotJob = await seedJob('SUCCEEDED');
    await seedAsset(deadShotJob);
    result = await reconcileDirectorGenerations(userId, storyId);
    expect(result!.landed).toBe(0);
  });

  it('跨用户:别人 reconcile 不到我的 story', async () => {
    expect(await reconcileDirectorGenerations(otherUserId, storyId)).toBeNull();
  });
});

describe('createDirectorShotVersion generated 扩点', () => {
  it('opts.source/jobId 落库;缺省仍是 uploaded/null', async () => {
    await createDirectorShotVersion(
      userId,
      shotId,
      { type: 'video', resourceUrl: 'https://media.test/a.mp4' },
      { source: 'generated', jobId: 'job-x' }
    );
    await createDirectorShotVersion(userId, shotId, {
      type: 'video',
      resourceUrl: 'https://media.test/b.mp4',
    });
    const rows = (await testDb
      .select({
        source: schema.directorShotVersion.source,
        jobId: schema.directorShotVersion.jobId,
      })
      .from(schema.directorShotVersion)) as {
      source: string;
      jobId: string | null;
    }[];
    expect(rows).toEqual(
      expect.arrayContaining([
        { source: 'generated', jobId: 'job-x' },
        { source: 'uploaded', jobId: null },
      ])
    );
  });
});

describe('delivery reconciliation regressions', () => {
  it('recovers JSON with whitespace and never rolls back a newer completed take', async () => {
    const old = await seedJob(
      'SUCCEEDED',
      JSON.stringify(JSON.parse(taggedInput()), null, 2)
    );
    const fresh = await seedJob('SUCCEEDED');
    await testDb
      .update(schema.job)
      .set({ createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) })
      .where(eq(schema.job.id, old));
    await seedAsset(fresh);
    await reconcileDirectorGenerations(userId, storyId);
    const first = (await getDirectorBoard(userId, storyId))!.scenes[0].shots[0]
      .activeVersionId;
    await seedAsset(old);
    expect((await reconcileDirectorGenerations(userId, storyId))!.landed).toBe(
      1
    );
    const shot = (await getDirectorBoard(userId, storyId))!.scenes[0].shots[0];
    expect(shot.versions).toHaveLength(2);
    expect(shot.activeVersionId).toBe(first);
  });

  it('async lip-sync mutes embedded voice, including clips added later', async () => {
    const { createDirectorClip } = await import(
      '@/shared/models/director-clip'
    );
    const base = await createDirectorShotVersion(userId, shotId, {
      type: 'video',
      resourceUrl: 'https://media.test/base.mp4',
    });
    const clip = {
      track: 'video' as const,
      kind: 'shot' as const,
      shotId,
      timelineStartMs: 0,
      durationMs: 5000,
      speed: 1,
      volume: 1,
    };
    await createDirectorClip(userId, storyId, clip);
    const paid = await seedJob(
      'SUCCEEDED',
      JSON.stringify({
        toolParams: {
          directorStoryId: storyId,
          directorShotId: shotId,
          directorSourceVersionId: base,
          directorAudioTrack: 'vo',
        },
      })
    );
    await seedAsset(paid);
    await reconcileDirectorGenerations(userId, storyId);
    await createDirectorClip(userId, storyId, {
      ...clip,
      timelineStartMs: 5000,
    });
    const clips = await testDb.select().from(schema.directorClip);
    expect(clips.length).toBeGreaterThanOrEqual(2);
    expect(clips.every((c) => c.volume === 0)).toBe(true);
    const shot = (await getDirectorBoard(userId, storyId))!.scenes[0].shots[0];
    expect(
      shot.versions.find((v) => v.id === shot.activeVersionId)!.resourceMetadata
    ).toMatchObject({ dialogueAudioTrack: 'vo' });
  });

  it('lands a completed paid shot before export with no chat turn', async () => {
    const { createDirectorClip } = await import(
      '@/shared/models/director-clip'
    );
    const { createDirectorExport } = await import(
      '@/shared/models/director-export'
    );
    const paid = await seedJob('SUCCEEDED');
    await seedAsset(paid);
    await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 0,
      durationMs: 5000,
      speed: 1,
      volume: 1,
    });
    const exported = await createDirectorExport(userId, storyId, {
      resolution: '1080p',
      fps: 30,
      fileFormat: 'mp4',
      endCard: false,
      nextEpisodeTeaser: false,
    });
    expect(exported).toHaveProperty('exportId');
    const [row] = await testDb.select().from(schema.directorExport);
    expect((row.snapshot as any).video[0].url).toContain(paid);
    expect(await testDb.select().from(schema.job)).toHaveLength(1);
  });
});
