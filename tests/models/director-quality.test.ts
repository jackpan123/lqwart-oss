import { and, eq, inArray } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { DirectorExportInput } from '@/shared/contracts/director';
import {
  dialoguePerformanceKey,
  type DialogueLine,
} from '@/shared/contracts/director-dialogue';
import type { DirectorQualityReviewInput } from '@/shared/contracts/director-quality';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
let testDb: KernelTestDb;
let userId: string;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/director-agent', () => ({
  getDirectorProductionSettingsForStory: async () => null,
}));
vi.mock('@/shared/models/director-production-run', () => ({
  wakeDirectorProductionQuality: vi.fn(async () => undefined),
}));
const { buildDirectorExportSnapshot, createDirectorExport } = await import(
  '@/shared/models/director-export'
);
const {
  getDirectorQualityState,
  saveDirectorQualityReview,
  DirectorQualityRequiredError,
} = await import('@/shared/models/director-quality');
const { directorQualityFingerprint } = await import(
  '@/shared/models/director-quality-snapshot'
);
const settings = DirectorExportInput.parse({ endCard: false });
const { saveDirectorShotSpec } = await import(
  '@/shared/models/director-shot-spec'
);
const { saveDirectorDialogue } = await import(
  '@/shared/models/director-dialogue'
);
const { saveCreativeEntityVersion } = await import(
  '@/shared/models/creative-entity-versions'
);

async function observation(
  exportId = 'preview'
): Promise<DirectorQualityReviewInput> {
  const state = await getDirectorQualityState(userId, 'story', exportId);
  const pass = {
    result: 'pass' as const,
    notes: 'Observed the full shot and the three recorded checkpoints.',
  };
  return {
    exportId,
    expectedFingerprint: state!.fingerprint!,
    playbackConfirmed: true,
    shots: state!.shots.map((window) => ({
      clipId: window.clipId,
      shotId: window.shotId,
      versionId: window.versionId,
      checkpointsMs: [
        window.startMs + 100,
        Math.round((window.startMs + window.endMs) / 2),
        window.endMs - 100,
      ],
      fullPlaybackConfirmed: true,
      checks: {
        identity: pass,
        wardrobe: pass,
        sceneProps: pass,
        action: pass,
        speaker: pass,
        voice: pass,
        lipSync: pass,
        subtitles: pass,
      },
    })),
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
    .values({ id: 'story', userId, projectId: 'p', aspectRatio: '16:9' });
  await testDb
    .insert(schema.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await testDb.insert(schema.directorShot).values({
    id: 'shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
    activeVersionId: 'v1',
  });
  await testDb.insert(schema.directorShotVersion).values(
    ['v1', 'v2'].map((id) => ({
      id,
      userId,
      storyId: 'story',
      shotId: 'shot',
      type: 'video',
      resourceUrl: `https://media.test/${id}.mp4`,
      resourceMetadata: { duration: 3, hasAudio: false },
    }))
  );
  await testDb.insert(schema.directorClip).values([
    {
      id: 'picture',
      userId,
      storyId: 'story',
      trackId: 'story:video',
      kind: 'shot',
      shotId: 'shot',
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
      text: 'The original subtitle',
    },
  ]);
  await seedPreview('preview');
});

async function seedPreview(id: string, durationMs = 3000) {
  const snapshot = await buildDirectorExportSnapshot(userId, 'story', settings);
  await testDb.insert(schema.directorExport).values({
    id,
    userId,
    storyId: 'story',
    status: 'done',
    purpose: 'preview',
    snapshot,
    inputFingerprint: await directorQualityFingerprint(snapshot!),
    outputKey: `export/${id}.mp4`,
    format: {
      resolution: '720p',
      fps: 30,
      request: settings,
      technicalEvidence: {
        version: 1,
        source: 'ffprobe',
        checkedAt: new Date().toISOString(),
        durationMs,
        width: 1280,
        height: 720,
        videoStreams: 1,
        audioStreams: 1,
        outputBytes: 1234,
        expectedAudio: true,
      },
    },
  });
}

it('permits unreviewed previews but blocks final through the central creation command', async () => {
  await expect(
    createDirectorExport(userId, 'story', { ...settings, purpose: 'final' })
  ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
  expect(
    await createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'preview',
    })
  ).toHaveProperty('exportId');
});

