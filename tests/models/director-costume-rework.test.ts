import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import {
  recastReviewSpendUsd,
  selectRecastCandidate,
  type RecastCharacterState,
  type RecastProgress,
  type RecastReviewRecord,
  type RecastReviewReport,
} from '@/shared/contracts/director-reference-recast';

import qualityFixture from '../fixtures/recast-costume-quality-fixture.json';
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
      id: 'costume-rework-run',
      input,
    })),
    submit: vi.fn(async (_params: unknown) => ({
      ok: true,
      jobId: 'costume-job',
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
    send: vi.fn(async (_request: unknown) => ({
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
const { requestEpisodeReferenceRecast, authorizeEpisodeCostumeRework } =
  await import('@/shared/models/director-reference-recast');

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

const completedReview = (
  phase: 'primary' | 'secondary',
  score = 9,
  costUsd = 0.05,
  reservedUsd = 0.2
): RecastReviewRecord => ({
  phase,
  model:
    phase === 'primary' ? 'qwen/qwen3.8-omni-flash' : 'google/gemini-4-argon',
  status: 'complete',
  reservedUsd,
  costUsd,
  report: report(score),
  startedAt: 1,
});

const dressFailureReport = (): RecastReviewReport => ({
  ...report(5),
  checks: {
    ...report(5).checks,
    referenceStyle: {
      result: 'fail',
      notes:
        'Visible tear streaks on the three-quarter cheek and a wet distressed expression; the dress itself is correct.',
    },
  },
  summary: 'The selected face is right, but the cheeks are tearful.',
});

const dressReviews = (
  secondaryFail = true
): Record<string, RecastReviewRecord> => ({
  primary: { ...completedReview('primary'), report: report(9) },
  secondary: {
    ...completedReview('secondary', 5),
    report: secondaryFail ? dressFailureReport() : report(9),
  },
});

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
            key: 'dress',
            description: 'The exact blue dress from the script',
            prompt: 'adult lead in the exact blue dress',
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
  await testDb.insert(s.creativeEntity).values({
    id: 'actor',
    userId,
    kind: 'character',
    name: 'Lead',
    refs: JSON.stringify(['https://media.test/old-face.png']),
    thumbUrl: 'https://media.test/old-face.png',
  });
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

async function dressRecast() {
  const prep = await pausedPrep(plan());
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-dress-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount: 2,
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
  state.candidates = [
    {
      index: 0,
      jobId: 'candidate-job',
      url: 'https://media.test/selected-face.png',
    },
  ];
  state.reviews = {
    '0:primary': completedReview('primary'),
    '0:secondary': completedReview('secondary'),
  };
  state.selection = selectRecastCandidate(state.candidates, state.reviews)!;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  return progress;
}

/** The actual production shape: selected face at candidate index 1 and a
 * secondary dress stopped by a valid negative referenceStyle review. */
async function withFailedDress(saved: { id: string; progress: unknown }) {
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    recastHistory?: RecastProgress[];
    assets?: Record<string, { jobId: string; url?: string }>;
  };
  const recast = progress.recast;
  recast.revision = 2;
  const lead = recast.characters.lead;
  const failedReason =
    'Costume “dress” for Lead did not pass every visual check (identity, wardrobe or media access). No version was saved.';
  lead.candidates = [
    {
      index: 1,
      jobId: 'selected-candidate-job',
      url: 'https://media.test/selected-face.png',
    },
  ];
  lead.reviews = {
    '1:primary': completedReview('primary'),
    '1:secondary': completedReview('secondary'),
  };
  lead.selection = {
    candidateIndex: 1,
    score: 9,
    reason: 'Both independent reviews passed every visual check.',
    selectedAt: 1,
  };
  lead.appearances = {
    dress: {
      key: 'dress',
      jobId: 'dress-old-job',
      url: 'https://media.test/dress-old.png',
      reviews: dressReviews(),
      failedReason,
    },
  };
  lead.failedReason = failedReason;
  progress.assets = {
    'lead:look': {
      jobId: 'selected-candidate-job',
      url: 'https://media.test/selected-face.png',
    },
    'lead:dress': {
      jobId: 'dress-old-job',
      url: 'https://media.test/dress-old.png',
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: failedReason, progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  return { progress, lead, costume: lead.appearances.dress };
}

function installDressImages() {
  submit.mockImplementation(async (params: any) => {
    const seed = String(params?.idempotencySeed ?? '');
    const rework = seed.match(/:rework:(\d+)/);
    const suffix = rework ? `rework-${rework[1]}` : 'initial';
    const jobId = `dress-${suffix}-job`;
    const r2Key = `dress-${suffix}.png`;
    await testDb.insert(s.job).values(
      jobValues(userId, {
        id: jobId,
        state: 'SUCCEEDED',
        input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      })
    );
    await testDb.insert(s.mediaAsset).values({
      id: `${jobId}-asset`,
      jobId,
      ownerType: 'user',
      ownerId: userId,
      r2Key,
      contentType: 'image/png',
      state: 'STORED',
    });
    return { ok: true, jobId };
  });
}

function installDressReviewParser() {
  parse.mockImplementation((request: any) => ({
    model: request.model,
    requestId: `review-${request.phase}`,
    report:
      request.phase === 'secondary' &&
      String(request.candidateUrl).includes('dress-initial')
        ? dressFailureReport()
        : report(9),
    costUsd: 0.05,
    reservedUsd: request.reservedUsd,
    costExceeded: false,
  }));
}

async function progressOf(id: string) {
  const [row] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, id));
  return row;
}

it('repairs a fresh failed dress with one genuinely new image and keeps the selected face', async () => {
  const { prep, saved } = await dressRecast();
  await withSelectedCandidate(saved);
  installDressImages();
  installDressReviewParser();

  let outcome = 'retry';
  for (let tick = 0; tick < 10 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(start).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(2);
  const rework = submit.mock.calls.find(([params]) =>
    String((params as any).idempotencySeed).includes(':rework:')
  )![0] as any;
  expect(rework.idempotencySeed).toContain(':appearance:dress:rework:1');
  expect(rework.referenceImageUrls).toEqual([
    'https://media.test/selected-face.png',
  ]);
  expect(rework.input.prompt).toContain('no tears');
  expect(rework.input.prompt).toContain('dry cheeks');
  expect(rework.input.prompt).toContain('POSITIVE CORRECTION TARGETS');
  // Raw reviewer prose/keys stay in history and are not prompt instructions.
  expect(rework.input.prompt).not.toContain('referenceStyle');
  expect(rework.input.prompt).not.toContain(
    'Visible tear streaks on the three-quarter cheek'
  );
  const reviewedUrls = prepare.mock.calls.map(
    ([request]) => (request as any).candidateUrl
  );
  // Two initial reviews, two authoritative budget quotes against the failed
  // image, then two real reviews of the new image.
  expect(reviewedUrls).toEqual([
    expect.stringContaining('dress-initial.png'),
    expect.stringContaining('dress-initial.png'),
    'https://media.test/dress-initial.png',
    'https://media.test/dress-initial.png',
    'https://media.test/dress-rework-1.png',
    'https://media.test/dress-rework-1.png',
  ]);
  expect(prepare).toHaveBeenCalledTimes(6);
  expect(
    send.mock.calls.map(([request]) => (request as any).candidateUrl)
  ).toEqual([
    expect.stringContaining('dress-initial.png'),
    expect.stringContaining('dress-initial.png'),
    expect.stringContaining('dress-rework-1.png'),
    expect.stringContaining('dress-rework-1.png'),
  ]);
  expect(send).toHaveBeenCalledTimes(4);
  const after = await progressOf(prep.id);
  const lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  const dress = lead.appearances!.dress;
  expect(lead.selection?.candidateIndex).toBe(0);
  expect(lead.candidates[0].jobId).toBe('candidate-job');
  expect(dress.approved).toBe(true);
  expect(dress.imageReworks).toBe(1);
  expect(dress.candidateIndex).toBe(1);
  expect(dress.history).toHaveLength(1);
  expect(dress.history![0].index).toBe(0);
  expect(dress.history![0].url).toContain('dress-initial.png');
  expect(
    dress.history![0].reviews.secondary.report?.checks.referenceStyle
  ).toMatchObject({ result: 'fail' });
  expect(dress.history![0].reviews.secondary.costUsd).toBe(0.05);
  const [version] = await testDb
    .select()
    .from(s.creativeEntityVersion)
    .where(eq(s.creativeEntityVersion.entityId, 'actor'));
  const frozen = (version.spec as any).appearances.find(
    (appearance: any) => appearance.id === 'dress'
  );
  expect(frozen.referenceViews[0].url).toContain('dress-rework-1.png');
}, 30_000);

it('continues the legacy revision-2 dress pause without regenerating the cast', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const selectedBefore = structuredClone(before.lead.candidates);
  const oldCostume = structuredClone(before.costume);

  const authorized = await authorizeEpisodeCostumeRework(userId, 'story', {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  });
  expect(authorized.repair).toMatchObject({
    status: 'authorized',
    entityKey: 'lead',
    appearanceKey: 'dress',
    attempt: 1,
    maxAttempts: 2,
  });
  expect(authorized.row.state).toBe('preparing');
  expect(dispatch).toHaveBeenCalledWith(saved.id);
  expect(submit).not.toHaveBeenCalled();
  let after = await progressOf(prep.id);
  let lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  expect(lead.selection).toEqual(before.lead.selection);
  expect(lead.candidates).toEqual(selectedBefore);
  expect(lead.appearances!.dress.imageReworks).toBe(1);
  expect(lead.appearances!.dress.reworkAuthorizedAt).toEqual(
    expect.any(Number)
  );
  expect(lead.appearances!.dress.failedReason).toBeUndefined();
  expect(lead.failedReason).toBeUndefined();
  expect(lead.appearances!.dress.reviews).toEqual(oldCostume.reviews);

  const again = await authorizeEpisodeCostumeRework(userId, 'story', {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  });
  expect(again.repair.status).toBe('repairing');
  after = await progressOf(prep.id);
  lead = (after.progress as { recast: RecastProgress }).recast.characters.lead;
  expect(lead.appearances!.dress.imageReworks).toBe(1);
  expect(submit).not.toHaveBeenCalled();

  installDressImages();
  installDressReviewParser();
  let outcome = 'retry';
  for (let tick = 0; tick < 10 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toMatchObject({
    referenceImageUrls: ['https://media.test/selected-face.png'],
    idempotencySeed: expect.stringContaining(':appearance:dress:rework:1'),
  });
  expect(start).toHaveBeenCalledTimes(1);
  after = await progressOf(prep.id);
  lead = (after.progress as { recast: RecastProgress }).recast.characters.lead;
  const dress = lead.appearances!.dress;
  expect(lead.selection).toEqual(before.lead.selection);
  expect(lead.candidates).toEqual(selectedBefore);
  expect(dress.approved).toBe(true);
  expect(dress.history).toHaveLength(1);
  expect(dress.history![0].index).toBe(0);
  expect(dress.history![0].jobId).toBe('dress-old-job');
  expect(dress.history![0].url).toContain('dress-old.png');
  expect(
    dress.history![0].reviews.secondary.report?.checks.referenceStyle
  ).toMatchObject({ result: 'fail' });
  expect(dress.history![0].reviews.secondary.costUsd).toBe(0.05);
  expect(start.mock.calls[0][2]).toMatchObject({ reuseSelected: true });
}, 30_000);

it('stops at the saved repair limit with zero further submissions', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  before.costume.imageReworks = 2;
  before.costume.history = [
    {
      index: 0,
      jobId: 'history-0',
      url: 'https://media.test/history-0.png',
      reviews: dressReviews(),
      archivedAt: 1,
    },
    {
      index: 1,
      jobId: 'history-1',
      url: 'https://media.test/history-1.png',
      reviews: dressReviews(),
      archivedAt: 2,
    },
  ];
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      error: before.costume.failedReason,
      progress: before.progress,
    })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', {
      expectedHash: saved.inputHash,
      expectedRevision: 2,
      entityKey: 'lead',
      appearanceKey: 'dress',
    })
  ).rejects.toThrow('already reached its saved repair limit');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('Costume');
  expect(start).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
}, 20_000);

