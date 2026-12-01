import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import type { DirectorSceneReviewInput } from '@/shared/contracts/director-scene-review';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/director-agent', () => ({
  getDirectorProductionSettingsForStory: async () => null,
}));
const {
  getDirectorSceneReview,
  saveDirectorSceneReview,
  getDirectorStoryReviewState,
} = await import('@/shared/models/director-scene-review');
const { buildDirectorExportSnapshot } = await import(
  '@/shared/models/director-export'
);
const { landShotVersionFromJob } = await import(
  '@/shared/models/director-media-tools'
);
const { reconcileDirectorGenerations } = await import(
  '@/shared/models/director-board'
);
const { prepareDirectorResultActivation, activateDirectorResult } =
  await import('@/shared/models/director-version-activation');
let userId: string;

async function resultJob() {
  const values = jobValues(userId, {
    state: 'SUCCEEDED',
    capability: 'video.i2v',
    mediaType: 'video',
    createdAt: new Date(Date.now() + 100),
    input: JSON.stringify({
      toolParams: {
        directorStoryId: 'story',
        directorShotId: 's1',
        directorAudioTrack: 'vo',
      },
    }),
  });
  await testDb.insert(schema.job).values(values);
  await testDb.insert(schema.mediaAsset).values({
    id: testId('asset'),
    jobId: values.id!,
    ownerType: 'user',
    ownerId: userId,
    r2Key: `gen/${values.id}/new.mp4`,
    contentType: 'video/mp4',
    durationMs: 3000,
  });
  return {
    jobId: values.id!,
    status: 'SUCCEEDED',
    terminal: true,
    error: null,
    assets: [
      {
        url: `https://media.test/gen/${values.id}/new.mp4`,
        contentType: 'video/mp4',
        durationMs: 3000,
        width: 720,
        height: 1280,
      },
    ],
  };
}

async function observation(): Promise<DirectorSceneReviewInput> {
  const state = await getDirectorSceneReview(userId, 'scene');
  return {
    exportId: 'export',
    expectedFingerprint: state!.fingerprint!,
    playbackConfirmed: true,
    checks: {
      lipSync: { result: 'pass', notes: 'Reviewed speech and silence.' },
      appearance: {
        result: 'pass',
        notes: 'Same hair, face and jacket across cuts.',
      },
      posture: { result: 'pass', notes: 'Character remains standing.' },
      sceneContinuity: {
        result: 'pass',
        notes: 'Door, desk and eye lines stay consistent.',
      },
    },
  };
}

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .insert(schema.directorProject)
    .values({ id: 'p', userId, name: 'film' });
  await testDb
    .insert(schema.directorStory)
    .values({ id: 'story', userId, projectId: 'p', aspectRatio: '9:16' });
  await testDb
    .insert(schema.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await testDb.insert(schema.directorShot).values({
    id: 's1',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
    activeVersionId: 'v1',
  });
  await testDb.insert(schema.directorShotVersion).values([
    {
      id: 'v1',
      userId,
      storyId: 'story',
      shotId: 's1',
      type: 'video',
      resourceUrl: 'https://media.test/video1.mp4',
      resourceMetadata: { duration: 3, hasAudio: false },
    },
    {
      id: 'v2',
      userId,
      storyId: 'story',
      shotId: 's1',
      type: 'video',
      resourceUrl: 'https://media.test/video2.mp4',
      resourceMetadata: { duration: 3, hasAudio: false },
    },
  ]);
  await testDb.insert(schema.directorClip).values([
    {
      id: 'picture',
      userId,
      storyId: 'story',
      trackId: 'story:video',
      kind: 'shot',
      shotId: 's1',
      sortOrder: 'a0',
      timelineStartMs: 0,
      sourceInMs: 0,
      sourceOutMs: 3000,
      volume: 0,
    },
    {
      id: 'voice',
      userId,
      storyId: 'story',
      trackId: 'story:vo',
      kind: 'resource',
      resourceUrl: 'https://media.test/voice.mp3',
      resourceType: 'audio',
      sortOrder: 'a0',
      timelineStartMs: 100,
      durationMs: 1200,
    },
    {
      id: 'caption',
      userId,
      storyId: 'story',
      trackId: 'story:captions',
      kind: 'text',
      sortOrder: 'a0',
      timelineStartMs: 100,
      durationMs: 1200,
      text: '对白',
    },
  ]);
  const snapshot = await buildDirectorExportSnapshot(userId, 'story', {
    resolution: '720p',
    fps: 30,
    fileFormat: 'mp4',
    endCard: false,
    nextEpisodeTeaser: false,
  });
  await testDb.insert(schema.directorExport).values({
    id: 'export',
    userId,
    storyId: 'story',
    status: 'done',
    format: { resolution: '720p', fps: 30 },
    snapshot,
    outputKey: 'export/test.mp4',
  });
});

