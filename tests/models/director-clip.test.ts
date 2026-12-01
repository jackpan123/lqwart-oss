/**
 * Director 时间线 clip(P5a,0058)的 SQL 半边(PGlite,真实迁移链):
 * 三 kind 建 clip、同轨分数索引插入位与重排、裁剪/变速/字幕补丁、
 * 软删、跨用户隔离、上限闸。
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
vi.mock('@/shared/models/user', () => ({
  getSignUser: async () => ({ id: userId }),
}));

const { directorTrackId, DirectorClipCreateInput } = await import(
  '@/shared/contracts/director'
);
const { POST: createClipPost } = await import(
  '@/app/api/director/stories/[id]/clips/route'
);
const { createDirectorStory } = await import('@/shared/models/director');
const { ensureDirectorBoardSeed, getDirectorBoard } = await import(
  '@/shared/models/director-board'
);
const {
  createDirectorClip,
  listDirectorClips,
  patchDirectorClip,
  softDeleteDirectorClip,
} = await import('@/shared/models/director-clip');

let userId: string;
let otherUserId: string;
let storyId: string;
let shotId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'clip brief' });
  storyId = created!.story.id;
  await ensureDirectorBoardSeed(userId, storyId);
  const board = await getDirectorBoard(userId, storyId);
  shotId = board!.scenes[0].shots[0].id;
  /*     director-timeline-seed.test.ts)。这一组用例量的是 clip 读写面本身,
     先把占位清掉,免得每条断言都要减去它。 */
  for (const clip of (await listDirectorClips(userId, storyId)) ?? []) {
    await softDeleteDirectorClip(userId, clip.id);
  }
});

describe('createDirectorClip + listDirectorClips', () => {
  it('三 kind 各落各轨;track_id = {storyId}:{name};同轨按分数索引序', async () => {
    const v1 = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 0,
      sourceInMs: 0,
      sourceOutMs: 5000,
      speed: 1,
      volume: 1,
    });
    const v2 = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 5000,
      speed: 1,
      volume: 1,
    });
    const bgm = await createDirectorClip(userId, storyId, {
      track: 'bgm',
      kind: 'resource',
      resourceUrl: 'https://media.test/bgm.mp3',
      resourceType: 'audio',
      timelineStartMs: 0,
      speed: 1,
      volume: 1,
    });
    const cap = await createDirectorClip(userId, storyId, {
      track: 'captions',
      kind: 'text',
      text: 'By dusk…',
      durationMs: 3800,
      timelineStartMs: 11200,
      speed: 1,
      volume: 1,
      style: { fontFamily: 'Inter', fontSize: 24 },
      position: { x: 0.5, y: 0.9 },
    });
    expect([v1, v2, bgm, cap].every(Boolean)).toBe(true);

    const clips = (await listDirectorClips(userId, storyId))!;
    expect(clips).toHaveLength(4);
    const video = clips.filter(
      (c) => c.trackId === directorTrackId(storyId, 'video')
    );
    expect(video.map((c) => c.id)).toEqual([v1, v2]);
    expect(video[0].order < video[1].order).toBe(true);

    const caption = clips.find((c) => c.kind === 'text')!;
    expect(caption.text).toBe('By dusk…');
    expect(caption.durationMs).toBe(3800);
    expect(caption.style).toMatchObject({ fontFamily: 'Inter' });
    expect(caption.position).toEqual({ x: 0.5, y: 0.9 });
  });

  it('afterClipId 插入位 + 重排锚点', async () => {
    const a = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 0,
      speed: 1,
      volume: 1,
    });
    const b = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 1,
      speed: 1,
      volume: 1,
    });
    const mid = await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      afterClipId: a!,
      timelineStartMs: 2,
      speed: 1,
      volume: 1,
    });
    let order = (await listDirectorClips(userId, storyId))!.map((c) => c.id);
    expect(order).toEqual([a, mid, b]);

    // 把 b 移到 a 前面。
    expect(await patchDirectorClip(userId, b!, { beforeClipId: a })).toBe(true);
    order = (await listDirectorClips(userId, storyId))!.map((c) => c.id);
    expect(order).toEqual([b, a, mid]);
  });

  it('裁剪/变速/字幕补丁真生效;软删后读面消失', async () => {
    const id = (await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 0,
      sourceInMs: 0,
      sourceOutMs: 5000,
      speed: 1,
      volume: 1,
    }))!;
    expect(
      await patchDirectorClip(userId, id, {
        sourceInMs: 500,
        sourceOutMs: 4000,
        speed: 1.5,
        timelineStartMs: 250,
      })
    ).toBe(true);
    const [clip] = (await listDirectorClips(userId, storyId))!;
    expect(clip).toMatchObject({
      sourceInMs: 500,
      sourceOutMs: 4000,
      speed: 1.5,
      timelineStartMs: 250,
    });

    expect(await softDeleteDirectorClip(userId, id)).toBe(true);
    expect(await listDirectorClips(userId, storyId)).toHaveLength(0);
  });

  it('跨用户隔离:建/读/改/删全部拿不到', async () => {
    const id = (await createDirectorClip(userId, storyId, {
      track: 'video',
      kind: 'shot',
      shotId,
      timelineStartMs: 0,
      speed: 1,
      volume: 1,
    }))!;
    expect(
      await createDirectorClip(otherUserId, storyId, {
        track: 'video',
        kind: 'shot',
        shotId,
        timelineStartMs: 0,
        speed: 1,
        volume: 1,
      })
    ).toBeNull();
    expect(await listDirectorClips(otherUserId, storyId)).toBeNull();
    expect(await patchDirectorClip(otherUserId, id, { speed: 2 })).toBe(false);
    expect(await softDeleteDirectorClip(otherUserId, id)).toBe(false);
  });
});

