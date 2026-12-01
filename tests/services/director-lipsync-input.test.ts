import { createHash, randomUUID } from 'node:crypto';
import {
  isKlingLipSyncSize,
  klingLipSyncSize,
  trustedLipSyncSource,
} from '@/platform/render/lipsync-input';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import { createApp } from '../../services/platform-api/src/app';
import { createRenderApp } from '../../services/platform-render/src/app';
import { prepareLipSyncInput } from '../../services/platform-render/src/lipsync';
import type { RenderDeps } from '../../services/platform-render/src/render';
import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';
import { fakeTaskBus } from './helpers';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;
const dispatch = vi.fn();
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/lib/platform-client', () => ({
  dispatchDirectorLipSyncInput: (...args: unknown[]) => dispatch(...args),
}));
const { prepareDirectorLipSyncVideo } = await import(
  '@/shared/models/director-lipsync'
);

let userId: string;
let versionId: string;
let deps: RenderDeps;
let outputDuration: number;

beforeEach(async () => {
  vi.clearAllMocks();
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const projectId = `dpr_${randomUUID()}`,
    storyId = `dst_${randomUUID()}`;
  const sceneId = `dsc_${randomUUID()}`,
    shotId = `dsh_${randomUUID()}`;
  versionId = `dsv_${randomUUID()}`;
  await testDb
    .insert(schema.directorProject)
    .values({ id: projectId, userId, name: 'fixture' });
  await testDb
    .insert(schema.directorStory)
    .values({ id: storyId, userId, projectId });
  await testDb
    .insert(schema.directorScene)
    .values({ id: sceneId, userId, storyId, sortOrder: 'a0' });
  await testDb.insert(schema.directorShot).values({
    id: shotId,
    userId,
    storyId,
    sceneId,
    sortOrder: 'a0',
    activeVersionId: versionId,
  });
  await testDb.insert(schema.directorShotVersion).values({
    id: versionId,
    userId,
    storyId,
    shotId,
    type: 'video',
    resourceUrl: 'https://media.test/gen/source.mp4',
    resourceMetadata: { width: 480, height: 848, duration: 10 },
  });
  outputDuration = 10;
  deps = {
    db: testDb,
    tmpDir: '/tmp',
    media: { put: vi.fn(), head: vi.fn(), signedUrl: vi.fn() },
    run: vi.fn(async (command, args) => ({
      code: 0,
      stderrTail: '',
      stdout:
        command === 'ffprobe'
          ? JSON.stringify({
              streams: [
                {
                  width: args.at(-1)?.startsWith('https:') ? 480 : 720,
                  height: args.at(-1)?.startsWith('https:') ? 848 : 1272,
                },
              ],
              format: {
                duration: String(
                  args.at(-1)?.startsWith('https:') ? 10 : outputDuration
                ),
              },
            })
          : '',
    })),
    readFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
    removeFile: vi.fn(async () => undefined),
  };
  dispatch.mockImplementation(async (id) => {
    await prepareLipSyncInput(deps, id, 'https://media.test');
    return true;
  });
});

const prepare = () =>
  prepareDirectorLipSyncVideo({
    userId,
    versionId,
    modelSlug: 'kling-lipsync-v1',
    maxWaitMs: 100,
    signal: new AbortController().signal,
  });

