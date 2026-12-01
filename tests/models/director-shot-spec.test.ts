import { and, eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import * as schema from '@/config/db/schema.postgres';
import type {
  CreativeEntityVersionSpec,
  DirectorShotSpec,
} from '@/shared/contracts/director-shot-spec';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const {
  saveCreativeEntityVersion,
  listCreativeEntityVersions,
  getVersionedDialogueVoice,
  ensureDialogueVoiceVersion,
} = await import('@/shared/models/creative-entity-versions');
const { resolveDialogueVoice } = await import('@/shared/models/director-voice');
const {
  saveDirectorShotSpec,
  getDirectorShotSpec,
  prepareDirectorShotGeneration,
} = await import('@/shared/models/director-shot-spec');
const { activateDirectorResult, prepareDirectorResultActivation } =
  await import('@/shared/models/director-version-activation');
const { deleteCreativeEntity } = await import(
  '@/shared/models/creative-entity'
);
const { deleteUserVoice, UserVoiceInUseError } = await import(
  '@/shared/models/user-voices'
);
let userId: string;
const entitySpec = (id: string): CreativeEntityVersionSpec => ({
  schemaVersion: 1,
  identity: { description: id, distinguishingFeatures: 'same identity' },
  appearances: [
    {
      id: 'casual',
      name: 'Casual',
      description: 'blue jacket',
      referenceViews: [
        { id: 'front', angle: 'front', url: `https://media.test/${id}.png` },
      ],
    },
  ],
  voices: [],
});
async function shotSpec(): Promise<DirectorShotSpec> {
  const actor = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: null,
    spec: entitySpec('actor'),
  });
  const room = await saveCreativeEntityVersion(userId, 'room', {
    baseRevisionId: null,
    spec: entitySpec('room'),
  });
  const second = await saveCreativeEntityVersion(userId, 'actor-b', {
    baseRevisionId: null,
    spec: entitySpec('actor-b'),
  });
  const binding = (entityId: string, entityVersionId: string) => ({
    entityId,
    entityVersionId,
    appearanceId: 'casual',
    referenceViewIds: ['front'],
  });
  return {
    schemaVersion: 1,
    cast: [binding('actor', actor.id), binding('actor-b', second.id)],
    location: binding('room', room.id),
    props: [],
    camera: { framing: 'wide', angle: 'eye level', movement: 'static' },
    action: 'actor opens the door',
    targetDurationMs: 5000,
    aspectRatio: '16:9',
    continuity: { mode: 'independent' },
  };
}
const inputSchema = z.looseObject({
  prompt: z.string(),
  imageUrls: z.array(z.string()).optional(),
});
const prepare = (
  input: Record<string, unknown> = { prompt: 'A scene' },
  extra = {}
) =>
  prepareDirectorShotGeneration({
    userId,
    storyId: 'story',
    shotId: 'shot',
    tool: 'create-image',
    input,
    inputSchema,
    referenceImages: { field: 'imageUrls', max: 8 },
    ...extra,
  });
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
  await testDb.insert(schema.directorShot).values({
    id: 'shot',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a0',
  });
  await testDb.insert(schema.creativeEntity).values(
    ['actor', 'actor-b', 'room', 'room-b'].map((id) => ({
      id,
      userId,
      kind: id.startsWith('actor') ? 'character' : 'world',
      name: id,
      refs: JSON.stringify([`https://media.test/${id}.png`]),
    }))
  );
  await testDb.insert(schema.directorStoryEntity).values(
    ['actor', 'actor-b', 'room', 'room-b'].map((entityId) => ({
      id: `bind-${entityId}`,
      userId,
      storyId: 'story',
      entityId,
    }))
  );
});