it('binds a passed final to the exact reviewed snapshot and immutable receipt', async () => {
  const saved = await saveDirectorQualityReview(
    userId,
    'story',
    await observation()
  );
  expect(saved).toMatchObject({
    ok: true,
    state: { status: 'passed', finalGate: { allowed: true } },
  });
  const created = await createDirectorExport(userId, 'story', {
    ...settings,
    purpose: 'final',
    requestKey: 'final-one',
  });
  expect(created).toHaveProperty('exportId');
  const [row] = await testDb
    .select()
    .from(schema.directorExport)
    .where(eq(schema.directorExport.purpose, 'final'));
  expect(row.qualityReviewId).toBeTruthy();
  expect(row.inputFingerprint).toBe((await observation()).expectedFingerprint);
  expect(
    await createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'final',
      requestKey: 'final-one',
    })
  ).toEqual(created);
  await expect(
    createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'preview',
      requestKey: 'final-one',
    })
  ).rejects.toThrow('different settings');
});

it.each(['caption', 'selection', 'trim', 'volume'] as const)(
  'invalidates final approval after a %s change',
  async (change) => {
    expect(
      await saveDirectorQualityReview(userId, 'story', await observation())
    ).toMatchObject({ ok: true });
    if (change === 'selection')
      await testDb
        .update(schema.directorShot)
        .set({ activeVersionId: 'v2' })
        .where(eq(schema.directorShot.id, 'shot'));
    else
      await testDb
        .update(schema.directorClip)
        .set(
          change === 'caption'
            ? { text: 'Changed after review' }
            : change === 'trim'
              ? { sourceInMs: 100 }
              : { volume: 0.5 }
        )
        .where(
          eq(
            schema.directorClip.id,
            change === 'caption' ? 'caption' : 'picture'
          )
        );
    expect(
      await getDirectorQualityState(userId, 'story', 'preview')
    ).toMatchObject({
      status: 'stale',
      current: false,
      finalGate: { allowed: false },
    });
    await expect(
      createDirectorExport(userId, 'story', { ...settings, purpose: 'final' })
    ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
  }
);

it('freezes the reviewed content when a concurrent edit occurs before final insertion', async () => {
  await saveDirectorQualityReview(userId, 'story', await observation());
  const originalTransaction = testDb.transaction.bind(testDb);
  const spy = vi
    .spyOn(testDb, 'transaction')
    .mockImplementationOnce(
      async (callback: Parameters<typeof testDb.transaction>[0]) => {
        await testDb
          .update(schema.directorClip)
          .set({ text: 'Concurrent unreviewed text' })
          .where(eq(schema.directorClip.id, 'caption'));
        return originalTransaction(callback);
      }
    );
  try {
    expect(
      await createDirectorExport(userId, 'story', {
        ...settings,
        purpose: 'final',
      })
    ).toHaveProperty('exportId');
  } finally {
    spy.mockRestore();
  }
  const [final] = await testDb
    .select()
    .from(schema.directorExport)
    .where(eq(schema.directorExport.purpose, 'final'));
  expect(JSON.stringify(final.snapshot)).toContain('The original subtitle');
  expect(JSON.stringify(final.snapshot)).not.toContain(
    'Concurrent unreviewed text'
  );
  expect(
    await getDirectorQualityState(userId, 'story', 'preview')
  ).toMatchObject({ status: 'stale' });
});

it('keeps unknown observations and missing technical evidence distinct from a pass', async () => {
  const input = await observation();
  input.shots[0].checks.identity = {
    result: 'unknown',
    notes: 'Occlusion prevents confident identity assessment.',
  };
  expect(await saveDirectorQualityReview(userId, 'story', input)).toMatchObject(
    { ok: true, state: { status: 'unknown', finalGate: { allowed: false } } }
  );
  const [preview] = await testDb
    .select()
    .from(schema.directorExport)
    .where(eq(schema.directorExport.id, 'preview'));
  await testDb
    .update(schema.directorExport)
    .set({ format: { ...(preview.format as object), technicalEvidence: null } })
    .where(eq(schema.directorExport.id, 'preview'));
  expect(
    await saveDirectorQualityReview(userId, 'story', await observation())
  ).toMatchObject({ ok: true, state: { status: 'unknown' } });
  expect(await testDb.select().from(schema.directorQualityReview)).toHaveLength(
    2
  );
  await expect(
    createDirectorExport(userId, 'story', { ...settings, purpose: 'final' })
  ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
});

it('rejects wrong checkpoint windows and cross-user preview access without saving a review', async () => {
  const input = await observation();
  input.shots[0].checkpointsMs = [100, 200, 300];
  expect(await saveDirectorQualityReview(userId, 'story', input)).toMatchObject(
    { ok: false, code: 'validation' }
  );
  const other = await seedUser(testDb);
  expect(await getDirectorQualityState(other, 'story', 'preview')).toBeNull();
  expect(
    await saveDirectorQualityReview(other, 'story', await observation())
  ).toMatchObject({ ok: false, code: 'not_found' });
  expect(await testDb.select().from(schema.directorQualityReview)).toHaveLength(
    0
  );
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it('rejects an approved old video after the real ShotSpec save changes its visual inputs', async () => {
  const spec = {
    schemaVersion: 1,
    cast: [],
    location: null,
    props: [],
    camera: { framing: 'wide', angle: 'eye level', movement: 'static' },
    action: 'Look at the door',
    targetDurationMs: 3000,
    aspectRatio: '16:9',
    continuity: { mode: 'independent' },
  };
  const first = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  await testDb
    .update(schema.directorShotVersion)
    .set({ shotSpecRevisionId: first.id })
    .where(eq(schema.directorShotVersion.id, 'v1'));
  await seedPreview('specified');
  expect(
    await saveDirectorQualityReview(
      userId,
      'story',
      await observation('specified')
    )
  ).toMatchObject({ ok: true, state: { finalGate: { allowed: true } } });
  const second = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: first.id,
    spec: { ...spec, action: 'Turn away from the door' },
  });
  const [shot] = await testDb
    .select()
    .from(schema.directorShot)
    .where(eq(schema.directorShot.id, 'shot'));
  expect(shot.activeVersionId).toBe('v1');
  expect(
    await getDirectorQualityState(userId, 'story', 'specified')
  ).toMatchObject({ current: false, status: 'stale' });
  await expect(
    createDirectorExport(userId, 'story', { ...settings, purpose: 'final' })
  ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
  await seedPreview('old-picture-new-spec');
  const stale = await getDirectorQualityState(
    userId,
    'story',
    'old-picture-new-spec'
  );
  expect(stale!.technical).toContainEqual(
    expect.objectContaining({ id: 'shotSpecification', result: 'fail' })
  );
  expect(
    await saveDirectorQualityReview(
      userId,
      'story',
      await observation('old-picture-new-spec')
    )
  ).toMatchObject({ ok: true, state: { status: 'failed' } });
  await testDb
    .update(schema.directorShotVersion)
    .set({ shotSpecRevisionId: second.id })
    .where(eq(schema.directorShotVersion.id, 'v2'));
  await testDb
    .update(schema.directorShot)
    .set({ activeVersionId: 'v2' })
    .where(eq(schema.directorShot.id, 'shot'));
  await seedPreview('updated-picture');
  expect(
    await saveDirectorQualityReview(
      userId,
      'story',
      await observation('updated-picture')
    )
  ).toMatchObject({ ok: true, state: { status: 'passed' } });
  expect(
    await createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'final',
    })
  ).toHaveProperty('exportId');
});

it('requires separate manual coverage for inserted resource videos without a shot ID', async () => {
  await testDb.insert(schema.directorClip).values({
    id: 'asset-insert',
    userId,
    storyId: 'story',
    trackId: 'story:video',
    kind: 'resource',
    resourceType: 'video',
    resourceUrl: 'https://media.test/insert.mp4',
    sortOrder: 'a1',
    timelineStartMs: 3000,
    sourceInMs: 0,
    sourceOutMs: 3000,
  });
  await seedPreview('with-insert', 6000);
  const input = await observation('with-insert');
  expect(input.shots).toHaveLength(2);
  expect(input.shots[1]).toMatchObject({
    clipId: 'asset-insert',
    shotId: null,
    versionId: null,
  });
  expect(
    await saveDirectorQualityReview(userId, 'story', {
      ...input,
      shots: input.shots.slice(0, 1),
    })
  ).toMatchObject({ ok: false, code: 'validation' });
  expect(await saveDirectorQualityReview(userId, 'story', input)).toMatchObject(
    { ok: true, state: { status: 'passed' } }
  );
  expect(
    await createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'final',
    })
  ).toHaveProperty('exportId');
});