describe('director lip-sync compatibility', () => {
  it('preserves 10-second footage, reuses preparation, and leaves the source version active', async () => {
    expect(await prepare()).toEqual({
      ok: true,
      url: `https://media.test/director/lipsync-input/${versionId}/kling-v1.mp4`,
    });
    expect(await prepare()).toMatchObject({ ok: true });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(deps.media.put).toHaveBeenCalledTimes(1);
    const [version] = await testDb
      .select()
      .from(schema.directorShotVersion)
      .where(eq(schema.directorShotVersion.id, versionId));
    expect(version.resourceUrl).toBe('https://media.test/gen/source.mp4');
    expect(version.resourceMetadata).toMatchObject({
      duration: 10,
      lipsyncInput: { status: 'done', duration: 10, width: 720 },
    });
    const [shot] = await testDb
      .select()
      .from(schema.directorShot)
      .where(eq(schema.directorShot.id, version.shotId));
    expect(shot.activeVersionId).toBe(versionId);
    expect(await testDb.select().from(schema.creditReservation)).toHaveLength(
      0
    );
    expect(
      await prepareLipSyncInput(deps, versionId, 'https://media.test')
    ).toEqual({ outcome: 'absorbed' });
  });

  it('rejects a changed duration before a paid lip-sync submission and writes no media', async () => {
    outputDuration = 8;
    expect(await prepare()).toMatchObject({
      ok: false,
      message: expect.stringContaining('duration'),
    });
    expect(deps.media.put).not.toHaveBeenCalled();
    expect(await testDb.select().from(schema.creditReservation)).toHaveLength(
      0
    );
  });

  it('cannot prepare another user’s version', async () => {
    userId = await seedUser(testDb);
    expect(await prepare()).toMatchObject({ ok: false });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps extreme aspect ratios within the provider envelope without cropping', () => {
    expect(klingLipSyncSize(480, 848)).toEqual({ width: 720, height: 1272 });
    expect(klingLipSyncSize(4000, 400)).toEqual({ width: 1920, height: 720 });
    expect(isKlingLipSyncSize(480, 848)).toBe(false);
    expect(isKlingLipSyncSize(720, 1920)).toBe(true);
    expect(() => klingLipSyncSize(NaN, 480)).toThrow();
  });

  it('rejects outside hosts, protocols and credentials', () => {
    for (const url of [
      'https://media.test.evil/a.mp4',
      'http://media.test/a.mp4',
      'https://secret@media.test/a.mp4',
      'file:///a.mp4',
    ])
      expect(trustedLipSyncSource(url, 'https://media.test')).toBe(false);
    expect(
      trustedLipSyncSource('https://media.test/gen/a.mp4', 'https://media.test')
    ).toBe(true);
  });

  it('requires the existing RPC secret and sends only a version reference to the render queue', async () => {
    const bus = fakeTaskBus();
    const app = createApp({
      db: testDb,
      env: { PLATFORM_RPC_SECRET: 'test-rpc' },
      taskBus: bus.bus,
      renderBaseUrl: 'https://render.test',
    });
    const request = (secret?: string) =>
      app.request('/rpc/director-lipsync.dispatch', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(secret ? { 'x-platform-secret': secret } : {}),
        },
        body: JSON.stringify({ versionId }),
      });
    expect((await request()).status).toBe(404);
    expect((await request('test-rpc')).status).toBe(200);
    const task = [...bus.tasks.values()][0];
    expect(task.url).toBe('https://render.test/tasks/prepare-lipsync');
    expect(task.payload).toEqual({ versionId });
    const renderer = createRenderApp({ ...deps, mediaReady: true });
    const invalid = await renderer.request('/tasks/prepare-lipsync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        versionId: '../../evil',
        url: 'https://evil.test',
      }),
    });
    expect(invalid.status).toBe(400);
  });

  it('accepts production-run pv_ shot versions at both dispatch gates', async () => {
    const bus = fakeTaskBus();
    const app = createApp({
      db: testDb,
      env: { PLATFORM_RPC_SECRET: 'test-rpc' },
      taskBus: bus.bus,
      renderBaseUrl: 'https://render.test',
    });
    const pvId = `pv_${randomUUID()}`;
    const dispatched = await app.request('/rpc/director-lipsync.dispatch', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': 'test-rpc',
      },
      body: JSON.stringify({ versionId: pvId }),
    });
    expect(dispatched.status).toBe(200);
    const renderer = createRenderApp({ ...deps, mediaReady: true });
    const accepted = await renderer.request('/tasks/prepare-lipsync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ versionId: pvId }),
    });
    expect(accepted.status).not.toBe(400);
  });
});

