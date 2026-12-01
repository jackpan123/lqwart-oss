import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import type { RecastProgress } from '@/shared/contracts/director-reference-recast';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb, userId: string;
const { dispatch } = vi.hoisted(() => ({ dispatch: vi.fn(async () => true) }));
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
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/lib/platform-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchEpisodePreparation: dispatch,
}));
const { prepareDirectorEpisode } = await import(
  '@/shared/models/director-episode-preparation'
);
const { requestEpisodeReferenceRecast, reconcileEpisodeReviews } = await import(
  '@/shared/models/director-reference-recast'
);

const refUrl = 'https://media.test/face.png';
const plan = (entityId = 'actor') =>
  EpisodePreparationInput.parse({
    schemaVersion: 1,
    requestKey: 'episode-1',
    entities: [
      {
        key: 'lead',
        entityId,
        name: 'Lead',
        kind: 'character',
        description: 'A 28-year-old adult lead',
        locale: 'zh-CN',
        appearances: [
          { key: 'look', description: 'Formal coat', prompt: 'adult lead' },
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

const request = (expectedHash: string, requestId = 'recast-request-1') => ({
  schemaVersion: 1 as const,
  requestId,
  expectedHash,
  characters: [
    {
      entityKey: 'lead',
      referenceUrls: [refUrl],
      styleBrief: 'Cinematic adult lead matching the owner reference',
      candidateCount: 3,
    },
  ],
});

async function pause(prep: { id: string }) {
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'Preview rejected by the owner' })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
}

beforeEach(async () => {
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  dispatch.mockClear();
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
    currentSpecRevisionId: 'old-spec',
    activeVersionId: 'old-video',
  });
  await testDb.insert(s.assetUpload).values({
    id: 'upload-face',
    userId,
    r2Key: 'face.png',
    url: refUrl,
    contentType: 'image/png',
  });
});
const run = async (
  overrides: Partial<typeof s.directorProductionRun.$inferInsert> = {}
) =>
  testDb
    .insert(s.directorProductionRun)
    .values({
      id: 'old-run',
      userId,
      storyId: 'story',
      billingOwnerType: 'user',
      billingOwnerId: userId,
      requestKey: 'episode:prep',
      requestHash: 'hash',
      settings: {},
      budgetLimit: 44000,
      status: 'paused',
      ...overrides,
    })
    .returning();

it('rejects a reference image owned by another account before any work', async () => {
  const other = await seedUser(testDb, 'other-user');
  await testDb.insert(s.assetUpload).values({
    id: 'upload-foreign',
    userId: other,
    r2Key: 'foreign.png',
    url: 'https://media.test/foreign.png',
    contentType: 'image/png',
  });
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  dispatch.mockClear();
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'recast-request-foreign'),
      characters: [
        {
          entityKey: 'lead',
          referenceUrls: ['https://media.test/foreign.png'],
          styleBrief: 'foreign reference',
          candidateCount: 3,
        },
      ],
    })
  ).rejects.toThrow('another account');
  expect(dispatch).not.toHaveBeenCalled();
});

it('accepts an owned upload URL when the stored r2 key omits its /uploads prefix', async () => {
  // Same origin as the generated-media base, but the recorded r2_key has no
  // `uploads/` prefix — the exact URL the uploader returned is the ownership
  // record, not a key derived from the path.
  const url = 'https://media.test/uploads/420b55ccbb6f59720e2403ec74deefc7.jpg';
  await testDb.insert(s.assetUpload).values({
    id: 'upload-prefixed',
    userId,
    r2Key: '420b55ccbb6f59720e2403ec74deefc7.jpg',
    url,
    contentType: 'image/jpeg',
  });
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    ...request(prep.inputHash, 'recast-request-prefixed'),
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: [url],
        styleBrief: 'Cinematic adult lead matching the owner upload',
        candidateCount: 3,
      },
    ],
  });
  const progress = saved.progress as { recast: RecastProgress };
  expect(progress.recast.characters.lead.referenceUrls).toEqual([url]);
});

it('rejects the same /uploads URL when it belongs to another account', async () => {
  const url = 'https://media.test/uploads/420b55ccbb6f59720e2403ec74deefc7.jpg';
  const other = await seedUser(testDb, 'other-upload-owner');
  await testDb.insert(s.assetUpload).values({
    id: 'upload-prefixed-foreign',
    userId: other,
    r2Key: '420b55ccbb6f59720e2403ec74deefc7.jpg',
    url,
    contentType: 'image/jpeg',
  });
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  dispatch.mockClear();
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'recast-request-prefixed-foreign'),
      characters: [
        {
          entityKey: 'lead',
          referenceUrls: [url],
          styleBrief: 'foreign upload',
          candidateCount: 3,
        },
      ],
    })
  ).rejects.toThrow('another account');
  expect(dispatch).not.toHaveBeenCalled();
});