it('rejects a non-objective costume review without resending or reworking', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  before.costume.reviews.secondary.report = {
    ...before.costume.reviews.secondary.report!,
    checks: {
      ...before.costume.reviews.secondary.report!.checks,
      wardrobe: { result: 'unknown', notes: 'lower body not visible' },
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      error: before.costume.failedReason,
      progress: before.progress,
    })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', {
      expectedHash: saved.inputHash,
      expectedRevision: 2,
      entityKey: 'lead',
      appearanceKey: 'dress',
    })
  ).rejects.toThrow('did not report a repairable objective defect');
  expect(submit).not.toHaveBeenCalled();
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.error).toContain('Costume');
}, 20_000);

it('preflights both required reviews before spending on a repair image inside the inherited US$10 fence', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  before.costume.reviews.secondary.costUsd = 9.9;
  before.costume.reviews.secondary.reservedUsd = 10;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      error: before.costume.failedReason,
      progress: before.progress,
    })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  installDressImages();
  installDressReviewParser();
  await authorizeEpisodeCostumeRework(userId, 'story', {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  });
  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('cannot cover the two required reviews');
  // Both authoritative review quotes happen before any image is submitted.
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(
    prepare.mock.calls.map(([request]) => (request as any).candidateUrl)
  ).toEqual([
    'https://media.test/dress-old.png',
    'https://media.test/dress-old.png',
  ]);
  expect(submit).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const dress = (after.progress as { recast: RecastProgress }).recast.characters
    .lead.appearances!.dress;
  // The failed current image and its full cost are preserved; no archive or
  // rework attempt was consumed because no new image was submitted.
  expect(dress.history).toBeUndefined();
  expect(dress.reviews.secondary.costUsd).toBe(9.9);
  expect(dress.imageReworks ?? 0).toBe(0);
  expect(dress.reworkAuthorizedAt).toBeUndefined();
  expect(start).not.toHaveBeenCalled();
}, 30_000);