describe('short dialogue preparation', () => {
  it('replaces a short cached preparation with full-shot silence, preserving onset, source and reuse', async () => {
    const { prepareDirectorLipSyncAudio } = await import(
      '@/shared/models/director-lipsync'
    );
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    const audioId = testIdForAudio();
    await testDb.insert(schema.mediaAsset).values({
      id: audioId,
      ownerType: 'user',
      ownerId: userId,
      r2Key: 'gen/voice/a1/o0.mp3',
      contentType: 'audio/mpeg',
      durationMs: 1584,
      state: 'STORED',
    });
    const oldRequestKey = createHash('md5')
      .update(
        JSON.stringify([
          audioId,
          'https://media.test/gen/source.mp4',
          400,
          2000,
        ])
      )
      .digest('hex');
    await testDb
      .update(schema.directorShotVersion)
      .set({
        resourceMetadata: {
          duration: 5,
          lipsyncAudio: {
            status: 'done',
            requestKey: oldRequestKey,
            durationSeconds: 2.04,
            resourceUrl: `https://media.test/director/lipsync-audio/${versionId}/${oldRequestKey}.mp3`,
          },
        },
      })
      .where(eq(schema.directorShotVersion.id, versionId));
    deps.run = vi.fn(async (_command, args) => ({
      code: 0,
      stderrTail: '',
      stdout: JSON.stringify({
        format: {
          duration:
            args.at(-1) === 'https://media.test/gen/voice/a1/o0.mp3'
              ? '1.584'
              : args.at(-1)?.endsWith('source.mp4')
                ? '5'
                : '5.04',
        },
      }),
    }));
    dispatch.mockImplementation(async (id, key) => {
      await prepareLipSyncAudio(deps, id, key, 'https://media.test');
      return true;
    });
    const params = {
      userId,
      versionId,
      audioUrl: 'https://media.test/gen/voice/a1/o0.mp3',
      modelSlug: 'kling-lipsync-v1',
      videoSeconds: 5,
      offsetMs: 400,
      maxWaitMs: 100,
      signal: new AbortController().signal,
    };
    const first = await prepareDirectorLipSyncAudio(params);
    expect(first, JSON.stringify(first)).toMatchObject({
      ok: true,
      durationSeconds: 5.04,
    });
    expect(await prepareDirectorLipSyncAudio(params)).toEqual(first);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(deps.media.put).toHaveBeenCalledTimes(1);
    expect(
      vi
        .mocked(deps.run)
        .mock.calls.find(([command]) => command === 'ffmpeg')![1]
    ).toContain('adelay=400:all=1,apad,atrim=duration=5');
    const [voice] = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, audioId));
    expect(voice.durationMs).toBe(1584);
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
    expect(
      await prepareLipSyncAudio(
        deps,
        versionId,
        '0'.repeat(32),
        'https://media.test'
      )
    ).toEqual({ outcome: 'absorbed' });
  });

  it('rejects foreign audio before dispatch', async () => {
    const { prepareDirectorLipSyncAudio } = await import(
      '@/shared/models/director-lipsync'
    );
    const other = await seedUser(testDb);
    await testDb.insert(schema.mediaAsset).values({
      id: testIdForAudio(),
      ownerId: other,
      r2Key: 'gen/foreign/a1/o0.mp3',
      contentType: 'audio/mpeg',
      durationMs: 1000,
    });
    expect(
      await prepareDirectorLipSyncAudio({
        userId,
        versionId,
        audioUrl: 'https://media.test/gen/foreign/a1/o0.mp3',
        modelSlug: 'kling-lipsync-v1',
        videoSeconds: 5,
        offsetMs: 0,
        maxWaitMs: 100,
        signal: new AbortController().signal,
      })
    ).toMatchObject({ ok: false });
    expect(dispatch).not.toHaveBeenCalled();
  });
});
function testIdForAudio() {
  return `asset_${randomUUID()}`;
}

