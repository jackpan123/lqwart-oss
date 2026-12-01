import { RecastReviewError } from '@/platform/production/reference-review';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import {
  recastRunRequestKey,
  selectRecastCandidate,
  type RecastCandidate,
  type RecastProgress,
  type RecastReviewReceiptRecord,
  type RecastReviewRecord,
  type RecastReviewReport,
  type RecastReviewRequestRecord,
} from '@/shared/contracts/director-reference-recast';

import echoFixture from '../fixtures/recast-schema-echo-receipt.json';
import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb, userId: string;
const { dispatch, start, submit, prepare, send, parse } = vi.hoisted(() => {
  const passing = {
    accessedMedia: true,
    checks: {
      age: { result: 'pass', notes: 'adult' },
      referenceStyle: { result: 'pass', notes: 'matches' },
      presence: { result: 'pass', notes: 'strong' },
      identity: { result: 'pass', notes: 'coherent' },
      multiView: { result: 'pass', notes: 'consistent' },
      physique: { result: 'pass', notes: 'natural' },
      wardrobe: { result: 'pass', notes: 'correct' },
    },
    score: 9,
    summary: 'matches',
  };
  return {
    dispatch: vi.fn(async () => true),
    start: vi.fn(async (_userId: string, _storyId: string, input: unknown) => ({
      id: 'recast-run',
      input,
    })),
    submit: vi.fn(async (_params: unknown) => ({
      ok: true,
      jobId: 'coat-job',
    })),
    prepare: vi.fn(async (input: unknown) => {
      const value = input as {
        phase: string;
        candidateUrl: string;
        referenceUrls: string[];
      };
      return {
        phase: value.phase,
        model: `review-${value.phase}`,
        sourceHash: 'source-hash',
        candidateUrl: value.candidateUrl,
        referenceUrls: value.referenceUrls,
        prompt: 'review prompt',
        maxTokens: 2400,
        reservedUsd: 0.2,
        providerTag: 'alibaba',
        responseFormat: { type: 'json_object' },
        provider: {
          only: ['alibaba'],
          order: ['alibaba'],
          allow_fallbacks: false,
          require_parameters: true,
          max_price: {},
        },
      };
    }),
    send: vi.fn(async () => ({
      httpStatus: 200,
      body: { id: 'review-1' },
      at: new Date().toISOString(),
    })),
    parse: vi.fn((request: { model: string; reservedUsd: number }) => ({
      model: request.model,
      requestId: 'review-1',
      report: passing,
      costUsd: 0.05,
      reservedUsd: request.reservedUsd,
      costExceeded: false,
    })),
  };
});
vi.mock('@/platform/production/reference-review', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  prepareRecastReview: prepare,
  sendRecastReview: send,
  parseRecastReviewReceipt: parse,
}));
vi.mock('@/shared/models/model-catalog', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  fetchImageModelCatalog: async () => ({
    createModels: [
      { slug: 'seedream-5.0-pro', refImagesMax: 10 },
      { slug: 'seedream-4.0', refImagesMax: 10 },
      { slug: 'text-only-image', refImagesMax: 0 },
    ],
    variationModels: [],
    upscaleModels: [],
    editModels: [],
  }),
}));
vi.mock('@/shared/models/video-catalog', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  fetchVideoModelCatalog: async () => [
    {
      slug: 'seedance-2.5',
      durations: [5, 10],
      resolutions: ['480p', '720p', '1080p'],
    },
    {
      slug: 'minimax-h3-max',
      durations: [5, 10],
      resolutions: ['480p', '768p', '720p', '1080p'],
    },
  ],
}));
vi.mock('@/shared/models/director-production-run', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  startDirectorProduction: start,
}));
vi.mock('@/shared/models/director-media-tools', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  submitDirectorGeneration: submit,
}));
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/lib/platform-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchEpisodePreparation: dispatch,
}));
const { prepareDirectorEpisode, advanceEpisodePreparation } = await import(
  '@/shared/models/director-episode-preparation'
);
const {
  requestEpisodeReferenceRecast,
  recoverEpisodeReferenceReviews,
  authorizeEpisodeCostumeRework,
} = await import('@/shared/models/director-reference-recast');
const { getDirectorProductionSettingsForStory } = await import(
  '@/shared/models/director-agent'
);

const selectedUrl = 'https://media.test/candidate-1.png';
const pass = { result: 'pass' as const, notes: 'visible evidence' };
const report = (score: number): RecastReviewReport => ({
  accessedMedia: true,
  checks: {
    age: pass,
    referenceStyle: pass,
    presence: pass,
    identity: pass,
    multiView: pass,
    physique: pass,
    wardrobe: pass,
  },
  score,
  summary: 'matches the owner reference',
});
const reviewsFor = (score = 9) => ({
  '0:primary': {
    phase: 'primary' as const,
    model: 'qwen/qwen3.8-omni-flash',
    status: 'complete' as const,
    reservedUsd: 0.2,
    costUsd: 0.05,
    report: report(score),
    startedAt: 1,
  },
  '0:secondary': {
    phase: 'secondary' as const,
    model: 'google/gemini-4-argon',
    status: 'complete' as const,
    reservedUsd: 0.2,
    costUsd: 0.05,
    report: report(score),
    startedAt: 1,
  },
});

const singleLookPlan = () => {
  const value = plan();
  value.entities[0].appearances = value.entities[0].appearances.slice(0, 1);
  return value;
};

const twoCharacterPlan = () => {
  const value = singleLookPlan();
  value.entities.push({
    key: 'rival',
    entityId: 'rival-actor',
    name: 'Rival',
    kind: 'character',
    description: 'The 30-year-old adult rival',
    locale: 'zh-CN',
    appearances: [
      { key: 'look', description: 'Dark suit', prompt: 'adult rival' },
    ],
  });
  for (const shot of value.shots)
    shot.cast.push({ entity: 'rival', appearance: 'look' });
  return value;
};

