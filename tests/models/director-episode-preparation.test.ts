import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import { scheduleEpisodeShots } from '@/shared/contracts/director-episode-schedule';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb, userId: string;
const { dispatch, start } = vi.hoisted(() => ({
  dispatch: vi.fn(async () => true),
  start: vi.fn(async () => ({ id: 'prepared-run' })),
}));
vi.mock('@/shared/models/director-production-run', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  startDirectorProduction: start,
}));
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/lib/platform-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchEpisodePreparation: dispatch,
}));
const {
  prepareDirectorEpisode,
  advanceEpisodePreparation,
  repairEpisodeReference,
  resumeEpisodePreparationsWithCredits,
} = await import('@/shared/models/director-episode-preparation');
const { claimDirectorAgentTurn, ensureDirectorAgentSession } = await import(
  '@/shared/models/director-agent'
);
const plan = () =>
  EpisodePreparationInput.parse({
    schemaVersion: 1,
    requestKey: 'episode-1',
    entities: [],
    scenes: [{ key: 'scene', sceneId: 'scene', description: 'existing scene' }],
    shots: [
      {
        key: 'one',
        shotId: 'shot',
        scene: 'scene',
        title: 'Approved shot',
        reuseSpecRevisionId: 'approved',
        cast: [],
        location: null,
        props: [],
        camera: { framing: 'close-up', angle: 'eye level', movement: 'static' },
        action: 'A quiet reaction',
        sourceDurationMs: 5000,
        editDurationMs: 2000,
      },
    ],
    dialogue: [],
    production: {
      imageModelSlug: 'seedream-4.0',
      videoModelSlug: 'minimax-h3-max',
      resolution: '768P',
      budgetLimit: 44000,
      autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
      lipsyncModelSlug: 'kling-lipsync-v1',
      subtitles: true,
    },
  });
beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  dispatch.mockClear();
  start.mockClear();
  await testDb.insert(s.directorProject).values({ id: 'project', userId });
  await testDb.insert(s.directorStory).values({
    id: 'story',
    userId,
    projectId: 'project',
    title: 'Episode',
  });
  await testDb
    .insert(s.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await testDb.insert(s.directorShot).values({
    id: 'shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
    currentSpecRevisionId: 'approved',
    activeVersionId: 'selected-video',
  });
});
it('resumes only credit-blocked preparation after funding and preserves the saved plan', async () => {
  const row = await prepareDirectorEpisode(userId, 'story', plan());
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      error: PRODUCTION_CREDITS_REQUIRED,
      progress: { assets: { 'cast:coat': { jobId: 'already-paid' } } },
    })
    .where(eq(s.directorEpisodePreparation.id, row.id));
  await resumeEpisodePreparationsWithCredits(testDb);
  let [current] = await testDb.select().from(s.directorEpisodePreparation);
  expect(current.state).toBe('failed');
  await testDb.insert(s.credit).values({
    id: 'topup',
    transactionNo: 'topup',
    userId,
    ownerType: 'user',
    ownerId: userId,
    transactionType: 'grant',
    status: 'active',
    credits: 1000,
    remainingCredits: 1000,
  });
  await resumeEpisodePreparationsWithCredits(testDb);
  [current] = await testDb.select().from(s.directorEpisodePreparation);
  expect(current.state).toBe('preparing');
  expect(current.manifest).toEqual(row.manifest);
  expect(current.progress).toEqual({
    assets: { 'cast:coat': { jobId: 'already-paid' } },
  });
  expect(current.budgetStartedAt).toEqual(row.budgetStartedAt);
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'Face identity failed' });
  await resumeEpisodePreparationsWithCredits(testDb);
  [current] = await testDb.select().from(s.directorEpisodePreparation);
  expect(current.state).toBe('failed');
});

