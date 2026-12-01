/**
 * Director 故事板(P2)的 SQL 半边(PGlite,跑真实 migrations_postgres
 * 迁移链)—— 0054 三表真建、分数索引插入位、活动版本指针的建/切/回退、
 * 跨场景移动与复制、软删级联、跨用户隔离,只有真跑一遍才知道。
 *
 * 加载期纪律同 asset-upload.test.ts:`db()` 单例 + schema 都按 postgres
 * 构建 mock。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { createDirectorStory } = await import('@/shared/models/director');
const {
  createDirectorScene,
  createDirectorShot,
  createDirectorShotVersion,
  duplicateDirectorShot,
  ensureDirectorBoardSeed,
  getDirectorBoard,
  patchDirectorScene,
  patchDirectorShot,
  softDeleteDirectorScene,
  softDeleteDirectorShotVersion,
} = await import('@/shared/models/director-board');

let userId: string;
let otherUserId: string;
let storyId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'test brief' });
  storyId = created!.story.id;
});

const versionInput = (n: number) => ({
  type: 'video' as const,
  resourceUrl: `https://media.test/clip-${n}.mp4`,
  resourceMetadata: { mediaType: 'video', duration: 5 },
});

describe('board seed + 分数索引插入位', () => {
  it('空板播种 SCENE 1 + 空镜头,幂等', async () => {
    await ensureDirectorBoardSeed(userId, storyId);
    await ensureDirectorBoardSeed(userId, storyId);
    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes).toHaveLength(1);
    expect(board!.scenes[0].shots).toHaveLength(1);
    expect(board!.scenes[0].shots[0].activeVersionId).toBeNull();
  });

  it('afterSceneId 插中位,顺序稳定', async () => {
    const a = await createDirectorScene(userId, storyId, {
      description: 'A',
    });
    const c = await createDirectorScene(userId, storyId, {
      description: 'C',
      afterSceneId: a!.sceneId,
    });
    // B 插在 A 之后 → 落在 A 与 C 之间。
    await createDirectorScene(userId, storyId, {
      description: 'B',
      afterSceneId: a!.sceneId,
    });
    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes.map((s) => s.description)).toEqual(['A', 'B', 'C']);
    expect(c).not.toBeNull();
  });

  it('Insert shot before/after 落点正确', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    const first = scene!.shotId!;
    const after = await createDirectorShot(userId, scene!.sceneId, {
      afterShotId: first,
    });
    const before = await createDirectorShot(userId, scene!.sceneId, {
      beforeShotId: first,
    });
    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes[0].shots.map((s) => s.id)).toEqual([
      before,
      first,
      after,
    ]);
  });
});

describe('相等键降级(并发写残局)', () => {
  it('兄弟键相等时以其为锚点插入不抛错,降级为追加末尾', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    const first = scene!.shotId!;
    // 直接造出并发残局:第二个镜头与第一个同键。
    const { directorShot } = await import('@/config/db/schema.postgres');
    const dupId = 'dsh_dup-key-fixture';
    const [row] = await testDb
      .select({ sortOrder: directorShot.sortOrder })
      .from(directorShot);
    await testDb.insert(directorShot).values({
      id: dupId,
      userId,
      storyId,
      sceneId: scene!.sceneId,
      sortOrder: row.sortOrder,
    });

    // generateKeyBetween(a, a) 会 throw;safeKeyBetween 应降级为追加。
    const inserted = await createDirectorShot(userId, scene!.sceneId, {
      afterShotId: first,
    });
    expect(inserted).not.toBeNull();
    const board = await getDirectorBoard(userId, storyId);
    const ids = board!.scenes[0].shots.map((s) => s.id);
    expect(ids).toHaveLength(3);
    expect(ids[2]).toBe(inserted);
  });
});

describe('版本指针', () => {
  it('建版本即激活;新版本顶替;删激活版回退到最新剩余', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    const shotId = scene!.shotId!;
    const v1 = await createDirectorShotVersion(userId, shotId, versionInput(1));
    let board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes[0].shots[0].activeVersionId).toBe(v1);

    const v2 = await createDirectorShotVersion(userId, shotId, versionInput(2));
    board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes[0].shots[0].activeVersionId).toBe(v2);

    await softDeleteDirectorShotVersion(userId, v2!);
    board = await getDirectorBoard(userId, storyId);
    const shot = board!.scenes[0].shots[0];
    expect(shot.activeVersionId).toBe(v1);
    expect(shot.versions).toHaveLength(1);

    await softDeleteDirectorShotVersion(userId, v1!);
    board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes[0].shots[0].activeVersionId).toBeNull();
  });

  it('切激活只认本镜头的版本', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    const shotA = scene!.shotId!;
    const shotB = (await createDirectorShot(userId, scene!.sceneId, {}))!;
    const vA = await createDirectorShotVersion(userId, shotA, versionInput(1));
    expect(
      await patchDirectorShot(userId, shotB, { activeVersionId: vA! })
    ).toBe(false);
  });
});

describe('移动 / 复制 / 软删 / 隔离', () => {
  it('Move to Scene 换父并落末尾', async () => {
    const s1 = await createDirectorScene(userId, storyId, {});
    const s2 = await createDirectorScene(userId, storyId, {});
    await patchDirectorShot(userId, s1!.shotId!, { sceneId: s2!.sceneId });
    const board = await getDirectorBoard(userId, storyId);
    const bySceneId = new Map(board!.scenes.map((s) => [s.id, s]));
    expect(bySceneId.get(s1!.sceneId)!.shots).toHaveLength(0);
    expect(bySceneId.get(s2!.sceneId)!.shots.map((s) => s.id)).toEqual([
      s2!.shotId,
      s1!.shotId,
    ]);
  });

  it('Duplicate 复制版本并把活动指针换到副本', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    const shotId = scene!.shotId!;
    await createDirectorShotVersion(userId, shotId, versionInput(1));
    const v2 = await createDirectorShotVersion(userId, shotId, versionInput(2));

    await patchDirectorShot(userId, shotId, { colorLabel: 'blue' });
    expect(
      await patchDirectorShot(otherUserId, shotId, { colorLabel: 'red' })
    ).toBe(false);
    const copyId = await duplicateDirectorShot(userId, shotId);
    const board = await getDirectorBoard(userId, storyId);
    const shots = board!.scenes[0].shots;
    expect(shots.map((s) => s.id)).toEqual([shotId, copyId]);
    const copy = shots[1];
    expect(copy.colorLabel).toBe('blue');
    expect(shots[0].colorLabel).toBe('blue');
    await patchDirectorShot(userId, copyId!, { colorLabel: null });
    expect(
      (await getDirectorBoard(userId, storyId))!.scenes[0].shots[1].colorLabel
    ).toBeNull();
    expect(copy.versions).toHaveLength(2);
    // 指针换到副本自己的版本行,不共享源镜头的版本 id。
    expect(copy.activeVersionId).not.toBe(v2);
    expect(copy.versions.some((v) => v.id === copy.activeVersionId)).toBe(true);
    expect(
      copy.versions.find((v) => v.id === copy.activeVersionId)!.resourceUrl
    ).toBe('https://media.test/clip-2.mp4');
  });

  it('删场景连带软删其下镜头', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    await createDirectorShot(userId, scene!.sceneId, {});
    await softDeleteDirectorScene(userId, scene!.sceneId);
    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes).toHaveLength(0);
  });

  it('别人的板读不到、动不了', async () => {
    const scene = await createDirectorScene(userId, storyId, {});
    expect(await getDirectorBoard(otherUserId, storyId)).toBeNull();
    expect(
      await patchDirectorScene(otherUserId, scene!.sceneId, {
        description: 'hijack',
      })
    ).toBe(false);
    expect(
      await createDirectorShot(otherUserId, scene!.sceneId, {})
    ).toBeNull();
  });
});

it('binds uploaded frames only to their current owned shot specification', async () => {
  const { saveDirectorShotSpec } = await import(
    '@/shared/models/director-shot-spec'
  );
  const { eq } = await import('drizzle-orm');
  const { directorShotVersion } = await import('@/config/db/schema.postgres');
  const scene = await createDirectorScene(userId, storyId, {});
  const shotId = scene!.shotId!;
  const spec = await saveDirectorShotSpec(userId, shotId, {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      cast: [],
      location: null,
      props: [],
      camera: { framing: 'close-up', angle: 'eye-level', movement: 'static' },
      action: 'look right',
      targetDurationMs: 5000,
      aspectRatio: '9:16',
      continuity: { mode: 'independent' },
    },
  });
  const input = {
    type: 'image' as const,
    resourceUrl: 'https://media.test/frame.png',
    shotSpecRevisionId: spec.id,
  };
  expect(
    await createDirectorShotVersion(otherUserId, shotId, input)
  ).toBeNull();
  await expect(
    createDirectorShotVersion(userId, shotId, {
      ...input,
      shotSpecRevisionId: 'stale',
    })
  ).rejects.toThrow('current shot specification');
  const id = await createDirectorShotVersion(userId, shotId, input);
  const [version] = await testDb
    .select()
    .from(directorShotVersion)
    .where(eq(directorShotVersion.id, id!));
  expect(version.shotSpecRevisionId).toBe(spec.id);
});