const plan = () =>
  EpisodePreparationInput.parse({
    schemaVersion: 1,
    requestKey: 'episode-1',
    entities: [
      {
        key: 'lead',
        entityId: 'actor',
        name: 'Lead',
        kind: 'character',
        description: 'A 28-year-old adult lead',
        locale: 'zh-CN',
        appearances: [
          { key: 'look', description: 'Formal coat', prompt: 'adult lead' },
          {
            key: 'coat',
            description: 'Rain coat',
            prompt: 'adult lead in a rain coat',
          },
        ],
      },
    ],
    scenes: [{ key: 'scene', sceneId: 'scene', description: 'existing scene' }],
    shots: [
      {
        key: 'one',
        shotId: 'shot',
        scene: 'scene',
        title: 'Approved shot',
        cast: [{ entity: 'lead', appearance: 'look' }],
        location: null,
        props: [],
        camera: { framing: 'close-up', angle: 'eye level', movement: 'static' },
        action: 'A quiet reaction',
        sourceDurationMs: 5000,
        editDurationMs: 2000,
      },
      {
        key: 'two',
        shotId: 'shot-2',
        scene: 'scene',
        title: 'Second shot',
        cast: [{ entity: 'lead', appearance: 'look' }],
        location: null,
        props: [],
        camera: { framing: 'medium', angle: 'eye level', movement: 'static' },
        action: 'Leaves the room',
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
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  dispatch.mockClear();
  start.mockClear();
  submit.mockClear();
  prepare.mockClear();
  send.mockClear();
  parse.mockClear();
  parse.mockImplementation((request: any) => ({
    model: request.model,
    requestId: 'review-1',
    report: report(9),
    costUsd: 0.05,
    reservedUsd: request.reservedUsd,
    costExceeded: false,
  }));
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
  await testDb.insert(s.directorShot).values([
    {
      id: 'shot',
      userId,
      storyId: 'story',
      sceneId: 'scene',
      sortOrder: 'a0',
      currentSpecRevisionId: null,
      activeVersionId: 'old-video',
    },
    {
      id: 'shot-2',
      userId,
      storyId: 'story',
      sceneId: 'scene',
      sortOrder: 'a1',
      currentSpecRevisionId: null,
      activeVersionId: null,
    },
  ]);
  await testDb.insert(s.creativeEntity).values([
    {
      id: 'actor',
      userId,
      kind: 'character',
      name: 'Lead',
      refs: JSON.stringify(['https://media.test/old-face.png']),
      thumbUrl: 'https://media.test/old-face.png',
    },
    {
      id: 'rival-actor',
      userId,
      kind: 'character',
      name: 'Rival',
      refs: JSON.stringify(['https://media.test/old-rival.png']),
      thumbUrl: 'https://media.test/old-rival.png',
    },
  ]);
  await testDb.insert(s.assetUpload).values({
    id: 'upload-face',
    userId,
    r2Key: 'face.png',
    url: 'https://media.test/face.png',
    contentType: 'image/png',
  });
});

async function pausedPrep(value: EpisodePreparationInput) {
  const prep = await prepareDirectorEpisode(userId, 'story', value);
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'Preview rejected by the owner' })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  return prep;
}

async function recastPlan() {
  const prep = await pausedPrep(plan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount: 1,
      },
    ],
  });
  return { prep, saved };
}

async function withSelectedCandidate(saved: { id: string; progress: unknown }) {
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidates = [{ index: 0, jobId: 'candidate-job', url: selectedUrl }];
  state.reviews = reviewsFor();
  state.selection = selectRecastCandidate(state.candidates, state.reviews)!;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  return progress;
}

it('continues the paused episode on a new revision with the selected look and a new ShotSpec', async () => {
  const { prep, saved } = await recastPlan();
  const progress = await withSelectedCandidate(saved);
  submit.mockImplementation(async () => {
    await testDb.insert(s.job).values(
      jobValues(userId, {
        id: 'coat-job',
        state: 'SUCCEEDED',
        input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      })
    );
    await testDb.insert(s.mediaAsset).values({
      id: 'coat-asset',
      jobId: 'coat-job',
      ownerType: 'user',
      ownerId: userId,
      r2Key: 'coat.png',
      contentType: 'image/png',
      state: 'STORED',
    });
    return { ok: true, jobId: 'coat-job' };
  });

  let outcome = 'retry';
  for (let tick = 0; tick < 8 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');

  // The costume is re-derived from the selected face, never the old base look.
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toMatchObject({
    referenceImageUrls: [selectedUrl],
    idempotencySeed: expect.stringContaining(':recast:1:lead:appearance:coat'),
  });

  expect(start).toHaveBeenCalledTimes(1);
  const input = (start.mock.calls[0] as unknown[])[2] as {
    requestKey: string;
    autoReview: { budgetUsd: number };
    reuseSelected: boolean;
  };
  expect(input.requestKey).toBe(recastRunRequestKey(prep.id, 1));
  expect(input.requestKey).not.toBe(`episode:${prep.id}`);
  expect(input.reuseSelected).toBe(true);
  // Provider admission must see the frozen flagship choices, not the old EP1
  // rejected-generation defaults.
  expect(input).toMatchObject({
    imageModelSlug: 'seedream-5.0-pro',
    videoModelSlug: 'seedance-2.5',
    resolution: '720p',
  });
  // US$10 inherited minus the two recast reviews (US$0.05 each).
  // 10 - four recast reviews (cast + coat) x US$0.05.
  expect(input.autoReview.budgetUsd).toBeCloseTo(9.8);

  const shots = await testDb.select().from(s.directorShot);
  expect(shots).toHaveLength(2);
  const specs = [];
  for (const shot of shots) {
    expect(shot.currentSpecRevisionId).not.toBeNull();
    const [spec] = await testDb
      .select()
      .from(s.directorShotSpecRevision)
      .where(eq(s.directorShotSpecRevision.id, shot.currentSpecRevisionId!));
    specs.push(spec);
  }
  const cast = (
    specs[0].spec as {
      cast: Array<{
        entityId: string;
        entityVersionId: string;
        appearanceId: string;
      }>;
    }
  ).cast[0];
  expect(cast.entityVersionId).not.toBe('old-version');
  expect(cast.appearanceId).toBe('look');
  expect(
    (specs[1].spec as { cast: Array<{ entityVersionId: string }> }).cast[0]
      .entityVersionId
  ).toBe(cast.entityVersionId);
  const shot = shots[0];

  const [version] = await testDb
    .select()
    .from(s.creativeEntityVersion)
    .where(eq(s.creativeEntityVersion.id, cast.entityVersionId));
  expect(
    (
      version.spec as {
        appearances: Array<{ referenceViews: Array<{ url: string }> }>;
      }
    ).appearances[0].referenceViews[0].url
  ).toBe(selectedUrl);
  expect(shot.activeVersionId).toBe('old-video');
  expect((progress.recast as RecastProgress).completedAt).toBeUndefined();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after).toMatchObject({
    state: 'running',
    runId: 'recast-run',
    budgetStartedAt: prep.budgetStartedAt,
  });
  expect(
    (after.progress as { recast: RecastProgress }).recast.completedAt
  ).toBeTruthy();
});