it('rejects an unrecorded /uploads URL even when the origin is trusted', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'recast-request-unrecorded'),
      characters: [
        {
          entityKey: 'lead',
          referenceUrls: [
            'https://media.test/uploads/00000000000000000000000000000000.jpg',
          ],
          styleBrief: 'unrecorded upload',
          candidateCount: 3,
        },
      ],
    })
  ).rejects.toThrow('another account');
});

it('still accepts an owned generated media asset', async () => {
  const url = 'https://media.test/generated/lead-face.png';
  await testDb.insert(s.mediaAsset).values({
    id: 'asset-generated-face',
    ownerType: 'user',
    ownerId: userId,
    r2Key: 'generated/lead-face.png',
    contentType: 'image/png',
    state: 'STORED',
  });
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    ...request(prep.inputHash, 'recast-request-generated'),
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: [url],
        styleBrief: 'Generated look owned by this account',
        candidateCount: 3,
      },
    ],
  });
  const progress = saved.progress as { recast: RecastProgress };
  expect(progress.recast.characters.lead.referenceUrls).toEqual([url]);
});

it('rejects recasting while a paid media job or review outcome is still in flight', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({ requestKey: `episode:${prep.id}` });
  await testDb.insert(s.job).values(
    jobValues(userId, {
      input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      state: 'RUNNING',
    })
  );
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', request(prep.inputHash))
  ).rejects.toThrow('Wait for the current media job');
});

it('rejects recasting when a previous review has an unknown paid outcome', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'step:primary': {
          status: 'unknown',
          reservedUsd: 0.2,
          startedAt: Date.now(),
        },
      },
    },
  });
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', request(prep.inputHash))
  ).rejects.toThrow('may still be in flight');
});

it('cancels the paused run, keeps funding and clears the old cast in one revision', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  const [old] = await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'step:primary': {
          status: 'complete',
          reservedUsd: 0.2,
          receipt: { costUsd: 1.5 },
          startedAt: Date.now(),
        },
      },
    },
  });
  await testDb
    .update(s.directorEpisodePreparation)
    .set({
      state: 'failed',
      error: 'Preview rejected by the owner',
      runId: old.id,
      progress: {
        shotIds: { one: 'shot' },
        assets: {
          'lead:look': { jobId: 'old-job', url: 'https://media.test/old.png' },
          'world:room': {
            jobId: 'world-job',
            url: 'https://media.test/room.png',
          },
        },
        entities: {
          lead: { entityId: 'actor', versionId: 'old-version' },
          world: { entityId: 'place', versionId: 'place-version' },
        },
      },
    })
    .where(eq(s.directorEpisodePreparation.id, prep.id));

  const saved = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash)
  );
  const progress = saved.progress as {
    recast: RecastProgress;
    entities: Record<string, unknown>;
    assets: Record<string, unknown>;
    manifestHistory?: Array<{ inputHash: string; manifest: unknown }>;
  };
  expect(progress.recast).toMatchObject({
    revision: 1,
    characters: {
      lead: {
        appearanceKey: 'look',
        referenceUrls: [refUrl],
        candidateCount: 3,
        candidates: [],
        reviews: {},
      },
    },
  });
  expect(progress.entities.lead).toBeUndefined();
  expect(progress.entities.world).toEqual({
    entityId: 'place',
    versionId: 'place-version',
  });
  expect(progress.assets['lead:look']).toBeUndefined();
  expect(progress.assets['world:room']).toBeDefined();
  expect(saved).toMatchObject({
    state: 'preparing',
    error: null,
    runId: null,
    budgetStartedAt: prep.budgetStartedAt,
  });
  expect(saved.inputHash).not.toBe(prep.inputHash);
  expect(saved.manifest.production).toMatchObject({
    imageModelSlug: 'seedream-5.0-pro',
    videoModelSlug: 'seedance-2.5',
    resolution: '720p',
    budgetLimit: 44000,
  });
  expect(progress.manifestHistory?.[0]).toMatchObject({
    inputHash: prep.inputHash,
    manifest: prep.manifest,
  });
  const [cancelled] = await testDb
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, old.id));
  expect(cancelled.status).toBe('cancelled');
  expect(cancelled.cancelRequestedAt).not.toBeNull();
  expect(await testDb.select().from(s.job)).toHaveLength(0);
  expect(dispatch).toHaveBeenCalledWith(prep.id);

  // Re-sending the identical cast brief is a retry, not a new revision.
  const retried = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash)
  );
  expect((retried.progress as { recast: RecastProgress }).recast.revision).toBe(
    1
  );
});

