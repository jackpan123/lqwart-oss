import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import type { DirectorScenePlanInput } from '@/shared/contracts/director-scene-plan';
import type { DirectorShotSpec } from '@/shared/contracts/director-shot-spec';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const {
  saveDirectorScenePlan,
  validateDirectorPlannedShot,
  getDirectorScenePlan,
} = await import('@/shared/models/director-scene-plan');
const { saveCreativeEntityVersion } = await import(
  '@/shared/models/creative-entity-versions'
);
const { saveDirectorShotSpec } = await import(
  '@/shared/models/director-shot-spec'
);
let userId: string;

function plan(): DirectorScenePlanInput {
  const character = {
    anchorId: 'actor',
    appearance: 'blue jacket, same hair',
    pose: 'standing' as const,
    position: 'left of desk',
    eyeline: 'toward the desk',
  };
  return {
    sceneStartMs: 0,
    targetDurationMs: 3000,
    locationAnchorId: 'room',
    shots: [
      {
        shotId: 's1',
        purpose: 'onscreen_dialogue',
        startMs: 0,
        endMs: 1500,
        dialogueClipIds: ['voice'],
        referenceVersionIds: ['frame1'],
        characters: [{ ...character }],
        entryAction: 'already standing',
        exitAction: 'remains standing',
      },
      {
        shotId: 's2',
        purpose: 'reaction',
        startMs: 1500,
        endMs: 3000,
        dialogueClipIds: [],
        referenceVersionIds: ['frame2'],
        characters: [{ ...character }],
        entryAction: 'listens',
        exitAction: 'remains standing',
      },
    ],
  };
}

/** Save real owned specs; these frame rows represent their completed outputs. */
async function versionedPlan() {
  const bindings = [];
  for (const entityId of ['actor', 'room']) {
    const url = `https://media.test/${entityId}.png`;
    await testDb
      .update(schema.creativeEntity)
      .set({ refs: JSON.stringify([url]) })
      .where(eq(schema.creativeEntity.id, entityId));
    const version = await saveCreativeEntityVersion(userId, entityId, {
      baseRevisionId: null,
      spec: {
        schemaVersion: 1,
        identity: { description: entityId, distinguishingFeatures: '' },
        appearances: [
          {
            id: 'default',
            name: 'Default',
            description: entityId === 'actor' ? 'blue jacket' : 'office',
            referenceViews: [{ id: 'front', angle: 'front', url }],
          },
        ],
        voices: [],
      },
    });
    bindings.push({
      entityId,
      entityVersionId: version.id,
      appearanceId: 'default',
      referenceViewIds: ['front'],
    });
  }
  const spec: DirectorShotSpec = {
    schemaVersion: 1,
    cast: [bindings[0]],
    location: bindings[1],
    props: [],
    camera: { framing: 'wide', angle: 'eye level', movement: 'static' },
    action: 'remains standing',
    targetDurationMs: 1500,
    aspectRatio: '16:9',
    continuity: { mode: 'independent' },
  };
  const input = plan();
  for (const shot of input.shots) {
    const revision = await saveDirectorShotSpec(userId, shot.shotId, {
      baseRevisionId: null,
      spec,
    });
    shot.shotSpecRevisionId = revision.id;
    await testDb
      .update(schema.directorShotVersion)
      .set({ shotSpecRevisionId: revision.id })
      .where(eq(schema.directorShotVersion.id, shot.referenceVersionIds[0]));
  }
  return { input, spec };
}

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .insert(schema.directorProject)
    .values({ id: 'p', userId, name: 'film' });
  await testDb
    .insert(schema.directorStory)
    .values({ id: 'story', userId, projectId: 'p' });
  await testDb
    .insert(schema.directorScene)
    .values({ id: 'scene', userId, storyId: 'story', sortOrder: 'a0' });
  await testDb.insert(schema.directorShot).values([
    { id: 's1', userId, storyId: 'story', sceneId: 'scene', sortOrder: 'a0' },
    { id: 's2', userId, storyId: 'story', sceneId: 'scene', sortOrder: 'a1' },
  ]);
  await testDb.insert(schema.directorShotVersion).values([
    {
      id: 'frame1',
      userId,
      storyId: 'story',
      shotId: 's1',
      type: 'image',
      resourceUrl: 'https://media.test/frame1.png',
    },
    {
      id: 'frame2',
      userId,
      storyId: 'story',
      shotId: 's2',
      type: 'image',
      resourceUrl: 'https://media.test/frame2.png',
    },
  ]);
  await testDb.insert(schema.creativeEntity).values([
    { id: 'room', userId, kind: 'world', name: 'office' },
    { id: 'actor', userId, kind: 'character', name: 'lead' },
  ]);
  await testDb.insert(schema.directorStoryEntity).values([
    { id: 'bind-room', userId, storyId: 'story', entityId: 'room' },
    { id: 'bind-actor', userId, storyId: 'story', entityId: 'actor' },
  ]);
  await testDb.insert(schema.mediaAsset).values({
    id: 'audio',
    ownerId: userId,
    r2Key: 'voice.mp3',
    contentType: 'audio/mpeg',
    durationMs: 1200,
  });
  await testDb.insert(schema.directorClip).values({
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
  });
});