it('never selects a candidate whose independent review is unknown', async () => {
  const { prep, saved } = await recastPlan();
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidates = [{ index: 0, jobId: 'candidate-job', url: selectedUrl }];
  state.reviews = {
    ...reviewsFor(),
    '0:secondary': {
      ...reviewsFor()['0:secondary'],
      status: 'unknown',
      error: 'reviewer could not access the media',
    },
  } as typeof state.reviews;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('unknown');
  expect(start).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.lead
      .selection
  ).toBeUndefined();
});

it('fails the revision when no candidate passes both reviewers', async () => {
  const { prep, saved } = await recastPlan();
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidates = [{ index: 0, jobId: 'candidate-job', url: selectedUrl }];
  state.reviews = reviewsFor();
  state.reviews['0:secondary'] = {
    ...state.reviews['0:secondary'],
    report: {
      ...report(6),
      checks: {
        ...report(6).checks,
        identity: { result: 'fail', notes: 'not the referenced person' },
      },
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  await advanceEpisodePreparation(prep.id);
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('passed every check');
  expect(start).not.toHaveBeenCalled();
});

it('does not resubmit already paid candidates when preparation is retried', async () => {
  const { prep } = await recastPlan();
  submit.mockImplementation(async () => {
    const jobId = `pending-${submit.mock.calls.length}`;
    await testDb.insert(s.job).values(
      jobValues(userId, {
        id: jobId,
        state: 'ACCEPTED',
        input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      })
    );
    return { ok: true, jobId };
  });
  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  const callsAfterFirst = submit.mock.calls.length;
  expect(callsAfterFirst).toBe(1);
  expect(submit.mock.calls[0][0]).toMatchObject({
    modelSlug: 'seedream-5.0-pro',
    referenceImageUrls: ['https://media.test/face.png'],
  });
  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  expect(submit.mock.calls.length).toBe(callsAfterFirst);
});

it('inherits the original review allowance instead of granting a new US$10', async () => {
  const prep = await pausedPrep(plan());
  await testDb.insert(s.directorProductionRun).values({
    id: 'old-run',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: `episode:${prep.id}`,
    requestHash: 'old-hash',
    status: 'paused',
    settings: {
      autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
      reviewCalls: {
        'old-step:primary': {
          status: 'complete',
          reservedUsd: 0.2,
          receipt: { costUsd: 1.5 },
          startedAt: 1,
        },
      },
    },
    budgetLimit: 44000,
  });
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      runId: 'old-run',
      budgetStartedAt: new Date(Date.now() - 3600_000),
    })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount: 1,
      },
    ],
  });
  await withSelectedCandidate(saved);
  submit.mockImplementation(async () => {
    await testDb.insert(s.job).values(
      jobValues(userId, {
        id: 'coat-job',
        state: 'SUCCEEDED',
        input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      })
    );
    await testDb.insert(s.mediaAsset).values({
      id: 'coat-asset',
      jobId: 'coat-job',
      ownerType: 'user',
      ownerId: userId,
      r2Key: 'coat.png',
      contentType: 'image/png',
      state: 'STORED',
    });
    return { ok: true, jobId: 'coat-job' };
  });

  let outcome = 'retry';
  for (let tick = 0; tick < 8 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  const input = (start.mock.calls[0] as unknown[])[2] as {
    autoReview: { budgetUsd: number };
  };
  // US$10 authorised once: US$1.50 already spent by the paused run plus
  // US$0.05 for each of the two recast reviews.
  expect(input.autoReview.budgetUsd).toBeCloseTo(8.3);
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.budgetStartedAt.getTime()).toBeLessThan(Date.now() - 60_000);
});

it('runs one independent review per wake before it may select', async () => {
  const prep = await pausedPrep(singleLookPlan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount: 1,
      },
    ],
  });
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  progress.recast.characters.lead.candidates = [
    { index: 0, jobId: 'candidate-job', url: selectedUrl },
  ];
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0][0]).toMatchObject({
    phase: 'primary',
    candidateUrl: selectedUrl,
    referenceUrls: ['https://media.test/face.png'],
  });
  let [current] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  let state = (current.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(current.state).toBe('preparing');
  expect(state.reviews['0:primary'].status).toBe('complete');
  expect(state.reviews['0:secondary']).toBeUndefined();
  expect(state.selection).toBeUndefined();
  expect(start).not.toHaveBeenCalled();

  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[1][0]).toMatchObject({ phase: 'secondary' });
  [current] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  state = (current.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(state.selection?.candidateIndex).toBe(0);
  expect(start).toHaveBeenCalledTimes(1);
});

it('stops without resending a review that crashed after its claim', async () => {
  const { prep, saved } = await recastPlan();
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidates = [{ index: 0, jobId: 'candidate-job', url: selectedUrl }];
  state.reviews = {
    '0:primary': {
      phase: 'primary',
      model: 'qwen/qwen3.8-omni-flash',
      status: 'reserved',
      reservedUsd: 0.2,
      startedAt: Date.now(),
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('reserved');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it('recovers persisted receipts without another inference', async () => {
  const prep = await pausedPrep(singleLookPlan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount: 1,
      },
    ],
  });
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidates = [{ index: 0, jobId: 'candidate-job', url: selectedUrl }];
  const request = (phase: 'primary' | 'secondary') => ({
    phase,
    model: `review-${phase}`,
    sourceHash: 'saved-source',
    candidateUrl: selectedUrl,
    referenceUrls: ['https://media.test/face.png'],
    prompt: 'saved prompt',
    maxTokens: 2400,
    reservedUsd: 0.2,
    providerTag: 'alibaba',
    responseFormat: { type: 'json_object' },
    provider: {
      only: ['alibaba'],
      order: ['alibaba'],
      allow_fallbacks: false as const,
      require_parameters: true as const,
      max_price: {},
    },
  });
  const receipt = {
    httpStatus: 200,
    body: { id: 'saved' },
    at: '2026-10-20T00:00:00.000Z',
  };
  state.reviews = {
    '0:primary': {
      phase: 'primary',
      model: 'review-primary',
      status: 'reserved',
      reservedUsd: 0.2,
      startedAt: 1,
      request: request('primary'),
      receipt,
    },
    '0:secondary': {
      phase: 'secondary',
      model: 'review-secondary',
      status: 'reserved',
      reservedUsd: 0.2,
      startedAt: 1,
      request: request('secondary'),
      receipt,
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  expect(parse).toHaveBeenCalledTimes(2);
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(parse).toHaveBeenCalledTimes(2);
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(1);
});

it('will not start production while a second recast character is still pending', async () => {
  const prep = await pausedPrep(twoCharacterPlan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult lead direction',
        candidateCount: 1,
      },
      {
        entityKey: 'rival',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult rival direction',
        candidateCount: 1,
      },
    ],
  });
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const lead = progress.recast.characters.lead;
  lead.candidates = [{ index: 0, jobId: 'lead-job', url: selectedUrl }];
  lead.reviews = reviewsFor();
  lead.selection = selectRecastCandidate(lead.candidates, lead.reviews)!;
  progress.recast.characters.rival.candidates = [
    { index: 0, jobId: 'rival-job', url: 'https://media.test/rival.png' },
  ];
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  expect(start).not.toHaveBeenCalled();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(after.state).toBe('preparing');
  const rival = (after.progress as { recast: RecastProgress }).recast.characters
    .rival;
  expect(rival.selection).toBeUndefined();
});

