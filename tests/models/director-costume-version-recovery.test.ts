import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import {
  recastReviewSpendUsd,
  selectRecastCandidate,
  type RecastAppearanceState,
  type RecastCharacterState,
  type RecastProgress,
  type RecastReviewRecord,
  type RecastReviewReport,
} from '@/shared/contracts/director-reference-recast';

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
      id: 'version-run',
      input,
    })),
    submit: vi.fn(async (_params: unknown) => ({
      ok: true,
      jobId: 'version-job',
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
const {
  requestEpisodeReferenceRecast,
  reconcileEpisodeReviews,
  authorizeEpisodeCostumeRework,
  saveEpisodeCostumeVersion,
  startEpisodeCostumeVersion,
  discardEpisodeCostumeVersion,
} = await import('@/shared/models/director-reference-recast');

const pass = { result: 'pass' as const, notes: 'visible evidence' };
const NEW_BRIEF =
  'Opaque cream knee-length dress with a plain round neckline, no coat and no tears on the neutral sheet.';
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

const dressReviews = (): Record<string, RecastReviewRecord> => ({
  primary: { ...completedReview('primary'), report: report(9) },
  secondary: {
    ...completedReview('secondary', 5),
    report: dressFailureReport(),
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
      {
        key: 'male',
        entityId: 'male-actor',
        name: 'Male lead',
        kind: 'character',
        description: 'A 30-year-old adult male lead',
        locale: 'zh-CN',
        appearances: [
          { key: 'look', description: 'Dark suit', prompt: 'adult male lead' },
          { key: 'coat', description: 'Grey coat', prompt: 'adult male coat' },
        ],
      },
      {
        key: 'world',
        entityId: 'world-actor',
        name: 'Office',
        kind: 'world',
        description: 'A neutral office',
        locale: 'zh-CN',
        appearances: [
          { key: 'look', description: 'Office', prompt: 'neutral office' },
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
        cast: [
          { entity: 'lead', appearance: 'look' },
          { entity: 'male', appearance: 'look' },
        ],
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
  await testDb.insert(s.directorShot).values({
    id: 'shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
    currentSpecRevisionId: null,
    activeVersionId: null,
  });
  for (const [id, name, kind] of [
    ['actor', 'Lead', 'character'],
    ['male-actor', 'Male lead', 'character'],
    ['world-actor', 'Office', 'world'],
  ] as const)
    await testDb.insert(s.creativeEntity).values({
      id,
      userId,
      kind,
      name,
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

async function exhaustedDressRecast(
  order: 'lead-first' | 'male-first' = 'lead-first'
) {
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
  const progress = structuredClone(saved.progress) as {
    recast: RecastProgress;
    recastHistory?: RecastProgress[];
    assets?: Record<string, { jobId: string; url?: string }>;
    entities?: Record<string, { entityId: string; versionId: string }>;
  };
  const recast = progress.recast;
  recast.revision = 2;
  const lead = recast.characters.lead;
  const failedReason =
    'Costume “dress” for Lead still failed the visual checks after 2 repairs. No further paid image was submitted.';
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
  const archived = (index: number): any => ({
    index,
    jobId: `dress-history-${index}-job`,
    url: `https://media.test/dress-history-${index}.png`,
    reviews: dressReviews(),
    archivedAt: 10 + index,
  });
  lead.appearances = {
    dress: {
      key: 'dress',
      jobId: 'dress-current-job',
      url: 'https://media.test/dress-current.png',
      reviews: dressReviews(),
      imageReworks: 2,
      candidateIndex: 2,
      qualityFailure: true,
      failedReason,
      history: [archived(0), archived(1)],
    },
  };
  lead.failedReason = failedReason;
  // A second character is already cast/selected but its coat is not approved.
  // Starting the lead's dress version must not advance this character.
  const male: RecastCharacterState = {
    appearanceKey: 'look',
    referenceUrls: ['https://media.test/face.png'],
    styleBrief: 'Male lead direction',
    candidateCount: 1,
    candidates: [
      {
        index: 0,
        jobId: 'male-selected-job',
        url: 'https://media.test/male.png',
      },
    ],
    reviews: {
      '0:primary': completedReview('primary'),
      '0:secondary': completedReview('secondary'),
    },
    appearances: {
      coat: {
        key: 'coat',
        jobId: 'male-coat-job',
        url: 'https://media.test/male-coat.png',
        reviews: {},
      },
    },
  };
  recast.characters.male = male;
  if (order === 'male-first') {
    const selectedLead = recast.characters.lead;
    recast.characters = { male, lead: selectedLead };
  }
  progress.assets = {
    'lead:look': {
      jobId: 'selected-candidate-job',
      url: 'https://media.test/selected-face.png',
    },
    'lead:dress': {
      jobId: 'dress-current-job',
      url: 'https://media.test/dress-current.png',
    },
    'male:look': {
      jobId: 'male-selected-job',
      url: 'https://media.test/male.png',
    },
    'male:coat': {
      jobId: 'male-coat-job',
      url: 'https://media.test/male-coat.png',
    },
  };
  progress.entities = {
    male: { entityId: 'male-actor', versionId: 'male-version' },
    world: { entityId: 'world-actor', versionId: 'world-version' },
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: failedReason, progress })
    .where(eq(s.directorEpisodePreparation.id, saved.id));
  // Setup dispatched the recast preparation; tests measure only the explicit
  // version actions from here.
  dispatch.mockClear();
  submit.mockClear();
  return { prep, saved, progress, lead, costume: lead.appearances!.dress };
}

async function progressOf(id: string) {
  const [row] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, id));
  return row;
}

const identity = {
  candidateIndex: 1,
  jobId: 'selected-candidate-job',
  url: 'https://media.test/selected-face.png',
};

function saveBody(
  saved: { inputHash: string },
  overrides: Record<string, unknown> = {}
) {
  return {
    requestId: 'save-version-2',
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    expectedVersion: 1,
    entityKey: 'lead',
    appearanceKey: 'dress',
    brief: NEW_BRIEF,
    identity,
    ...overrides,
  };
}

function startBody(
  saved: { inputHash: string },
  overrides: Record<string, unknown> = {}
) {
  return {
    requestId: 'start-version-2',
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
    version: 2,
    draftRequestId: 'save-version-2',
    identity,
    ...overrides,
  };
}

it('saves a paused costume version without generating, dispatching or changing the exhausted history', async () => {
  const { prep, saved, progress, lead, costume } = await exhaustedDressRecast();
  const before = await progressOf(prep.id);
  const manifestBefore = structuredClone(before.manifest);
  const oldCostume = structuredClone(costume);
  const selectedBefore = structuredClone(lead.candidates);
  const worldBefore = structuredClone(progress.entities!.world);
  const maleBefore = structuredClone(progress.recast.characters.male);

  const result = await saveEpisodeCostumeVersion(
    userId,
    'story',
    saveBody(saved)
  );

  expect(result.row.state).toBe('failed');
  expect(result.costumeVersion).toMatchObject({
    status: 'draft_saved',
    entityKey: 'lead',
    appearanceKey: 'dress',
    version: 2,
    previousVersion: 1,
    allowance: 2,
    used: 0,
    brief: NEW_BRIEF,
  });
  expect(dispatch).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();

  const after = await progressOf(prep.id);
  expect(after.manifest).toEqual(manifestBefore);
  expect(after.budgetStartedAt).toEqual(before.budgetStartedAt);
  const afterLead = (after.progress as { recast: RecastProgress }).recast
    .characters.lead;
  expect(afterLead.candidates).toEqual(selectedBefore);
  expect(afterLead.reviews).toEqual(lead.reviews);
  expect(afterLead.selection).toEqual(lead.selection);
  expect(afterLead.appearances!.dress.imageReworks).toBe(2);
  expect(afterLead.appearances!.dress.history).toEqual(oldCostume.history);
  expect(afterLead.appearances!.dress.reviews).toEqual(oldCostume.reviews);
  expect(afterLead.appearances!.dress.failedReason).toBe(
    oldCostume.failedReason
  );
  expect(afterLead.appearances!.dress.draft).toMatchObject({
    version: 2,
    requestId: 'save-version-2',
    brief: NEW_BRIEF,
    allowance: 2,
    identity,
  });
  expect((after.progress as any).entities.world).toEqual(worldBefore);
  expect((after.progress as any).recast.characters.male).toEqual(maleBefore);
  expect((after.progress as any).assets['lead:dress']).toEqual(
    progress.assets!['lead:dress']
  );

  // A reload/replay returns the same draft, not a second version.
  const replay = await saveEpisodeCostumeVersion(
    userId,
    'story',
    saveBody(saved)
  );
  expect(replay.costumeVersion.status).toBe('draft_replayed');
  const afterReplay = await progressOf(prep.id);
  expect(
    (afterReplay.progress as any).recast.characters.lead.appearances.dress.draft
      .version
  ).toBe(2);

  await expect(
    saveEpisodeCostumeVersion(
      userId,
      'story',
      saveBody(saved, { brief: `${NEW_BRIEF} Extra belt.` })
    )
  ).rejects.toThrow('different content');
  await expect(
    saveEpisodeCostumeVersion(
      userId,
      'story',
      saveBody(saved, { requestId: 'save-version-other' })
    )
  ).rejects.toThrow('already saved but not started');
  expect(dispatch).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
}, 30_000);

it.each(['lead-first', 'male-first'] as const)(
  'whole-tick draft fence blocks pending characters before any paid work (%s)',
  async (order) => {
    const { prep, saved, progress, lead } = await exhaustedDressRecast(order);
    const faceBefore = structuredClone({
      candidates: lead.candidates,
      reviews: lead.reviews,
      selection: lead.selection,
    });
    const historyBefore = structuredClone(lead.appearances!.dress.history);
    const maleBefore = structuredClone(progress.recast.characters.male);
    await saveEpisodeCostumeVersion(userId, 'story', saveBody(saved));
    const withDraft = await progressOf(prep.id);
    const draftBefore = structuredClone(
      (withDraft.progress as any).recast.characters.lead.appearances.dress.draft
    );

    // Ordinary repair path: the exhausted look still refuses, without a
    // dispatch or paid work, even though another look has a saved draft.
    dispatch.mockClear();
    await expect(
      authorizeEpisodeCostumeRework(userId, 'story', {
        expectedHash: saved.inputHash,
        expectedRevision: 2,
        entityKey: 'lead',
        appearanceKey: 'dress',
      })
    ).rejects.toThrow('already reached its saved repair limit');
    expect(dispatch).not.toHaveBeenCalled();

    // Ordinary resume/cron wake: the whole tick stops before any character,
    // including an unselected/pending male that precedes the selected female.
    await testDb
      .update(s.directorEpisodePreparation)
      .set({ state: 'preparing', error: null })
      .where(eq(s.directorEpisodePreparation.id, prep.id));
    prepare.mockClear();
    send.mockClear();
    submit.mockClear();
    expect(await advanceEpisodePreparation(prep.id)).toBe('done');
    const after = await progressOf(prep.id);
    expect(after.state).toBe('failed');
    expect(after.error).toContain('saved but not started');
    expect(submit).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    const afterLead = (after.progress as any).recast.characters.lead;
    const afterDress = afterLead.appearances.dress;
    expect(afterDress.draft).toEqual(draftBefore);
    expect(afterDress.history).toEqual(historyBefore);
    expect({
      candidates: afterLead.candidates,
      reviews: afterLead.reviews,
      selection: afterLead.selection,
    }).toEqual(faceBefore);
    expect((after.progress as any).recast.characters.male).toEqual(maleBefore);
  },
  30_000
);

it('rejects save/start for unresolved old reviews and overspend', async () => {
  const { prep, saved } = await exhaustedDressRecast();

  // Set an unresolved archived review.
  const unresolved = structuredClone((await progressOf(prep.id)).progress) as {
    recast: RecastProgress;
  };
  unresolved.recast.characters.lead.appearances!.dress.history![0].reviews.primary =
    {
      ...completedReview('primary'),
      status: 'reserved',
      costUsd: undefined,
      reservedUsd: 0.2,
    } as RecastReviewRecord;
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: unresolved })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await expect(
    saveEpisodeCostumeVersion(userId, 'story', saveBody(saved))
  ).rejects.toThrow('may still be in flight');
  expect(submit).not.toHaveBeenCalled();

  // Restore a settled history and create the draft, then overspend it. The
  // start must reject before mutating, dispatching or spending.
  const clean = structuredClone((await progressOf(prep.id)).progress) as {
    recast: RecastProgress;
  };
  clean.recast.characters.lead.appearances!.dress.history![0].reviews.primary =
    completedReview('primary');
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: clean })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await saveEpisodeCostumeVersion(userId, 'story', saveBody(saved));
  const withDraft = await progressOf(prep.id);
  const overspent = structuredClone(withDraft.progress) as any;
  overspent.recast.characters.lead.appearances.dress.history[0].reviews.primary =
    {
      ...completedReview('primary', 9, 0.5, 0.2),
    };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: overspent })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await expect(
    startEpisodeCostumeVersion(userId, 'story', startBody(saved))
  ).rejects.toThrow('cost exceeded');
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(
    (after.progress as any).recast.characters.lead.appearances.dress.draft
      .version
  ).toBe(2);
  expect(submit).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
}, 30_000);

it('starts only the target costume, keeps all prior-version records and stops before other characters or production', async () => {
  const { prep, saved, progress } = await exhaustedDressRecast();
  const beforeRow = await progressOf(prep.id);
  const manifestBefore = structuredClone(beforeRow.manifest);
  const budgetBefore = beforeRow.budgetStartedAt;
  const maleBefore = structuredClone(progress.recast.characters.male);
  const worldBefore = structuredClone(progress.entities!.world);
  const oldDress = structuredClone(
    progress.recast.characters.lead.appearances!.dress
  );
  await saveEpisodeCostumeVersion(userId, 'story', saveBody(saved));
  prepare.mockClear();
  const started = await startEpisodeCostumeVersion(
    userId,
    'story',
    startBody(saved)
  );
  expect(started.row.state).toBe('preparing');
  expect(started.costumeVersion).toMatchObject({
    status: 'started',
    version: 2,
    previousVersion: 1,
    allowance: 2,
    used: 0,
  });
  expect(dispatch).toHaveBeenCalledWith(saved.id);
  expect(submit).not.toHaveBeenCalled();
  // The start preflight quotes both mandatory reviews before mutation.
  expect(prepare).toHaveBeenCalledTimes(2);

  let after = await progressOf(prep.id);
  let lead = (after.progress as { recast: RecastProgress }).recast.characters
    .lead;
  let dress = lead.appearances!.dress;
  expect(dress.version).toBe(2);
  expect(dress.startRequestId).toBe('start-version-2');
  expect(dress.startDraftRequestId).toBe('save-version-2');
  expect(dress.imageReworks).toBe(0);
  expect(dress.history).toBeUndefined();
  expect(dress.versionHistory).toHaveLength(1);
  expect(dress.versionHistory![0]).toMatchObject({
    version: 1,
    status: 'failed',
    allowance: 2,
  });
  expect(dress.versionHistory![0].brief).toBeUndefined();
  expect(dress.versionHistory![0].state.imageReworks).toBe(2);
  expect(dress.versionHistory![0].state.history).toHaveLength(2);
  expect(dress.versionHistory![0].state.url).toBe(oldDress.url);
  expect(dress.versionHistory![0].state.reviews).toEqual(oldDress.reviews);
  expect((after.progress as any).entities.world).toEqual(worldBefore);
  expect((after.progress as any).entities.lead).toBeUndefined();
  expect((after.progress as any).recast.characters.male).toEqual(maleBefore);
  expect(after.budgetStartedAt).toEqual(budgetBefore);
  expect(after.manifest).toEqual(manifestBefore);
  expect(submit).not.toHaveBeenCalled();

  // Replaying the exact start is read-only and does not add a second version.
  const replay = await startEpisodeCostumeVersion(
    userId,
    'story',
    startBody(saved)
  );
  expect(replay.costumeVersion.status).toBe('start_replayed');
  const saveReplay = await saveEpisodeCostumeVersion(
    userId,
    'story',
    saveBody(saved)
  );
  expect(saveReplay.costumeVersion.status).toBe('start_replayed');
  expect(saveReplay.costumeVersion.version).toBe(2);
  after = await progressOf(prep.id);
  lead = (after.progress as { recast: RecastProgress }).recast.characters.lead;
  expect(lead.appearances!.dress.versionHistory).toHaveLength(1);
  expect(submit).not.toHaveBeenCalled();
  await expect(
    startEpisodeCostumeVersion(
      userId,
      'story',
      startBody(saved, { requestId: 'start-version-other' })
    )
  ).rejects.toThrow('already started with a different request');
  await expect(
    startEpisodeCostumeVersion(
      userId,
      'story',
      startBody(saved, {
        requestId: 'start-version-2',
        draftRequestId: 'other-draft',
      })
    )
  ).rejects.toThrow('different request or draft');
  expect(submit).not.toHaveBeenCalled();

  // Run the real preparation tick with mocked provider calls.
  submit.mockImplementation(async (params: any) => {
    const seed = String(params?.idempotencySeed ?? '');
    expect(seed).toContain(':version:2');
    const jobId = 'dress-version-2-job';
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
      r2Key: 'dress-version-2.png',
      contentType: 'image/png',
      state: 'STORED',
    });
    return { ok: true, jobId };
  });
  prepare.mockClear();
  send.mockClear();
  let outcome = 'retry';
  for (let tick = 0; tick < 8 && outcome === 'retry'; tick++)
    outcome = await advanceEpisodePreparation(prep.id);
  expect(outcome).toBe('done');

  // Exactly one target image and exactly two reviews of that new image.
  expect(submit).toHaveBeenCalledTimes(1);
  const submitCall = submit.mock.calls[0][0] as any;
  expect(submitCall.referenceImageUrls).toEqual([
    'https://media.test/selected-face.png',
  ]);
  expect(submitCall.input.prompt).toContain('Opaque cream knee-length dress');
  expect(submitCall.input.prompt).not.toContain(
    'The exact blue dress from the script'
  );
  expect(send).toHaveBeenCalledTimes(2);
  expect(
    send.mock.calls.map(([request]) => (request as any).candidateUrl)
  ).toEqual([
    'https://media.test/dress-version-2.png',
    'https://media.test/dress-version-2.png',
  ]);
  expect(
    prepare.mock.calls.map(([request]) => (request as any).candidateUrl)
  ).toEqual([
    'https://media.test/selected-face.png',
    'https://media.test/selected-face.png',
    'https://media.test/dress-version-2.png',
    'https://media.test/dress-version-2.png',
  ]);
  expect(start).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledTimes(1);

  after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(after.error).toContain('approved by both independent reviews');
  expect(after.error).toContain('resume the saved preparation explicitly');
  lead = (after.progress as { recast: RecastProgress }).recast.characters.lead;
  dress = lead.appearances!.dress;
  expect(lead.selection?.candidateIndex).toBe(1);
  expect(lead.candidates[0].jobId).toBe('selected-candidate-job');
  expect(dress.approved).toBe(true);
  expect(dress.version).toBe(2);
  expect(dress.versionHistory).toHaveLength(1);
  expect(dress.versionHistory![0].state.imageReworks).toBe(2);
  expect(dress.versionHistory![0].state.history).toHaveLength(2);
  expect(dress.versionHistory![0].state.reviews.secondary.costUsd).toBe(0.05);
  expect((after.progress as any).recast.characters.male).toEqual(maleBefore);
  expect((after.progress as any).entities.world).toEqual(worldBefore);
  expect((after.progress as any).entities.lead).toBeUndefined();

  // The old failed image was never passed to a new review.
  expect(
    send.mock.calls.some(([request]) =>
      String((request as any).candidateUrl).includes('dress-current')
    )
  ).toBe(false);

  // Duplicated history is counted once, including unresolved reservations.
  const spend = recastReviewSpendUsd({
    lead,
    male: (after.progress as any).recast.characters.male,
  });
  // 2 lead casting reviews + 2 current fail reviews + 2 history fail reviews
  // (version 1) + 2 new-version reviews + 2 male casting reviews, at $0.05.
  expect(spend).toBeCloseTo(0.6, 6);
}, 40_000);