it('persists blocking and measured audio, validates only the selected source and speaking purpose', async () => {
  const saved = await saveDirectorScenePlan(userId, 'story', 'scene', plan());
  expect(saved).toMatchObject({
    ok: true,
    plan: { audio: [{ clipId: 'voice', durationMs: 1200, startMs: 100 }] },
  });
  expect(await getDirectorScenePlan(userId, 'story', 'scene')).toMatchObject({
    version: 1,
    targetDurationMs: 3000,
  });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/frame1.png',
    })
  ).toMatchObject({ ok: true, planned: true });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/frame2.png',
    })
  ).toMatchObject({ ok: false, issues: [{ code: 'unplanned_start_frame' }] });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'lipsync',
      audioUrl: 'https://media.test/voice.mp3',
    })
  ).toMatchObject({ ok: true, planned: true });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's2', {
      operation: 'lipsync',
      audioUrl: 'https://media.test/voice.mp3',
    })
  ).toMatchObject({ ok: false, issues: [{ code: 'not_onscreen_speaker' }] });
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it('keeps legacy scenes usable until strict planning is explicitly requested', async () => {
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
    })
  ).toEqual({ ok: true, planned: false });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      requirePlan: true,
    })
  ).toMatchObject({ ok: false, issues: [{ code: 'plan_required' }] });
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({ ok: true });
  const saved = await getDirectorScenePlan(userId, 'story', 'scene');
  expect(
    saved?.shots.every((shot) => shot.shotSpecRevisionId === undefined)
  ).toBe(true);
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/frame1.png',
      requirePlan: true,
    })
  ).toMatchObject({ ok: true, planned: true });
});

it('saves each owned current specification and validates its own starting frame before generation', async () => {
  const { input } = await versionedPlan();
  expect(input.shots[0].shotSpecRevisionId).not.toBe(
    input.shots[1].shotSpecRevisionId
  );
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject({ ok: true, plan: { shots: input.shots } });
  expect((await getDirectorScenePlan(userId, 'story', 'scene'))?.shots).toEqual(
    input.shots
  );
  for (const [index, shot] of input.shots.entries())
    expect(
      await validateDirectorPlannedShot(userId, 'story', shot.shotId, {
        operation: 'video',
        imageUrl: `https://media.test/frame${index + 1}.png`,
        requirePlan: true,
      })
    ).toMatchObject({ ok: true, planned: true, shot });
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it.each(['different-shot-spec', 'different-shot-frame', 'missing-spec'])(
  'rejects %s without overwriting the accepted scene plan',
  async (mismatch) => {
    const { input } = await versionedPlan();
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', input)
    ).toMatchObject({ ok: true });
    const accepted = await getDirectorScenePlan(userId, 'story', 'scene');
    const invalid = structuredClone(input);
    if (mismatch === 'different-shot-spec')
      invalid.shots[0].shotSpecRevisionId = input.shots[1].shotSpecRevisionId;
    else if (mismatch === 'different-shot-frame')
      invalid.shots[0].referenceVersionIds = ['frame2'];
    else delete invalid.shots[0].shotSpecRevisionId;
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', invalid)
    ).toMatchObject({
      ok: false,
      issues: [
        {
          code:
            mismatch === 'different-shot-frame'
              ? 'stale_reference_spec'
              : 'stale_shot_spec',
          shotIds: ['s1'],
        },
      ],
    });
    expect(await getDirectorScenePlan(userId, 'story', 'scene')).toEqual(
      accepted
    );
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
  }
);

