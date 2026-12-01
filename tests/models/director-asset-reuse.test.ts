import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { directorProject, job, userVoice } from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const {
  createDirectorSeries,
  createDirectorStory,
  createDirectorEpisode,
  DirectorCharacterReferenceError,
} = await import('@/shared/models/director');
const {
  createCreativeEntity,
  updateCreativeEntity,
  getCreativeEntity,
  listCreativeEntities,
  listStoryEntities,
  attachStoryEntity,
  attachDirectorSeriesCharacter,
  listDirectorSeriesOriginEntities,
} = await import('@/shared/models/creative-entity');
const { resolveDialogueVoice } = await import('@/shared/models/director-voice');
const {
  deleteUserVoice,
  renameUserVoice,
  UserVoiceInUseError,
  UserVoiceAssetError,
} = await import('@/shared/models/user-voices');
const { createDirectorAnchors } = await import(
  '@/shared/models/director-anchors'
);
let userId: string;
beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
});
const series = {
  name: '回声来电',
  outline: 'An original suspense series.',
  episodeCount: 3,
  episodeSeconds: 30,
};
async function voice(
  id = 'voice-asset',
  ownerId = userId,
  status = 'saved',
  provider = 'minimax'
) {
  await testDb.insert(userVoice).values({
    id,
    ownerId,
    name: '林夏的声音',
    provider,
    providerVoiceId: `custom-${id}`,
    sourceTool: 'design-voice',
    status,
  });
  return id;
}
async function character() {
  return (await createCreativeEntity(userId, {
    kind: 'character',
    name: '林夏',
    refs: ['https://media.test/lin.png'],
    voiceAssetId: await voice(),
  }))!;
}
async function projectCount() {
  return (await testDb.select({ id: directorProject.id }).from(directorProject))
    .length;
}