it('blocks a replacement revision while a casting media job is in flight', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const first = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  await testDb.insert(s.job).values(
    jobValues(userId, {
      input: JSON.stringify({ toolParams: { directorStoryId: 'story' } }),
      state: 'ACCEPTED',
    })
  );
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'Preview rejected' })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(first.inputHash, 'replay-b')
    )
  ).rejects.toThrow('Wait for the current media job');
  const [after] = await testDb
    .select()
    .from(s.directorEpisodePreparation)
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  expect((after.progress as { recast: RecastProgress }).recast.revision).toBe(
    1
  );
});

it('blocks a replacement revision while a prep review outcome is unknown', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const first = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  const progress = structuredClone(first.progress) as {
    recast: RecastProgress;
  };
  progress.recast.characters.lead.reviews['0:primary'] = {
    phase: 'primary',
    model: 'qwen/qwen3.8-omni-flash',
    status: 'unknown',
    reservedUsd: 0.3,
    startedAt: Date.now(),
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'review unknown', progress })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(first.inputHash, 'replay-b')
    )
  ).rejects.toThrow('may still be in flight');
});

it('rejects a stale client hash even when it starts a new request id', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(prep.inputHash, 'replay-b')
    )
  ).rejects.toThrow('Reload the saved episode');
});

it('keeps a replayed request id idempotent after the canonical hash changed', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const first = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  const replay = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  expect((replay.progress as { recast: RecastProgress }).recast.revision).toBe(
    1
  );
  expect(
    ((replay.progress as { manifestHistory: unknown[] }).manifestHistory ?? [])
      .length
  ).toBe(
    ((first.progress as { manifestHistory: unknown[] }).manifestHistory ?? [])
      .length
  );
});

it('inherits a terminal historical unknown instead of blocking or resending it', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'old-step:primary': {
          status: 'unknown',
          reservedUsd: 0.4,
          startedAt: Date.now() - 60 * 60_000,
          recoveryUnavailableAt: Date.now() - 30 * 60_000,
        },
      },
    },
  });
  const saved = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  const progress = saved.progress as {
    inheritedReviewCalls?: Array<{
      key: string;
      reservedUsd: number;
      status?: string;
    }>;
  };
  expect(progress.inheritedReviewCalls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        key: 'old-step:primary',
        reservedUsd: 0.4,
        status: 'unknown',
      }),
    ])
  );
});

it('allows a recent unknown only when it carries terminal recovery evidence', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'old-step:primary': {
          status: 'unknown',
          reservedUsd: 0.4,
          startedAt: Date.now(),
          recoveryUnavailableAt: Date.now(),
        },
      },
    },
  });
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(prep.inputHash, 'replay-a')
    )
  ).resolves.toMatchObject({ state: 'preparing' });
});

it('still blocks a recent unknown without terminal evidence', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'old-step:primary': {
          status: 'unknown',
          reservedUsd: 0.4,
          startedAt: Date.now(),
        },
      },
    },
  });
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(prep.inputHash, 'replay-a')
    )
  ).rejects.toThrow('may still be in flight');
});

it('blocks a replacement while casting is still preparing even without jobs', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const first = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(first.inputHash, 'replay-b')
    )
  ).rejects.toThrow('still working');
});

it('accepts an explicit compatible lower-tier production choice', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const saved = await requestEpisodeReferenceRecast(userId, 'story', {
    ...request(prep.inputHash, 'replay-a'),
    production: {
      imageModelSlug: 'seedream-4.0',
      videoModelSlug: 'minimax-h3-max',
      resolution: '768p',
    },
  });
  expect(saved.manifest.production).toMatchObject({
    imageModelSlug: 'seedream-4.0',
    videoModelSlug: 'minimax-h3-max',
    resolution: '768p',
  });
});

it('rejects a production choice outside the validated catalogs', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'replay-a'),
      production: {
        imageModelSlug: 'seedream-4.0',
        videoModelSlug: 'minimax-h3-max',
        resolution: '4k',
      },
    })
  ).rejects.toThrow('supports');
});

it('does not treat an old reserved call without terminal evidence as terminal', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'old-step:primary': {
          status: 'reserved',
          reservedUsd: 0.4,
          startedAt: Date.now() - 60 * 60_000,
        },
      },
    },
  });
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(prep.inputHash, 'replay-a')
    )
  ).rejects.toThrow('may still be in flight');
});