it('imports once, preserves selected assets and does not reset the approved funding window', async () => {
  const [a, b] = await Promise.all([
    prepareDirectorEpisode(userId, 'story', plan()),
    prepareDirectorEpisode(userId, 'story', plan()),
  ]);
  expect(a.id).toBe(b.id);
  expect(a.budgetStartedAt).toEqual(b.budgetStartedAt);
  expect(await testDb.select().from(s.directorEpisodePreparation)).toHaveLength(
    1
  );
  expect(await testDb.select().from(s.directorShot)).toMatchObject([
    {
      id: 'shot',
      currentSpecRevisionId: 'approved',
      activeVersionId: 'selected-video',
    },
  ]);
  expect(await testDb.select().from(s.job)).toHaveLength(0);
  const changed = plan();
  changed.production.budgetLimit = 45000;
  await expect(
    prepareDirectorEpisode(userId, 'story', changed)
  ).rejects.toThrow('already has a saved');
  const session = await ensureDirectorAgentSession(userId, 'story');
  expect(await claimDirectorAgentTurn(userId, session!.id)).toBe(false);
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed' })
    .where(eq(s.directorEpisodePreparation.id, a.id));
  expect(await claimDirectorAgentTurn(userId, session!.id)).toBe(false);
});
it('rejects omitted existing shots and foreign scene identities without partial board edits', async () => {
  const omitted = plan();
  delete omitted.shots[0].shotId;
  delete omitted.shots[0].reuseSpecRevisionId;
  await expect(
    prepareDirectorEpisode(userId, 'story', omitted)
  ).rejects.toThrow('every existing shot');
  const foreign = plan();
  foreign.scenes[0].sceneId = 'foreign';
  await expect(
    prepareDirectorEpisode(userId, 'story', foreign)
  ).rejects.toThrow('reused scene');
  expect(await testDb.select().from(s.directorEpisodePreparation)).toHaveLength(
    0
  );
  expect(await testDb.select().from(s.directorShot)).toHaveLength(1);
});
it('adopts an already-created production after a lost preparation acknowledgement', async () => {
  const row = await prepareDirectorEpisode(userId, 'story', plan());
  await testDb.insert(s.directorProductionRun).values({
    id: 'run',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: `episode:${row.id}`,
    requestHash: 'same',
    settings: {},
    budgetLimit: 44000,
  });
  expect(await advanceEpisodePreparation(row.id)).toBe('done');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, row.id));
  expect(after).toMatchObject({
    state: 'running',
    runId: 'run',
    leaseToken: null,
  });
  expect(await testDb.select().from(s.job)).toHaveLength(0);
});
it('fits complete measured speech without stretching silent reaction shots or truncating long lines', () => {
  const shots = [
    { shotId: 'a', sourceDurationMs: 5000, editDurationMs: 2000 },
    { shotId: 'b', sourceDurationMs: 5000, editDurationMs: 1500 },
  ];
  expect(
    scheduleEpisodeShots(shots, [
      { shotId: 'a', offsetMs: 200, durationMs: 3100 },
    ])
  ).toEqual([
    { shotId: 'a', startMs: 0, endMs: 3550 },
    { shotId: 'b', startMs: 3550, endMs: 5050 },
  ]);
  expect(() =>
    scheduleEpisodeShots(shots, [
      { shotId: 'a', offsetMs: 200, durationMs: 5000 },
    ])
  ).toThrow('complete dialogue');
});

it('attaches paid costume references before freezing a new version and preserves the existing library', async () => {
  const { appendCreativeEntityReferences } = await import(
    '@/shared/models/creative-entity'
  );
  const { saveCreativeEntityVersion } = await import(
    '@/shared/models/creative-entity-versions'
  );
  const before = 'https://media.test/coat.png',
    added = 'https://media.test/dress.png';
  await testDb.insert(s.creativeEntity).values({
    id: 'actor',
    userId,
    kind: 'character',
    name: 'Lead',
    refs: JSON.stringify([before]),
    thumbUrl: before,
  });
  const raw = {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      identity: { description: 'Same adult lead', distinguishingFeatures: '' },
      appearances: [
        {
          id: 'dress',
          name: 'Dress',
          description: 'New costume',
          referenceViews: [{ id: 'front', angle: 'front', url: added }],
        },
      ],
      voices: [],
    },
  };
  await expect(saveCreativeEntityVersion(userId, 'actor', raw)).rejects.toThrow(
    'Reference views'
  );
  await Promise.all([
    appendCreativeEntityReferences(userId, 'actor', [added]),
    appendCreativeEntityReferences(userId, 'actor', [added]),
  ]);
  const version = await saveCreativeEntityVersion(userId, 'actor', raw);
  expect(version.spec.appearances[0].referenceViews[0].url).toBe(added);
  const [actor] = await testDb
    .select()
    .from(s.creativeEntity)
    .where(eq(s.creativeEntity.id, 'actor'));
  expect(JSON.parse(actor.refs)).toEqual([before, added]);
  expect(actor.thumbUrl).toBe(before);
  expect(
    await appendCreativeEntityReferences('foreign-owner', 'actor', [
      'https://media.test/foreign.png',
    ])
  ).toBe(false);
  expect(await testDb.select().from(s.job)).toHaveLength(0);
});