it('persists immutable versions, deduplicates retries and rejects stale edits or foreign refs', async () => {
  const spec = entitySpec('actor');
  const v1 = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: null,
    spec,
  });
  expect(
    (
      await saveCreativeEntityVersion(userId, 'actor', {
        baseRevisionId: null,
        spec,
      })
    ).id
  ).toBe(v1.id);
  await testDb
    .update(schema.creativeEntity)
    .set({ name: 'Renamed library entry' })
    .where(eq(schema.creativeEntity.id, 'actor'));
  expect(
    (
      await saveCreativeEntityVersion(userId, 'actor', {
        baseRevisionId: null,
        spec,
      })
    ).id
  ).toBe(v1.id);
  const changed = structuredClone(spec);
  changed.identity.description = 'updated identity';
  const v2 = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: v1.id,
    spec: changed,
  });
  expect(v2.revision).toBe(2);
  await expect(
    saveCreativeEntityVersion(userId, 'actor', { baseRevisionId: v1.id, spec })
  ).rejects.toMatchObject({ code: 'conflict' });
  const foreign = structuredClone(changed);
  foreign.appearances[0].referenceViews[0].url =
    'https://media.test/foreign.png';
  await expect(
    saveCreativeEntityVersion(userId, 'actor', {
      baseRevisionId: v2.id,
      spec: foreign,
    })
  ).rejects.toThrow('saved on this character');
  expect(
    (await listCreativeEntityVersions(userId, 'actor')).versions.find(
      (v) => v.id === v1.id
    )?.spec
  ).toEqual({ ...spec, identity: { ...spec.identity, name: 'actor' } });
  await expect(deleteCreativeEntity(userId, 'actor')).rejects.toMatchObject({
    code: 'conflict',
  });
});

it('saves specs without frames and compiles frozen owned references before any paid job', async () => {
  const spec = await shotSpec();
  const v1 = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  expect(
    (await saveDirectorShotSpec(userId, 'shot', { baseRevisionId: null, spec }))
      .id
  ).toBe(v1.id);
  const compiled = await prepare();
  expect(compiled.input.imageUrls).toEqual([
    'https://media.test/actor.png',
    'https://media.test/actor-b.png',
    'https://media.test/room.png',
  ]);
  expect(compiled.referenceManifest).toHaveLength(3);
  expect(compiled.input.toolParams).toMatchObject({
    directorShotSpecRevisionId: v1.id,
    directorStoryId: 'story',
    directorShotId: 'shot',
  });
  expect(compiled.input.prompt).toContain('blue jacket');
  expect(compiled.input.prompt).toContain('Name: actor.');
  await expect(
    prepare(undefined, { referenceImages: { field: 'imageUrls', max: 2 } })
  ).rejects.toThrow('all 3 required');
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
  const changed = { ...spec, action: 'actor sits down' };
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: v1.id,
    spec: changed,
  });
  expect(
    (await prepare(undefined, { shotSpecRevisionId: v1.id })).input.prompt
  ).toContain('actor opens the door');
  await expect(
    saveDirectorShotSpec(userId, 'shot', { baseRevisionId: v1.id, spec })
  ).rejects.toMatchObject({ code: 'conflict' });
});

it('freezes an explicit initial state and keeps subsequent motion out of the starting-frame prompt', async () => {
  const spec = await shotSpec();
  spec.initialState =
    'The actor stands still in a fully worn blue coat beside an empty sofa.';
  spec.action =
    'The actor removes the coat and places it on the sofa, then walks to the window.';
  spec.camera.movement = 'Track the actor towards the window';
  const first = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  const image = await prepare({ prompt: spec.action });
  expect(image.input.prompt).toContain(spec.initialState);
  expect(image.input.prompt).not.toContain(spec.action);
  expect(image.input.prompt).not.toContain(spec.camera.movement);
  expect(image.referenceManifest).toHaveLength(3);
  expect(String(image.input.prompt).split(spec.initialState)).toHaveLength(2);
  expect(image.input.prompt).toContain(
    'set design, materials and spatial continuity only'
  );
  expect(image.input.prompt).toContain('not pose, crop or background');
  expect(String(image.input.prompt).endsWith(spec.initialState)).toBe(true);
  const rework = await prepare({
    prompt: `${spec.initialState}\nRework observations: crop above waist.`,
  });
  expect(String(rework.input.prompt).split(spec.initialState)).toHaveLength(2);
  expect(rework.input.prompt).toContain(
    'Rework observations: crop above waist.'
  );
  await testDb.insert(schema.directorShotVersion).values({
    id: 'initial-frame',
    userId,
    storyId: 'story',
    shotId: 'shot',
    type: 'image',
    resourceUrl: 'https://media.test/initial.png',
    shotSpecRevisionId: first.id,
  });
  const video = await prepare(
    { prompt: spec.action, imageUrls: ['https://media.test/initial.png'] },
    { tool: 'animate-video' }
  );
  expect(video.input.prompt).toContain(spec.action);
  expect(video.input.prompt).toContain(spec.camera.movement);
  const next = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: first.id,
    spec: {
      ...spec,
      initialState: 'The actor is seated with coat fully worn.',
    },
  });
  expect(next.id).not.toBe(first.id);
  expect(
    (await getDirectorShotSpec(userId, 'story', 'shot', first.id))?.spec
      .initialState
  ).toBe(spec.initialState);
  await expect(
    prepare(
      { prompt: spec.action, imageUrls: ['https://media.test/initial.png'] },
      { tool: 'animate-video' }
    )
  ).rejects.toThrow('does not belong');
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});