it('rejects an image model without an image-conditioned route', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'replay-a'),
      production: {
        imageModelSlug: 'text-only-image',
        videoModelSlug: 'seedance-2.5',
        resolution: '720p',
      },
    })
  ).rejects.toThrow('cannot accept reference images');
});

it('rejects a video model without a live image-conditioned route', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'replay-a'),
      production: {
        imageModelSlug: 'seedream-5.0-pro',
        videoModelSlug: 'byteplus-seedance-t2v-only',
        resolution: '720p',
      },
    })
  ).rejects.toThrow('image-conditioned');
});

it('conflicts when the same request id is replayed with different model choices', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  await expect(
    requestEpisodeReferenceRecast(userId, 'story', {
      ...request(prep.inputHash, 'replay-a'),
      production: {
        imageModelSlug: 'seedream-4.0',
        videoModelSlug: 'minimax-h3-max',
        resolution: '768p',
      },
    })
  ).rejects.toThrow('different content');
});

it('changes the canonical fence across recasts that only change references', async () => {
  const first = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(first);
  const saved = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(first.inputHash, 'replay-a')
  );
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'Preview rejected' })
    .where(eq(s.directorEpisodePreparation.id, first.id));
  await testDb.insert(s.assetUpload).values({
    id: 'upload-other',
    userId,
    r2Key: 'other.png',
    url: 'https://media.test/other.png',
    contentType: 'image/png',
  });
  const second = await requestEpisodeReferenceRecast(userId, 'story', {
    ...request(saved.inputHash, 'replay-b'),
    characters: [
      {
        entityKey: 'lead',
        referenceUrls: ['https://media.test/other.png'],
        styleBrief: 'A different owner direction',
        candidateCount: 3,
      },
    ],
  });
  expect(second.inputHash).not.toBe(saved.inputHash);
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(saved.inputHash, 'replay-c')
    )
  ).rejects.toThrow('Reload the saved episode');
});

it('fences an abandoned prep review through the read-only reconcile action', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  const first = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-a')
  );
  const progress = structuredClone(first.progress) as {
    recast: RecastProgress;
  };
  progress.recast.characters.lead.reviews['0:primary'] = {
    phase: 'primary',
    model: 'qwen/qwen3.8-omni-flash',
    status: 'unknown',
    reservedUsd: 0.3,
    startedAt: Date.now(),
  };
  await testDb
    .update(s.directorEpisodePreparation)
    .set({ state: 'failed', error: 'review unknown', progress })
    .where(eq(s.directorEpisodePreparation.id, prep.id));
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(first.inputHash, 'replay-b')
    )
  ).rejects.toThrow('may still be in flight');

  const reconciled = await reconcileEpisodeReviews(
    userId,
    'story',
    first.inputHash
  );
  expect(reconciled.reconciled).toBeGreaterThanOrEqual(1);
  const saved = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(first.inputHash, 'replay-b')
  );
  const after = saved.progress as {
    recastHistory?: RecastProgress[];
    inheritedReviewCalls?: Array<{ key: string; reservedUsd: number }>;
  };
  expect(
    after.recastHistory?.[0].characters.lead.reviews['0:primary']
  ).toMatchObject({
    status: 'unknown',
    terminal: true,
    reservedUsd: 0.3,
  });
  expect(after.inheritedReviewCalls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: 'lead:0:primary', reservedUsd: 0.3 }),
    ])
  );
  expect(dispatch).not.toHaveBeenCalledWith('no-such-prep');
});

it('reconciles a paused run unknown only after a read-only owner decision', async () => {
  const prep = await prepareDirectorEpisode(userId, 'story', plan());
  await pause(prep);
  await run({
    requestKey: `episode:${prep.id}`,
    settings: {
      reviewCalls: {
        'step:primary': {
          status: 'unknown',
          reservedUsd: 0.5,
          startedAt: Date.now(),
        },
      },
    },
  });
  await expect(
    requestEpisodeReferenceRecast(
      userId,
      'story',
      request(prep.inputHash, 'replay-a')
    )
  ).rejects.toThrow('may still be in flight');
  const reconciled = await reconcileEpisodeReviews(
    userId,
    'story',
    prep.inputHash
  );
  expect(reconciled.reconciled).toBeGreaterThanOrEqual(1);
  const saved = await requestEpisodeReferenceRecast(
    userId,
    'story',
    request(prep.inputHash, 'replay-b')
  );
  const progress = saved.progress as {
    inheritedReviewCalls?: Array<{ key: string; reservedUsd: number }>;
  };
  expect(progress.inheritedReviewCalls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: 'step:primary', reservedUsd: 0.5 }),
    ])
  );
});