it('stops earlier paid work when another costume has archived overspend', async () => {
  const value = plan();
  value.entities.push({
    key: 'rival',
    entityId: 'rival-actor',
    name: 'Rival',
    kind: 'character',
    description: 'The 30-year-old adult rival',
    locale: 'zh-CN',
    appearances: [
      { key: 'look', description: 'Dark suit', prompt: 'adult rival' },
      { key: 'coat', description: 'Grey coat', prompt: 'adult rival coat' },
    ],
  });
  for (const shot of value.shots)
    shot.cast.push({ entity: 'rival', appearance: 'look' });
  const prep = await pausedPrep(value);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-overspend-1',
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
  lead.candidates = [
    { index: 0, jobId: 'lead-candidate', url: 'https://media.test/lead.png' },
  ];
  lead.reviews = { '0:primary': completedReview('primary') };
  const rival = progress.recast.characters.rival;
  rival.candidates = [
    { index: 0, jobId: 'rival-candidate', url: 'https://media.test/rival.png' },
  ];
  rival.selection = {
    candidateIndex: 0,
    score: 9,
    reason: 'Both independent reviews passed every visual check.',
    selectedAt: 1,
  };
  rival.reviews = {
    '0:primary': completedReview('primary'),
    '0:secondary': completedReview('secondary'),
  };
  rival.appearances = {
    coat: {
      key: 'coat',
      url: 'https://media.test/rival-old-coat.png',
      reviews: {},
      history: [
        {
          index: 0,
          jobId: 'rival-old-coat-job',
          url: 'https://media.test/rival-old-coat.png',
          reviews: {
            primary: {
              ...completedReview('primary'),
              costExceeded: true,
              reservedUsd: 0.2,
              costUsd: 0.5,
            },
          },
          archivedAt: 1,
        },
      ],
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('cost exceeded');
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.rival
      .appearances!.coat.history![0].reviews.primary.costExceeded
  ).toBe(true);
}, 20_000);

it('rejects stale revisions and foreign users without changing or charging', async () => {
  const { prep, saved } = await dressRecast();
  await withFailedDress(saved);
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', {
      expectedHash: saved.inputHash,
      expectedRevision: 1,
      entityKey: 'lead',
      appearanceKey: 'dress',
    })
  ).rejects.toThrow('older cast revision');
  const other = await seedUser(testDb);
  await expect(
    authorizeEpisodeCostumeRework(other, 'story', {
      expectedHash: saved.inputHash,
      expectedRevision: 2,
      entityKey: 'lead',
      appearanceKey: 'dress',
    })
  ).rejects.toThrow('Episode not found');
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  const dress = (after.progress as { recast: RecastProgress }).recast.characters
    .lead.appearances!.dress;
  expect(dress.reworkAuthorizedAt).toBeUndefined();
  expect(dress.imageReworks ?? 0).toBe(0);
  expect(submit).not.toHaveBeenCalled();
}, 20_000);