it('rechecks saved plans after a spec edit and requires both its current revision and a new matching frame', async () => {
  const { input, spec } = await versionedPlan();
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject({ ok: true });
  const accepted = await getDirectorScenePlan(userId, 'story', 'scene');
  const next = await saveDirectorShotSpec(userId, 's1', {
    baseRevisionId: input.shots[0].shotSpecRevisionId!,
    spec: { ...spec, action: 'turns toward the door' },
  });
  const stale = {
    ok: false,
    issues: [
      { code: 'stale_shot_spec', shotIds: ['s1'] },
      { code: 'stale_reference_spec', shotIds: ['s1'] },
    ],
  };
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject(stale);
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/frame1.png',
    })
  ).toMatchObject(stale);
  input.shots[0].shotSpecRevisionId = next.id;
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'stale_reference_spec', shotIds: ['s1'] }],
  });
  expect(await getDirectorScenePlan(userId, 'story', 'scene')).toEqual(
    accepted
  );
  await testDb.insert(schema.directorShotVersion).values({
    id: 'new-frame',
    userId,
    storyId: 'story',
    shotId: 's1',
    type: 'image',
    resourceUrl: 'https://media.test/new-frame.png',
    shotSpecRevisionId: next.id,
  });
  input.shots[0].referenceVersionIds = ['new-frame'];
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject({ ok: true });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/new-frame.png',
    })
  ).toMatchObject({
    ok: true,
    planned: true,
    shot: { shotSpecRevisionId: next.id, referenceVersionIds: ['new-frame'] },
  });
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it('cannot save or use another user’s scene, even with valid ids', async () => {
  const other = await seedUser(testDb);
  expect(
    await saveDirectorScenePlan(other, 'story', 'scene', plan())
  ).toMatchObject({ ok: false });
  expect(await getDirectorScenePlan(other, 'story', 'scene')).toBeNull();
  expect(
    await validateDirectorPlannedShot(other, 'story', 's1', {
      operation: 'video',
    })
  ).toMatchObject({ ok: false });
  await testDb
    .update(schema.mediaAsset)
    .set({ ownerId: other })
    .where(eq(schema.mediaAsset.id, 'audio'));
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({
    ok: false,
    issues: expect.arrayContaining([
      {
        code: 'unmeasured_audio',
        message: expect.any(String),
        shotIds: ['s1'],
      },
    ]),
  });
});

it('refuses a reference deleted after saving before a paid generation can start', async () => {
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({ ok: true });
  await testDb
    .update(schema.directorShotVersion)
    .set({ deletedAt: new Date() })
    .where(eq(schema.directorShotVersion.id, 'frame1'));
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/frame1.png',
    })
  ).toMatchObject({
    ok: false,
    issues: expect.arrayContaining([
      {
        code: 'invalid_reference',
        message: expect.any(String),
        shotIds: ['s1'],
      },
    ]),
  });
});

