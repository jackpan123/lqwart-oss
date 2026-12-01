import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  DirectorLipSyncSourceLookup,
  DirectorLipSyncSourceVersion,
} from '@/shared/models/director-lipsync-source';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { traceDirectorLipSyncSource, resolveDirectorLipSyncSource } =
  await import('@/shared/models/director-lipsync-source');

const base = 'https://media.test';
const version = (
  id: string,
  over: Partial<DirectorLipSyncSourceVersion> = {}
): DirectorLipSyncSourceVersion => ({
  id,
  type: 'video',
  source: 'generated',
  resourceUrl: `${base}/${id}.mp4`,
  resourceMetadata: { duration: 5, width: 1080, height: 1920 },
  jobId: id,
  ...over,
});
const sourceJob = (
  id: string,
  input: unknown,
  capability = 'video.lipsync'
) => ({ id, input, capability });
function fixture(
  versions: DirectorLipSyncSourceVersion[],
  jobs: ReturnType<typeof sourceJob>[]
): DirectorLipSyncSourceLookup {
  return {
    isOwnUrl: (url) => url.startsWith(`${base}/`),
    versionById: async (id) => versions.find((v) => v.id === id) ?? null,
    versionByUrl: async (url) =>
      versions.find(
        (v) =>
          v.resourceUrl === url ||
          (v.resourceMetadata as { lipsyncInput?: { resourceUrl?: string } })
            ?.lipsyncInput?.resourceUrl === url
      ) ?? null,
    jobForVersion: async (v) => jobs.find((j) => j.id === v.jobId) ?? null,
  };
}

