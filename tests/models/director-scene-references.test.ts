import { beforeEach, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const roomA = vi.hoisted(() => ({
  refs: [] as string[],
  viewRefs: undefined as { multi_view?: string } | undefined,
}));
vi.mock('@/shared/models/creative-entity', () => ({
  listStoryEntities: async () => [
    {
      id: 'room-a',
      kind: 'world',
      thumbUrl: 'https://media.test/room-a.png',
      refs: roomA.refs,
      viewRefs: roomA.viewRefs,
    },
    {
      id: 'room-b',
      kind: 'world',
      thumbUrl: 'https://media.test/room-b.png',
      refs: [],
    },
    {
      id: 'actor',
      kind: 'character',
      thumbUrl: 'https://media.test/actor.png',
      refs: [],
    },
  ],
}));
const { resolveDirectorFrameReferences } = await import(
  '@/shared/models/director-scene-references'
);
let userId: string;
beforeEach(async () => {
  roomA.refs = [];
  roomA.viewRefs = undefined;
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .insert(schema.directorProject)
    .values({ id: 'project', userId, name: 'film' });
  await testDb
    .insert(schema.directorStory)
    .values({ id: 'story', userId, projectId: 'project' });
  await testDb.insert(schema.directorScene).values([
    { id: 'scene-a', userId, storyId: 'story', sortOrder: 'a0' },
    { id: 'scene-b', userId, storyId: 'story', sortOrder: 'a1' },
  ]);
  await testDb.insert(schema.directorShot).values([
    {
      id: 'first',
      userId,
      storyId: 'story',
      sceneId: 'scene-a',
      sortOrder: 'a0',
    },
    {
      id: 'next',
      userId,
      storyId: 'story',
      sceneId: 'scene-a',
      sortOrder: 'a1',
    },
    {
      id: 'elsewhere',
      userId,
      storyId: 'story',
      sceneId: 'scene-b',
      sortOrder: 'a0',
    },
  ]);
  await testDb.insert(schema.job).values(
    jobValues(userId, {
      id: 'existing-paid',
      state: 'SUCCEEDED',
      input: JSON.stringify({
        imageUrls: [
          'https://media.test/room-a.png',
          'https://media.test/actor.png',
        ],
      }),
    })
  );
  await testDb.insert(schema.directorShotVersion).values({
    id: 'first-frame',
    userId,
    storyId: 'story',
    shotId: 'first',
    type: 'image',
    jobId: 'existing-paid',
    resourceUrl: 'https://media.test/existing-frame.png',
  });
});

it('recovers the set from historical paid references and reuses the neighboring frame', async () => {
  expect(
    await resolveDirectorFrameReferences(userId, 'story', 'next', ['actor'])
  ).toEqual({
    ok: true,
    urls: [
      'https://media.test/actor.png',
      'https://media.test/room-a.png',
      'https://media.test/existing-frame.png',
    ],
    anchorIds: ['actor', 'room-a'],
    locationId: 'room-a',
    continuityVersionId: 'first-frame',
  });
  expect(await testDb.select().from(schema.job)).toHaveLength(1);
});

it('refuses a missing reference and a different set before submission', async () => {
  expect(
    await resolveDirectorFrameReferences(userId, 'story', 'next', [
      'unattached',
    ])
  ).toMatchObject({ ok: false });
  expect(
    await resolveDirectorFrameReferences(userId, 'story', 'next', ['room-b'])
  ).toMatchObject({
    ok: false,
    message: expect.stringContaining('another location'),
  });
});

it('never borrows a continuity frame from a different scene or user', async () => {
  expect(
    await resolveDirectorFrameReferences(
      userId,
      'story',
      'elsewhere',
      ['room-b'],
      'first'
    )
  ).toMatchObject({ ok: false });
  expect(
    await resolveDirectorFrameReferences(
      await seedUser(testDb),
      'story',
      'next',
      ['room-a']
    )
  ).toMatchObject({ ok: false });
});

it('does not guess between two available sets in a new scene', async () => {
  expect(
    await resolveDirectorFrameReferences(userId, 'story', 'elsewhere', [
      'actor',
    ])
  ).toMatchObject({
    ok: false,
    message: expect.stringContaining('Multiple sets'),
  });
});

it('brings the location multi-view right after its main plate', async () => {
  roomA.refs = [
    'https://media.test/room-a.png',
    'https://media.test/room-a-multiview.png',
  ];
  roomA.viewRefs = { multi_view: 'https://media.test/room-a-multiview.png' };
  expect(
    await resolveDirectorFrameReferences(userId, 'story', 'next', ['actor'])
  ).toMatchObject({
    ok: true,
    urls: [
      'https://media.test/actor.png',
      'https://media.test/room-a.png',
      'https://media.test/room-a-multiview.png',
      'https://media.test/existing-frame.png',
    ],
  });
});

it('a second ref without the multi_view marker (e.g. the old plate after a redo) is not used', async () => {
  roomA.refs = [
    'https://media.test/room-a.png',
    'https://media.test/room-a-old-plate.png',
  ];
  const result = await resolveDirectorFrameReferences(userId, 'story', 'next', [
    'actor',
  ]);
  expect(result).toMatchObject({ ok: true });
  expect((result as { urls: string[] }).urls).not.toContain(
    'https://media.test/room-a-old-plate.png'
  );
});