it('rejects invented clip durations and a speaking line outside the planned shot', async () => {
  await testDb
    .update(schema.directorClip)
    .set({ durationMs: 500 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({
    ok: false,
    issues: expect.arrayContaining([
      {
        code: 'audio_duration_mismatch',
        message: expect.any(String),
        shotIds: ['s1'],
      },
    ]),
  });
  await testDb
    .update(schema.directorClip)
    .set({ durationMs: 1200, timelineStartMs: 800 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({
    ok: false,
    issues: expect.arrayContaining([
      {
        code: 'dialogue_outside_shot',
        message: expect.any(String),
        shotIds: ['s1'],
      },
    ]),
  });
});

it('invalidates saved timing when an audio clip is moved', async () => {
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({ ok: true });
  await testDb
    .update(schema.directorClip)
    .set({ timelineStartMs: 200 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'lipsync',
      audioUrl: 'https://media.test/voice.mp3',
    })
  ).toMatchObject({ ok: false, issues: [{ code: 'stale_audio' }] });
});

it('requires an explicit posture transition, and still flags it for actual playback', async () => {
  const changed = plan();
  changed.shots[1].characters[0].pose = 'seated';
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', changed)
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'pose_transition_missing', shotIds: ['s1', 's2'] }],
  });
  changed.shots[1].characters[0].transition = {
    fromPose: 'standing',
    toPose: 'seated',
    description: 'pulls back the chair and sits',
  };
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', changed)
  ).toMatchObject({
    ok: true,
    warnings: [
      { code: 'pose_transition_needs_playback', shotIds: ['s1', 's2'] },
    ],
  });
});

it('does not permit an off-screen line to extend past the complete scene', async () => {
  const changed = plan();
  changed.shots[0].purpose = 'reaction';
  changed.shots[0].dialogueClipIds = [];
  changed.shots[1].purpose = 'voiceover';
  changed.shots[1].dialogueClipIds = ['voice'];
  await testDb
    .update(schema.directorClip)
    .set({ timelineStartMs: 2500 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', changed)
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'dialogue_outside_scene', shotIds: ['s2'] }],
  });
});

it('rejects trimmed audio even when the stale duration field still equals the full recording', async () => {
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({ ok: true });
  await testDb
    .update(schema.directorClip)
    .set({ sourceInMs: 100, sourceOutMs: 1100 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'lipsync',
      audioUrl: 'https://media.test/voice.mp3',
    })
  ).toMatchObject({
    ok: false,
    issues: expect.arrayContaining([
      {
        code: 'audio_duration_mismatch',
        message: expect.any(String),
        shotIds: ['s1'],
      },
    ]),
  });
});

it('records and detects source-window edits even when they retain the complete recording', async () => {
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({
    ok: true,
    plan: { audio: [{ sourceInMs: 0, sourceOutMs: null, speed: 1 }] },
  });
  await testDb
    .update(schema.directorClip)
    .set({ sourceOutMs: 1200 })
    .where(eq(schema.directorClip.id, 'voice'));
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'lipsync',
      audioUrl: 'https://media.test/voice.mp3',
    })
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'stale_audio' }],
  });
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', plan())
  ).toMatchObject({ ok: true });
});

it('rejects two complete speaking recordings on one shot before either lip-sync pass can replace the other', async () => {
  await testDb.insert(schema.mediaAsset).values({
    id: 'audio-two',
    ownerId: userId,
    r2Key: 'voice-two.mp3',
    contentType: 'audio/mpeg',
    durationMs: 1200,
  });
  await testDb.insert(schema.directorClip).values({
    id: 'voice-two',
    userId,
    storyId: 'story',
    trackId: 'story:vo',
    kind: 'resource',
    resourceUrl: 'https://media.test/voice-two.mp3',
    resourceType: 'audio',
    sortOrder: 'a1',
    timelineStartMs: 1500,
    durationMs: 1200,
  });
  const changed = plan();
  changed.targetDurationMs = 4500;
  changed.shots[0].endMs = 3000;
  changed.shots[0].dialogueClipIds.push('voice-two');
  changed.shots[1].startMs = 3000;
  changed.shots[1].endMs = 4500;
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', changed)
  ).toMatchObject({
    ok: false,
    issues: [
      {
        code: 'multiple_onscreen_dialogue',
        message: expect.stringContaining(
          'Combine its lines into one audio clip or split them into separate shots'
        ),
        shotIds: ['s1'],
      },
    ],
  });
  expect(await getDirectorScenePlan(userId, 'story', 'scene')).toBeNull();
  expect(await testDb.select().from(schema.job)).toHaveLength(0);

  // Several off-screen lines may legitimately play over one continuous insert.
  changed.shots[0].purpose = 'voiceover';
  const saved = await saveDirectorScenePlan(userId, 'story', 'scene', changed);
  expect(saved).toMatchObject({ ok: true });
  if (!saved.ok) throw new Error('Expected a valid off-screen plan');
  // Revalidate persisted plans too: an older plan must not bypass the new gate.
  saved.plan.shots[0].purpose = 'onscreen_dialogue';
  await testDb
    .update(schema.directorScene)
    .set({ productionPlan: saved.plan })
    .where(eq(schema.directorScene.id, 'scene'));
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'lipsync',
      audioUrl: 'https://media.test/voice.mp3',
    })
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'multiple_onscreen_dialogue', shotIds: ['s1'] }],
  });
});