it('records four observed checks against a completed matching export and selected versions', async () => {
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'unreviewed',
    fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(
    await saveDirectorSceneReview(userId, 'scene', await observation())
  ).toMatchObject({
    ok: true,
    state: {
      status: 'passed',
      review: {
        exportId: 'export',
        reviewedBy: userId,
        versions: [{ shotId: 's1', versionId: 'v1' }],
      },
    },
  });
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'passed',
  });
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it('retains immutable historical four-check reviews when a newer verdict is saved', async () => {
  expect(
    await saveDirectorSceneReview(userId, 'scene', await observation())
  ).toMatchObject({ ok: true });
  const second = await observation();
  second.checks.appearance = {
    result: 'fail',
    notes: 'A second playback revealed a face change.',
  };
  expect(await saveDirectorSceneReview(userId, 'scene', second)).toMatchObject({
    ok: true,
    state: { status: 'failed' },
  });
  const state = await getDirectorSceneReview(userId, 'scene');
  expect(state!.history).toHaveLength(2);
  expect(state!.history!.map((review) => review.status).sort()).toEqual([
    'failed',
    'passed',
  ]);
});

it('rejects an old playback fingerprint and cannot attach a new edit to an old export', async () => {
  const before = await observation();
  await testDb
    .update(schema.directorClip)
    .set({ sourceInMs: 250 })
    .where(eq(schema.directorClip.id, 'picture'));
  expect(await saveDirectorSceneReview(userId, 'scene', before)).toMatchObject({
    ok: false,
    code: 'conflict',
  });
  expect(
    await saveDirectorSceneReview(userId, 'scene', await observation())
  ).toMatchObject({
    ok: false,
    code: 'conflict',
    message: expect.stringContaining('does not contain'),
  });
});

it('makes passed review stale after a version, source window, voice or caption changes', async () => {
  expect(
    await saveDirectorSceneReview(userId, 'scene', await observation())
  ).toMatchObject({ ok: true });
  await testDb
    .update(schema.directorShot)
    .set({ activeVersionId: 'v2' })
    .where(eq(schema.directorShot.id, 's1'));
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'stale',
  });
  await testDb
    .update(schema.directorShot)
    .set({ activeVersionId: 'v1' })
    .where(eq(schema.directorShot.id, 's1'));
  await testDb
    .update(schema.directorClip)
    .set({ sourceOutMs: 2900 })
    .where(eq(schema.directorClip.id, 'picture'));
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'stale',
  });
  await testDb
    .update(schema.directorClip)
    .set({ sourceOutMs: 3000 })
    .where(eq(schema.directorClip.id, 'picture'));
  await testDb
    .update(schema.directorClip)
    .set({ volume: 0.5 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'stale',
  });
  await testDb
    .update(schema.directorClip)
    .set({ volume: 1 })
    .where(eq(schema.directorClip.id, 'voice'));
  await testDb
    .update(schema.directorClip)
    .set({ text: 'Different line' })
    .where(eq(schema.directorClip.id, 'caption'));
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'stale',
    review: { status: 'passed' },
  });
});

it('does not expose another user’s scene and requires a completed downloadable export', async () => {
  const input = await observation();
  const other = await seedUser(testDb);
  expect(await getDirectorSceneReview(other, 'scene')).toBeNull();
  expect(await saveDirectorSceneReview(other, 'scene', input)).toMatchObject({
    ok: false,
    code: 'not_found',
  });
  await testDb
    .update(schema.directorExport)
    .set({ status: 'running' })
    .where(eq(schema.directorExport.id, 'export'));
  expect(await saveDirectorSceneReview(userId, 'scene', input)).toMatchObject({
    ok: false,
    code: 'validation',
  });
});