it('freezes the actual voice execution identity and preserves its source asset', async () => {
  await testDb.insert(schema.userVoice).values({
    id: 'voice',
    ownerId: userId,
    name: 'Lead',
    provider: 'minimax',
    providerVoiceId: 'custom-original',
    sourceTool: 'voice-clone',
    status: 'saved',
  });
  const spec = entitySpec('actor');
  spec.voices = [{ locale: 'en-US', voiceAssetId: 'voice' }];
  const version = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: null,
    spec,
  });
  expect(version.spec.voices[0].resolved).toMatchObject({
    provider: 'minimax',
    providerVoiceId: 'custom-original',
  });
  await testDb
    .update(schema.userVoice)
    .set({ providerVoiceId: 'custom-changed', name: 'Changed' })
    .where(eq(schema.userVoice.id, 'voice'));
  const frozenVoice = await getVersionedDialogueVoice(
    userId,
    'actor',
    'en',
    version.id
  );
  const decision = await resolveDialogueVoice({
    userId,
    text: 'Hello',
    entity: null,
    frozenVoice,
  });
  expect(decision).toMatchObject({
    voiceId: 'custom-original',
    entityVersionId: version.id,
  });
  await expect(deleteUserVoice(userId, 'voice')).rejects.toBeInstanceOf(
    UserVoiceInUseError
  );
  await expect(
    testDb.delete(schema.userVoice).where(eq(schema.userVoice.id, 'voice'))
  ).rejects.toThrow();
  await expect(
    getVersionedDialogueVoice(userId, 'actor', 'fr', version.id)
  ).rejects.toThrow('Bind a voice');
});

it('binds an auto-assigned Chinese voice into a new version of the current one only', async () => {
  const first = await saveCreativeEntityVersion(userId, 'actor', {
    baseRevisionId: null,
    spec: entitySpec('actor'),
  });
  const entity = {
    id: 'actor',
    name: '林晚',
    description: '她在便利店值夜班',
    voiceId: null,
  };
  await expect(
    ensureDialogueVoiceVersion(userId, entity, 'zh', '你好', first.id)
  ).rejects.toThrow('Bind a voice');
  const voice = await ensureDialogueVoiceVersion(userId, entity, 'zh', '你好');
  expect(voice).toMatchObject({ provider: 'minimax', locale: 'zh' });
  expect(voice?.entityVersionId).not.toBe(first.id);
  const state = await listCreativeEntityVersions(userId, 'actor');
  expect(state.currentRevisionId).toBe(voice?.entityVersionId);
  expect(
    state.versions.find((v) => v.id === first.id)?.spec.voices
  ).toHaveLength(0);
  /* 第二句复用刚绑的版本,不再另存。 */
  expect(
    (await ensureDialogueVoiceVersion(userId, entity, 'zh', '再见'))
      ?.entityVersionId
  ).toBe(voice?.entityVersionId);
  await expect(
    ensureDialogueVoiceVersion(userId, entity, 'fr', 'Bonjour')
  ).rejects.toThrow('Bind a voice');
});