it('allows a fully reviewed resource-only cut', async () => {
  await testDb
    .update(schema.directorClip)
    .set({ deletedAt: new Date() })
    .where(eq(schema.directorClip.id, 'picture'));
  await testDb.insert(schema.directorClip).values({
    id: 'asset-only',
    userId,
    storyId: 'story',
    trackId: 'story:video',
    kind: 'resource',
    resourceType: 'video',
    resourceUrl: 'https://media.test/insert.mp4',
    sortOrder: 'a1',
    timelineStartMs: 0,
    sourceInMs: 0,
    sourceOutMs: 3000,
  });
  await seedPreview('resource-only');
  expect((await observation('resource-only')).shots[0]).toMatchObject({
    clipId: 'asset-only',
    shotId: null,
  });
  expect(
    await saveDirectorQualityReview(
      userId,
      'story',
      await observation('resource-only')
    )
  ).toMatchObject({ ok: true, state: { status: 'passed' } });
  expect(
    await createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'final',
    })
  ).toHaveProperty('exportId');
});

async function placedDialogue(
  line: DialogueLine,
  ordinal: number,
  subtitles = true
) {
  await testDb
    .insert(schema.directorProductionRun)
    .values({
      id: 'dialogue-run',
      userId,
      storyId: 'story',
      billingOwnerType: 'user',
      billingOwnerId: userId,
      requestKey: 'dialogue-fixture',
      requestHash: 'fixture',
      settings: {},
      status: 'succeeded',
      budgetLimit: 1000,
    })
    .onConflictDoNothing();
  const voiceId = ordinal === 1 ? 'voice' : `voice-${ordinal}`;
  const captionId = ordinal === 1 ? 'caption' : `caption-${ordinal}`;
  const audioId = `audio-step-${ordinal}`;
  const placementId = `placement-step-${ordinal}`;
  const url = `https://media.test/voice-${ordinal}.mp3`;
  if (ordinal === 1) {
    await testDb
      .update(schema.directorClip)
      .set({ resourceUrl: url })
      .where(eq(schema.directorClip.id, voiceId));
    await testDb
      .update(schema.directorClip)
      .set({ text: line.captionText ?? line.text })
      .where(eq(schema.directorClip.id, captionId));
  } else {
    await testDb
      .update(schema.directorClip)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(schema.directorClip.storyId, 'story'),
          inArray(schema.directorClip.kind, ['resource', 'text'])
        )
      );
    await testDb.insert(schema.directorClip).values([
      {
        id: voiceId,
        userId,
        storyId: 'story',
        trackId: 'story:vo',
        kind: 'resource',
        resourceType: 'audio',
        resourceUrl: url,
        sortOrder: 'a0',
        timelineStartMs: line.offsetMs,
        durationMs: 1200,
      },
      {
        id: captionId,
        userId,
        storyId: 'story',
        trackId: 'story:captions',
        kind: 'text',
        text: line.captionText ?? line.text,
        sortOrder: 'a0',
        timelineStartMs: line.offsetMs,
        durationMs: 1200,
      },
    ]);
  }
  if (!subtitles) {
    await testDb
      .update(schema.directorClip)
      .set({ deletedAt: new Date() })
      .where(eq(schema.directorClip.id, captionId));
  }
  await testDb.insert(schema.directorProductionStep).values([
    {
      id: audioId,
      runId: 'dialogue-run',
      shotId: 'shot',
      subjectType: 'dialogue_line',
      subjectId: line.id,
      subjectRevision: line.audioRevisionId,
      stage: 'dialogue',
      candidateNo: ordinal,
      status: 'succeeded',
      input: { line },
      inputHash: audioId,
      output: {
        type: 'audio',
        assetId: `asset-${ordinal}`,
        jobId: `job-${ordinal}`,
        url,
        durationMs: 1200,
      },
    },
    {
      id: placementId,
      runId: 'dialogue-run',
      shotId: 'shot',
      subjectType: 'dialogue_line',
      subjectId: line.id,
      subjectRevision: line.revisionId,
      stage: 'dialogue_placement',
      candidateNo: ordinal,
      status: 'succeeded',
      input: { line, window: { startMs: 0, endMs: 3000 }, subtitles },
      inputHash: placementId,
      output: {
        type: 'placement',
        clipId: voiceId,
        captionClipId: subtitles ? captionId : null,
        startMs: line.offsetMs,
        endMs: line.offsetMs + 1200,
      },
    },
  ]);
  await testDb.insert(schema.directorProductionDependency).values({
    upstreamId: audioId,
    downstreamId: placementId,
    outputSlot: 'audio',
  });
}