it('stops the whole recast when either character review is unknown', async () => {
  const prep = await pausedPrep(twoCharacterPlan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult lead direction',
        candidateCount: 1,
      },
      {
        entityKey: 'rival',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult rival direction',
        candidateCount: 1,
      },
    ],
  });
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const lead = progress.recast.characters.lead;
  lead.candidates = [{ index: 0, jobId: 'lead-job', url: selectedUrl }];
  lead.reviews = reviewsFor();
  lead.selection = selectRecastCandidate(lead.candidates, lead.reviews)!;
  const rival = progress.recast.characters.rival;
  rival.candidates = [
    { index: 0, jobId: 'rival-job', url: 'https://media.test/rival.png' },
  ];
  rival.reviews = {
    '0:primary': {
      phase: 'primary',
      model: 'review-primary',
      status: 'unknown',
      reservedUsd: 0.2,
      error: 'provider outcome unknown',
      startedAt: 1,
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('unknown');
  expect(start).not.toHaveBeenCalled();
});

it('starts production only after both recast characters are selected', async () => {
  const prep = await pausedPrep(twoCharacterPlan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult lead direction',
        candidateCount: 1,
      },
      {
        entityKey: 'rival',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult rival direction',
        candidateCount: 1,
      },
    ],
  });
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  for (const [key, url] of [
    ['lead', selectedUrl],
    ['rival', 'https://media.test/rival.png'],
  ] as const) {
    const state = progress.recast.characters[key];
    state.candidates = [{ index: 0, jobId: `${key}-job`, url }];
    state.reviews = reviewsFor();
    state.selection = selectRecastCandidate(state.candidates, state.reviews)!;
  }
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(start).toHaveBeenCalledTimes(1);
  const [shot] = await testDb
    .select()
    .from(s.directorShot)
    .where(eq(s.directorShot.id, 'shot'));
  const [spec] = await testDb
    .select()
    .from(s.directorShotSpecRevision)
    .where(eq(s.directorShotSpecRevision.id, shot.currentSpecRevisionId!));
  const cast = (
    spec.spec as {
      cast: Array<{ entityId: string; entityVersionId: string }>;
    }
  ).cast;
  expect(cast.map((entry) => entry.entityId)).toEqual(['actor', 'rival-actor']);
  expect(new Set(cast.map((entry) => entry.entityVersionId)).size).toBe(2);
});

it('retains the original production cap and epoch across a recast request', async () => {
  const { prep } = await recastPlan();
  const policy = await getDirectorProductionSettingsForStory(userId, 'story');
  expect(policy).toMatchObject({
    creditLimit: 44000,
    budgetStartedAt: prep.budgetStartedAt.toISOString(),
    // Models follow the frozen recast choice; the cap/epoch do not.
    videoModelSlug: 'seedance-2.5',
    resolution: '720p',
  });
});

it('upgrades the old EP1 generation defaults into the canonical recast manifest', async () => {
  const { prep, saved } = await recastPlan();
  expect(saved.manifest.production).toMatchObject({
    imageModelSlug: 'seedream-5.0-pro',
    videoModelSlug: 'seedance-2.5',
    resolution: '720p',
    budgetLimit: 44000,
    autoReview: { budgetUsd: 10 },
  });
  expect(saved.inputHash).not.toBe(prep.inputHash);
  const history = (
    saved.progress as {
      manifestHistory: Array<{ manifest: unknown; inputHash: string }>;
    }
  ).manifestHistory;
  expect(history[0].inputHash).toBe(prep.inputHash);
  expect(
    (history[0].manifest as { production: unknown }).production
  ).toMatchObject({
    imageModelSlug: 'seedream-4.0',
    videoModelSlug: 'minimax-h3-max',
    resolution: '768P',
    budgetLimit: 44000,
  });
});

it('blocks production and does not re-bill when a costume review is unknown', async () => {
  const { prep, saved } = await recastPlan();
  const progress = await withSelectedCandidate(saved);
  submit.mockImplementation(async () => {
    await testDb.insert(s.job).values(
      jobValues(userId, {
        id: 'coat-job',
        state: 'SUCCEEDED',
        input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      })
    );
    await testDb.insert(s.mediaAsset).values({
      id: 'coat-asset',
      jobId: 'coat-job',
      ownerType: 'user',
      ownerId: userId,
      r2Key: 'coat.png',
      contentType: 'image/png',
      state: 'STORED',
    });
    return { ok: true, jobId: 'coat-job' };
  });
  send.mockImplementationOnce(async () => {
    throw new Error('review transport lost after request');
  });

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const [failed] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(failed.state).toBe('failed');
  expect(failed.error).toContain('Costume');
  expect(start).not.toHaveBeenCalled();
  const calls = {
    prepare: prepare.mock.calls.length,
    send: send.mock.calls.length,
  };
  const costume = (failed.progress as { recast: RecastProgress }).recast
    .characters.lead.appearances?.coat;
  expect(costume?.reviews.primary.status).toBe('unknown');
  expect(costume?.approved).toBeUndefined();

  // A resumed wake sees the durable unknown and never sends another review.
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare.mock.calls.length).toBe(calls.prepare);
  expect(send.mock.calls.length).toBe(calls.send);
  expect(start).not.toHaveBeenCalled();
  expect(progress.recast.characters.lead.selection).toBeDefined();
});