it('resumes a crash after image submit without a duplicate paid image', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const dress = before.costume;
  dress.history = [
    {
      index: 0,
      jobId: 'dress-old-job',
      url: 'https://media.test/dress-old.png',
      reviews: structuredClone(dress.reviews),
      archivedAt: 1,
    },
  ];
  dress.reviews = {};
  dress.url = undefined;
  dress.jobId = undefined;
  dress.candidateIndex = 1;
  dress.imageReworks = 1;
  dress.reworkAuthorizedAt = 1;
  dress.correctionChecks = [
    { key: 'referenceStyle', notes: 'visible tear streaks' },
  ];
  before.progress.assets!['lead:dress'] = { jobId: 'dress-rework-job' };
  await testDb.insert(s.job).values(
    jobValues(userId, {
      id: 'dress-rework-job',
      state: 'SUCCEEDED',
      input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
    })
  );
  await testDb.insert(s.mediaAsset).values({
    id: 'dress-rework-asset',
    jobId: 'dress-rework-job',
    ownerType: 'user',
    ownerId: userId,
    r2Key: 'dress-rework.png',
    contentType: 'image/png',
    state: 'STORED',
  });
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  installDressReviewParser();
  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  const dressAfter = (after.progress as { recast: RecastProgress }).recast
    .characters.lead.appearances!.dress;
  expect(dressAfter.approved).toBe(true);
  expect(dressAfter.history).toHaveLength(1);
}, 30_000);

it('does not resend a costume review that crashed after its paid claim', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const dress = before.costume;
  delete dress.failedReason;
  delete before.lead.failedReason;
  dress.reviews = {
    primary: {
      phase: 'primary',
      model: 'qwen/qwen3.8-omni-flash',
      status: 'reserved',
      reservedUsd: 0.2,
      startedAt: 1,
      request: {
        phase: 'primary',
        model: 'qwen/qwen3.8-omni-flash',
        sourceHash: 'source',
        candidateUrl: 'https://media.test/dress-old.png',
        referenceUrls: ['https://media.test/selected-face.png'],
        prompt: 'prompt',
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
      },
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  const review = (after.progress as { recast: RecastProgress }).recast
    .characters.lead.appearances!.dress.reviews.primary;
  expect(review).toMatchObject({ status: 'reserved', reservedUsd: 0.2 });
  expect(review.attempts).toBeUndefined();
}, 20_000);

it('fails closed when the saved plan has no rework allowance', async () => {
  const zero = plan();
  zero.production.autoReview = { budgetUsd: 10, maxReworksPerStage: 0 };
  const prep = await pausedPrep(zero);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-no-rework-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: 'Cinematic adult lead matching the owner reference',
        candidateCount: 2,
      },
    ],
  });
  const before = await withFailedDress(saved);
  delete before.costume.failedReason;
  delete before.lead.failedReason;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('no rework allowance');
  const dress = (after.progress as { recast: RecastProgress }).recast.characters
    .lead.appearances!.dress;
  expect(dress.reworkAuthorizedAt).toBeUndefined();
  expect(dress.imageReworks ?? 0).toBe(0);
  expect(dress.approved).toBeUndefined();
}, 20_000);

