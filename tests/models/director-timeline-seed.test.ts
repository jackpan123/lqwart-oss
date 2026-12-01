/**
 * 时间轴的两条**落库契约**(PGlite,跑真实 migrations_postgres 迁移链):
 *
 * ① 新 story 的占位 clip(0077 批,`ensureDirectorBoardSeed`)——
 *    视频轨 `width:250px` @ 50px/s = 整 5 秒,时码 `00:00:05`)。
 *    这条改动会影响**每一条新故事的落库形态**,所以三件事必须真跑一遍:
 *    幂等(重复调用不会种出第二条)、**老 story 不被追写**、
 *    以及占位干完活之后会被回收(不然它会和 agent 铺的第一条镜头重叠)。
 *
 * ② 轨道开关(0077 `director_timeline_track`)—— 行是懒建的,所以要验
 *    「没行 = 全默认」「拨第 2 轨与第 4 轨落的是两条不同的行」
 *    「再拨一次不会把另一位抹回默认」,以及跨用户隔离。
 *
 * 加载期纪律同 director-board.test.ts:`db()` 单例 + schema 都按 postgres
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
  createDirectorShotVersion,
  ensureDirectorBoardSeed,
  getDirectorBoard,
} = await import('@/shared/models/director-board');
const { createDirectorClip, listDirectorClips } = await import(
  '@/shared/models/director-clip'
);
const { listDirectorTimelineTracks, patchDirectorTimelineTrack } = await import(
  '@/shared/models/director-timeline-track'
);

let userId: string;
let storyId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'b' });
  storyId = created!.story.id;
});

const shotClip = (shotId: string, startMs: number, durationMs: number) =>
  ({
    track: 'video',
    kind: 'shot',
    shotId,
    timelineStartMs: startMs,
    durationMs,
    speed: 1,
    volume: 1,
  }) as never;

describe('新 story 的 5s 占位 clip', () => {
  it('种一条,且幂等', async () => {
    await ensureDirectorBoardSeed(userId, storyId);
    await ensureDirectorBoardSeed(userId, storyId);
    const clips = await listDirectorClips(userId, storyId);
    expect(clips).toHaveLength(1);
    expect(clips![0].kind).toBe('shot');
    expect(clips![0].durationMs).toBe(5000);
    expect(clips![0].timelineStartMs).toBe(0);
    expect(clips![0].trackId).toBe(`${storyId}:video`);
    const board = await getDirectorBoard(userId, storyId);
    expect(clips![0].shotId).toBe(board!.scenes[0].shots[0].id);
  });

  it('老 story(已经有场景)一个字都不追写', async () => {
    await createDirectorScene(userId, storyId, { withShot: true });
    await ensureDirectorBoardSeed(userId, storyId);
    expect(await listDirectorClips(userId, storyId)).toHaveLength(0);
  });

  it('视频轨上出现别的 clip 之后,占位被回收', async () => {
    await ensureDirectorBoardSeed(userId, storyId);
    const board = await getDirectorBoard(userId, storyId);
    const scene = await createDirectorScene(userId, storyId, {
      withShot: true,
    });
    await createDirectorClip(userId, storyId, shotClip(scene!.shotId!, 0, 6000));
    expect(await listDirectorClips(userId, storyId)).toHaveLength(2);

    await ensureDirectorBoardSeed(userId, storyId);
    const after = await listDirectorClips(userId, storyId);
    expect(after).toHaveLength(1);
    expect(after![0].shotId).toBe(scene!.shotId);
    expect(board!.scenes[0].shots[0].id).not.toBe(scene!.shotId);
  });

  it('长得一模一样的真 clip(0 起 / 5 秒 / 镜头还没生成)不会被误删', async () => {
    await ensureDirectorBoardSeed(userId, storyId);
    const scene = await createDirectorScene(userId, storyId, {
      withShot: true,
    });
    const realId = await createDirectorClip(
      userId,
      storyId,
      shotClip(scene!.shotId!, 0, 5000)
    );
    await ensureDirectorBoardSeed(userId, storyId);
    const after = await listDirectorClips(userId, storyId);
    expect(after!.map((c) => c.id)).toEqual([realId]);
  });

  it('占位镜头已经落上画面了就不回收(它不再是占位)', async () => {
    await ensureDirectorBoardSeed(userId, storyId);
    const board = await getDirectorBoard(userId, storyId);
    await createDirectorShotVersion(userId, board!.scenes[0].shots[0].id, {
      type: 'video',
      resourceUrl: 'https://media.test/a.mp4',
    } as never);
    const scene = await createDirectorScene(userId, storyId, {
      withShot: true,
    });
    await createDirectorClip(
      userId,
      storyId,
      shotClip(scene!.shotId!, 6000, 6000)
    );
    await ensureDirectorBoardSeed(userId, storyId);
    expect(await listDirectorClips(userId, storyId)).toHaveLength(2);
  });
});

describe('轨道开关(懒建行)', () => {
  it('没行 = 四条全开;拨第 2 轨与第 4 轨落的是不同的行', async () => {
    const before = await listDirectorTimelineTracks(userId, storyId);
    expect(before!.map((t) => t.track)).toEqual([
      'video',
      'bgm',
      'vo',
      'captions',
    ]);
    expect(before!.every((t) => !t.muted && !t.hidden)).toBe(true);

    await patchDirectorTimelineTrack(userId, `${storyId}:bgm`, { muted: true });
    await patchDirectorTimelineTrack(userId, `${storyId}:captions`, {
      hidden: true,
    });
    const after = await listDirectorTimelineTracks(userId, storyId);
    expect(after!.find((t) => t.track === 'bgm')!.muted).toBe(true);
    expect(after!.find((t) => t.track === 'bgm')!.hidden).toBe(false);
    expect(after!.find((t) => t.track === 'captions')!.hidden).toBe(true);
    expect(after!.find((t) => t.track === 'vo')!.muted).toBe(false);
  });

  it('再拨一位走 update 分支,另一位不被抹回默认', async () => {
    await patchDirectorTimelineTrack(userId, `${storyId}:bgm`, { muted: true });
    await patchDirectorTimelineTrack(userId, `${storyId}:bgm`, {
      hidden: true,
    });
    const tracks = await listDirectorTimelineTracks(userId, storyId);
    expect(tracks!.find((t) => t.track === 'bgm')!.muted).toBe(true);
    expect(tracks!.find((t) => t.track === 'bgm')!.hidden).toBe(true);
  });

  it('别人的 story / 认不出的 trackId 一律 null', async () => {
    const other = await seedUser(testDb);
    expect(
      await patchDirectorTimelineTrack(other, `${storyId}:bgm`, { muted: true })
    ).toBeNull();
    expect(
      await patchDirectorTimelineTrack(userId, `${storyId}:nope`, {
        muted: true,
      })
    ).toBeNull();
    expect(await listDirectorTimelineTracks(other, storyId)).toBeNull();
  });
});