it('resumes the complete saved preparation using a paid reference without submitting another image', async () => {
  await testDb
    .update(s.directorShot)
    .set({ currentSpecRevisionId: null, activeVersionId: null })
    .where(eq(s.directorShot.id, 'shot'));
  await testDb.insert(s.creativeEntity).values({
    id: 'actor',
    userId,
    kind: 'character',
    name: 'Lead',
    refs: JSON.stringify(['https://media.test/original.png']),
    originStoryId: 'story',
  });
  const input = plan();
  delete input.shots[0].reuseSpecRevisionId;
  input.shots[0].cast = [{ entity: 'lead', appearance: 'dress' }];
  input.entities = [
    {
      key: 'lead',
      entityId: 'actor',
      name: 'Lead',
      kind: 'character',
      description: 'Same adult protagonist',
      locale: 'zh-CN',
      appearances: [
        {
          key: 'dress',
          description: 'Opaque formal dress',
          prompt: 'Same lead in new dress',
        },
      ],
    },
  ];
  const row = await prepareDirectorEpisode(userId, 'story', input);
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      progress: {
        ...(row.progress as object),
        reviewRepairedReferences: true,
        assets: {
          'lead:dress': {
            jobId: 'already-paid',
            url: 'https://media.test/dress.png',
          },
        },
      },
    })
    .where(eq(s.directorEpisodePreparation.id, row.id));
  await advanceEpisodePreparation(row.id);
  const [reviewPending] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, row.id));
  expect(reviewPending.state).toBe('failed');
  expect(reviewPending.error).toContain('Reference correction complete');
  expect(start).not.toHaveBeenCalled();
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null })
    .where(eq(s.directorEpisodePreparation.id, row.id));
  await advanceEpisodePreparation(row.id);
  const [saved] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, row.id));
  expect(saved).toMatchObject({
    state: 'running',
    error: null,
    runId: 'prepared-run',
    budgetStartedAt: row.budgetStartedAt,
  });
  expect(start).toHaveBeenCalled();
  expect(await testDb.select().from(s.job)).toHaveLength(0);
});

it('repairs only a rejected reference, preserves the funding epoch and rejects duplicate or foreign requests', async () => {
  const input = plan();
  input.entities = [
    {
      key: 'lead',
      name: 'Lead',
      kind: 'character',
      description: 'Adult lead',
      locale: 'zh-CN',
      appearances: [
        {
          key: 'coat',
          description: 'Plain coat',
          prompt: 'Original reference',
        },
      ],
    },
  ];
  const row = await prepareDirectorEpisode(userId, 'story', input);
  const progress = {
    ...(row.progress as object),
    assets: {
      'lead:coat': { jobId: 'paid-job', url: 'https://media.test/coat.jpg' },
      'other:room': { jobId: 'other-job', url: 'https://media.test/room.jpg' },
    },
    entities: {
      lead: { entityId: 'lead-id', versionId: 'old-version' },
      other: { entityId: 'other-id', versionId: 'other-version' },
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', progress })
    .where(eq(s.directorEpisodePreparation.id, row.id));
  const correction = {
    expectedHash: row.inputHash,
    entityKey: 'lead',
    appearanceKey: 'coat',
    prompt: 'Same adult, plain coat with no badges or glasses',
  };
  await expect(
    repairEpisodeReference('someone-else', 'story', correction)
  ).rejects.toThrow('paused preparation');
  const fixed = await repairEpisodeReference(userId, 'story', correction);
  expect(fixed.budgetStartedAt).toEqual(row.budgetStartedAt);
  expect(fixed.manifest.production.budgetLimit).toBe(44000);
  expect(fixed.progress).toMatchObject({
    assets: { 'other:room': progress.assets['other:room'] },
    entities: { other: progress.entities.other },
    reviewRepairedReferences: true,
    referenceRepairs: {
      'lead:coat': {
        count: 1,
        sourceUrl: progress.assets['lead:coat'].url,
        history: [progress.assets['lead:coat']],
      },
    },
  });
  expect(fixed.progress.assets['lead:coat']).toBeUndefined();
  expect(fixed.progress.entities.lead).toBeUndefined();
  expect(fixed.inputHash).not.toBe(row.inputHash);
  await expect(
    repairEpisodeReference(userId, 'story', correction)
  ).rejects.toThrow('paused preparation');
  expect(await testDb.select().from(s.job)).toHaveLength(0);
  const [shot] = await testDb
    .select()
    .from(s.directorShot)
    .where(eq(s.directorShot.id, 'shot'));
  expect(shot.activeVersionId).toBe('selected-video');
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      progress: {
        ...fixed.progress,
        assets: progress.assets,
        referenceRepairs: {
          'lead:coat': {
            count: 2,
            sourceUrl: 'https://media.test/coat.jpg',
            history: [],
          },
        },
      },
    })
    .where(eq(s.directorEpisodePreparation.id, row.id));
  await expect(
    repairEpisodeReference(userId, 'story', {
      ...correction,
      expectedHash: fixed.inputHash,
      prompt: 'Another correction',
    })
  ).rejects.toThrow('rework limit');
});