it('recovers costume reviews from saved receipts before freezing the version', async () => {
  const { prep, saved } = await recastPlan();
  const progress = await withSelectedCandidate(saved);
  const reviewRequest = (phase: 'primary' | 'secondary') => ({
    phase,
    model: `review-${phase}`,
    sourceHash: 'costume-source',
    candidateUrl: 'https://media.test/coat.png',
    referenceUrls: [selectedUrl, 'https://media.test/face.png'],
    prompt: 'costume prompt',
    maxTokens: 2400,
    reservedUsd: 0.2,
    providerTag: 'alibaba',
    responseFormat: { type: 'json_object' },
    provider: {
      only: ['alibaba'],
      order: ['alibaba'],
      allow_fallbacks: false as const,
      require_parameters: true as const,
      max_price: {},
    },
  });
  const receipt = {
    httpStatus: 200,
    body: { id: 'saved-costume' },
    at: '2026-10-20T00:00:00.000Z',
  };
  progress.recast.characters.lead.appearances = {
    coat: {
      key: 'coat',
      url: 'https://media.test/coat.png',
      reviews: {
        primary: {
          phase: 'primary',
          model: 'review-primary',
          status: 'reserved',
          reservedUsd: 0.2,
          startedAt: 1,
          request: reviewRequest('primary'),
          receipt,
        },
        secondary: {
          phase: 'secondary',
          model: 'review-secondary',
          status: 'reserved',
          reservedUsd: 0.2,
          startedAt: 1,
          request: reviewRequest('secondary'),
          receipt,
        },
      },
    },
  };
  progress.assets = {
    ...(progress.assets ?? {}),
    'lead:coat': { jobId: 'coat-job', url: 'https://media.test/coat.png' },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(parse).toHaveBeenCalledTimes(2);
  expect(start).toHaveBeenCalledTimes(1);
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.lead
      .appearances?.coat.approved
  ).toBe(true);
});

async function withCostumeReviews(
  saved: { id: string; progress: unknown },
  mutate: (report: RecastReviewReport) => RecastReviewReport
) {
  const progress = await withSelectedCandidate(saved);
  const primary = report(9),
    secondary = mutate(report(9));
  progress.recast.characters.lead.appearances = {
    coat: {
      key: 'coat',
      url: 'https://media.test/coat.png',
      reviews: {
        primary: {
          phase: 'primary',
          model: 'review-primary',
          status: 'complete',
          reservedUsd: 0.2,
          costUsd: 0.05,
          report: primary,
          startedAt: 1,
        },
        secondary: {
          phase: 'secondary',
          model: 'review-secondary',
          status: 'complete',
          reservedUsd: 0.2,
          costUsd: 0.05,
          report: secondary,
          startedAt: 1,
        },
      },
    },
  };
  progress.assets = {
    ...(progress.assets ?? {}),
    'lead:coat': { jobId: 'coat-job', url: 'https://media.test/coat.png' },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  return progress;
}

it('never approves a costume whose completed report failed identity', async () => {
  const { prep, saved } = await recastPlan();
  await withCostumeReviews(saved, (value) => ({
    ...value,
    checks: {
      ...value.checks,
      identity: { result: 'fail', notes: 'different person' },
    },
  }));
  // A genuine objective defect authorizes exactly one bounded new image on the
  // next wake; it never approves the current image or saves a version.
  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('preparing');
  const costume = (after.progress as { recast: RecastProgress }).recast
    .characters.lead.appearances?.coat;
  expect(costume?.approved).toBeUndefined();
  expect(costume?.reworkAuthorizedAt).toEqual(expect.any(Number));
  expect(costume?.imageReworks).toBe(1);
  expect(start).not.toHaveBeenCalled();
  expect(
    await testDb
      .select()
      .from(s.creativeEntityVersion)
      .where(eq(s.creativeEntityVersion.entityId, 'actor'))
  ).toHaveLength(0);
});

it('never approves a costume whose completed report has an unknown check', async () => {
  const { prep, saved } = await recastPlan();
  await withCostumeReviews(saved, (value) => ({
    ...value,
    checks: {
      ...value.checks,
      wardrobe: { result: 'unknown', notes: 'not visible' },
    },
  }));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(start).not.toHaveBeenCalled();
});

it('never approves a costume whose report did not access the media', async () => {
  const { prep, saved } = await recastPlan();
  await withCostumeReviews(saved, (value) => ({
    ...value,
    accessedMedia: false,
  }));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(start).not.toHaveBeenCalled();
});

it('keeps a prior costume review overspend paused on every resume', async () => {
  const { prep, saved } = await recastPlan();
  const progress = await withCostumeReviews(saved, (value) => value);
  progress.recast.characters.lead.appearances!.coat.reviews.primary.costExceeded = true;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

const REVIEW_MODEL = 'qwen/qwen3.8-omni-flash';
const ECHO_REVIEW_ID = (echoFixture.body as { id: string }).id;

const savedReviewRequest = (
  phase: 'primary' | 'secondary',
  responseFormat: unknown = { type: 'json_schema' }
): RecastReviewRequestRecord => ({
  phase,
  model: phase === 'primary' ? REVIEW_MODEL : 'google/gemini-4-argon',
  sourceHash: `${phase}-source`,
  candidateUrl: selectedUrl,
  referenceUrls: ['https://media.test/face.png'],
  prompt: `${phase} review prompt`,
  maxTokens: 2400,
  reservedUsd: 0.2,
  providerTag: 'alibaba',
  responseFormat,
  provider: {
    only: ['alibaba'],
    order: ['alibaba'],
    allow_fallbacks: false,
    require_parameters: true,
    max_price: {},
  },
});

const schemaEchoReceipt = (): RecastReviewReceiptRecord => ({
  httpStatus: echoFixture.httpStatus,
  body: { ...(echoFixture.body as Record<string, unknown>) },
  at: echoFixture.at,
});

const reviewReceipt = (id: string): RecastReviewReceiptRecord => ({
  httpStatus: 200,
  body: {
    id,
    choices: [{ message: { content: JSON.stringify(report(9)) } }],
    usage: { cost: 0.05 },
  },
  at: '2026-10-20T00:00:00.000Z',
});

const completedReview = (
  phase: 'primary' | 'secondary',
  score = 9,
  costUsd = 0.05,
  reservedUsd = 0.2
): RecastReviewRecord => ({
  phase,
  model: phase === 'primary' ? REVIEW_MODEL : 'google/gemini-4-argon',
  status: 'complete',
  reservedUsd,
  costUsd,
  report: report(score),
  startedAt: 1,
});

const echoReview = (): RecastReviewRecord => ({
  phase: 'primary',
  model: REVIEW_MODEL,
  status: 'unknown',
  reservedUsd: 0.2,
  error: 'Visual review returned an unusable report: schema echo',
  startedAt: 1,
  request: savedReviewRequest('primary'),
  receipt: schemaEchoReceipt(),
});

const candidatesFor = (count: number): RecastCandidate[] =>
  Array.from({ length: count }, (_, index) => ({
    index,
    jobId: `candidate-${index}-job`,
    url: `https://media.test/candidate-${index}.png`,
  }));

const completedReviewsFor = (
  indices: number[]
): Record<string, RecastReviewRecord> =>
  Object.fromEntries(
    indices.flatMap((index) => [
      [`${index}:primary`, completedReview('primary')],
      [`${index}:secondary`, completedReview('secondary')],
    ])
  );

const reviewFailedReason = () =>
  `Visual review (${REVIEW_MODEL}) is unknown: Visual review returned an unusable report: schema echo. The saved receipt will be reused instead of resending inference.`;

function installReceiptParser() {
  (parse as any).mockImplementation((request: any, receipt: any) => {
    if (receipt?.body?.id === ECHO_REVIEW_ID)
      throw new RecastReviewError(
        'Visual review returned an unusable report: schema echo',
        true,
        'unusable_report'
      );
    if (receipt?.body?.id === 'media-review-1')
      throw new RecastReviewError(
        'The reviewer could not access the candidate media; the outcome is unknown.',
        true,
        'media_inaccessible'
      );
    const cost =
      typeof receipt?.body?.usage?.cost === 'number'
        ? receipt.body.usage.cost
        : 0.05;
    return {
      model: request.model,
      requestId: receipt?.body?.id ?? 'review-1',
      report: report(9),
      costUsd: cost,
      reservedUsd: request.reservedUsd,
      costExceeded: cost > request.reservedUsd + 1e-9,
    };
  });
}

async function saveRecastState(
  saved: { id: string },
  progress: unknown,
  patch: Record<string, unknown> = {}
) {
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: progress as any, ...patch })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
}

async function pausedRecastFor(
  value: EpisodePreparationInput,
  candidateCount = 1
) {
  const prep = await pausedPrep(value);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount,
      },
    ],
  });
  return { prep, saved };
}

