/**
 * StoryCommands 执行器(P4b)的 SQL 半边(PGlite,真实迁移链):
 * 批内建景建镜 + 占位符引用、单条失败不掀桌、紧凑板面形状、跨用户隔离。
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
  ensureDirectorBoardSeed,
  getDirectorBoard,
  createDirectorShotVersion,
  softDeleteDirectorShotVersion,
} = await import('@/shared/models/director-board');
const { runDirectorStoryCommands, DirectorStoryCommand } = await import(
  '@/shared/models/director-story-commands'
);

let userId: string;
let otherUserId: string;
let storyId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'cmd brief' });
  storyId = created!.story.id;
  await ensureDirectorBoardSeed(userId, storyId);
});

describe('runDirectorStoryCommands', () => {
  it('can inspect and reuse a historical base without switching the original active lip-sync result', async () => {
    const board = await getDirectorBoard(userId, storyId);
    const source = board!.scenes[0].shots[0].id;
    const base = await createDirectorShotVersion(userId, source, {
      type: 'video',
      resourceUrl: 'https://media.test/base.mp4',
      resourceMetadata: { durationMs: 5000 },
    });
    const lip = await createDirectorShotVersion(userId, source, {
      type: 'video',
      resourceUrl: 'https://media.test/lip.mp4',
      resourceMetadata: { durationMs: 5000, voiceoverJobId: 'voice-1' },
    });
    const outcome = await runDirectorStoryCommands(userId, storyId, [
      { op: 'get_shot_versions', shotId: source },
      { op: 'duplicate_shot', shotId: source, versionId: base! },
      { op: 'get_shot_versions', shotId: '__CREATED_SHOT__' },
    ]);
    expect(outcome!.results.map((r) => r.ok)).toEqual([true, true, true]);
    expect(outcome!.results[0].versions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: base, active: false }),
        expect.objectContaining({ id: lip, active: true }),
      ])
    );
    const updated = await getDirectorBoard(userId, storyId);
    expect(
      updated!.scenes[0].shots.find((shot) => shot.id === source)!
        .activeVersionId
    ).toBe(lip);
    const copy = updated!.scenes[0].shots.find(
      (shot) => shot.id === outcome!.results[1].shotId
    )!;
    expect(
      copy.versions.find((v) => v.id === copy.activeVersionId)!.resourceUrl
    ).toBe('https://media.test/base.mp4');
    expect(copy.activeVersionId).not.toBe(base);
    expect(outcome!.results[2].versions!.find((v) => v.active)!.url).toBe(
      'https://media.test/base.mp4'
    );
  });

  it('does not expose deleted versions or copy a deleted/missing version', async () => {
    const source = (await getDirectorBoard(userId, storyId))!.scenes[0].shots[0]
      .id;
    const removed = await createDirectorShotVersion(userId, source, {
      type: 'video',
      resourceUrl: 'https://media.test/deleted.mp4',
    });
    await softDeleteDirectorShotVersion(userId, removed!);
    const outcome = await runDirectorStoryCommands(userId, storyId, [
      { op: 'get_shot_versions', shotId: source },
      { op: 'duplicate_shot', shotId: source, versionId: removed! },
      { op: 'duplicate_shot', shotId: source, versionId: 'missing' },
    ]);
    expect(outcome!.results[0].versions).toEqual([]);
    expect(outcome!.results.slice(1).every((r) => !r.ok)).toBe(true);
    expect(
      (await getDirectorBoard(userId, storyId))!.scenes[0].shots
    ).toHaveLength(1);
  });

  it('rejects another story shot and another shot version even for the same owner', async () => {
    const other = (await createDirectorStory(userId, { brief: 'other' }))!.story
      .id;
    await ensureDirectorBoardSeed(userId, other);
    const source = (await getDirectorBoard(userId, storyId))!.scenes[0].shots[0]
      .id;
    const foreignShot = (await getDirectorBoard(userId, other))!.scenes[0]
      .shots[0].id;
    const foreignVersion = await createDirectorShotVersion(
      userId,
      foreignShot,
      { type: 'video', resourceUrl: 'https://media.test/other.mp4' }
    );
    const outcome = await runDirectorStoryCommands(userId, storyId, [
      { op: 'get_shot_versions', shotId: foreignShot },
      { op: 'duplicate_shot', shotId: foreignShot, versionId: foreignVersion! },
      { op: 'duplicate_shot', shotId: source, versionId: foreignVersion! },
    ]);
    expect(outcome!.results.every((r) => !r.ok)).toBe(true);
    expect(
      (await getDirectorBoard(userId, other))!.scenes[0].shots
    ).toHaveLength(1);
    expect(
      (await getDirectorBoard(userId, storyId))!.scenes[0].shots
    ).toHaveLength(1);
    expect(
      await runDirectorStoryCommands(otherUserId, storyId, [
        { op: 'get_shot_versions', shotId: source },
        { op: 'duplicate_shot', shotId: source },
      ])
    ).toBeNull();
    expect(
      (await getDirectorBoard(userId, storyId))!.scenes[0].shots
    ).toHaveLength(1);
  });

  it('批内建景+占位符建镜+改描述,板面即时反映', async () => {
    const outcome = await runDirectorStoryCommands(userId, storyId, [
      { op: 'create_scene', description: 'Opening beat', withShot: true },
      { op: 'create_shot', sceneId: '__CREATED_SCENE__' },
      {
        op: 'update_scene',
        sceneId: '__CREATED_SCENE__',
        description: 'Act 1',
      },
    ]);
    expect(outcome).not.toBeNull();
    expect(outcome!.results.map((r) => r.ok)).toEqual([true, true, true]);

    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes).toHaveLength(2);
    const created = board!.scenes[1];
    expect(created.description).toBe('Act 1');
    expect(created.shots).toHaveLength(2);

    const state = outcome!.state as {
      scenes: { shots: { label: string }[] }[];
    };
    expect(state.scenes).toHaveLength(2);
    expect(state.scenes[1].shots.map((s) => s.label)).toEqual(['2.1', '2.2']);
  });

  it('单条失败不掀桌:坏 id 记 error,后续命令照跑', async () => {
    const outcome = await runDirectorStoryCommands(userId, storyId, [
      { op: 'delete_shot', shotId: 'dsh_missing' },
      { op: 'create_scene', description: 'Still lands' },
    ]);
    expect(outcome!.results[0]).toMatchObject({ ok: false });
    expect(outcome!.results[1]).toMatchObject({ ok: true });
    const board = await getDirectorBoard(userId, storyId);
    expect(board!.scenes).toHaveLength(2);
  });

  it('占位符没有先例可解 → 该条失败', async () => {
    const outcome = await runDirectorStoryCommands(userId, storyId, [
      { op: 'create_shot', sceneId: '__CREATED_SCENE__' },
    ]);
    expect(outcome!.results[0]).toMatchObject({ ok: false });
  });

  it('跨用户:别人的 story 直接 null', async () => {
    expect(
      await runDirectorStoryCommands(otherUserId, storyId, [
        { op: 'get_story_state' },
      ])
    ).toBeNull();
  });

  it('未知 op 在 schema 层拒掉(工具入口逐条校验)', () => {
    const parsed = DirectorStoryCommand.safeParse({ op: 'drop_table' });
    expect(parsed.success).toBe(false);
  });
});