it('blocks stale hash/revision/identity, wrong owner and budget crossings before mutation', async () => {
  const { prep, saved } = await exhaustedDressRecast();
  await expect(
    saveEpisodeCostumeVersion(
      userId,
      'story',
      saveBody(saved, { expectedHash: 'f'.repeat(64) })
    )
  ).rejects.toThrow('Reload the saved episode');
  await expect(
    saveEpisodeCostumeVersion(
      userId,
      'story',
      saveBody(saved, { expectedRevision: 1 })
    )
  ).rejects.toThrow('older cast revision');
  await expect(
    saveEpisodeCostumeVersion(
      userId,
      'story',
      saveBody(saved, {
        identity: { ...identity, jobId: 'some-other-job' },
      })
    )
  ).rejects.toThrow('selected face changed');
  await expect(
    saveEpisodeCostumeVersion(
      userId,
      'story',
      saveBody(saved, { appearanceKey: 'look' })
    )
  ).rejects.toThrow('failed secondary look');
  const originalProgress = (await progressOf(prep.id)).progress;
  const rejectedFace = structuredClone(originalProgress) as any;
  rejectedFace.recast.characters.lead.reviews['1:secondary'] = {
    ...completedReview('secondary'),
    report: dressFailureReport(),
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: rejectedFace })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await expect(
    saveEpisodeCostumeVersion(userId, 'story', saveBody(saved))
  ).rejects.toThrow('two passing independent reviews');
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: originalProgress })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  const other = await seedUser(testDb);
  await expect(
    saveEpisodeCostumeVersion(other, 'story', saveBody(saved))
  ).rejects.toThrow('Episode not found');
  await expect(
    startEpisodeCostumeVersion(other, 'story', startBody(saved))
  ).rejects.toThrow('Episode not found');

  // A draft is saved without spend, then an old-review actual cost brings the
  // inherited US$10 review budget to the edge. Start must reject pre-mutation.
  await saveEpisodeCostumeVersion(userId, 'story', saveBody(saved));
  await expect(
    startEpisodeCostumeVersion(
      userId,
      'story',
      startBody(saved, { expectedHash: 'f'.repeat(64) })
    )
  ).rejects.toThrow('Reload the saved episode');
  await expect(
    startEpisodeCostumeVersion(
      userId,
      'story',
      startBody(saved, { expectedRevision: 1 })
    )
  ).rejects.toThrow('older cast revision');
  await expect(
    startEpisodeCostumeVersion(
      userId,
      'story',
      startBody(saved, {
        identity: { ...identity, candidateIndex: 0 },
      })
    )
  ).rejects.toThrow('selected face changed');
  const near = structuredClone((await progressOf(prep.id)).progress) as {
    recast: RecastProgress;
  };
  near.recast.characters.lead.appearances!.dress.history![0].reviews.primary =
    completedReview('primary', 9, 9.4, 10);
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ progress: near })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  prepare.mockClear();
  await expect(
    startEpisodeCostumeVersion(userId, 'story', startBody(saved))
  ).rejects.toThrow('cannot cover the two required reviews');
  const after = await progressOf(prep.id);
  expect(after.state).toBe('failed');
  expect(
    (after.progress as any).recast.characters.lead.appearances.dress.draft
      .requestId
  ).toBe('save-version-2');
  expect(submit).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();

  // Any active production for the story fences the version start.
  await testDb.insert(s.directorProductionRun).values({
    id: 'active-run',
    userId,
    storyId: 'story',
    billingOwnerType: 'user',
    billingOwnerId: userId,
    requestKey: `episode:${prep.id}:r2`,
    requestHash: 'active-hash',
    status: 'paused',
    budgetLimit: 44000,
    settings: {},
  });
  await expect(
    startEpisodeCostumeVersion(userId, 'story', startBody(saved))
  ).rejects.toThrow('already started production');
  expect(submit).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
}, 30_000);

