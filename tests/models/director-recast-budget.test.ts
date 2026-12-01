import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import * as s from '@/config/db/schema.postgres';
import type { CreationFormDef } from '@/config/tools/types';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import type { SubmitJobParams } from '@/shared/lib/platform-client';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb, userId: string;
const { dispatch, submitJob } = vi.hoisted(() => ({
  dispatch: vi.fn(async () => true),
  submitJob: vi.fn(async (_params: SubmitJobParams) => ({
    status: 500,
    body: { error: 'should not be called' },
  })),
}));
const form: CreationFormDef = {
  formId: 'create-image:gemini-3-pro-image',
  tool: 'create-image',
  model: 'gemini-3-pro-image',
  referenceImages: { field: 'imageUrls', max: 2 },
  inputSchema: z.looseObject({
    prompt: z.string().min(1),
    imageUrls: z.array(z.string()).max(2).optional(),
  }),
  resolve: (input) => ({
    input,
    capability: 'image.t2i',
    canonicalModelId: 'gemini-3-pro-image',
  }),
  estimateCredits: () => 500,
};
vi.mock('@/config/tools', () => ({
  resolveCreationForm: async () => form,
  creationFormId: (tool: string, model: string) => `${tool}:${model}`,
}));
vi.mock('@/shared/lib/platform-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  submitJob,
  dispatchEpisodePreparation: dispatch,
}));
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const { prepareDirectorEpisode } = await import(
  '@/shared/models/director-episode-preparation'
);
const { getDirectorProductionSettingsForStory } = await import(
  '@/shared/models/director-agent'
);
const { submitDirectorGeneration } = await import(
  '@/shared/models/director-media-tools'
);
const { remainingDirectorProductionCredits } = await import(
  '@/shared/models/director-production-budget'
);

const plan = () =>
  EpisodePreparationInput.parse({
    schemaVersion: 1,
    requestKey: 'episode-1',
    entities: [],
    scenes: [{ key: 'scene', sceneId: 'scene', description: 'scene' }],
    shots: [
      {
        key: 'one',
        shotId: 'shot',
        scene: 'scene',
        title: 'Shot',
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
      resolution: '720p',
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
  submitJob.mockClear();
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
  });
});

async function spendAlmostAll(preparationId: string) {
  await testDb.insert(s.credit).values({
    id: 'account-funds',
    transactionNo: 'account-funds',
    userId,
    ownerType: 'user',
    ownerId: userId,
    transactionType: 'grant',
    status: 'active',
    credits: 44000,
    remainingCredits: 44000,
  });
  const job = jobValues(userId, {
    id: 'spend-job',
    state: 'RUNNING',
    creditsCharged: 43900,
    input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
  });
  await testDb.insert(s.job).values(job);
  await testDb.insert(s.creditReservation).values({
    id: 'spend-reservation',
    ownerType: 'user',
    ownerId: userId,
    jobId: 'spend-job',
    credits: 43900,
    state: 'HELD',
  });
  return preparationId;
}

it('keeps the original cap and epoch after preparing the episode', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  const policy = await getDirectorProductionSettingsForStory(userId, 'story');
  expect(policy).toMatchObject({
    creditLimit: 44000,
    budgetStartedAt: prep.budgetStartedAt.toISOString(),
    videoModelSlug: 'minimax-h3-max',
  });
});

it('blocks a recast image whose quote exceeds the remaining episode allowance', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await spendAlmostAll(prep.id);
  const remaining = await remainingDirectorProductionCredits(
    userId,
    'story',
    await getDirectorProductionSettingsForStory(userId, 'story')
  );
  expect(remaining).toBe(100);

  const outcome = await submitDirectorGeneration({
    userId,
    storyId: 'story',
    tool: 'create-image',
    modelSlug: 'gemini-3-pro-image',
    preparationId: prep.id,
    reserveCredits: 0,
    idempotencySeed: 'recast-candidate-over-cap',
    input: { prompt: 'a recast candidate' },
  });
  expect(outcome).toMatchObject({ ok: false, error: 'budget_limit' });
  expect(submitJob).not.toHaveBeenCalled();
});

it('does not let a credit top-up bypass the historical explicit cap', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await spendAlmostAll(prep.id);
  await testDb.insert(s.credit).values({
    id: 'topup',
    transactionNo: 'topup',
    userId,
    ownerType: 'user',
    ownerId: userId,
    transactionType: 'grant',
    status: 'active',
    credits: 100000,
    remainingCredits: 100000,
  });
  const policy = await getDirectorProductionSettingsForStory(userId, 'story');
  expect(policy?.creditLimit).toBe(44000);

  const outcome = await submitDirectorGeneration({
    userId,
    storyId: 'story',
    tool: 'create-image',
    modelSlug: 'gemini-3-pro-image',
    preparationId: prep.id,
    reserveCredits: 0,
    idempotencySeed: 'recast-candidate-after-topup',
    input: { prompt: 'another candidate' },
  });
  expect(outcome).toMatchObject({ ok: false, error: 'budget_limit' });
  expect(submitJob).not.toHaveBeenCalled();
});