it('recovers a same-image saved receipt without counting an image rework', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const dress = before.costume;
  delete dress.failedReason;
  delete before.lead.failedReason;
  dress.reviews = {
    primary: {
      phase: 'primary',
      model: 'qwen/qwen3.8-omni-flash',
      status: 'unknown',
      reservedUsd: 0.2,
      startedAt: 1,
      request: {
        phase: 'primary',
        model: 'qwen/qwen3.8-omni-flash',
        sourceHash: 'source',
        candidateUrl: 'https://media.test/dress-old.png',
        referenceUrls: ['https://media.test/selected-face.png'],
        prompt: 'prompt',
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
      },
      receipt: {
        httpStatus: 200,
        body: {
          id: 'saved-costume-review',
          choices: [{ message: { content: JSON.stringify(report(9)) } }],
          usage: { cost: 0.05 },
        },
        at: '2026-10-20T00:00:00.000Z',
      },
    },
    secondary: { ...completedReview('secondary'), report: report(9) },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  let outcome = 'retry';
  for (let tick = 0; tick < 6 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(parse).toHaveBeenCalledTimes(1);
  const after = await progressOf(prep.id);
  const dressAfter = (after.progress as { recast: RecastProgress }).recast
    .characters.lead.appearances!.dress;
  expect(dressAfter.approved).toBe(true);
  expect(dressAfter.imageReworks ?? 0).toBe(0);
  expect(dressAfter.history).toBeUndefined();
  expect(start).toHaveBeenCalledTimes(1);
}, 30_000);

it('stops earlier paid work when another costume has an unknown paid outcome', async () => {
  const value = plan();
  value.entities.push({
    key: 'rival',
    entityId: 'rival-actor',
    name: 'Rival',
    kind: 'character',
    description: 'The 30-year-old adult rival',
    locale: 'zh-CN',
    appearances: [
      { key: 'look', description: 'Dark suit', prompt: 'adult rival' },
      { key: 'coat', description: 'Grey coat', prompt: 'adult rival coat' },
    ],
  });
  for (const shot of value.shots)
    shot.cast.push({ entity: 'rival', appearance: 'look' });
  const prep = await pausedPrep(value);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-unknown-1',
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
  lead.candidates = [
    { index: 0, jobId: 'lead-candidate', url: 'https://media.test/lead.png' },
  ];
  lead.reviews = { '0:primary': completedReview('primary') };
  const rival = progress.recast.characters.rival;
  rival.candidates = [
    { index: 0, jobId: 'rival-candidate', url: 'https://media.test/rival.png' },
  ];
  rival.selection = {
    candidateIndex: 0,
    score: 9,
    reason: 'Both independent reviews passed every visual check.',
    selectedAt: 1,
  };
  rival.reviews = {
    '0:primary': completedReview('primary'),
    '0:secondary': completedReview('secondary'),
  };
  rival.appearances = {
    coat: {
      key: 'coat',
      url: 'https://media.test/rival-old-coat.png',
      reviews: {
        primary: {
          phase: 'primary',
          model: 'qwen/qwen3.8-omni-flash',
          status: 'unknown',
          reservedUsd: 0.2,
          startedAt: 1,
        },
      },
    },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));

  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('unknown paid outcome');
}, 20_000);

it('stops before new paid work when a superseded cast revision overspent', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  before.costume.imageReworks = 1;
  before.progress.recastHistory = [
    {
      revision: 1,
      hash: 'old-hash',
      requestedAt: '2026-10-20T00:00:00.000Z',
      characters: {
        lead: {
          referenceUrls: ['https://media.test/face.png'],
          styleBrief: 'old direction',
          candidateCount: 1,
          candidates: [
            { index: 0, jobId: 'old-job', url: 'https://media.test/old.png' },
          ],
          reviews: {
            '0:primary': {
              ...completedReview('primary'),
              costExceeded: true,
              reservedUsd: 0.2,
              costUsd: 0.5,
            },
          },
        },
      },
    },
  ];
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('cost exceeded');
  expect(
    (after.progress as { recastHistory: RecastProgress[] }).recastHistory[0]
      .characters.lead.reviews['0:primary'].costExceeded
  ).toBe(true);
}, 20_000);

it('refuses repair while a media job, run, review or lease is active', async () => {
  const { saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const params = {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  };
  await testDb.insert(s.job).values(
    jobValues(userId, {
      id: 'live-story-job',
      state: 'RUNNING',
      input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
    })
  );
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('current media job');
  await testDb
    .update(s.job)
    .set({ state: 'SUCCEEDED' })
    .where(eq(s.job.id, 'live-story-job'));

  await testDb.insert(s.directorProductionRun).values({
    id: 'already-started',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: `episode:${saved.id}:r2`,
    requestHash: 'run-hash',
    status: 'paused',
    settings: {},
    budgetLimit: 44000,
  });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('already started production');
  await testDb
    .delete(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, 'already-started'));

  before.costume.reviews.primary = {
    phase: 'primary',
    model: 'qwen/qwen3.8-omni-flash',
    status: 'reserved',
    reservedUsd: 0.2,
    startedAt: 1,
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('may still be in flight');

  before.costume.reviews = dressReviews();
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      progress: before.progress,
      leaseUntil: new Date(Date.now() + 60_000),
    })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('Pause the preparation');
  expect(submit).not.toHaveBeenCalled();
}, 20_000);

const rivalWithLiveArchivedReview = (): RecastCharacterState => ({
  referenceUrls: ['https://media.test/face.png'],
  styleBrief: 'rival direction',
  candidateCount: 1,
  candidates: [],
  reviews: {},
  appearances: {
    coat: {
      key: 'coat',
      reviews: {},
      history: [
        {
          index: 0,
          jobId: 'rival-old-coat',
          url: 'https://media.test/rival-old-coat.png',
          reviews: {
            primary: {
              phase: 'primary',
              model: 'qwen/qwen3.8-omni-flash',
              status: 'unknown',
              reservedUsd: 0.2,
              startedAt: 1,
            },
          },
          archivedAt: 1,
        },
      ],
    },
  },
});