it('keeps discarded drafts dead: replay is rejected and version numbers stay monotonic', async () => {
  const { saved } = await exhaustedDressRecast();
  await saveEpisodeCostumeVersion(userId, 'story', saveBody(saved));
  const discarded = await discardEpisodeCostumeVersion(userId, 'story', {
    expectedHash: saved.inputHash,
    expectedRevision: 2,
    entityKey: 'lead',
    appearanceKey: 'dress',
    version: 2,
    draftRequestId: 'save-version-2',
  });
  expect(discarded.costumeVersion.status).toBe('discarded');
  expect(dispatch).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();

  await expect(
    saveEpisodeCostumeVersion(userId, 'story', saveBody(saved))
  ).rejects.toThrow('already discarded');
  const replays = await progressOf(discarded.row.id);
  const dress = (replays.progress as any).recast.characters.lead.appearances
    .dress;
  expect(dress.draft).toBeUndefined();
  expect(dress.discardedVersions).toHaveLength(1);

  const second = await saveEpisodeCostumeVersion(
    userId,
    'story',
    saveBody(saved, {
      requestId: 'save-version-3',
      brief: `${NEW_BRIEF} Add a thin belt.`,
    })
  );
  expect(second.costumeVersion.version).toBe(3);
  await expect(
    startEpisodeCostumeVersion(
      userId,
      'story',
      startBody(saved, {
        version: 2,
        draftRequestId: 'save-version-2',
      })
    )
  ).rejects.toThrow('draft is no longer current');
  expect(submit).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
}, 30_000);