function selectedPlan(): DirectorScenePlanInput {
  const input = plan();
  input.shots = [{ ...input.shots[0], endMs: input.targetDurationMs }];
  return input;
}

it('allows an unedited scene to plan a subset without deleting parked comparison shots or versions', async () => {
  const saved = await saveDirectorScenePlan(
    userId,
    'story',
    'scene',
    selectedPlan()
  );
  expect(saved).toMatchObject({
    ok: true,
    plan: { shots: [{ shotId: 's1' }] },
  });
  expect(
    await testDb
      .select({
        id: schema.directorShot.id,
        deletedAt: schema.directorShot.deletedAt,
      })
      .from(schema.directorShot)
  ).toEqual([
    { id: 's1', deletedAt: null },
    { id: 's2', deletedAt: null },
  ]);
  expect(await testDb.select().from(schema.directorShotVersion)).toHaveLength(
    2
  );
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's1', {
      operation: 'video',
      imageUrl: 'https://media.test/frame1.png',
    })
  ).toMatchObject({ ok: true, planned: true });
  expect(
    await validateDirectorPlannedShot(userId, 'story', 's2', {
      operation: 'video',
      imageUrl: 'https://media.test/frame2.png',
    })
  ).toMatchObject({ ok: false, issues: [{ code: 'shot_not_planned' }] });
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it.each(['shot', 'image', 'video'] as const)(
  'rejects omitting a shot actually used by a %s picture, including revalidation before generation',
  async (type) => {
    const input = selectedPlan();
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', input)
    ).toMatchObject({ ok: true });
    await testDb.insert(schema.directorClip).values({
      id: 'used-picture',
      userId,
      storyId: 'story',
      trackId: 'story:video',
      kind: type === 'shot' ? 'shot' : 'resource',
      shotId: 's2',
      resourceType: type === 'shot' ? null : type,
      resourceUrl:
        type === 'shot'
          ? null
          : `https://media.test/used.${type === 'image' ? 'png' : 'mp4'}`,
      sortOrder: 'a0',
      timelineStartMs: 1500,
      durationMs: 500,
      sourceInMs: type === 'image' ? null : 1000,
      sourceOutMs: type === 'image' ? null : 2000,
      speed: type === 'image' ? 1 : 2,
    });
    const expected = {
      ok: false,
      issues: [{ code: 'incomplete_scene', shotIds: ['s2'] }],
    };
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', input)
    ).toMatchObject(expected);
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'video',
        imageUrl: 'https://media.test/frame1.png',
      })
    ).toMatchObject(expected);
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
  }
);

it('ignores deleted pictures and pictures outside the scene window while checking real trimmed overlap', async () => {
  const input = selectedPlan();
  await testDb.insert(schema.directorClip).values([
    {
      id: 'outside-picture',
      userId,
      storyId: 'story',
      trackId: 'story:video',
      kind: 'shot',
      shotId: 's2',
      sortOrder: 'a0',
      timelineStartMs: 3000,
      sourceInMs: 1000,
      sourceOutMs: 2000,
      speed: 2,
    },
    {
      id: 'deleted-picture',
      userId,
      storyId: 'story',
      trackId: 'story:video',
      kind: 'shot',
      shotId: 's2',
      sortOrder: 'a1',
      timelineStartMs: 1000,
      durationMs: 500,
      deletedAt: new Date(),
    },
  ]);
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject({ ok: true });
  await testDb
    .update(schema.directorClip)
    .set({ timelineStartMs: 2999 })
    .where(eq(schema.directorClip.id, 'outside-picture'));
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', input)
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'incomplete_scene', shotIds: ['s2'] }],
  });
});