it('does not steal a live lease or clear a crashed repair until every fence passes', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const params = {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  };
  await authorizeEpisodeCostumeRework(userId, 'story', params);
  const dispatched = dispatch.mock.calls.length;
  const save = async (
    progress: unknown,
    patch: Record<string, unknown> = {}
  ) => {
    await testDb
      .update(s.directorEpisodePreparation)
      .set({ progress: progress as any, ...patch })
      .where(eq(s.directorEpisodePreparation.id, saved.id));
  };
  const read = async () => progressOf(saved.id);
  // Continue from the persisted authorization, not the pre-action snapshot.
  const authorized = await read();
  before.progress.recast = (
    authorized.progress as { recast: RecastProgress }
  ).recast;

  const lease = new Date(Date.now() + 60_000);
  await save(before.progress, {
    state: 'failed',
    error: 'saved crash error',
    leaseUntil: lease,
    leaseToken: 'held',
  });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('preparation lease');
  let row = await read();
  expect(row.state).toBe('failed');
  expect(row.error).toBe('saved crash error');
  expect(row.leaseToken).toBe('held');
  expect(row.leaseUntil?.getTime()).toBe(lease.getTime());
  expect(dispatch).toHaveBeenCalledTimes(dispatched);

  await save(before.progress, {
    state: 'failed',
    error: 'saved crash error',
    leaseUntil: null,
    leaseToken: null,
    runId: 'attached-run',
  });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('active production');
  row = await read();
  expect(row.runId).toBe('attached-run');
  expect(row.state).toBe('failed');
  expect(row.error).toBe('saved crash error');
  expect(dispatch).toHaveBeenCalledTimes(dispatched);

  await save(before.progress, {
    state: 'failed',
    error: 'saved crash error',
    runId: null,
  });
  await testDb.insert(s.job).values(
    jobValues(userId, {
      id: 'live-repair-job',
      state: 'RUNNING',
      input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
    })
  );
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('media job');
  row = await read();
  expect(row.state).toBe('failed');
  expect(row.error).toBe('saved crash error');
  expect(dispatch).toHaveBeenCalledTimes(dispatched);
  await testDb
    .update(s.job)
    .set({ state: 'SUCCEEDED' })
    .where(eq(s.job.id, 'live-repair-job'));

  const withArchivedLive = structuredClone(before.progress) as {
    recast: RecastProgress;
  } & Record<string, unknown>;
  withArchivedLive.recast.characters.rival = rivalWithLiveArchivedReview();
  await save(withArchivedLive, {
    state: 'failed',
    error: 'saved crash error',
  });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('visual review');
  row = await read();
  expect(row.state).toBe('failed');
  expect(row.error).toBe('saved crash error');
  expect(dispatch).toHaveBeenCalledTimes(dispatched);

  const withPriorLive = structuredClone(before.progress) as {
    recast: RecastProgress;
    recastHistory?: RecastProgress[];
  } & Record<string, unknown>;
  withPriorLive.recastHistory = [
    {
      revision: 1,
      hash: 'prior-hash',
      requestedAt: '2026-10-20T00:00:00.000Z',
      characters: {
        lead: {
          ...rivalWithLiveArchivedReview(),
          appearances: undefined,
          reviews: {
            '0:primary': {
              phase: 'primary',
              model: 'qwen/qwen3.8-omni-flash',
              status: 'unknown',
              reservedUsd: 0.2,
              startedAt: 1,
            },
          },
        },
      },
    },
  ];
  await save(withPriorLive, {
    state: 'failed',
    error: 'saved crash error',
  });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('visual review');
  row = await read();
  expect(row.error).toBe('saved crash error');
  expect(dispatch).toHaveBeenCalledTimes(dispatched);

  const withOverspend = structuredClone(before.progress) as {
    recast: RecastProgress;
    recastHistory?: RecastProgress[];
  } & Record<string, unknown>;
  withOverspend.recastHistory = [
    {
      revision: 1,
      hash: 'prior-hash',
      requestedAt: '2026-10-20T00:00:00.000Z',
      characters: {
        lead: {
          ...rivalWithLiveArchivedReview(),
          appearances: undefined,
          reviews: {
            '0:primary': {
              ...completedReview('primary'),
              costExceeded: true,
              costUsd: 0.5,
              reservedUsd: 0.2,
            },
          },
        },
      },
    },
  ];
  await save(withOverspend, { state: 'failed', error: 'saved crash error' });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('cost exceeded');
  row = await read();
  expect(row.error).toBe('saved crash error');
  expect(dispatch).toHaveBeenCalledTimes(dispatched);

  const withOtherStop = structuredClone(before.progress) as {
    recast: RecastProgress;
  } & Record<string, unknown>;
  withOtherStop.recast.characters.rival = {
    ...rivalWithLiveArchivedReview(),
    appearances: undefined,
    failedReason: 'Unrelated rival stop',
  };
  await save(withOtherStop, {
    state: 'failed',
    error: 'saved crash error',
  });
  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('Another part');
  row = await read();
  expect(row.state).toBe('failed');
  expect(row.error).toBe('saved crash error');
  expect(dispatch).toHaveBeenCalledTimes(dispatched);

  // A real crash leaves no recorded stop. With every fence clear, the same
  // already-authorized attempt resumes and dispatches once.
  await save(before.progress, {
    state: 'failed',
    error: null,
    leaseUntil: null,
    leaseToken: null,
    runId: null,
  });
  const resumed = await authorizeEpisodeCostumeRework(userId, 'story', params);
  expect(resumed.repair.status).toBe('repairing');
  row = await read();
  expect(row.state).toBe('preparing');
  expect(row.error).toBeNull();
  expect(row.leaseToken).toBeNull();
  expect(row.leaseUntil).toBeNull();
  expect(
    (row.progress as { recast: RecastProgress }).recast.characters.lead
      .appearances!.dress.imageReworks
  ).toBe(1);
  expect(dispatch).toHaveBeenCalledTimes(dispatched + 1);
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();

  installDressImages();
  installDressReviewParser();
  let outcome = 'retry';
  for (let tick = 0; tick < 8 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(submit).toHaveBeenCalledTimes(1);
}, 30_000);

