import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as s from '@/config/db/schema.postgres';
import type { DirectorShotSpecRevision } from '@/shared/contracts/director-shot-spec';
import type { ProductionStart } from '@/shared/contracts/director-production-run';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

const state = vi.hoisted(() => ({
  castCount: 2,
  lineEntityId: 'actor-1',
  lines: [] as Array<Record<string, unknown>>,
  dialogueRevision: 1,
}));

let db: KernelTestDb;
let userId: string;
let storyId: string;
let shotId: string;
let revisionId: string;

vi.mock('@/core/db', () => ({ db: () => db }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/config/tools', () => ({
  creationFormId: (tool: string, model: string) => `${tool}:${model}`,
  resolveCreationForm: async () => ({
    inputSchema: { safeParse: (value: unknown) => ({ success: true, data: value }) },
    resolve: (input: Record<string, unknown>) => ({
      capability: 'video.i2v',
      canonicalModelId: 'minimax-h3-max',
      input,
    }),
  }),
}));
vi.mock('@/shared/models/video-catalog', () => ({
  fetchVideoModelCatalog: async () => [
    {
      slug: 'minimax-h3-max',
      name: 'MiniMax H3 Max',
      credits: 89,
      unit: 'second',
      routeSlug: 'minimax-h3-max',
      tagline: '',
      durations: [5],
      resolutions: ['768P'],
      resolutionDefault: '768P',
      t2vAspectRatios: ['16:9'],
      audio: false,
      order: 1,
    },
  ],
  fetchLipSyncCatalog: async () => [{ slug: 'kling-lipsync-v1' }],
}));
vi.mock('@/shared/models/director-shot-spec', () => ({
  getDirectorShotSpec: async () => {
    const cast = Array.from({ length: state.castCount }, (_, index) => ({
      entityId: `actor-${index + 1}`,
      entityVersionId: `version-${index + 1}`,
      appearanceId: 'default',
      referenceViewIds: ['front'],
    }));
    return {
      id: revisionId,
      shotId,
      revision: 1,
      createdAt: 0,
      spec: {
        schemaVersion: 1,
        cast,
        location: null,
        props: [],
        camera: { framing: 'close-up', angle: 'eye level', movement: 'static' },
        action: 'She waits.',
        targetDurationMs: 5000,
        aspectRatio: '9:16',
        continuity: { mode: 'independent' },
      },
    } satisfies DirectorShotSpecRevision;
  },
  prepareDirectorShotGeneration: async ({
    input,
  }: {
    input: Record<string, unknown>;
  }) => ({
    input,
    shotSpecRevisionId: revisionId,
    referenceManifest: null,
  }),
  ShotSpecError: class ShotSpecError extends Error {},
}));
vi.mock('@/shared/models/director-dialogue', () => ({
  getDirectorDialogue: async () => ({
    revision: state.dialogueRevision,
    lines: state.lines,
  }),
  compileDialogueGeneration: async () => ({
    tool: 'create-voice-over',
    canonicalModelId: 'minimax-speech-2-8-hd',
    capability: 'audio.tts',
    input: {},
  }),
}));

const { startDirectorProduction } = await import(
  '@/shared/models/director-production-run'
);

const input = (
  media = false,
  requestedDialogueRevision = state.dialogueRevision
): ProductionStart => ({
  requestKey: 'direct-start-guard',
  shotIds: [shotId],
  imageModelSlug: 'seedream-5.0-pro',
  videoModelSlug: 'minimax-h3-max',
  resolution: '768p',
  reuseSelected: false,
  ...(media
    ? {
        media: {
          dialogueRevision: requestedDialogueRevision,
          lipsyncModelSlug: 'kling-lipsync-v1',
          subtitles: true,
        },
      }
    : {}),
});

const line = (entityId: string) => ({
  id: 'line-1',
  shotId,
  entityId,
  entityVersionId: `version-${entityId}`,
  locale: 'en-US',
  text: 'I remember.',
  offsetMs: 0,
  lipsync: true,
  revisionId: 'dl-1',
  audioRevisionId: 'al-1',
  revision: 1,
  voice: {
    provider: 'minimax',
    modelSlug: 'minimax-speech-2-8-hd',
    providerVoiceId: 'voice-1',
    entityVersionId: 'version-actor-1',
    locale: 'en-US',
  },
});

beforeEach(async () => {
  ({ db } = await createKernelTestDb());
  userId = await seedUser(db);
  const projectId = testId('project');
  storyId = testId('story');
  const sceneId = testId('scene');
  shotId = testId('shot');
  revisionId = testId('revision');
  await db.insert(s.directorProject).values({ id: projectId, userId });
  await db.insert(s.directorStory).values({ id: storyId, userId, projectId });
  await db
    .insert(s.directorScene)
    .values({ id: sceneId, userId, storyId, sortOrder: 'a0' });
  await db.insert(s.directorShot).values({
    id: shotId,
    userId,
    storyId,
    sceneId,
    sortOrder: 'a0',
    currentSpecRevisionId: revisionId,
  });
  state.castCount = 2;
  state.lineEntityId = 'actor-1';
  state.dialogueRevision = 1;
  state.lines = [line('actor-1')];
});

const owner = () => ({ ownerType: 'user' as const, ownerId: userId });

async function assertNoRunOrSpend() {
  expect(await db.select().from(s.directorProductionRun)).toHaveLength(0);
  expect(await db.select().from(s.directorProductionStep)).toHaveLength(0);
  expect(await db.select().from(s.job)).toHaveLength(0);
  expect(await db.select().from(s.creditReservation)).toHaveLength(0);
}

describe('startDirectorProduction authoritative dialogue guards', () => {
  it('rejects a lipsync line on a two-character shot before creating a run or spending', async () => {
    state.castCount = 2;
    await expect(
      startDirectorProduction(userId, storyId, input(true), owner())
    ).rejects.toThrow(/more than one on-screen character/);
    await assertNoRunOrSpend();
  });

  it('rejects a lipsync speaker who is not in the shot cast before billing', async () => {
    state.castCount = 1;
    state.lines = [line('actor-2')];
    await expect(
      startDirectorProduction(userId, storyId, input(true), owner())
    ).rejects.toThrow(/not in the shot specification/);
    await assertNoRunOrSpend();
  });

  it('rejects a stale dialogue revision consistently with preflight', async () => {
    state.castCount = 1;
    state.dialogueRevision = 2;
    await expect(
      startDirectorProduction(userId, storyId, input(true, 1), owner())
    ).rejects.toThrow(/dialogue changed/);
    await assertNoRunOrSpend();
  });

  it('keeps silent two-character shots valid without creating jobs or reservations', async () => {
    state.castCount = 2;
    state.lines = [];
    const run = await startDirectorProduction(
      userId,
      storyId,
      input(false),
      owner()
    );
    expect(run.id).toBeTruthy();
    expect(await db.select().from(s.directorProductionRun)).toHaveLength(1);
    expect(await db.select().from(s.job)).toHaveLength(0);
    expect(await db.select().from(s.creditReservation)).toHaveLength(0);
  });
});
