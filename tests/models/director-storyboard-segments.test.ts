import { and, eq, isNull } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import type { DirectorSegmentCut } from '@/shared/contracts/director-scene-plan';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

/**
 * LQW-326 多图参考分镜段(ADR 0011):set_storyboard_segments 的写面 ——
 * 复用 / 新建 / 软删看板镜头行、「分镜 N」全片连续编号、multi_ref 计划落库、
 * 不删有版本或在时间线上的镜头,以及段视频参考图与映射头。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { setDirectorStoryboardSegments, segmentVideoReferences } = await import(
  '@/shared/models/director-storyboard-segments'
);
const { getDirectorScenePlan } = await import(
  '@/shared/models/director-scene-plan'
);

let userId: string;
const model = {
  name: 'Seedance 2.5',
  maxImages: 30,
  durations: [4, 8, 12, 15],
};

const cut = (index: number, action: string): DirectorSegmentCut => ({
  index,
  framing: '中景',
  camera: '固定机位平视',
  action,
});

function segment(durationSec: number, cuts: number, characters = ['lin']) {
  return {
    durationSec,
    characterAnchorIds: characters,
    cuts: Array.from({ length: cuts }, (_, i) => cut(i + 1, `动作 ${i + 1}`)),
    stateChange: '林晚在雨夜等待',
  };
}

async function liveShots(sceneId: string) {
  return testDb
    .select({
      id: schema.directorShot.id,
      title: schema.directorShot.title,
      sortOrder: schema.directorShot.sortOrder,
    })
    .from(schema.directorShot)
    .where(
      and(
        eq(schema.directorShot.sceneId, sceneId),
        isNull(schema.directorShot.deletedAt)
      )
    )
    .then((rows) =>
      [...rows].sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : 1))
    );
}

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .insert(schema.directorProject)
    .values({ id: 'p', userId, name: 'film' });
  await testDb.insert(schema.directorStory).values({
    id: 'story',
    userId,
    projectId: 'p',
    storyboardPlan: {
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
      resolution: '720p',
    },
  });
  await testDb.insert(schema.directorScene).values([
    { id: 'scene1', userId, storyId: 'story', sortOrder: 'a0' },
    { id: 'scene2', userId, storyId: 'story', sortOrder: 'a1' },
  ]);
  /* 剧本阶段留下的三个空镜头;第一个挂着新项目的 5 秒占位 clip。 */
  await testDb.insert(schema.directorShot).values([
    { id: 's1', userId, storyId: 'story', sceneId: 'scene1', sortOrder: 'a0' },
    { id: 's2', userId, storyId: 'story', sceneId: 'scene1', sortOrder: 'a1' },
    { id: 's3', userId, storyId: 'story', sceneId: 'scene1', sortOrder: 'a2' },
  ]);
  await testDb.insert(schema.directorClip).values({
    id: 'seed',
    userId,
    storyId: 'story',
    trackId: 'story:video',
    kind: 'shot',
    shotId: 's1',
    sortOrder: 'a0',
    timelineStartMs: 0,
    durationMs: 5000,
    sourceInMs: 0,
    sourceOutMs: 5000,
    seedPlaceholder: true,
  });
  await testDb.insert(schema.creativeEntity).values([
    {
      id: 'store',
      userId,
      kind: 'world',
      name: '“晚安”便利店内部',
      refs: JSON.stringify(['https://media.test/store.png']),
      viewRefs: { multi_view: 'https://media.test/store-views.png' },
    },
    {
      id: 'lin',
      userId,
      kind: 'character',
      name: '林晚',
      refs: JSON.stringify(['https://media.test/lin.png']),
    },
    {
      id: 'chen',
      userId,
      kind: 'character',
      name: '老陈',
      refs: JSON.stringify(['https://media.test/chen.png']),
    },
    { id: 'nophoto', userId, kind: 'character', name: '陈默' },
  ]);
  await testDb.insert(schema.directorStoryEntity).values(
    ['store', 'lin', 'chen', 'nophoto'].map((entityId) => ({
      id: `bind-${entityId}`,
      userId,
      storyId: 'story',
      entityId,
    }))
  );
});