describe('real clip creation entry for reused pictures', () => {
  it('POST accepts an explicit image hold and a video resource, with actual persisted timing', async () => {
    const imageInput = {
      track: 'video',
      kind: 'resource',
      resourceType: 'image',
      resourceUrl: 'https://media.example.com/approved-frame.jpg',
      timelineStartMs: 2000,
      durationMs: 4200,
    };
    const response = await createClipPost(
      new Request('https://example.com/api/director/stories/s/clips', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(imageInput),
      }),
      { params: Promise.resolve({ id: storyId }) }
    );
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(
      (await listDirectorClips(userId, storyId))?.find(
        (c) => c.id === result.data.clipId
      )
    ).toMatchObject({
      kind: 'resource',
      resourceType: 'image',
      shotId: null,
      timelineStartMs: 2000,
      durationMs: 4200,
      sourceInMs: null,
      sourceOutMs: null,
      speed: 1,
    });
    const videoInput = DirectorClipCreateInput.parse({
      ...imageInput,
      resourceType: 'video',
      resourceUrl: 'https://media.example.com/approved.mp4',
      sourceInMs: 500,
      sourceOutMs: 2500,
      speed: 2,
    });
    expect(await createDirectorClip(userId, storyId, videoInput)).toBeTypeOf(
      'string'
    );
    expect(
      await patchDirectorClip(userId, result.data.clipId, {
        sourceInMs: 0,
        sourceOutMs: 1000,
      })
    ).toBe(false);
    expect(
      await patchDirectorClip(userId, result.data.clipId, { speed: 2 })
    ).toBe(false);
    expect(
      await patchDirectorClip(userId, result.data.clipId, { durationMs: 3000 })
    ).toBe(true);
  });
  it('shared creation input and POST reject ambiguous or source-trimmed images', async () => {
    const base = {
      track: 'video',
      kind: 'resource',
      resourceType: 'image',
      resourceUrl: 'https://media.example.com/frame.jpg',
      timelineStartMs: 0,
      durationMs: 1000,
    };
    for (const input of [
      { ...base, durationMs: undefined },
      { ...base, sourceInMs: 0 },
      { ...base, sourceOutMs: 1000 },
      { ...base, speed: 2 },
      { ...base, resourceType: 'audio' },
    ]) {
      expect(DirectorClipCreateInput.safeParse(input).success).toBe(false);
      const response = await createClipPost(
        new Request('https://example.com/api/director/stories/s/clips', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        }),
        { params: Promise.resolve({ id: storyId }) }
      );
      expect(response.status).toBe(400);
    }
    expect(await listDirectorClips(userId, storyId)).toEqual([]);
  });
});