it('stops earlier paid work when an archived costume candidate still has a live review', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const progress = structuredClone(before.progress) as {
    recast: RecastProgress;
  } & Record<string, unknown>;
  progress.recast.characters.rival = rivalWithLiveArchivedReview();
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('unknown paid outcome');
  expect(
    (after.progress as { recast: RecastProgress }).recast.characters.rival
      .appearances!.coat.history![0].reviews.primary
  ).toMatchObject({ status: 'unknown', reservedUsd: 0.2 });
}, 20_000);

it('stops earlier paid work when a superseded revision still has a live review', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  const progress = structuredClone(before.progress) as {
    recast: RecastProgress;
    recastHistory?: RecastProgress[];
  };
  progress.recastHistory = [
    {
      revision: 1,
      hash: 'prior-hash',
      requestedAt: '2026-10-20T00:00:00.000Z',
      characters: {
        lead: {
          referenceUrls: ['https://media.test/face.png'],
          styleBrief: 'prior direction',
          candidateCount: 1,
          candidates: [],
          reviews: {
            '0:primary': {
              phase: 'primary',
              model: 'qwen/qwen3.8-omni-flash',
              status: 'unknown',
              reservedUsd: 0.2,
              startedAt: 1,
            },
          },
        },
      },
    },
  ];
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('unknown paid outcome');
  expect(
    (after.progress as { recastHistory: RecastProgress[] }).recastHistory[0]
      .characters.lead.reviews['0:primary']
  ).toMatchObject({ status: 'unknown', reservedUsd: 0.2 });
}, 20_000);

it('does not block on terminal historical reconciliation evidence', async () => {
  const { prep, saved } = await dressRecast();
  const progress = await withSelectedCandidate(saved);
  const withHistory = progress as unknown as {
    recast: RecastProgress;
    recastHistory?: RecastProgress[];
  };
  withHistory.recastHistory = [
    {
      revision: 1,
      hash: 'prior-hash',
      requestedAt: '2026-10-20T00:00:00.000Z',
      characters: {
        lead: {
          referenceUrls: ['https://media.test/face.png'],
          styleBrief: 'prior direction',
          candidateCount: 1,
          candidates: [],
          reviews: {
            '0:primary': {
              phase: 'primary',
              model: 'qwen/qwen3.8-omni-flash',
              status: 'unknown',
              reservedUsd: 0.2,
              startedAt: 1,
              terminal: true,
            },
          },
        },
      },
    },
  ];
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: withHistory })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  installDressImages();
  installDressReviewParser();
  let outcome = 'retry';
  for (let tick = 0; tick < 10 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(submit).toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(1);
  const after = await progressOf(prep.id);
  expect(after.state).not.toBe('failed');
}, 30_000);

it('recovers an already-submitted rework image without a new image despite exhausted reviews', async () => {
  const { prep, saved } = await dressRecast();
  const before = await withFailedDress(saved);
  before.costume.reviews.secondary.costUsd = 9.9;
  before.costume.reviews.secondary.reservedUsd = 10;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      error: before.costume.failedReason,
      progress: before.progress,
    })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  await authorizeEpisodeCostumeRework(userId, 'story', {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  });
  // The archive and the new image submission already happened; the process
  // died before saving the URL. Read-only recovery must still poll the paid
  // job and must not submit another image or a review over the US$10 cap.
  const dress = before.costume;
  dress.history = [
    {
      index: 0,
      jobId: 'dress-old-job',
      url: 'https://media.test/dress-old.png',
      reviews: structuredClone(dress.reviews),
      archivedAt: 1,
    },
  ];
  dress.reviews = {};
  dress.url = undefined;
  dress.jobId = undefined;
  dress.candidateIndex = 1;
  dress.imageReworks = 1;
  dress.reworkAuthorizedAt = 1;
  dress.correctionChecks = [
    { key: 'referenceStyle', notes: 'visible tear streaks' },
  ];
  before.progress.assets!['lead:dress'] = { jobId: 'dress-rework-job' };
  await testDb.insert(s.job).values(
    jobValues(userId, {
      id: 'dress-rework-job',
      state: 'SUCCEEDED',
      input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
    })
  );
  await testDb.insert(s.mediaAsset).values({
    id: 'dress-rework-asset',
    jobId: 'dress-rework-job',
    ownerType: 'user',
    ownerId: userId,
    r2Key: 'dress-rework.png',
    contentType: 'image/png',
    state: 'STORED',
  });
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'preparing', error: null, progress: before.progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  installDressReviewParser();
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('budget is exhausted');
  const dressAfter = (after.progress as { recast: RecastProgress }).recast
    .characters.lead.appearances!.dress;
  expect(dressAfter.history![0].reviews.secondary.costUsd).toBe(9.9);
}, 30_000);

