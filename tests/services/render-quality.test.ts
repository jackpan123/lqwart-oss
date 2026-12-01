import type { ExportSnapshot } from '@/platform/render/ffmpeg-plan';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  renderExport,
  type RenderDeps,
} from '../../services/platform-render/src/render';
import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
let testDb: KernelTestDb;
const snapshot: ExportSnapshot = {
  format: { width: 1280, height: 720, fps: 30, sampleRate: 48000 },
  video: [
    {
      url: 'https://media.test/video.mp4',
      timelineStartMs: 0,
      sourceInMs: 0,
      sourceOutMs: 3000,
      speed: 1,
      volume: 1,
      hasAudio: false,
    },
  ],
  bgm: [],
  vo: [],
  captions: [],
};
beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  const userId = await seedUser(testDb);
  await testDb
    .insert(schema.directorProject)
    .values({ id: 'p', userId, name: 'film' });
  await testDb
    .insert(schema.directorStory)
    .values({ id: 'story', userId, projectId: 'p' });
  await testDb
    .insert(schema.directorExport)
    .values({
      id: 'export',
      userId,
      storyId: 'story',
      status: 'queued',
      format: { resolution: '720p', fps: 30 },
      snapshot,
    });
});

function dependencies(probe: string): RenderDeps {
  return {
    db: testDb,
    tmpDir: '/tmp',
    readFile: async () => new Uint8Array([1, 2, 3]),
    removeFile: vi.fn(async () => undefined),
    media: {
      put: vi.fn(async () => undefined),
    } as unknown as RenderDeps['media'],
    run: vi.fn(async (command, args) => ({
      code: 0,
      stderrTail: '',
      stdout:
        command === 'ffprobe'
          ? args.includes('json')
            ? probe
            : 'audio\n'
          : '',
    })),
  };
}

it('stores real output dimensions, duration and streams without mutating the immutable source snapshot', async () => {
  const deps = dependencies(
    JSON.stringify({
      format: { duration: '3.067' },
      streams: [
        { codec_type: 'video', width: 1280, height: 720 },
        { codec_type: 'audio' },
      ],
    })
  );
  expect(await renderExport(deps, 'export')).toMatchObject({ outcome: 'done' });
  const [row] = await testDb
    .select()
    .from(schema.directorExport)
    .where(eq(schema.directorExport.id, 'export'));
  expect(row.format).toMatchObject({
    technicalEvidence: {
      version: 1,
      source: 'ffprobe',
      durationMs: 3067,
      width: 1280,
      height: 720,
      videoStreams: 1,
      audioStreams: 1,
      expectedAudio: true,
      outputBytes: 3,
    },
  });
  expect(row.snapshot).toEqual(snapshot);
  expect(await renderExport(deps, 'export')).toEqual({ outcome: 'absorbed' });
});

it.each([
  'not-json',
  JSON.stringify({ format: { duration: '0' }, streams: [] }),
])(
  'fails malformed output inspection instead of inventing media evidence: %s',
  async (probe) => {
    const deps = dependencies(probe);
    expect(await renderExport(deps, 'export')).toMatchObject({
      outcome: 'failed',
    });
    const [row] = await testDb
      .select()
      .from(schema.directorExport)
      .where(eq(schema.directorExport.id, 'export'));
    expect(row.status).toBe('failed');
    expect(
      (row.format as Record<string, unknown>).technicalEvidence
    ).toBeUndefined();
    expect(deps.media.put).not.toHaveBeenCalled();
  }
);