describe('replace dialogue from original picture source', () => {
  it('unwraps two different dialogue passes instead of compounding their mouth motion', async () => {
    const clean = version('clean');
    const line5 = version('line5');
    const line6 = version('line6');
    const lookup = fixture(
      [clean, line5, line6],
      [
        sourceJob('clean', { tool: 'animate-video' }, 'video.i2v'),
        sourceJob('line5', { tool: 'lip-sync', videoUrl: clean.resourceUrl }),
        sourceJob(
          'line6',
          JSON.stringify({
            tool: 'lip-sync',
            videoUrl: line5.resourceUrl,
            toolParams: { directorSourceVersionId: line5.id },
          })
        ),
      ]
    );
    expect(await traceDirectorLipSyncSource(line6, lookup)).toEqual({
      ok: true,
      activeVersionId: 'line6',
      source: clean,
      strippedLipSyncJobIds: ['line6', 'line5'],
    });
  });

  it('separates actual picture provenance from the active-version CAS token', async () => {
    const clean = version('clean');
    const previousLine = version('old-line');
    const replacement = version('replacement');
    const result = await traceDirectorLipSyncSource(
      replacement,
      fixture(
        [clean, previousLine, replacement],
        [
          sourceJob('clean', { tool: 'animate-video' }, 'video.i2v'),
          sourceJob('replacement', {
            tool: 'lip-sync',
            videoUrl: clean.resourceUrl,
            toolParams: {
              directorSourceVersionId: previousLine.id,
              directorPictureSourceVersionId: clean.id,
            },
          }),
        ]
      )
    );
    expect(result).toMatchObject({
      ok: true,
      source: { id: 'clean' },
      strippedLipSyncJobIds: ['replacement'],
    });
  });

  it('retains crop/prepare framing rather than rewinding every job with a videoUrl', async () => {
    const crop = version('crop');
    const lip = version('lip');
    const result = await traceDirectorLipSyncSource(
      lip,
      fixture(
        [crop, lip],
        [
          sourceJob(
            'crop',
            { tool: 'crop-video', videoUrl: `${base}/original.mp4` },
            'video.crop'
          ),
          sourceJob('lip', { tool: 'lip-sync', videoUrl: crop.resourceUrl }),
        ]
      )
    );
    expect(result).toMatchObject({
      ok: true,
      source: { id: 'crop' },
      strippedLipSyncJobIds: ['lip'],
    });
  });

  it('resolves a dimension-prepared input only through its matching saved receipt', async () => {
    const clean = version('clean', {
      resourceMetadata: {
        duration: 5,
        lipsyncInput: {
          status: 'done',
          sourceUrl: `${base}/clean.mp4`,
          resourceUrl: `${base}/director/lipsync-input/clean/kling-v1.mp4`,
        },
      },
    });
    const lip = version('lip');
    const result = await traceDirectorLipSyncSource(
      lip,
      fixture(
        [clean, lip],
        [
          sourceJob('clean', { tool: 'animate-video' }, 'video.i2v'),
          sourceJob('lip', {
            videoUrl: `${base}/director/lipsync-input/clean/kling-v1.mp4`,
            toolParams: { directorSourceVersionId: clean.id },
          }),
        ]
      )
    );
    expect(result).toMatchObject({
      ok: true,
      source: { id: 'clean', resourceMetadata: clean.resourceMetadata },
    });
  });

  it('rejects stale sourceVersionId pointing at a different movie before a paid submission', async () => {
    const clean = version('clean');
    const lip = version('lip');
    expect(
      await traceDirectorLipSyncSource(
        lip,
        fixture(
          [clean, lip],
          [
            sourceJob('lip', {
              videoUrl: `${base}/other.mp4`,
              toolParams: { directorSourceVersionId: clean.id },
            }),
          ]
        )
      )
    ).toMatchObject({ ok: false, code: 'invalid_lineage' });
  });

  it('does not trust a stale prepared receipt whose source is different', async () => {
    const clean = version('clean', {
      resourceMetadata: {
        lipsyncInput: {
          status: 'done',
          sourceUrl: `${base}/other.mp4`,
          resourceUrl: `${base}/prepared.mp4`,
        },
      },
    });
    const lip = version('lip');
    expect(
      await traceDirectorLipSyncSource(
        lip,
        fixture(
          [clean, lip],
          [sourceJob('lip', { videoUrl: `${base}/prepared.mp4` })]
        )
      )
    ).toMatchObject({ ok: false, code: 'invalid_lineage' });
  });

  it('keeps genuinely uploaded picture sources without claiming closed-mouth quality', async () => {
    const uploaded = version('upload', { source: 'uploaded', jobId: null });
    expect(
      await traceDirectorLipSyncSource(uploaded, fixture([uploaded], []))
    ).toMatchObject({ ok: true, source: uploaded, strippedLipSyncJobIds: [] });
  });

  it('does not reclassify a copied generated version with lost jobId as a clean upload', async () => {
    const copied = version('copy', { jobId: null });
    expect(
      await traceDirectorLipSyncSource(copied, fixture([copied], []))
    ).toMatchObject({ ok: false, code: 'unknown_lineage' });
  });

  it('can recover the image source of an avatar rather than applying new audio to its prior video', async () => {
    const still = version('still', {
      type: 'image',
      source: 'uploaded',
      jobId: null,
      resourceUrl: `${base}/still.png`,
    });
    const avatar = version('avatar');
    expect(
      await traceDirectorLipSyncSource(
        avatar,
        fixture(
          [still, avatar],
          [sourceJob('avatar', { imageUrl: still.resourceUrl })]
        )
      )
    ).toMatchObject({
      ok: true,
      source: { id: 'still', type: 'image' },
      strippedLipSyncJobIds: ['avatar'],
    });
  });

  it.each([
    ['foreign URL', { videoUrl: 'https://foreign.test/source.mp4' }],
    ['missing source', {}],
    [
      'deleted source version',
      {
        videoUrl: `${base}/missing.mp4`,
        toolParams: { directorSourceVersionId: 'missing' },
      },
    ],
  ])(
    'rejects %s without substituting arbitrary footage',
    async (_name, input) => {
      const lip = version('lip');
      expect(
        await traceDirectorLipSyncSource(
          lip,
          fixture([lip], [sourceJob('lip', input)])
        )
      ).toMatchObject({ ok: false, code: 'invalid_lineage' });
    }
  );

  it('detects cyclic job provenance', async () => {
    const lip = version('lip');
    expect(
      await traceDirectorLipSyncSource(
        lip,
        fixture([lip], [sourceJob('lip', { videoUrl: lip.resourceUrl })])
      )
    ).toMatchObject({
      ok: false,
      code: 'invalid_lineage',
      message: expect.stringContaining('cycle'),
    });
  });
});