it('reconciles delayed old-callback evidence in history without touching the active version', async () => {
  const { prep, saved } = await exhaustedDressRecast();
  await saveEpisodeCostumeVersion(userId, 'story', saveBody(saved));
  await startEpisodeCostumeVersion(userId, 'story', startBody(saved));
  const before = await progressOf(prep.id);
  const oldSnapshot = structuredClone(
    (before.progress as any).recast.characters.lead.appearances.dress
      .versionHistory[0]
  );
  const activeBefore = structuredClone(
    (before.progress as any).recast.characters.lead.appearances.dress
  );
  // Delayed evidence appends to the archived snapshot only.
  const progress = structuredClone(before.progress) as any;
  progress.recast.characters.lead.appearances.dress.versionHistory[0].state.reviews.primary =
    {
      ...completedReview('primary'),
      status: 'reserved',
      costUsd: undefined,
      terminalReason: undefined,
    };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      progress,
      state: 'failed',
      error: activeBefore.approved ? 'paused' : 'paused',
    })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  const reconciled = await reconcileEpisodeReviews(
    userId,
    'story',
    saved.inputHash
  );
  expect(reconciled.reconciled).toBe(1);
  const after = await progressOf(prep.id);
  const dress = (after.progress as any).recast.characters.lead.appearances
    .dress;
  expect(dress.version).toBe(2);
  expect(dress.brief).toBe(NEW_BRIEF);
  expect(dress.startRequestId).toBe('start-version-2');
  expect(dress.versionHistory[0].state.reviews.primary.terminal).toBe(true);
  expect(dress.versionHistory[0].state.imageReworks).toBe(2);
  expect(dress.reviews).toEqual(activeBefore.reviews);
  expect(dress.url).toBe(activeBefore.url);
  expect(oldSnapshot.state.reviews.secondary.costUsd).toBe(0.05);
  expect(submit).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
}, 30_000);