it('preserves a real credit pause instead of clearing the pending authorization', async () => {
  const { prep, saved } = await dressRecast();
  await withFailedDress(saved);
  const params = {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
  };
  await authorizeEpisodeCostumeRework(userId, 'story', params);
  const dispatched = dispatch.mock.calls.length;

  // The authorized attempt reaches the image kernel, which reports no funds.
  // The outer catch writes only the top-level credit error; the costume and
  // character have no quality failedReason and the authorization stays.
  submit.mockImplementation(async () => ({
    ok: false,
    error: 'insufficient_credits',
    jobId: '',
  }));
  expect(await advanceEpisodePreparation(prep.id)).toBe('done');
  let row = await progressOf(prep.id);
  expect(row.state).toBe('failed');
  expect(row.error).toBe(PRODUCTION_CREDITS_REQUIRED);
  let dress = (row.progress as { recast: RecastProgress }).recast.characters
    .lead.appearances!.dress;
  expect(dress.reworkAuthorizedAt).toEqual(expect.any(Number));
  expect(dress.imageReworks).toBe(1);
  expect(dress.history).toHaveLength(1);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();

  await expect(
    authorizeEpisodeCostumeRework(userId, 'story', params)
  ).rejects.toThrow('paused for credits');
  row = await progressOf(prep.id);
  dress = (row.progress as { recast: RecastProgress }).recast.characters.lead
    .appearances!.dress;
  expect(row.state).toBe('failed');
  expect(row.error).toBe(PRODUCTION_CREDITS_REQUIRED);
  expect(dress.reworkAuthorizedAt).toEqual(expect.any(Number));
  expect(dress.imageReworks).toBe(1);
  expect(dispatch).toHaveBeenCalledTimes(dispatched);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
}, 30_000);

it('scopes active costume generation away from shared narrative and other wardrobe', async () => {
  const value = plan();
  value.entities[0].description = qualityFixture.identity.description;
  value.entities[0].appearances[1].description =
    qualityFixture.activeCostume.description;
  value.entities[0].appearances[1].prompt = qualityFixture.activeCostume.prompt;
  const prep = await pausedPrep(value);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-quality-scope-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: qualityFixture.identity.styleBrief,
        candidateCount: 2,
      },
    ],
  });
  await withSelectedCandidate(saved);
  installDressImages();
  installDressReviewParser();
  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  const submitted = submit.mock.calls[0]?.[0] as any;
  expect(submitted).toBeTruthy();
  expect(submitted.input.prompt).toContain(
    qualityFixture.activeCostume.description
  );
  expect(submitted.input.prompt).toContain('only clothing requirement');
  expect(submitted.input.prompt).toContain('dry cheeks');
  for (const conflict of [
    qualityFixture.identity.description,
    qualityFixture.identity.styleBrief,
    '憔悴但坚韧',
    '系腰带驼色风衣',
    '另一个造型',
    '汽车',
    '制服',
  ])
    expect(submitted.input.prompt).not.toContain(conflict);
}, 30_000);

it('keeps a high-scoring three-quarter tear failure blocked after 2/2 repairs with spend preserved', async () => {
  const { prep, saved } = await dressRecast();
  await withSelectedCandidate(saved);
  installDressImages();
  parse.mockImplementation((request: any) => ({
    model: request.model,
    requestId: 'per-view-review',
    report: qualityFixture.highScoreMissedTearsReport,
    costUsd: 0.05,
    reservedUsd: request.reservedUsd,
    costExceeded: false,
  }));
  let outcome = 'retry';
  for (let tick = 0; tick < 20 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');
  expect(start).not.toHaveBeenCalled();
  expect(submit).toHaveBeenCalledTimes(3);
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('threeQuarter.dryCheeks');
  const lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  const dress = lead.appearances!.dress;
  expect(dress.approved).toBeUndefined();
  expect(dress.imageReworks).toBe(2);
  expect(dress.reworkAuthorizedAt).toBeUndefined();
  expect(dress.history).toHaveLength(2);
  expect(
    dress.history!.every(
      (candidate) =>
        candidate.reviews.secondary?.report?.views?.threeQuarter.dryCheeks
          .result === 'fail'
    )
  ).toBe(true);
  // 2 selected-face casting reviews + 6 costume reviews (3 images x 2 models).
  expect(recastReviewSpendUsd({ lead })).toBeCloseTo(0.4);
}, 30_000);

it('keeps an active trench coat at the real costume generation call site', async () => {
  const value = plan();
  value.entities[0].description = qualityFixture.identity.description;
  value.entities[0].appearances[1].description = '系腰带驼色风衣';
  value.entities[0].appearances[1].prompt =
    'A full-length belted camel trench coat, exact silhouette and belt detail preserved.';
  const prep = await pausedPrep(value);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    schemaVersion: 1,
    requestId: 'recast-quality-coat-1',
    expectedHash: prep.inputHash,
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/face.png'],
        styleBrief: qualityFixture.identity.styleBrief,
        candidateCount: 2,
      },
    ],
  });
  await withSelectedCandidate(saved);
  installDressImages();
  installDressReviewParser();
  expect(await advanceEpisodePreparation(prep.id)).toBe('retry');
  const submitted = submit.mock.calls[0]?.[0] as any;
  expect(submitted).toBeTruthy();
  expect(submitted.input.prompt).toContain('系腰带驼色风衣');
  expect(submitted.input.prompt).toContain(
    'A full-length belted camel trench coat'
  );
  expect(submitted.input.prompt).toContain(
    'The active costume itself is required in every view'
  );
  expect(submitted.input.prompt).not.toContain(
    'no other outfit, coat or role uniform'
  );
  expect(submitted.input.prompt).not.toMatch(/no (coat|uniform)/i);
}, 30_000);