describe('owned database provenance for duplicated versions', () => {
  let owner: string;
  let other: string;
  let shotId: string;
  let storyId: string;
  beforeEach(async () => {
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL = base;
    ({ db: testDb } = await createKernelTestDb());
    owner = await seedUser(testDb);
    other = await seedUser(testDb);
    const { createDirectorStory } = await import('@/shared/models/director');
    const { createDirectorScene } = await import(
      '@/shared/models/director-board'
    );
    const story = await createDirectorStory(owner, {
      brief: 'existing paid line must not be a new source',
    });
    storyId = story!.story.id;
    const scene = await createDirectorScene(owner, storyId, {});
    shotId = scene!.shotId!;
  });

  it('finds the original job through owned STORED asset when duplicate omitted jobId', async () => {
    const schema = await import('@/config/db/schema.postgres');
    const cleanId = testId('clean');
    const lipId = testId('lip');
    const copyId = testId('copy');
    const cleanJob = jobValues(owner, {
      capability: 'video.i2v',
      mediaType: 'video',
      state: 'SUCCEEDED',
      input: JSON.stringify({ tool: 'animate-video' }),
    });
    const cleanUrl = `${base}/gen/${cleanJob.id}/a1/o0.mp4`;
    const lipJob = jobValues(owner, {
      capability: 'video.lipsync',
      mediaType: 'video',
      state: 'SUCCEEDED',
      input: JSON.stringify({ tool: 'lip-sync', videoUrl: cleanUrl }),
    });
    const lipKey = `gen/${lipJob.id}/a1/o0.mp4`;
    await testDb.insert(schema.job).values([cleanJob, lipJob]);
    await testDb.insert(schema.directorShotVersion).values([
      {
        ...version(cleanId),
        userId: owner,
        storyId,
        shotId,
        resourceUrl: cleanUrl,
        jobId: cleanJob.id,
      },
      {
        ...version(lipId),
        userId: owner,
        storyId,
        shotId,
        resourceUrl: `${base}/${lipKey}`,
        jobId: lipJob.id,
      },
      {
        ...version(copyId),
        userId: owner,
        storyId,
        shotId,
        resourceUrl: `${base}/${lipKey}`,
        jobId: null,
      },
    ]);
    await testDb.insert(schema.mediaAsset).values({
      id: testId('asset'),
      ownerId: owner,
      jobId: lipJob.id,
      r2Key: lipKey,
      contentType: 'video/mp4',
      state: 'STORED',
    });
    expect(
      await resolveDirectorLipSyncSource({ userId: owner, versionId: copyId })
    ).toMatchObject({
      ok: true,
      activeVersionId: copyId,
      source: { id: cleanId },
      strippedLipSyncJobIds: [lipJob.id],
    });
    expect(
      await resolveDirectorLipSyncSource({ userId: other, versionId: copyId })
    ).toMatchObject({ ok: false, code: 'not_found' });
  });

  it("does not use another owner's asset to recover a copied generated version", async () => {
    const schema = await import('@/config/db/schema.postgres');
    const foreignJob = jobValues(other, {
      capability: 'video.lipsync',
      state: 'SUCCEEDED',
    });
    const foreignKey = `gen/${foreignJob.id}/a1/o0.mp4`;
    await testDb.insert(schema.job).values(foreignJob);
    await testDb.insert(schema.mediaAsset).values({
      id: testId('asset'),
      ownerId: other,
      jobId: foreignJob.id,
      r2Key: foreignKey,
      contentType: 'video/mp4',
    });
    const copied = testId('copy');
    await testDb.insert(schema.directorShotVersion).values({
      ...version(copied),
      userId: owner,
      storyId,
      shotId,
      resourceUrl: `${base}/${foreignKey}`,
      jobId: null,
    });
    expect(
      await resolveDirectorLipSyncSource({ userId: owner, versionId: copied })
    ).toMatchObject({ ok: false, code: 'unknown_lineage' });
  });
});