it('rejects foreign tenants, detached anchors and invalid view IDs', async () => {
  const spec = await shotSpec();
  await saveDirectorShotSpec(userId, 'shot', { baseRevisionId: null, spec });
  await expect(
    getDirectorShotSpec(await seedUser(testDb), 'story', 'shot')
  ).rejects.toMatchObject({ code: 'not_found' });
  const broken = structuredClone(spec);
  broken.cast[1].referenceViewIds = ['unknown'];
  await expect(
    saveDirectorShotSpec(userId, 'shot', {
      baseRevisionId: (await getDirectorShotSpec(userId, 'story', 'shot'))!.id,
      spec: broken,
    })
  ).rejects.toThrow('reference view');
  await testDb
    .delete(schema.directorStoryEntity)
    .where(eq(schema.directorStoryEntity.entityId, 'actor'));
  await expect(prepare()).rejects.toThrow('not attached');
});

it('keeps the scene set locked across specs and does not add a neighbor to independent shots', async () => {
  const spec = await shotSpec();
  await saveDirectorShotSpec(userId, 'shot', { baseRevisionId: null, spec });
  await testDb.insert(schema.directorShot).values({
    id: 'second',
    userId,
    storyId: 'story',
    sceneId: 'scene',
    sortOrder: 'a1',
  });
  await testDb.insert(schema.directorShotVersion).values({
    id: 'neighbor',
    userId,
    storyId: 'story',
    shotId: 'shot',
    type: 'image',
    resourceUrl: 'https://media.test/neighbor.png',
  });
  const otherRoom = await saveCreativeEntityVersion(userId, 'room-b', {
    baseRevisionId: null,
    spec: entitySpec('room-b'),
  });
  const changedSet = {
    ...spec,
    location: {
      ...spec.location!,
      entityId: 'room-b',
      entityVersionId: otherRoom.id,
    },
  };
  await expect(
    saveDirectorShotSpec(userId, 'second', {
      baseRevisionId: null,
      spec: changedSet,
    })
  ).rejects.toThrow('another location');
  await saveDirectorShotSpec(userId, 'second', { baseRevisionId: null, spec });
  const independent = await prepare(undefined, { shotId: 'second' });
  expect(
    independent.referenceManifest?.some((ref) => ref.role === 'continuity')
  ).toBe(false);
  expect(independent.input.imageUrls).not.toContain(
    'https://media.test/neighbor.png'
  );
});

it('respects a set established by legacy paid frames before any shot spec existed', async () => {
  await testDb.insert(schema.job).values(
    jobValues(userId, {
      id: 'legacy',
      state: 'SUCCEEDED',
      input: JSON.stringify({ imageUrls: ['https://media.test/room-b.png'] }),
    })
  );
  await testDb.insert(schema.directorShotVersion).values({
    id: 'legacy-frame',
    userId,
    storyId: 'story',
    shotId: 'shot',
    type: 'image',
    resourceUrl: 'https://media.test/legacy.png',
    jobId: 'legacy',
  });
  await expect(
    saveDirectorShotSpec(userId, 'shot', {
      baseRevisionId: null,
      spec: await shotSpec(),
    })
  ).rejects.toThrow('another location');
});

it('requires a video starting frame produced for the same immutable specification', async () => {
  const spec = await shotSpec();
  const revision = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  const input = { prompt: 'move', imageUrls: ['https://media.test/frame.png'] };
  await testDb.insert(schema.directorShotVersion).values({
    id: 'frame',
    userId,
    storyId: 'story',
    shotId: 'shot',
    type: 'image',
    resourceUrl: input.imageUrls[0],
  });
  await expect(prepare(input, { tool: 'animate-video' })).rejects.toThrow(
    'does not belong'
  );
  await testDb
    .update(schema.directorShotVersion)
    .set({ shotSpecRevisionId: revision.id })
    .where(eq(schema.directorShotVersion.id, 'frame'));
  expect(
    (await prepare(input, { tool: 'animate-video' })).shotSpecRevisionId
  ).toBe(revision.id);
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: revision.id,
    spec: { ...spec, action: 'new action' },
  });
  await expect(prepare(input, { tool: 'animate-video' })).rejects.toThrow(
    'does not belong'
  );
});