it('persists failed observations without upgrading them to acceptance and requires playback attestation', async () => {
  const input = await observation();
  input.checks.lipSync = {
    result: 'fail',
    notes: 'Mouth keeps moving after the line.',
  };
  expect(
    await saveDirectorSceneReview(userId, 'scene', {
      ...input,
      playbackConfirmed: false,
    } as unknown as DirectorSceneReviewInput)
  ).toMatchObject({ ok: false, code: 'validation' });
  expect(await saveDirectorSceneReview(userId, 'scene', input)).toMatchObject({
    ok: true,
    state: { status: 'failed' },
  });
});

it('preserves the currently approved cut while saving an async result as a visible candidate', async () => {
  await saveDirectorSceneReview(userId, 'scene', await observation());
  const snap = await resultJob();
  const landed = await landShotVersionFromJob(userId, 's1', snap.jobId, snap);
  expect(landed).toMatchObject({
    created: true,
    active: false,
    placement: 'candidate',
    activationReason: 'playback_review_protected',
  });
  expect(
    await landShotVersionFromJob(userId, 's1', snap.jobId, snap)
  ).toMatchObject({ ...landed, created: false });
  expect(
    await testDb
      .select({ active: schema.directorShot.activeVersionId })
      .from(schema.directorShot)
  ).toEqual([{ active: 'v1' }]);
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'passed',
  });
  expect(await testDb.select().from(schema.directorShotVersion)).toHaveLength(
    3
  );
});

it('applies the same approved-version protection during delayed reconciliation', async () => {
  await saveDirectorSceneReview(userId, 'scene', await observation());
  const snap = await resultJob();
  expect(await reconcileDirectorGenerations(userId, 'story')).toMatchObject({
    landed: 1,
    placements: [
      {
        jobId: snap.jobId,
        shotId: 's1',
        active: false,
        placement: 'candidate',
        activationReason: 'playback_review_protected',
      },
    ],
  });
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'passed',
  });
});

it('reports stale rather than historical pass and allows new selection after the cut changes', async () => {
  await saveDirectorSceneReview(userId, 'scene', await observation());
  await testDb
    .update(schema.directorClip)
    .set({ text: 'Edited dialogue' })
    .where(eq(schema.directorClip.id, 'caption'));
  expect(await getDirectorStoryReviewState(userId, 'story')).toMatchObject({
    status: 'stale',
    scenes: [{ sceneId: 'scene', status: 'stale', reviewedExportId: 'export' }],
  });
  const snap = await resultJob();
  expect(
    await landShotVersionFromJob(userId, 's1', snap.jobId, snap)
  ).toMatchObject({
    active: true,
    placement: 'active',
    activationReason: 'activated',
  });
  expect(
    await getDirectorStoryReviewState(await seedUser(testDb), 'story')
  ).toBeNull();
});

it('does not permanently lock a historical approved version after an explicit version change', async () => {
  await saveDirectorSceneReview(userId, 'scene', await observation());
  await testDb
    .update(schema.directorShot)
    .set({ activeVersionId: 'v2' })
    .where(eq(schema.directorShot.id, 's1'));
  const snap = await resultJob();
  const landed = await landShotVersionFromJob(userId, 's1', snap.jobId, snap);
  expect(landed).toMatchObject({ active: true, placement: 'active' });
  await testDb
    .update(schema.directorShot)
    .set({ activeVersionId: 'v2' })
    .where(eq(schema.directorShot.id, 's1'));
  expect(
    await landShotVersionFromJob(userId, 's1', snap.jobId, snap)
  ).toMatchObject({
    created: false,
    active: false,
    placement: 'candidate',
    activationReason: 'not_selected',
  });
});

it('keeps the result as a candidate when playback review is saved after preflight', async () => {
  const guard = await prepareDirectorResultActivation(userId, 's1');
  expect(
    await prepareDirectorResultActivation(await seedUser(testDb), 's1')
  ).toBeNull();
  await saveDirectorSceneReview(userId, 'scene', await observation());
  const snap = await resultJob();
  const result = await testDb.transaction(async (tx) => {
    await tx.insert(schema.directorShotVersion).values({
      id: 'v3',
      userId,
      storyId: 'story',
      shotId: 's1',
      type: 'video',
      resourceUrl: snap.assets[0].url,
      jobId: snap.jobId,
    });
    return activateDirectorResult(tx, userId, 's1', 'v3', snap.jobId, guard);
  });
  expect(result).toMatchObject({
    active: false,
    placement: 'candidate',
    activationReason: 'review_changed',
    mutedClips: 0,
  });
  expect(await getDirectorSceneReview(userId, 'scene')).toMatchObject({
    status: 'passed',
  });
});