it('still requires a complete consecutive scene window and rejects ids from another scene', async () => {
  const incomplete = selectedPlan();
  incomplete.shots[0].endMs = 2000;
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', incomplete)
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'duration_mismatch' }],
  });
  await testDb
    .insert(schema.directorScene)
    .values({ id: 'other-scene', userId, storyId: 'story', sortOrder: 'a1' });
  await testDb.insert(schema.directorShot).values({
    id: 'other-shot',
    userId,
    storyId: 'story',
    sceneId: 'other-scene',
    sortOrder: 'a0',
  });
  const invalid = selectedPlan();
  invalid.shots[0].shotId = 'other-shot';
  expect(
    await saveDirectorScenePlan(userId, 'story', 'scene', invalid)
  ).toMatchObject({
    ok: false,
    issues: [{ code: 'invalid_shot', shotIds: ['other-shot'] }],
  });
});

it('builds a prepared episode scene from reviewed frames and measured placed audio', async () => {
  const { input } = await versionedPlan();
  const [run] = await testDb
    .insert(schema.directorProductionRun)
    .values({
      id: 'run',
      userId,
      storyId: 'story',
      billingOwnerType: 'user',
      billingOwnerId: userId,
      requestKey: 'episode',
      requestHash: 'hash',
      settings: {},
      budgetLimit: 100,
    })
    .returning();
  await testDb.insert(schema.directorEpisodePreparation).values({
    id: 'prep',
    userId,
    storyId: 'story',
    inputHash: 'hash',
    manifest: {},
    progress: {},
    budgetStartedAt: new Date(),
    runId: 'run',
    state: 'running',
  });
  for (const shot of input.shots)
    await testDb.insert(schema.directorProductionStep).values({
      id: `frame-${shot.shotId}`,
      runId: run.id,
      shotId: shot.shotId,
      shotSpecRevisionId: shot.shotSpecRevisionId,
      subjectId: shot.shotId,
      stage: 'frame_review',
      status: 'succeeded',
      input: {},
      inputHash: 'hash',
      output: {
        type: 'shot_version',
        versionId: shot.referenceVersionIds[0],
        url: 'https://media.test/frame.png',
      },
    });
  await testDb.insert(schema.directorProductionStep).values({
    id: 'placement',
    runId: run.id,
    shotId: 's1',
    subjectId: 'voice',
    stage: 'dialogue_placement',
    status: 'succeeded',
    input: {},
    inputHash: 'hash',
    output: {
      type: 'placement',
      clipId: 'voice',
      startMs: 100,
      endMs: 1300,
      captionClipId: null,
    },
  });
  const { buildEpisodeScenePlans } = await import(
    '@/shared/models/director-episode-scene-plan'
  );
  const plans = await buildEpisodeScenePlans(run, input.shots);
  expect(plans).toMatchObject([
    {
      sceneId: 'scene',
      plan: {
        targetDurationMs: 3000,
        audio: [{ clipId: 'voice', durationMs: 1200 }],
        shots: [
          {
            shotId: 's1',
            referenceVersionIds: ['frame1'],
            dialogueClipIds: ['voice'],
          },
          { shotId: 's2', referenceVersionIds: ['frame2'] },
        ],
      },
    },
  ]);
  await testDb
    .update(schema.directorShotVersion)
    .set({ deletedAt: new Date() })
    .where(eq(schema.directorShotVersion.id, 'frame1'));
  await expect(buildEpisodeScenePlans(run, input.shots)).rejects.toThrow(
    'reference'
  );
});

/* ------------------------------------------------------------------ */
/* LQW-326:生成单位按模式 —— 旧计划(没有 mode)原样按逐镜               */
/* ------------------------------------------------------------------ */