it('keeps late output lineage but never activates it after the specification changes', async () => {
  const spec = await shotSpec();
  const revision = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  const frozen = await prepare();
  await testDb.insert(schema.job).values(
    jobValues(userId, {
      id: 'paid',
      state: 'SUCCEEDED',
      ownerType: 'organization',
      ownerId: 'billing-team',
      input: JSON.stringify(frozen.input),
    })
  );
  await testDb.insert(schema.directorShotVersion).values({
    id: 'late',
    userId,
    storyId: 'story',
    shotId: 'shot',
    type: 'image',
    resourceUrl: 'https://media.test/late.png',
    jobId: 'paid',
  });
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: revision.id,
    spec: { ...spec, action: 'new action' },
  });
  const guard = await prepareDirectorResultActivation(userId, 'shot');
  const result = await testDb.transaction((tx) =>
    activateDirectorResult(tx, userId, 'shot', 'late', 'paid', guard)
  );
  expect(result.placement).toBe('candidate');
  const [version] = await testDb
    .select()
    .from(schema.directorShotVersion)
    .where(eq(schema.directorShotVersion.id, 'late'));
  expect(version.shotSpecRevisionId).toBe(revision.id);
  expect(version.resourceMetadata).toMatchObject({
    directorReferenceManifest: frozen.referenceManifest,
  });
  const [shot] = await testDb
    .select()
    .from(schema.directorShot)
    .where(eq(schema.directorShot.id, 'shot'));
  expect(shot.activeVersionId).toBeNull();
});

it('cannot relabel old footage with the current revision through modify, upscale or lip-sync', async () => {
  const spec = await shotSpec();
  const revision = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  await testDb.insert(schema.directorShotVersion).values({
    id: 'source',
    userId,
    storyId: 'story',
    shotId: 'shot',
    type: 'video',
    resourceUrl: 'https://media.test/source.mp4',
    shotSpecRevisionId: revision.id,
  });
  const input = {
    prompt: 'sharpen',
    videoUrl: 'https://media.test/source.mp4',
  };
  expect(
    (await prepare(input, { tool: 'video-upscale' })).shotSpecRevisionId
  ).toBe(revision.id);
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: revision.id,
    spec: { ...spec, action: 'different action' },
  });
  for (const tool of ['modify-video', 'video-upscale', 'lip-sync'])
    await expect(prepare(input, { tool })).rejects.toThrow(
      'older or different'
    );
});

it('edits the owned saved frame first while retaining all frozen character references', async () => {
  const spec = await shotSpec();
  const rev = await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: null,
    spec,
  });
  await testDb
    .insert(schema.directorShotVersion)
    .values({
      id: 'repair-source',
      userId,
      storyId: 'story',
      shotId: 'shot',
      shotSpecRevisionId: rev.id,
      type: 'image',
      source: 'generated',
      resourceUrl: 'https://media.test/repair.png',
    });
  const input = {
    prompt: 'Remove only the mistaken tears.',
    toolParams: { directorFrameRepairVersionId: 'repair-source' },
  };
  const result = await prepare(input);
  expect(result.input.imageUrls).toEqual([
    'https://media.test/repair.png',
    'https://media.test/actor.png',
    'https://media.test/actor-b.png',
    'https://media.test/room.png',
  ]);
  expect(result.input.prompt).toContain('Edit Image 1');
  expect(result.input.prompt).toContain('Image 2 (character):');
  expect(result.input.toolParams).toMatchObject({
    directorFrameRepairVersionId: 'repair-source',
    directorShotSpecRevisionId: rev.id,
  });
  await expect(
    prepare(input, { referenceImages: { field: 'imageUrls', max: 3 } })
  ).rejects.toThrow('all 4 required');
  await expect(
    prepare({
      ...input,
      toolParams: { directorFrameRepairVersionId: 'foreign' },
    })
  ).rejects.toThrow('must belong');
  await saveDirectorShotSpec(userId, 'shot', {
    baseRevisionId: rev.id,
    spec: { ...spec, action: 'A new action' },
  });
  await expect(prepare(input)).rejects.toThrow('unchanged specification');
  expect(await testDb.select().from(schema.job)).toHaveLength(0);
});