describe('short drama assets across tools', () => {
  it('binds the original character and saved voice to EP1, later episodes and a new work', async () => {
    const cast = await character();
    const first = (await createDirectorSeries(userId, {
      brief: 'Use 林夏',
      series,
      entityIds: [cast.id, cast.id],
    }))!;
    const second = (await createDirectorEpisode(userId, first.project.id))!;
    const other = (await createDirectorStory(userId, {
      brief: 'A new work',
      entityIds: [cast.id],
    }))!;
    for (const story of [first.story, second.story, other.story]) {
      expect(await listStoryEntities(userId, story.id)).toEqual([
        expect.objectContaining({
          id: cast.id,
          voiceAssetId: 'voice-asset',
          voiceId: 'custom-voice-asset',
          refs: cast.refs,
        }),
      ]);
    }
    expect(await listCreativeEntities(userId)).toHaveLength(1);
  });
  it('imports newly created library cast into episodes planned before casting', async () => {
    const first = (await createDirectorSeries(userId, { brief: 'x', series }))!;
    const second = (await createDirectorEpisode(userId, first.project.id))!;
    const cast = await character();
    expect(
      await attachDirectorSeriesCharacter(userId, first.story.id, cast.id)
    ).toBe(true);
    const third = (await createDirectorEpisode(userId, first.project.id))!;
    for (const story of [first.story, second.story, third.story])
      expect(await listStoryEntities(userId, story.id)).toEqual([
        expect.objectContaining({ id: cast.id, voiceAssetId: 'voice-asset' }),
      ]);
    const stranger = await seedUser(testDb);
    expect(
      await attachDirectorSeriesCharacter(stranger, first.story.id, cast.id)
    ).toBe(false);
  });
  it('rejects unavailable, foreign and non-character references atomically on both creation paths', async () => {
    const foreignUser = await seedUser(testDb);
    const foreign = (await createCreativeEntity(foreignUser, {
      kind: 'character',
      name: 'Other',
      refs: [],
    }))!;
    const world = (await createCreativeEntity(userId, {
      kind: 'world',
      name: 'World',
      refs: [],
    }))!;
    for (const id of ['missing', foreign.id, world.id]) {
      await expect(
        createDirectorStory(userId, { brief: 'x', entityIds: [id] })
      ).rejects.toBeInstanceOf(DirectorCharacterReferenceError);
      await expect(
        createDirectorSeries(userId, { brief: 'x', series, entityIds: [id] })
      ).rejects.toBeInstanceOf(DirectorCharacterReferenceError);
    }
    expect(await projectCount()).toBe(0);
  });
  it('retains a Director character without copying, detaching or losing origin/voice identity', async () => {
    const first = (await createDirectorSeries(userId, { brief: 'x', series }))!;
    const actor = (await createCreativeEntity(userId, {
      kind: 'character',
      name: '林夏',
      refs: ['https://media.test/lin.png'],
      originStoryId: first.story.id,
      voiceAssetId: await voice(),
    }))!;
    await attachStoryEntity(userId, first.story.id, actor.id);
    expect(await listCreativeEntities(userId)).toEqual([]);
    await updateCreativeEntity(userId, actor.id, { saveToLibrary: true });
    await updateCreativeEntity(userId, actor.id, { saveToLibrary: true });
    expect(await listCreativeEntities(userId)).toEqual([
      expect.objectContaining({
        id: actor.id,
        voiceAssetId: 'voice-asset',
        librarySaved: true,
      }),
    ]);
    expect(await listStoryEntities(userId, first.story.id)).toHaveLength(1);
    expect(
      await listDirectorSeriesOriginEntities(userId, first.story.id)
    ).toHaveLength(1);
  });
  it('reuses an imported character without a vendor job or mutation of its reference images', async () => {
    const cast = await character();
    const first = (await createDirectorSeries(userId, {
      brief: 'x',
      series,
      entityIds: [cast.id],
    }))!;
    const wait = vi.fn();
    const spend = vi.fn();
    const result = await createDirectorAnchors({
      userId,
      storyId: first.story.id,
      waiter: { wait } as any,
      aspectRatio: '9:16',
      items: [
        {
          kind: 'character',
          name: '林夏',
          description: 'lead',
          appearance: 'new wording',
        },
      ],
      budgetMs: 1,
      onSubmitted: spend,
    });
    expect(result.anchors[0]).toMatchObject({
      entityId: cast.id,
      refUrl: cast.refs[0],
      jobId: null,
      error: null,
    });
    expect(wait).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
    expect(await testDb.select({ id: job.id }).from(job)).toHaveLength(0);
    expect(await getCreativeEntity(userId, cast.id)).toEqual(cast);
  });
  it('resolves the saved asset provider and current name, and blocks deletion while bound', async () => {
    const cast = await character();
    await renameUserVoice(userId, 'voice-asset', '林夏·温暖声线');
    expect(
      await resolveDialogueVoice({ userId, text: '你是谁？', entity: cast })
    ).toMatchObject({
      voiceId: 'custom-voice-asset',
      voiceName: '林夏·温暖声线',
      modelSlug: 'minimax-speech-2-8-hd',
      assigned: false,
    });
    await expect(deleteUserVoice(userId, 'voice-asset')).rejects.toBeInstanceOf(
      UserVoiceInUseError
    );
    await expect(
      testDb.execute(sql`DELETE FROM user_voice WHERE id = 'voice-asset'`)
    ).rejects.toThrow();
    await updateCreativeEntity(userId, cast.id, { voiceAssetId: null });
    expect(await getCreativeEntity(userId, cast.id)).toMatchObject({
      voiceAssetId: null,
      voiceId: null,
      voiceName: null,
    });
    expect(await deleteUserVoice(userId, 'voice-asset')).toBe(true);
  });
  it('rejects foreign/preview voice assets and routes a custom Eleven asset by its provider', async () => {
    const other = await seedUser(testDb);
    await voice('foreign', other);
    await voice('preview', userId, 'preview');
    for (const id of ['foreign', 'preview', 'missing'])
      await expect(
        createCreativeEntity(userId, {
          kind: 'character',
          name: 'x',
          refs: [],
          voiceAssetId: id,
        })
      ).rejects.toBeInstanceOf(UserVoiceAssetError);
    const cast = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'x',
      refs: [],
      voiceAssetId: await voice('eleven-custom', userId, 'saved', 'elevenlabs'),
    }))!;
    expect(
      await resolveDialogueVoice({ userId, text: '你好', entity: cast })
    ).toMatchObject({
      family: 'eleven',
      modelSlug: 'eleven-tts-multilingual-v2',
      languageCode: 'zh',
    });
    await updateCreativeEntity(userId, cast.id, {
      voiceId: 'Chinese (Mandarin)_Warm_Girl',
    });
    expect((await getCreativeEntity(userId, cast.id))?.voiceAssetId).toBeNull();
  });
});