/** 2026-10 之前落库的逐镜计划原文:没有 mode、没有 segment。 */
const LEGACY_STORED_PLAN = {
  sceneStartMs: 0,
  targetDurationMs: 3000,
  locationAnchorId: 'room',
  shots: [
    {
      shotId: 's1',
      purpose: 'onscreen_dialogue',
      startMs: 0,
      endMs: 1500,
      dialogueClipIds: ['voice'],
      referenceVersionIds: ['frame1'],
      characters: [
        {
          anchorId: 'actor',
          appearance: 'blue jacket, same hair',
          pose: 'standing',
          position: 'left of desk',
          eyeline: 'toward the desk',
        },
      ],
      entryAction: 'already standing',
      exitAction: 'remains standing',
    },
  ],
  version: 1,
  savedAt: '2026-10-01T00:00:00.000Z',
  audio: [
    {
      clipId: 'voice',
      url: 'https://media.test/voice.mp3',
      startMs: 100,
      durationMs: 1200,
      sourceInMs: 0,
      sourceOutMs: null,
      speed: 1,
    },
  ],
};

async function setStoryboardPlan(mode: 'multi_ref' | 'grid') {
  await testDb
    .update(schema.directorStory)
    .set({
      storyboardPlan: {
        mode,
        videoModelSlug: 'seedance-2.5',
        resolution: '720p',
      },
    })
    .where(eq(schema.directorStory.id, 'story'));
}

async function giveAnchorsImages() {
  for (const entityId of ['actor', 'room'])
    await testDb
      .update(schema.creativeEntity)
      .set({ refs: JSON.stringify([`https://media.test/${entityId}.png`]) })
      .where(eq(schema.creativeEntity.id, entityId));
}

/** 两段各 2 秒的多图参考计划(无首帧版本、无测量对白)。 */
function segmentPlan(): DirectorScenePlanInput {
  const base = plan();
  return {
    ...base,
    targetDurationMs: 4000,
    shots: base.shots.map((shot, i) => ({
      ...shot,
      startMs: i * 2000,
      endMs: (i + 1) * 2000,
      dialogueClipIds: [],
      referenceVersionIds: [],
      segment: {
        cuts: [
          {
            index: 1,
            framing: '全景',
            camera: '固定机位平视',
            action: '林晚在柜台后擦拭台面',
          },
        ],
        durationSec: 2,
      },
    })),
  };
}

describe('LQW-326 legacy per-shot plans', () => {
  it('parses a stored plan without mode verbatim and treats it as per-shot', async () => {
    const { parseDirectorScenePlan } = await import(
      '@/shared/contracts/director-scene-plan'
    );
    const parsed = parseDirectorScenePlan(
      JSON.parse(JSON.stringify(LEGACY_STORED_PLAN))
    );
    expect(parsed).toEqual(LEGACY_STORED_PLAN);
    expect(parsed && 'mode' in parsed).toBe(false);
    const { resolveDirectorPlanMode } = await import(
      '@/shared/models/director-scene-plan'
    );
    expect(resolveDirectorPlanMode(parsed?.mode, null)).toBe('per_shot');
    expect(
      resolveDirectorPlanMode(parsed?.mode, {
        mode: 'grid',
        videoModelSlug: 'seedance-2.5',
        resolution: '720p',
      })
    ).toBe('per_shot');
  });

  it('still blocks a missing starting-frame version and a missing pose transition on per-shot plans', async () => {
    const missing = plan();
    missing.shots[1].referenceVersionIds = [];
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', missing)
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'reference_required', shotIds: ['s2'] }],
    });
    const posed = plan();
    posed.shots[1].characters[0].pose = 'seated';
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', posed)
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'pose_transition_missing', shotIds: ['s1', 's2'] }],
    });
    /* 存下的逐镜计划不带 mode,出片仍要计划里选中的首帧。 */
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', plan())
    ).toMatchObject({ ok: true });
    expect(
      'mode' in ((await getDirectorScenePlan(userId, 'story', 'scene')) ?? {})
    ).toBe(false);
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'video',
      })
    ).toMatchObject({ ok: false, issues: [{ code: 'unplanned_start_frame' }] });
  });

  it('keeps a stored plan without mode per-shot after the story later picks 多图参考', async () => {
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', plan())
    ).toMatchObject({ ok: true });
    await setStoryboardPlan('multi_ref');
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'video',
      })
    ).toMatchObject({ ok: false, issues: [{ code: 'unplanned_start_frame' }] });
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'video',
        imageUrl: 'https://media.test/frame1.png',
      })
    ).toMatchObject({ ok: true, planned: true, mode: 'per_shot' });
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'lipsync',
        audioUrl: 'https://media.test/voice.mp3',
      })
    ).toMatchObject({ ok: true, planned: true, mode: 'per_shot' });
  });

  it('keeps an explicit per-shot plan strict even after the story picks 多图参考', async () => {
    await setStoryboardPlan('multi_ref');
    const posed = { ...plan(), mode: 'per_shot' as const };
    posed.shots[1].characters[0].pose = 'seated';
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', posed)
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'pose_transition_missing' }],
    });
    const segmented = await saveDirectorScenePlan(userId, 'story', 'scene', {
      ...segmentPlan(),
      mode: 'per_shot',
    });
    expect(segmented.ok).toBe(false);
    expect(!segmented.ok && segmented.issues.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        'reference_required',
        'segment_requires_multi_ref',
      ])
    );
  });
});