/** Exercise the real model + worker handoff, with in-memory ffmpeg/storage only. */
describe('parallel dialogue preparation on one picture source', () => {
  let voices: { id: string; url: string; key: string; offset: number }[];
  const call = async (voice: (typeof voices)[number], maxWaitMs = 100) => {
    const { prepareDirectorLipSyncAudio } = await import(
      '@/shared/models/director-lipsync'
    );
    return prepareDirectorLipSyncAudio({
      userId,
      versionId,
      audioUrl: voice.url,
      modelSlug: 'kling-lipsync-v1',
      videoSeconds: 5,
      offsetMs: voice.offset,
      maxWaitMs,
      signal: new AbortController().signal,
    });
  };
  const read = async () =>
    (
      await testDb
        .select()
        .from(schema.directorShotVersion)
        .where(eq(schema.directorShotVersion.id, versionId))
    )[0];
  const requestFor = (voice: (typeof voices)[number]) => ({
    status: 'queued',
    requestKey: voice.key,
    requestId: randomUUID(),
    sourceUrl: 'https://media.test/gen/source.mp4',
    assetId: voice.id,
    offsetMs: voice.offset,
    durationMs: 5000,
    updatedAt: Date.now(),
  });

  beforeEach(async () => {
    const { md5 } = await import('@/shared/lib/hash');
    voices = [0, 400].map((offset, index) => {
      const id = testIdForAudio();
      return {
        id,
        offset,
        url: `https://media.test/gen/voice-${index}/a1/o0.mp3`,
        key: md5(
          JSON.stringify([
            id,
            'https://media.test/gen/source.mp4',
            offset,
            5000,
          ])
        ),
      };
    });
    await testDb.insert(schema.mediaAsset).values(
      voices.map((voice) => ({
        id: voice.id,
        ownerId: userId,
        r2Key: voice.url.slice('https://media.test/'.length),
        contentType: 'audio/mpeg',
        durationMs: 1200,
        state: 'STORED',
      }))
    );
    await testDb
      .update(schema.directorShotVersion)
      .set({ resourceMetadata: { duration: 5, untouched: 'keep me' } })
      .where(eq(schema.directorShotVersion.id, versionId));
    deps.run = vi.fn(async (_command, args) => ({
      code: 0,
      stderrTail: '',
      stdout: JSON.stringify({
        format: {
          duration: args.at(-1)?.includes('/gen/voice-')
            ? '1.2'
            : args.at(-1)?.endsWith('source.mp4')
              ? '5'
              : '5.04',
        },
      }),
    }));
  });

  it('keeps two different audio/offset preparations and reuses both with no generation jobs', async () => {
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const submitted: string[] = [];
    dispatch.mockImplementation(async (id, key) => {
      submitted.push(key);
      await barrier;
      await prepareLipSyncAudio(deps, id, key, 'https://media.test');
      return true;
    });
    const calls = voices.map((voice) => call(voice));
    await vi.waitFor(() => expect(submitted).toHaveLength(2));
    release();
    const results = await Promise.all(calls);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(results[0]).not.toEqual(results[1]);
    const metadata = (await read()).resourceMetadata as any;
    expect(metadata.untouched).toBe('keep me');
    expect(Object.keys(metadata.lipsyncAudioRequests).sort()).toEqual(
      voices.map((voice) => voice.key).sort()
    );
    for (const voice of voices)
      expect(metadata.lipsyncAudioRequests[voice.key]).toMatchObject({
        status: 'done',
        assetId: voice.id,
        offsetMs: voice.offset,
      });
    expect(await Promise.all(voices.map((voice) => call(voice)))).toEqual(
      results
    );
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(deps.media.put).toHaveBeenCalledTimes(2);
    expect(await testDb.select().from(schema.job)).toHaveLength(0);
    expect(await testDb.select().from(schema.creditReservation)).toHaveLength(
      0
    );
  });

  it('deduplicates concurrent identical preparation without replacing the queued receipt', async () => {
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    dispatch.mockImplementation(async (id, key) => {
      await barrier;
      await prepareLipSyncAudio(deps, id, key, 'https://media.test');
      return true;
    });
    const first = call(voices[0], 2000);
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    const second = call(voices[0], 2000);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toEqual(a);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(deps.media.put).toHaveBeenCalledTimes(1);
  });

  it('reads a compatible old completed single-slot receipt without another render', async () => {
    const voice = voices[0];
    await testDb
      .update(schema.directorShotVersion)
      .set({
        resourceMetadata: {
          duration: 5,
          lipsyncAudio: {
            ...requestFor(voice),
            status: 'done',
            durationSeconds: 5.04,
            resourceUrl: `https://media.test/director/lipsync-audio/${versionId}/${voice.key}.mp3`,
          },
        },
      })
      .where(eq(schema.directorShotVersion.id, versionId));
    expect(await call(voice)).toMatchObject({
      ok: true,
      durationSeconds: 5.04,
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(deps.media.put).not.toHaveBeenCalled();
  });

  it('an existing queued single-slot task lands into its own key without deleting another result', async () => {
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    const [voice, other] = voices;
    await testDb
      .update(schema.directorShotVersion)
      .set({
        resourceMetadata: {
          duration: 5,
          lipsyncAudio: requestFor(voice),
          lipsyncAudioRequests: {
            [other.key]: { ...requestFor(other), status: 'done', keep: true },
          },
        },
      })
      .where(eq(schema.directorShotVersion.id, versionId));
    expect(
      await prepareLipSyncAudio(
        deps,
        versionId,
        voice.key,
        'https://media.test'
      )
    ).toEqual({ outcome: 'done' });
    expect((await read()).resourceMetadata).toMatchObject({
      lipsyncAudioRequests: {
        [voice.key]: { status: 'done', assetId: voice.id },
        [other.key]: { status: 'done', keep: true },
      },
    });
    expect(
      await prepareLipSyncAudio(
        deps,
        versionId,
        voice.key,
        'https://media.test'
      )
    ).toEqual({ outcome: 'absorbed' });
  });

  it('a superseded running worker cannot upload or overwrite a newer retry of the same key', async () => {
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    const { setLipSyncAudioRequestSql } = await import(
      '@/platform/render/lipsync-audio-cache'
    );
    const { sql } = await import('drizzle-orm');
    const voice = voices[0];
    await testDb
      .update(schema.directorShotVersion)
      .set({
        resourceMetadata: {
          duration: 5,
          lipsyncAudioRequests: { [voice.key]: requestFor(voice) },
        },
      })
      .where(eq(schema.directorShotVersion.id, versionId));
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const originalRun = deps.run;
    let executions = 0;
    deps.run = vi.fn(async (command, args, timeoutMs) => {
      if (command === 'ffmpeg' && ++executions === 1) {
        started();
        await barrier;
      }
      return originalRun(command, args, timeoutMs);
    });
    const old = prepareLipSyncAudio(
      deps,
      versionId,
      voice.key,
      'https://media.test'
    );
    await firstStarted;
    const oldClaim = ((await read()).resourceMetadata as any)
      .lipsyncAudioRequests[voice.key].claimId;
    await testDb
      .update(schema.directorShotVersion)
      .set({
        resourceMetadata: setLipSyncAudioRequestSql(
          schema.directorShotVersion.resourceMetadata,
          voice.key,
          sql`${JSON.stringify(requestFor(voice))}::jsonb`
        ),
      })
      .where(eq(schema.directorShotVersion.id, versionId));
    expect(
      await prepareLipSyncAudio(
        deps,
        versionId,
        voice.key,
        'https://media.test'
      )
    ).toEqual({ outcome: 'done' });
    const newer = ((await read()).resourceMetadata as any).lipsyncAudioRequests[
      voice.key
    ];
    expect(newer.claimId).not.toBe(oldClaim);
    release();
    expect(await old).toEqual({ outcome: 'absorbed' });
    expect(
      ((await read()).resourceMetadata as any).lipsyncAudioRequests[voice.key]
    ).toEqual(newer);
    expect(deps.media.put).toHaveBeenCalledTimes(1);
  });

  it('a lost dispatch response does not mark an already completed task as failed', async () => {
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    dispatch.mockImplementation(async (id, key) => {
      await prepareLipSyncAudio(deps, id, key, 'https://media.test');
      return false;
    });
    expect(await call(voices[0])).toMatchObject({ ok: true });
    expect(
      ((await read()).resourceMetadata as any).lipsyncAudioRequests[
        voices[0].key
      ].status
    ).toBe('done');
  });

  it('rejects a receipt whose request key no longer matches its actual source or timing', async () => {
    const { prepareLipSyncAudio } = await import(
      '../../services/platform-render/src/lipsync-audio'
    );
    const voice = voices[0];
    await testDb
      .update(schema.directorShotVersion)
      .set({
        resourceMetadata: {
          duration: 5,
          lipsyncAudioRequests: {
            [voice.key]: { ...requestFor(voice), offsetMs: 200 },
          },
        },
      })
      .where(eq(schema.directorShotVersion.id, versionId));
    expect(
      await prepareLipSyncAudio(
        deps,
        versionId,
        voice.key,
        'https://media.test'
      )
    ).toEqual({ outcome: 'failed' });
    expect(deps.run).not.toHaveBeenCalled();
    expect(deps.media.put).not.toHaveBeenCalled();
  });

  it('passes the audio request key unchanged through the authenticated task dispatch route', async () => {
    const bus = fakeTaskBus();
    const app = createApp({
      db: testDb,
      env: { PLATFORM_RPC_SECRET: 'test-rpc' },
      taskBus: bus.bus,
      renderBaseUrl: 'https://render.test',
    });
    const response = await app.request('/rpc/director-lipsync.dispatch', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-platform-secret': 'test-rpc',
      },
      body: JSON.stringify({ versionId, audioRequestKey: voices[0].key }),
    });
    expect(response.status).toBe(200);
    expect([...bus.tasks.values()][0].payload).toEqual({
      versionId,
      audioRequestKey: voices[0].key,
    });
  });
});