async function echoPausedPrep(candidateCount = 3) {
  const { prep, saved } = await pausedRecastFor(
    singleLookPlan(),
    candidateCount
  );
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidateCount = candidateCount;
  state.candidates = candidatesFor(candidateCount);
  state.reviews = {
    ...completedReviewsFor(
      Array.from({ length: candidateCount }, (_, index) => index).slice(1)
    ),
    '0:secondary': completedReview('secondary'),
    '0:primary': echoReview(),
  };
  state.failedReason = reviewFailedReason();
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: state.failedReason,
  });
  return { prep, saved, progress, state };
}

it('recovers the real schema-echo pause with one corrected attempt while preserving candidates and valid reviews', async () => {
  installReceiptParser();
  const { prep, saved, state } = await echoPausedPrep(3);
  const candidatesBefore = structuredClone(state.candidates);
  const validBefore = {
    '0:secondary': structuredClone(state.reviews['0:secondary']),
    '1:primary': structuredClone(state.reviews['1:primary']),
    '1:secondary': structuredClone(state.reviews['1:secondary']),
    '2:primary': structuredClone(state.reviews['2:primary']),
    '2:secondary': structuredClone(state.reviews['2:secondary']),
  };

  const recovery = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(recovery.recovery.status).toBe('retry_authorized');
  expect(recovery.recovery.authorized).toEqual(['lead:0:primary']);
  expect(recovery.recovery.recovered).toEqual([]);

  let [current] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(current.state).toBe('preparing');
  let lead = (current.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.failedReason).toBeUndefined();
  expect(lead.candidates).toEqual(candidatesBefore);
  expect(lead.reviews['0:primary']).toMatchObject({
    status: 'unknown',
    attempt: 1,
    failureKind: 'unusable_report',
    // The actual sanitized provider cost is accounted even without judgement.
    costUsd: 0.00139125,
    retryAuthorizedAt: expect.any(Number),
  });
  for (const [key, review] of Object.entries(validBefore))
    expect(lead.reviews[key]).toEqual(review);

  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0][0]).toMatchObject({
    phase: 'primary',
    candidateUrl: 'https://media.test/candidate-0.png',
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(1);

  [current] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  lead = (current.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.candidates).toEqual(candidatesBefore);
  for (const [key, review] of Object.entries(validBefore))
    expect(lead.reviews[key]).toEqual(review);
  expect(lead.reviews['0:primary']).toMatchObject({
    status: 'complete',
    attempt: 2,
    report: { score: 9 },
    costUsd: 0.05,
  });
  const attempts = lead.reviews['0:primary'].attempts!;
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({
    attempt: 1,
    status: 'unknown',
    failureKind: 'unusable_report',
    costUsd: 0.00139125,
    receipt: { httpStatus: 200 },
  });
  expect(attempts[0].request.responseFormat).toEqual({ type: 'json_schema' });

  const input = (start.mock.calls[0] as unknown[])[2] as {
    autoReview: { budgetUsd: number };
  };
  // 10 - old known echo cost - corrected retry - five preserved valid reviews,
  // rounded by the inherited review-budget helper to US$0.0001.
  expect(input.autoReview.budgetUsd).toBeCloseTo(9.6986, 4);
}, 20_000);

it('does not duplicate an authorized paid retry on repeated recovery clicks or wakes', async () => {
  installReceiptParser();
  const { prep, saved } = await echoPausedPrep(1);
  const first = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(first.recovery.status).toBe('retry_authorized');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();

  // Simulate a lost dispatch/wake: the pause is still failed but the durable
  // authorization already exists. A repeated click must not add an attempt.
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', leaseToken: null, leaseUntil: null })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  const second = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(second.recovery.status).toBe('retry_authorized');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();

  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  const calls = {
    prepare: prepare.mock.calls.length,
    send: send.mock.calls.length,
  };
  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(prepare.mock.calls.length).toBe(calls.prepare);
  expect(send.mock.calls.length).toBe(calls.send);
}, 20_000);

it('stops after a second unusable report and never advances to a third paid attempt', async () => {
  installReceiptParser();
  const { prep, saved } = await echoPausedPrep(1);
  send.mockResolvedValueOnce({
    httpStatus: echoFixture.httpStatus,
    body: { ...(echoFixture.body as { id: string }) },
    at: echoFixture.at,
  });
  const recovery = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(recovery.recovery.status).toBe('retry_authorized');

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  let [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('second unusable provider report');
  const lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.reviews['0:primary']).toMatchObject({
    status: 'unknown',
    attempt: 2,
    failureKind: 'unusable_report',
    receipt: { httpStatus: 200 },
  });
  expect(lead.reviews['0:primary'].attempts).toHaveLength(1);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);

  const retry = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(retry.recovery.status).toBe('blocked');
  expect(retry.recovery.blocked.join(' ')).toContain(
    'one corrected retry was already used'
  );
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);

  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
}, 20_000);