it.each([false, true])(
  'requires captions only for the frozen placement subtitle policy (subtitles: %s)',
  async (subtitles) => {
    const line: DialogueLine = {
      id: 'policy-line',
      shotId: 'shot',
      entityId: 'actor',
      entityVersionId: 'voice-version',
      locale: 'en',
      text: 'The envelope is for us.',
      captionText: 'The envelope is for us.',
      speed: 1,
      offsetMs: 100,
      lipsync: false,
      revision: 1,
      revisionId: 'policy-revision',
      audioRevisionId: 'policy-revision',
      voice: {
        provider: 'eleven',
        modelSlug: 'eleven-tts-multilingual-v2',
        providerVoiceId: 'EXAVITQu4vr4xnSDxMaL',
        entityVersionId: 'voice-version',
        locale: 'en',
      },
    };
    await testDb.insert(schema.directorDialogueDocument).values({
      storyId: 'story',
      userId,
      revision: 1,
      lines: [line],
    });
    await testDb.insert(schema.directorDialogueRevision).values({
      id: line.revisionId,
      storyId: 'story',
      userId,
      lineId: line.id,
      revision: 1,
      snapshot: line,
    });
    await placedDialogue(line, 1, subtitles);
    // A required caption that disappeared must still fail; an explicit false
    // setting produces the same media shape but has a different policy.
    await testDb
      .update(schema.directorClip)
      .set({ deletedAt: new Date() })
      .where(eq(schema.directorClip.id, 'caption'));
    await seedPreview('subtitle-policy');
    const state = await getDirectorQualityState(
      userId,
      'story',
      'subtitle-policy'
    );
    expect(state!.technical).toContainEqual(
      expect.objectContaining({
        id: 'captionTiming',
        result: subtitles ? 'fail' : 'pass',
      })
    );
    const observed = await observation('subtitle-policy');
    for (const shot of observed.shots)
      shot.checks.subtitles = {
        result: subtitles ? 'fail' : 'pass',
        notes: subtitles
          ? 'Required subtitles are missing.'
          : 'No subtitles, matching the chosen setting.',
      };
    expect(
      await saveDirectorQualityReview(userId, 'story', observed)
    ).toMatchObject({
      ok: true,
      state: { status: subtitles ? 'failed' : 'passed' },
    });
    if (subtitles) {
      await expect(
        createDirectorExport(userId, 'story', {
          ...settings,
          purpose: 'final',
        })
      ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
    } else {
      expect(
        await createDirectorExport(userId, 'story', {
          ...settings,
          purpose: 'final',
        })
      ).toHaveProperty('exportId');
      // The exemption applies to this precise VO window, never all story audio.
      await testDb.insert(schema.directorClip).values({
        id: 'untracked-voice',
        userId,
        storyId: 'story',
        trackId: 'story:vo',
        kind: 'resource',
        resourceType: 'audio',
        sortOrder: 'a1',
        resourceUrl: 'https://media.test/voice-1.mp3',
        timelineStartMs: 1500,
        durationMs: 1200,
      });
      await seedPreview('untracked-window');
      expect(
        (await getDirectorQualityState(userId, 'story', 'untracked-window'))!
          .technical
      ).toContainEqual(
        expect.objectContaining({ id: 'captionTiming', result: 'fail' })
      );
    }
  }
);

it.each([false, true])(
  'invalidates old audio on an actual voice-version edit without regenerating visual specifications (lip sync: %s)',
  async (lipsync) => {
    await testDb.insert(schema.creativeEntity).values({
      id: 'actor',
      userId,
      kind: 'character',
      name: 'Maya',
      refs: JSON.stringify(['https://media.test/maya.png']),
    });
    await testDb.insert(schema.directorStoryEntity).values({
      id: 'actor-binding',
      userId,
      storyId: 'story',
      entityId: 'actor',
    });
    const entitySpec = {
      schemaVersion: 1,
      identity: {
        description: 'A fictional adult',
        distinguishingFeatures: 'brown eyes',
      },
      appearances: [
        {
          id: 'coat',
          name: 'Coat',
          description: 'blue coat',
          referenceViews: [
            { id: 'front', angle: 'front', url: 'https://media.test/maya.png' },
          ],
        },
      ],
      voices: [{ locale: 'en', voiceId: 'EXAVITQu4vr4xnSDxMaL' }],
    };
    const firstVoice = await saveCreativeEntityVersion(userId, 'actor', {
      baseRevisionId: null,
      spec: entitySpec,
    });
    const visual = await saveDirectorShotSpec(userId, 'shot', {
      baseRevisionId: null,
      spec: {
        schemaVersion: 1,
        cast: [
          {
            entityId: 'actor',
            entityVersionId: firstVoice.id,
            appearanceId: 'coat',
            referenceViewIds: ['front'],
          },
        ],
        location: null,
        props: [],
        camera: { framing: 'wide', angle: 'eye level', movement: 'static' },
        action: 'Maya stands by the door',
        targetDurationMs: 3000,
        aspectRatio: '16:9',
        continuity: { mode: 'independent' },
      },
    });
    await testDb
      .update(schema.directorShotVersion)
      .set({ shotSpecRevisionId: visual.id })
      .where(eq(schema.directorShotVersion.id, 'v1'));
    const line = {
      id: 'dialogue-line',
      shotId: 'shot',
      entityId: 'actor',
      entityVersionId: firstVoice.id,
      locale: 'en',
      text: 'The envelope is for us.',
      speed: 1,
      offsetMs: 100,
      lipsync,
    };
    const original = await saveDirectorDialogue(userId, 'story', {
      expectedRevision: 0,
      lines: [line],
    });
    if (lipsync)
      await testDb
        .update(schema.directorShotVersion)
        .set({
          resourceMetadata: {
            duration: 3,
            hasAudio: false,
            directorDialogueLineId: line.id,
            directorDialogueAudioRevisionId: original.lines[0].audioRevisionId,
            directorDialoguePerformanceKey: dialoguePerformanceKey(
              original.lines[0]
            ),
          },
        })
        .where(eq(schema.directorShotVersion.id, 'v1'));
    await placedDialogue(original.lines[0], 1);
    await seedPreview('old-voice');
    expect(
      await saveDirectorQualityReview(
        userId,
        'story',
        await observation('old-voice')
      )
    ).toMatchObject({ ok: true, state: { status: 'passed' } });
    const secondVoice = await saveCreativeEntityVersion(userId, 'actor', {
      baseRevisionId: firstVoice.id,
      spec: {
        ...entitySpec,
        voices: [{ locale: 'en', voiceId: 'pNInz6obpgDQGcFmaJgB' }],
      },
    });
    const revised = await saveDirectorDialogue(userId, 'story', {
      expectedRevision: original.revision,
      lines: [{ ...line, entityVersionId: secondVoice.id }],
    });
    expect(revised.lines[0].audioRevisionId).not.toBe(
      original.lines[0].audioRevisionId
    );
    const [unchangedShot] = await testDb
      .select()
      .from(schema.directorShot)
      .where(eq(schema.directorShot.id, 'shot'));
    expect(unchangedShot).toMatchObject({
      currentSpecRevisionId: visual.id,
      activeVersionId: 'v1',
    });
    expect(
      await getDirectorQualityState(userId, 'story', 'old-voice')
    ).toMatchObject({ current: false, status: 'stale' });
    await expect(
      createDirectorExport(userId, 'story', { ...settings, purpose: 'final' })
    ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
    await seedPreview('dirty-audio');
    const dirty = await getDirectorQualityState(userId, 'story', 'dirty-audio');
    expect(dirty!.technical).toContainEqual(
      expect.objectContaining({ id: 'dialogueInputs', result: 'fail' })
    );
    expect(dirty!.technical).toContainEqual(
      expect.objectContaining({ id: 'shotSpecification', result: 'pass' })
    );
    await placedDialogue(revised.lines[0], 2);
    if (lipsync) {
      await seedPreview('new-audio-old-mouth');
      expect(
        (await getDirectorQualityState(userId, 'story', 'new-audio-old-mouth'))!
          .technical
      ).toContainEqual(
        expect.objectContaining({ id: 'dialoguePlacement', result: 'fail' })
      );
      // A new lip-sync video reuses the same visual ShotSpec; no frame is regenerated.
      await testDb
        .update(schema.directorShotVersion)
        .set({
          shotSpecRevisionId: visual.id,
          resourceMetadata: {
            duration: 3,
            hasAudio: false,
            directorDialogueLineId: line.id,
            directorDialogueAudioRevisionId: revised.lines[0].audioRevisionId,
            directorDialoguePerformanceKey: dialoguePerformanceKey(
              revised.lines[0]
            ),
          },
        })
        .where(eq(schema.directorShotVersion.id, 'v2'));
      await testDb
        .update(schema.directorShot)
        .set({ activeVersionId: 'v2' })
        .where(eq(schema.directorShot.id, 'shot'));
    }
    await seedPreview('updated-audio');
    expect(
      await saveDirectorQualityReview(
        userId,
        'story',
        await observation('updated-audio')
      )
    ).toMatchObject({ ok: true, state: { status: 'passed' } });
    expect(
      await createDirectorExport(userId, 'story', {
        ...settings,
        purpose: 'final',
      })
    ).toHaveProperty('exportId');
    expect(await testDb.select().from(schema.directorShotVersion)).toHaveLength(
      2
    );
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
    const captionOnly = await saveDirectorDialogue(userId, 'story', {
      expectedRevision: revised.revision,
      lines: [
        {
          ...line,
          entityVersionId: secondVoice.id,
          captionText: 'The envelope belongs to us.',
        },
      ],
    });
    expect(captionOnly.lines[0].audioRevisionId).toBe(
      revised.lines[0].audioRevisionId
    );
    expect(
      await getDirectorQualityState(userId, 'story', 'updated-audio')
    ).toMatchObject({ status: 'stale' });
    await testDb
      .update(schema.directorClip)
      .set({ text: 'The envelope belongs to us.' })
      .where(eq(schema.directorClip.id, 'caption-2'));
    await seedPreview('caption-only');
    expect(
      await saveDirectorQualityReview(
        userId,
        'story',
        await observation('caption-only')
      )
    ).toMatchObject({ ok: true, state: { status: 'passed' } });
    if (lipsync) {
      await saveDirectorDialogue(userId, 'story', {
        expectedRevision: captionOnly.revision,
        lines: [
          {
            ...line,
            entityVersionId: secondVoice.id,
            captionText: 'The envelope belongs to us.',
            offsetMs: 200,
          },
        ],
      });
      await testDb
        .update(schema.directorClip)
        .set({ timelineStartMs: 200 })
        .where(inArray(schema.directorClip.id, ['voice-2', 'caption-2']));
      await seedPreview('offset-old-mouth');
      expect(
        (await getDirectorQualityState(userId, 'story', 'offset-old-mouth'))!
          .technical
      ).toContainEqual(
        expect.objectContaining({ id: 'dialoguePlacement', result: 'fail' })
      );
    } else {
      await testDb.insert(schema.directorShot).values({
        id: 'second-shot',
        userId,
        storyId: 'story',
        sceneId: 'scene',
        sortOrder: 'a1',
        activeVersionId: 'second-video',
      });
      const secondSpec = await saveDirectorShotSpec(userId, 'second-shot', {
        baseRevisionId: null,
        spec: visual.spec,
      });
      await testDb.insert(schema.directorShotVersion).values({
        id: 'second-video',
        userId,
        storyId: 'story',
        shotId: 'second-shot',
        type: 'video',
        resourceUrl: 'https://media.test/second.mp4',
        shotSpecRevisionId: secondSpec.id,
        resourceMetadata: { duration: 3, hasAudio: false },
      });
      await testDb.insert(schema.directorClip).values({
        id: 'second-picture',
        userId,
        storyId: 'story',
        trackId: 'story:video',
        kind: 'shot',
        shotId: 'second-shot',
        sortOrder: 'a1',
        timelineStartMs: 3000,
        sourceInMs: 0,
        sourceOutMs: 3000,
        volume: 0,
      });
      const moved = await saveDirectorDialogue(userId, 'story', {
        expectedRevision: captionOnly.revision,
        lines: [
          {
            ...line,
            entityVersionId: secondVoice.id,
            captionText: 'The envelope belongs to us.',
            shotId: 'second-shot',
          },
        ],
      });
      expect(moved.lines[0].audioRevisionId).toBe(
        captionOnly.lines[0].audioRevisionId
      );
      await seedPreview('moved-line-old-placement', 6000);
      const movedState = await getDirectorQualityState(
        userId,
        'story',
        'moved-line-old-placement'
      );
      expect(movedState!.technical).toContainEqual(
        expect.objectContaining({ id: 'dialogueInputs', result: 'pass' })
      );
      expect(movedState!.technical).toContainEqual(
        expect.objectContaining({ id: 'dialoguePlacement', result: 'fail' })
      );
      // Manual passes cannot authorize the old audio placement in the first shot.
      expect(
        await saveDirectorQualityReview(
          userId,
          'story',
          await observation('moved-line-old-placement')
        )
      ).toMatchObject({ ok: true, state: { status: 'failed' } });
      await expect(
        createDirectorExport(userId, 'story', { ...settings, purpose: 'final' })
      ).rejects.toBeInstanceOf(DirectorQualityRequiredError);
    }
  }
);

async function modelObservation(): Promise<DirectorQualityReviewInput> {
  const input = await observation();
  return {
    ...input,
    playbackConfirmed: false,
    reviewMethod: 'model_audio_video',
    shots: input.shots.map((s) => ({ ...s, fullPlaybackConfirmed: false })),
    modelEvidence: {
      sourceOutputKey: 'export/preview.mp4',
      sourceSha256: 'a'.repeat(64),
      durationMs: 3000,
      videoFrameCount: 90,
      reviewedFrameCount: 90,
      fullAudioReviewed: true,
      reports: ['model-a', 'model-b'].map((model) => ({
        model,
        requestId: model,
        receiptUrl: `https://media.test/${model}.json`,
        receiptSha256: 'b'.repeat(64),
        verdict: 'pass',
      })),
    },
  };
}
it('accepts complete model evidence without falsely recording human playback', async () => {
  expect(
    await saveDirectorQualityReview(userId, 'story', await modelObservation())
  ).toMatchObject({
    ok: true,
    state: {
      status: 'passed',
      finalGate: { allowed: true },
      review: {
        reviewMethod: 'model_audio_video',
        shots: [{ fullPlaybackConfirmed: false }],
      },
    },
  });
  expect(
    await createDirectorExport(userId, 'story', {
      ...settings,
      purpose: 'final',
    })
  ).toHaveProperty('exportId');
});
it.each([
  'coverage',
  'file',
  'duration',
  'frames',
  'same-model',
  'human-claim',
])('rejects invalid model evidence: %s', async (kind) => {
  const input = await modelObservation();
  const evidence = input.modelEvidence!;
  if (kind === 'coverage') evidence.reviewedFrameCount = 5;
  if (kind === 'file') evidence.sourceOutputKey = 'export/other.mp4';
  if (kind === 'duration') evidence.durationMs = 1000;
  if (kind === 'frames')
    evidence.videoFrameCount = evidence.reviewedFrameCount = 5;
  if (kind === 'same-model')
    evidence.reports[1].model = evidence.reports[0].model;
  if (kind === 'human-claim') input.playbackConfirmed = true;
  expect(await saveDirectorQualityReview(userId, 'story', input)).toMatchObject(
    { ok: false, code: 'validation' }
  );
  expect(await testDb.select().from(schema.directorQualityReview)).toHaveLength(
    0
  );
});
it.each(['fail', 'unknown'] as const)(
  'retains a model %s and blocks final even when observations pass',
  async (verdict) => {
    const input = await modelObservation();
    input.modelEvidence!.reports[1].verdict = verdict;
    expect(
      await saveDirectorQualityReview(userId, 'story', input)
    ).toMatchObject({
      ok: true,
      state: {
        status: verdict === 'fail' ? 'failed' : 'unknown',
        finalGate: { allowed: false },
      },
    });
  }
);