describe('LQW-326 multi-reference segment plans', () => {
  const validSegments = segmentPlan;

  it('saves without frame versions or measured dialogue and resolves reference images server-side', async () => {
    await setStoryboardPlan('multi_ref');
    await giveAnchorsImages();
    const input = validSegments();
    /* LLM 给的 URL 不收:服务端按锚点重写。 */
    input.shots[0].segment!.referenceImages = [
      {
        role: 'scene',
        anchorId: 'room',
        name: 'x',
        url: 'https://evil.test/x.png',
      },
    ];
    input.shots[1].characters[0].pose = 'seated';
    const saved = await saveDirectorScenePlan(userId, 'story', 'scene', input);
    expect(saved).toMatchObject({
      ok: true,
      plan: { mode: 'multi_ref', audio: [] },
      warnings: [{ code: 'pose_transition_missing' }],
    });
    const stored = await getDirectorScenePlan(userId, 'story', 'scene');
    expect(stored?.mode).toBe('multi_ref');
    expect(stored?.shots[0].segment?.referenceImages).toEqual([
      {
        role: 'scene',
        anchorId: 'room',
        name: 'office',
        url: 'https://media.test/room.png',
      },
      {
        role: 'character',
        anchorId: 'actor',
        name: 'lead',
        url: 'https://media.test/actor.png',
      },
    ]);
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'video',
        requirePlan: true,
      })
    ).toMatchObject({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: { shotId: 's1', segment: { durationSec: 2 } },
    });
    expect(
      await validateDirectorPlannedShot(userId, 'story', 's1', {
        operation: 'lipsync',
        audioUrl: 'https://media.test/voice.mp3',
      })
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'multi_ref_lipsync' }],
    });
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
  });

  it('keeps ownership, location/character, timing and duration checks', async () => {
    await setStoryboardPlan('multi_ref');
    await giveAnchorsImages();
    const gap = validSegments();
    gap.shots[1].startMs = 2500;
    gap.shots[1].endMs = 4500;
    gap.targetDurationMs = 4500;
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', gap)
    ).toMatchObject({ ok: false, issues: [{ code: 'invalid_timing' }] });
    const total = validSegments();
    total.targetDurationMs = 5000;
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', total)
    ).toMatchObject({ ok: false, issues: [{ code: 'duration_mismatch' }] });
    const location = validSegments();
    location.locationAnchorId = 'actor';
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', location)
    ).toMatchObject({ ok: false, issues: [{ code: 'invalid_location' }] });
    const character = validSegments();
    character.shots[0].characters[0].anchorId = 'room';
    const rejected = await saveDirectorScenePlan(
      userId,
      'story',
      'scene',
      character
    );
    expect(rejected.ok).toBe(false);
    expect(!rejected.ok && rejected.issues.map((item) => item.code)).toContain(
      'invalid_character'
    );
    const missingSegment = validSegments();
    delete missingSegment.shots[0].segment;
    expect(
      await saveDirectorScenePlan(userId, 'story', 'scene', missingSegment)
    ).toMatchObject({ ok: false, issues: [{ code: 'segment_missing' }] });
  });
});