async function expectRecoveryBlocked(
  reviews: Record<string, RecastReviewRecord>,
  failedReason: string,
  failedReviewKey?: string
) {
  const { saved } = await pausedRecastFor(singleLookPlan(), 1);
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidateCount = 1;
  state.candidates = candidatesFor(1);
  state.reviews = reviews;
  state.failedReason = failedReason;
  if (failedReviewKey) state.failedReviewKey = failedReviewKey;
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: failedReason,
  });
  const result = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(result.recovery.status).toBe('blocked');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(after.state).toBe('failed');
  const lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.failedReason).toBe(failedReason);
  expect(lead.reviews).toEqual(reviews);
  return result;
}

it('never resends a transport-unknown review without a receipt', async () => {
  await expectRecoveryBlocked(
    {
      '0:primary': {
        phase: 'primary',
        model: REVIEW_MODEL,
        status: 'unknown',
        reservedUsd: 0.2,
        error: 'Visual review transport failed: socket closed',
        startedAt: 1,
        request: savedReviewRequest('primary'),
      },
    },
    `Visual review (${REVIEW_MODEL}) has an unknown paid outcome: Visual review transport failed: socket closed. No retry was sent.`
  );
});

it('never reactivates an in-flight reservation', async () => {
  await expectRecoveryBlocked(
    {
      '0:primary': {
        phase: 'primary',
        model: REVIEW_MODEL,
        status: 'reserved',
        reservedUsd: 0.2,
        startedAt: Date.now(),
        request: savedReviewRequest('primary'),
      },
    },
    `Visual review (${REVIEW_MODEL}) finished as reserved: no usable report. It will not be resent.`
  );
});

it('never retries a review the provider answered without media access', async () => {
  installReceiptParser();
  await expectRecoveryBlocked(
    {
      '0:primary': {
        ...echoReview(),
        receipt: {
          httpStatus: 200,
          body: {
            id: 'media-review-1',
            choices: [{ message: { content: '{}' } }],
            usage: { cost: 0.004 },
          },
          at: '2026-10-20T00:00:00.000Z',
        },
      },
    },
    `Visual review (${REVIEW_MODEL}) is unknown: The reviewer could not access the candidate media; the outcome is unknown. The saved receipt will be reused instead of resending inference.`
  );
});

it('never clears an objective visual failure', async () => {
  await expectRecoveryBlocked(
    {
      '0:primary': completedReview('primary'),
      '0:secondary': {
        ...completedReview('secondary', 6),
        report: {
          ...report(6),
          checks: {
            ...report(6).checks,
            identity: { result: 'fail', notes: 'not the referenced person' },
          },
        },
      },
    },
    'No candidate for Lead passed every check in both independent visual reviews. Upload stronger references or start a new cast revision; nothing was selected automatically.'
  );
});

it('keeps an overspend block closed to review recovery', async () => {
  await expectRecoveryBlocked(
    {
      '0:primary': {
        ...completedReview('primary'),
        costExceeded: true,
      },
    },
    'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.',
    '0:primary'
  );
});

it('does not clear an unrelated failure even when an unusable review exists', async () => {
  installReceiptParser();
  const result = await expectRecoveryBlocked(
    {
      '0:primary': echoReview(),
    },
    'Every recast candidate for Lead failed; no paid retry was sent.'
  );
  expect(result.recovery.blocked.join(' ')).toContain(
    'not caused by a recoverable review'
  );
});

it('settles valid saved receipts through ordinary resume without a new paid call', async () => {
  const { saved } = await pausedRecastFor(singleLookPlan(), 1);
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidateCount = 1;
  state.candidates = candidatesFor(1);
  state.reviews = {
    '0:primary': {
      ...echoReview(),
      receipt: reviewReceipt('saved-primary'),
      error: 'crash after receipt was saved',
    },
    '0:secondary': {
      ...echoReview(),
      phase: 'secondary',
      model: 'google/gemini-4-argon',
      request: savedReviewRequest('secondary'),
      receipt: reviewReceipt('saved-secondary'),
      error: 'crash after receipt was saved',
    },
  };
  state.failedReason = `Saved visual review (${REVIEW_MODEL}) could not be recovered: crash after receipt was saved. No new inference was sent.`;
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: state.failedReason,
  });
  // Ordinary Resume turns the paused row back into preparing but leaves the
  // saved failedReason; the executor must recover the free receipts first.
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(saved.id)).toBe('retry');
  expect(parse).toHaveBeenCalledTimes(2);
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  let [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  const lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.failedReason).toBeUndefined();
  expect(lead.reviews['0:primary']).toMatchObject({
    status: 'complete',
    recoveredAt: expect.any(Number),
  });
  expect(lead.selection?.candidateIndex).toBe(0);
  expect(await advanceEpisodePreparation(saved.id)).toBe('done');
  expect(start).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
}, 20_000);

it('preserves historical spend and pauses before the corrected call when the review budget is exhausted', async () => {
  installReceiptParser();
  const { prep, saved } = await pausedRecastFor(singleLookPlan(), 1);
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidateCount = 1;
  state.candidates = candidatesFor(1);
  state.reviews = {
    '0:primary': echoReview(),
    // A prior completed review consumed almost the whole inherited US$10.
    '0:secondary': completedReview('secondary', 9, 9.99, 10),
  };
  state.failedReason = reviewFailedReason();
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: state.failedReason,
  });

  const recovery = await recoverEpisodeReferenceReviews(
    userId,
    'story',
    saved.inputHash,
    1
  );
  expect(recovery.recovery.status).toBe('retry_authorized');
  expect(prepare).not.toHaveBeenCalled();

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  // The request is prepared so the worst case is known, but the paid call is
  // never sent and no new claim is stored.
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('budget is exhausted');
  const lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.reviews['0:primary']).toMatchObject({
    status: 'unknown',
    attempt: 1,
    retryAuthorizedAt: expect.any(Number),
    costUsd: 0.00139125,
  });
  expect(lead.reviews['0:primary'].attempts).toBeUndefined();
  expect(lead.reviews['0:secondary']).toMatchObject({
    status: 'complete',
    costUsd: 9.99,
  });
}, 20_000);

it('refuses to revive a superseded revision or a revision that already started production', async () => {
  const { prep, saved, progress } = await echoPausedPrep(1);
  const recast = progress.recast;
  recast.completedAt = new Date().toISOString();
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: recast.characters.lead.failedReason,
  });
  await expect(
    recoverEpisodeReferenceReviews(userId, 'story', saved.inputHash, 1)
  ).rejects.toThrow('no paused character recast');

  delete recast.completedAt;
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: recast.characters.lead.failedReason,
  });
  await testDb.insert(s.directorProductionRun).values({
    id: 'started-recast-run',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: recastRunRequestKey(prep.id, recast.revision),
    requestHash: 'started-hash',
    status: 'paused',
    settings: {},
    budgetLimit: 44000,
  });
  await expect(
    recoverEpisodeReferenceReviews(userId, 'story', saved.inputHash, 1)
  ).rejects.toThrow('already started production');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

