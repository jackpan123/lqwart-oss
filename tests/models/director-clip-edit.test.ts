import { eq } from 'drizzle-orm';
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
const { ensureDirectorBoardSeed, getDirectorBoard } = await import(
  '@/shared/models/director-board'
);
const { listDirectorClips, softDeleteDirectorClip, patchDirectorClip } =
  await import('@/shared/models/director-clip');
const { applyDirectorClipEdit } = await import(
  '@/shared/models/director-clip-edit'
);
const { inverseClipEdit } = await import(
  '@/shared/contracts/director-clip-edit'
);
const { planInlineVideoEdit } = await import(
  '@/shared/lib/director-inline-video-edit'
);
const { directorClip, directorProductionRun } = await import(
  '@/config/db/schema.postgres'
);
let userId: string, otherUserId: string, storyId: string, shotId: string;
beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  storyId = (await createDirectorStory(userId, { brief: 'edit test' }))!.story
    .id;
  await ensureDirectorBoardSeed(userId, storyId);
  shotId = (await getDirectorBoard(userId, storyId))!.scenes[0].shots[0].id;
  for (const c of (await listDirectorClips(userId, storyId)) ?? [])
    await softDeleteDirectorClip(userId, c.id);
});
const plan = (kind: 'split' | 'audio' = 'split') =>
  planInlineVideoEdit({
    kind,
    shotId,
    url: 'https://media.example.com/test.mp4',
    totalMs: 4042,
    splitMs: 2021,
    clips: [],
    leftId: 'dcl_left',
    rightId: 'dcl_right',
  });
describe('atomic inline video edits', () => {
  it('splits, retries without duplicates, undoes and redoes without changing shots', async () => {
    const before = await getDirectorBoard(userId, storyId),
      edit = plan();
    expect(await applyDirectorClipEdit(userId, storyId, edit)).toBe(true);
    expect(await applyDirectorClipEdit(userId, storyId, edit)).toBe(true);
    let clips = (await listDirectorClips(userId, storyId))!;
    expect(
      clips.map((c) => [c.id, c.sourceInMs, c.sourceOutMs, c.timelineStartMs])
    ).toEqual([
      ['dcl_left', 0, 2021, 0],
      ['dcl_right', 2021, 4042, 2021],
    ]);
    expect(
      await applyDirectorClipEdit(userId, storyId, inverseClipEdit(edit))
    ).toBe(true);
    expect(await listDirectorClips(userId, storyId)).toEqual([]);
    expect(await applyDirectorClipEdit(userId, storyId, edit)).toBe(true);
    expect(await getDirectorBoard(userId, storyId)).toEqual(before);
  });
  it('splits a trimmed, sped-up occurrence without changing other occurrences', async () => {
    await applyDirectorClipEdit(userId, storyId, plan());
    await patchDirectorClip(userId, 'dcl_left', { sourceInMs: 500, speed: 2 });
    const clips = (await listDirectorClips(userId, storyId))!;
    const edit = planInlineVideoEdit({
      kind: 'split',
      clip: clips[0],
      shotId,
      url: 'https://media.example.com/test.mp4',
      totalMs: 4042,
      splitMs: 1000,
      clips,
      leftId: 'dcl_unused',
      rightId: 'dcl_third',
    });
    expect(await applyDirectorClipEdit(userId, storyId, edit)).toBe(true);
    const after = (await listDirectorClips(userId, storyId))!;
    expect(after.find((c) => c.id === 'dcl_third')).toMatchObject({
      timelineStartMs: 250,
      sourceInMs: 1000,
      sourceOutMs: 2021,
      speed: 2,
    });
    expect(after.find((c) => c.id === 'dcl_right')).toEqual(clips[1]);
    expect(
      await applyDirectorClipEdit(userId, storyId, inverseClipEdit(edit))
    ).toBe(true);
    expect(await listDirectorClips(userId, storyId)).toEqual(clips);
  });
  it('rejects stale multi-clip edits without changing either half', async () => {
    const edit = plan();
    await applyDirectorClipEdit(userId, storyId, edit);
    await patchDirectorClip(userId, 'dcl_left', { volume: 0.4 });
    const before = await listDirectorClips(userId, storyId);
    expect(
      await applyDirectorClipEdit(userId, storyId, inverseClipEdit(edit))
    ).toBe(false);
    expect(await listDirectorClips(userId, storyId)).toEqual(before);
  });
  it('separates audio with identical timing and restores the original volume on undo', async () => {
    const edit = plan('audio');
    expect(await applyDirectorClipEdit(userId, storyId, edit)).toBe(true);
    const clips = (await listDirectorClips(userId, storyId))!;
    expect(clips.find((c) => c.id === 'dcl_left')).toMatchObject({
      volume: 0,
      sourceInMs: 0,
      sourceOutMs: 4042,
    });
    expect(clips.find((c) => c.id === 'dcl_right')).toMatchObject({
      trackId: `${storyId}:vo`,
      resourceType: 'audio',
      resourceUrl: 'https://media.example.com/test.mp4',
      volume: 1,
      sourceInMs: 0,
      sourceOutMs: 4042,
    });
    expect(
      await applyDirectorClipEdit(userId, storyId, inverseClipEdit(edit))
    ).toBe(true);
    expect(await listDirectorClips(userId, storyId)).toEqual([]);
  });
  it('rejects cross-user edits, invalid shot references and active productions', async () => {
    expect(await applyDirectorClipEdit(otherUserId, storyId, plan())).toBe(
      false
    );
    const invalid = plan();
    invalid.changes[1].next!.shotId = 'missing';
    expect(await applyDirectorClipEdit(userId, storyId, invalid)).toBe(false);
    expect(await listDirectorClips(userId, storyId)).toEqual([]);
    await testDb
      .insert(directorProductionRun)
      .values({
        id: 'run',
        userId,
        storyId,
        billingOwnerType: 'user',
        billingOwnerId: userId,
        requestKey: 'test',
        requestHash: 'test',
        settings: {},
        budgetLimit: 1,
        status: 'running',
      });
    expect(await applyDirectorClipEdit(userId, storyId, plan())).toBe(false);
    expect(await listDirectorClips(userId, storyId)).toEqual([]);
  });
  it('rolls back the first change if the second insert fails', async () => {
    // A constraint on the test table simulates a storage failure after the first write.
    const { sql } = await import('drizzle-orm');
    await testDb.execute(
      sql`ALTER TABLE director_clip ADD CONSTRAINT reject_right CHECK (id <> 'dcl_right')`
    );
    await expect(
      applyDirectorClipEdit(userId, storyId, plan())
    ).rejects.toThrow();
    expect(await listDirectorClips(userId, storyId)).toEqual([]);
    expect(
      await testDb
        .select()
        .from(directorClip)
        .where(eq(directorClip.id, 'dcl_left'))
    ).toEqual([]);
  });
});