describe('setDirectorStoryboardSegments', () => {
  it('rejects a conflicting hairstyle/wardrobe before modifying the saved plan', async () => {
    const before = await liveShots('scene1');
    const result = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [
          {
            ...segment(15, 4),
            videoPrompt: '林晚固定造型:黑短发、深色针织外套、便利店围裙',
          },
        ],
      },
      model
    );
    expect(result).toMatchObject({
      ok: false,
      error: 'character_reference_conflict',
    });
    expect(await liveShots('scene1')).toEqual(before);
    expect(await getDirectorScenePlan(userId, 'story', 'scene1')).toBeNull();
  });

  it('builds quotes from requested unfinished segments and authoritative durations', async () => {
    const { prepareSegmentQuote } = await import(
      '@/shared/models/director-segment-quote'
    );
    await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [15, 8, 12].map((duration) => ({
          ...segment(duration, 2),
          videoPrompt: '林晚擦拭柜台。',
        })),
      },
      model
    );
    await testDb.insert(schema.directorShotVersion).values({
      id: 'v1',
      userId,
      storyId: 'story',
      shotId: 's1',
      type: 'video',
      resourceUrl: 'https://media.test/v.mp4',
    });
    const proposed = [1, 2, 3].map((n) => ({
      label: `分镜 ${n}`,
      canonicalModelId: 'seedance-2.5',
      capability: 'video.ref2v',
      input: { duration: 60 },
    }));
    const first = await prepareSegmentQuote(
      userId,
      'story',
      proposed,
      '满意，请先生成1个分镜视频'
    );
    expect(first.ok).toBe(true);
    if (first.ok)
      expect(first.items).toMatchObject([
        {
          label: '分镜 2 · 8 秒',
          input: {
            duration: 8,
            directorSegment: { shotId: 's2', versionIds: [] },
          },
        },
      ]);
    const named = await prepareSegmentQuote(
      userId,
      'story',
      proposed,
      '生成分镜 1、3'
    );
    expect(named.ok).toBe(true);
    if (named.ok) {
      expect(named.items).toHaveLength(1);
      expect(named.items[0].input).toMatchObject({
        shotId: 's3',
        duration: 12,
      });
      expect(named.skipped).toContain(1);
    }
    const redo = await prepareSegmentQuote(
      userId,
      'story',
      proposed,
      '重拍分镜 1'
    );
    expect(redo.ok).toBe(true);
    if (redo.ok)
      expect(redo.items).toMatchObject([
        { input: { directorSegment: { shotId: 's1', versionIds: ['v1'] } } },
      ]);
  });
  it('reuses empty rows in order, soft-deletes the spare one and saves a multi-ref plan', async () => {
    const result = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [
          segment(15, 4, ['lin', 'chen']),
          segment(8, 2, ['lin', 'chen']),
        ],
      },
      model
    );
    expect(result).toMatchObject({
      ok: true,
      totalDurationSec: 23,
      segments: [
        { title: '分镜 1', shotId: 's1', durationSec: 15, cuts: 4 },
        { title: '分镜 2', shotId: 's2', durationSec: 8, cuts: 2 },
      ],
    });
    expect(await liveShots('scene1')).toEqual([
      expect.objectContaining({ id: 's1', title: '分镜 1' }),
      expect.objectContaining({ id: 's2', title: '分镜 2' }),
    ]);
    const plan = await getDirectorScenePlan(userId, 'story', 'scene1');
    expect(plan).toMatchObject({
      mode: 'multi_ref',
      sceneStartMs: 0,
      targetDurationMs: 23_000,
      audio: [],
      shots: [
        {
          shotId: 's1',
          startMs: 0,
          endMs: 15_000,
          referenceVersionIds: [],
          dialogueClipIds: [],
          segment: { durationSec: 15 },
        },
        { shotId: 's2', startMs: 15_000, endMs: 23_000 },
      ],
    });
    expect(plan?.shots[0].segment?.cuts).toHaveLength(4);
    expect(
      plan?.shots[0].segment?.referenceImages?.map((image) => image.role)
    ).toEqual(['scene', 'character', 'character', 'scene_view']);
    /* 不付费:没有任何作业。 */
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
  });

  it('creates rows when needed and numbers segments continuously across scenes', async () => {
    await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      { locationAnchorId: 'store', segments: [segment(15, 4), segment(8, 2)] },
      model
    );
    const second = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene2',
      {
        locationAnchorId: 'store',
        segments: [segment(12, 3), segment(15, 5), segment(4, 1)],
      },
      model
    );
    expect(second).toMatchObject({
      ok: true,
      segments: [{ title: '分镜 3' }, { title: '分镜 4' }, { title: '分镜 5' }],
    });
    const rows = await liveShots('scene2');
    expect(rows.map((row) => row.title)).toEqual([
      '分镜 3',
      '分镜 4',
      '分镜 5',
    ]);
    /* 第二场从第一场计划的末尾接上。 */
    expect(
      (await getDirectorScenePlan(userId, 'story', 'scene2'))?.sceneStartMs
    ).toBe(23_000);
    /* 第一场改成三段:后面场景的编号随之顺延。 */
    await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [segment(8, 2), segment(8, 2), segment(8, 2)],
      },
      model
    );
    expect((await liveShots('scene2')).map((row) => row.title)).toEqual([
      '分镜 4',
      '分镜 5',
      '分镜 6',
    ]);
  });

  it('refuses unsupported lengths, unknown anchors and missing main images before touching the board', async () => {
    const before = await liveShots('scene1');
    expect(
      await setDirectorStoryboardSegments(
        userId,
        'story',
        'scene1',
        { locationAnchorId: 'store', segments: [segment(40, 2)] },
        model
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(
      await setDirectorStoryboardSegments(
        userId,
        'story',
        'scene1',
        { locationAnchorId: 'lin', segments: [segment(15, 2)] },
        model
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(
      await setDirectorStoryboardSegments(
        userId,
        'story',
        'scene1',
        { locationAnchorId: 'store', segments: [segment(15, 2, ['nophoto'])] },
        model
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(
      await setDirectorStoryboardSegments(
        userId,
        'story',
        'scene1',
        {
          locationAnchorId: 'store',
          segments: [segment(15, 2, ['lin', 'chen'])],
        },
        { ...model, maxImages: 2 }
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(await liveShots('scene1')).toEqual(before);
    expect(await getDirectorScenePlan(userId, 'story', 'scene1')).toBeNull();
  });

  it('never deletes a row with a version: re-splitting is refused, same-count rewrites are allowed', async () => {
    await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      { locationAnchorId: 'store', segments: [segment(15, 4), segment(8, 2)] },
      model
    );
    await testDb.insert(schema.directorShotVersion).values({
      id: 'video1',
      userId,
      storyId: 'story',
      shotId: 's1',
      type: 'video',
      resourceUrl: 'https://media.test/seg1.mp4',
    });
    expect(
      await setDirectorStoryboardSegments(
        userId,
        'story',
        'scene1',
        { locationAnchorId: 'store', segments: [segment(15, 4)] },
        model
      )
    ).toMatchObject({ ok: false, error: 'has_footage' });
    expect((await liveShots('scene1')).map((row) => row.id)).toEqual([
      's1',
      's2',
    ]);
    const rewritten = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [
          { ...segment(15, 4), videoPrompt: '镜头1：林晚擦拭柜台。' },
          { ...segment(8, 2), videoPrompt: '镜头1：老陈推门进店。' },
        ],
      },
      model
    );
    expect(rewritten).toMatchObject({
      ok: true,
      segments: [
        { shotId: 's1', hasVideoPrompt: true },
        { shotId: 's2', hasVideoPrompt: true },
      ],
    });
    const plan = await getDirectorScenePlan(userId, 'story', 'scene1');
    expect(plan?.shots[1].segment?.videoPrompt).toBe('镜头1：老陈推门进店。');
  });

  it('keeps an empty row that sits on the timeline instead of deleting it', async () => {
    await testDb.insert(schema.directorClip).values({
      id: 'onTimeline',
      userId,
      storyId: 'story',
      trackId: 'story:video',
      kind: 'shot',
      shotId: 's3',
      sortOrder: 'a1',
      timelineStartMs: 5000,
      durationMs: 5000,
    });
    expect(
      await setDirectorStoryboardSegments(
        userId,
        'story',
        'scene1',
        { locationAnchorId: 'store', segments: [segment(15, 4)] },
        model
      )
    ).toMatchObject({ ok: false, error: 'on_timeline' });
    expect((await liveShots('scene1')).map((row) => row.id)).toEqual([
      's1',
      's2',
      's3',
    ]);
  });
});

describe('segmentVideoReferences', () => {
  const images = [
    {
      role: 'scene' as const,
      anchorId: 'store',
      name: '便利店',
      url: 'https://media.test/store.png',
    },
    {
      role: 'character' as const,
      anchorId: 'lin',
      name: '林晚',
      url: 'https://media.test/lin.png',
    },
    {
      role: 'character' as const,
      anchorId: 'chen',
      name: '老陈',
      url: 'https://media.test/chen.png',
    },
    {
      role: 'scene_view' as const,
      anchorId: 'store',
      name: '便利店',
      url: 'https://media.test/store-views.png',
    },
  ];

  it('maps 图1 to the scene, 图2+ to characters and adds the multi-view when there is room', () => {
    expect(segmentVideoReferences(images, 30, [images[3].url])).toEqual({
      ok: true,
      urls: [
        'https://media.test/store.png',
        'https://media.test/lin.png',
        'https://media.test/chen.png',
        'https://media.test/store-views.png',
      ],
      header: expect.stringContaining(
        '角色参考：@图2是「林晚」；@图3是「老陈」\n场景参考：@图1是「便利店」；@图4是「便利店」的多视角图'
      ),
    });
    expect(segmentVideoReferences(images, 3)).toMatchObject({
      ok: true,
      urls: [
        'https://media.test/store.png',
        'https://media.test/lin.png',
        'https://media.test/chen.png',
      ],
      header: expect.stringContaining(
        '角色参考：@图2是「林晚」；@图3是「老陈」\n场景参考：@图1是「便利店」'
      ),
    });
    expect(segmentVideoReferences(images, 2)).toMatchObject({ ok: false });
    expect(segmentVideoReferences(images.slice(1), 30)).toMatchObject({
      ok: false,
    });
  });
});

describe('free continuity edits', () => {
  it('applies live owned references and the continuity header to manual submissions, without accepting a job', async () => {
    const { prepareDirectorSegmentInput } = await import(
      '@/shared/models/director-segment-input'
    );
    const saved = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [{ ...segment(4, 1), videoPrompt: '林晚点头' }],
      },
      model
    );
    if (!saved.ok) throw new Error(saved.message);
    const params = {
      userId,
      storyId: 'story',
      shotId: saved.segments[0].shotId,
      input: {
        prompt: '林晚点头',
        imageUrls: ['https://outside.test/wrong.png'],
      },
      referenceImages: { field: 'imageUrls', max: 3 },
    };
    const result = await prepareDirectorSegmentInput(params);
    expect(result.imageUrls).toEqual([
      'https://media.test/store.png',
      'https://media.test/lin.png',
    ]);
    expect(result.prompt).toContain('[LQW_CONTINUITY]');
    const canonical = await prepareDirectorSegmentInput({
      ...params,
      referenceImages: {
        field: 'visualReferences',
        max: 3,
        aliases: ['imageUrls'],
      },
    });
    expect(canonical.imageUrls).toBeUndefined();
    expect(canonical.visualReferences).toEqual(result.imageUrls);
    expect(result.prompt).toContain('林晚点头');
    expect(result.prompt).toContain('不镜像场景');
    await expect(
      prepareDirectorSegmentInput({
        ...params,
        input: { prompt: '林晚穿红色外套' },
      })
    ).rejects.toThrow('appearance');
    await expect(
      prepareDirectorSegmentInput({
        ...params,
        referenceImages: { field: 'imageUrls', max: 1 },
      })
    ).rejects.toThrow('at most 1');
    const preparedAgain = await prepareDirectorSegmentInput({
      ...params,
      input: result,
    });
    expect(preparedAgain.prompt).toEqual(result.prompt);
  });

  it('saves only the owned plan, rejects stale edits, and preserves settings through an Agent rewrite', async () => {
    const { saveDirectorContinuity } = await import(
      '@/shared/models/director-continuity'
    );
    const saved = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      { locationAnchorId: 'store', segments: [segment(4, 1)] },
      model
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const plan = await getDirectorScenePlan(userId, 'story', 'scene1');
    if (!plan) throw new Error('missing plan');
    const input = {
      storyId: 'story',
      shotId: saved.segments[0].shotId,
      expectedSavedAt: plan.savedAt,
      continuity: {
        lockedFacts: [{ key: '时钟', value: '8:38' }],
        reviewedViewUrls: [],
      },
      segmentContinuity: {
        opening: [],
        closing: [{ key: '林晚位置', value: '柜台内侧' }],
      },
    };
    expect(
      await saveDirectorContinuity('another-user', 'scene1', input)
    ).toMatchObject({ ok: false, code: 'not_found' });
    expect(
      await saveDirectorContinuity(userId, 'scene1', {
        ...input,
        continuity: {
          ...input.continuity,
          reviewedViewUrls: ['https://outside.test/image.jpg'],
        },
      })
    ).toMatchObject({ ok: false, code: 'validation' });
    expect(await saveDirectorContinuity(userId, 'scene1', input)).toMatchObject(
      { ok: true }
    );
    expect(await saveDirectorContinuity(userId, 'scene1', input)).toMatchObject(
      { ok: false, code: 'conflict' }
    );
    const rewritten = await setDirectorStoryboardSegments(
      userId,
      'story',
      'scene1',
      {
        locationAnchorId: 'store',
        segments: [{ ...segment(4, 1), videoPrompt: '林晚点头' }],
      },
      model
    );
    expect(rewritten.ok).toBe(true);
    const next = await getDirectorScenePlan(userId, 'story', 'scene1');
    expect(next?.continuity).toEqual(input.continuity);
    expect(next?.shots[0].segment?.continuity).toEqual(input.segmentContinuity);
  });
});