const validReceiptWithCost = (cost: number): RecastReviewReceiptRecord => ({
  httpStatus: 200,
  body: {
    id: 'valid-overspend',
    choices: [{ message: { content: JSON.stringify(report(9)) } }],
    usage: { cost },
  },
  at: '2026-10-20T00:00:00.000Z',
});

const overspendEchoReview = (cost = 0.25): RecastReviewRecord => ({
  ...echoReview(),
  receipt: {
    httpStatus: echoFixture.httpStatus,
    body: {
      ...(echoFixture.body as Record<string, unknown>),
      usage: { cost },
    },
    at: echoFixture.at,
  },
});

it('refuses a malformed receipt whose actual cost exceeded its reservation', async () => {
  installReceiptParser();
  const result = await expectRecoveryBlocked(
    { '0:primary': overspendEchoReview() },
    reviewFailedReason()
  );
  expect(result.recovery.blocked.join(' ')).toContain('cost exceeded');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, result.row.id));
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.lead
      .reviews['0:primary'].retryAuthorizedAt
  ).toBeUndefined();
});

it('does not clear an overspend pause with a valid saved receipt', async () => {
  installReceiptParser();
  const reason =
    'A visual review cost exceeded its validated worst-case reservation. Production stays paused for review; no further paid work was started.';
  await expectRecoveryBlocked(
    {
      '0:primary': {
        ...echoReview(),
        receipt: validReceiptWithCost(0.5),
      },
    },
    reason,
    '0:primary'
  );
});

it('the server tick refuses a previously authorized retry when the receipt overspent', async () => {
  installReceiptParser();
  const { prep, saved } = await pausedRecastFor(singleLookPlan(), 1);
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidateCount = 1;
  state.candidates = candidatesFor(1);
  state.reviews = {
    '0:primary': {
      ...overspendEchoReview(),
      retryAuthorizedAt: 123,
    },
  };
  await saveRecastState(saved, progress, {
    state: 'preparing',
    error: null,
  });

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('cost exceeded');
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.lead
      .reviews['0:primary']
  ).toMatchObject({ costExceeded: true, costUsd: 0.25 });
}, 20_000);

it('the corrected retry that overspends stops without a second retry', async () => {
  installReceiptParser();
  const { prep, saved } = await pausedRecastFor(singleLookPlan(), 1);
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const state = progress.recast.characters.lead;
  state.candidateCount = 1;
  state.candidates = candidatesFor(1);
  state.reviews = {
    '0:primary': {
      ...echoReview(),
      retryAuthorizedAt: 123,
    },
  };
  await saveRecastState(saved, progress, {
    state: 'preparing',
    error: null,
  });
  send.mockResolvedValueOnce({
    httpStatus: echoFixture.httpStatus,
    body: {
      ...(echoFixture.body as any),
      usage: { cost: 0.25 },
    },
    at: echoFixture.at,
  });

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(send).toHaveBeenCalledTimes(1);
  expect(prepare).toHaveBeenCalledTimes(1);
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.error).toContain('cost exceeded');
  const review = (after.progress as { recast: RecastProgress }).recast
    .characters.lead.reviews['0:primary'];
  expect(review).toMatchObject({
    status: 'unknown',
    attempt: 2,
    costExceeded: true,
    costUsd: 0.25,
  });
  expect(review.attempts).toHaveLength(1);
  expect(review.attempts![0].costUsd).toBeCloseTo(0.00139125, 10);
}, 20_000);

it('ordinary Resume stops globally before new work when a later character has archived overspend', async () => {
  const prep = await pausedPrep(twoCharacterPlan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-request-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult lead direction',
        candidateCount: 1,
      },
      {
        entityKey: 'rival',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Adult rival direction',
        candidateCount: 1,
      },
    ],
  });
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const lead = progress.recast.characters.lead;
  lead.candidates = candidatesFor(1);
  lead.reviews = {
    '0:primary': {
      ...echoReview(),
      receipt: reviewReceipt('lead-recovered'),
      error: 'crash after receipt was saved',
    },
  };
  lead.failedReason = `Saved visual review (${REVIEW_MODEL}) could not be recovered: crash after receipt was saved. No new inference was sent.`;
  const rival = progress.recast.characters.rival;
  rival.candidates = [
    { index: 0, jobId: 'rival-job', url: 'https://media.test/rival.png' },
  ];
  rival.reviews = {
    '0:primary': {
      phase: 'primary',
      model: REVIEW_MODEL,
      status: 'unknown',
      reservedUsd: 0.2,
      startedAt: 1,
      request: savedReviewRequest('primary'),
      attempts: [
        {
          attempt: 1,
          status: 'unknown',
          request: savedReviewRequest('primary'),
          reservedUsd: 0.2,
          costUsd: 0.5,
          failureKind: 'unusable_report',
          startedAt: 1,
          settledAt: 2,
        },
      ],
    },
  };
  // Ordinary Resume: the row is preparing again but the earlier pause reasons
  // are still saved. The later overspend must stop before the first
  // character's pending secondary review can create a paid call.
  await saveRecastState(saved, progress, {
    state: 'preparing',
    error: null,
  });

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect(after.state).toBe('failed');
  expect(after.error).toContain('cost exceeded');
  const afterLead = (after.progress as { recast: RecastProgress }).recast
    .characters.lead;
  const afterRival = (after.progress as { recast: RecastProgress }).recast
    .characters.rival;
  // The free receipt settlement is persisted; the pause reason is not cleared
  // because the global fence runs first.
  expect(afterLead.reviews['0:primary']).toMatchObject({
    status: 'complete',
    recoveredAt: expect.any(Number),
  });
  expect(afterLead.failedReason).toBeTruthy();
  expect(afterRival.reviews['0:primary'].costExceeded).toBe(true);
}, 20_000);

it('rejects recovery from a stale recast revision with the same canonical hash', async () => {
  installReceiptParser();
  const { saved, progress } = await echoPausedPrep(1);
  const revision = progress.recast.revision;
  const before = structuredClone(progress);
  await saveRecastState(saved, progress, {
    state: 'failed',
    error: progress.recast.characters.lead.failedReason,
  });
  await expect(
    recoverEpisodeReferenceReviews(
      userId,
      'story',
      saved.inputHash,
      revision + 1
    )
  ).rejects.toThrow('older cast revision');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(after.state).toBe('failed');
  expect(after.progress).toEqual({
    ...before,
    recast: {
      ...before.recast,
      characters: {
        ...before.recast.characters,
      },
    },
  });
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.lead
      .reviews['0:primary'].retryAuthorizedAt
  ).toBeUndefined();
});
