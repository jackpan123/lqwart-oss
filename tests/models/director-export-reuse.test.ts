import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DirectorClip } from '@/shared/contracts/director';

const state = vi.hoisted(() => ({
  clips: [] as DirectorClip[],
  versionType: 'video',
  episodeNo: null as number | null,
  width: null as number | null,
  height: null as number | null,
}));
vi.mock('@/core/db', () => ({
  db: () => ({ select: () => ({ from: () => ({ where: async () => [] }) }) }),
}));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/director-board', () => ({
  getDirectorBoard: async () => ({
    story: {
      id: 's',
      projectId: 'p',
      episodeNo: state.episodeNo,
      aspectRatio: '9:16',
    },
    scenes: [
      {
        id: 'scene',
        shots: [
          {
            id: 'shot',
            activeVersionId: 'version',
            versions: [
              {
                id: 'version',
                type: state.versionType,
                resourceUrl: 'https://media.example.com/shot.mp4',
                resourceMetadata: {
                  duration: 5,
                  hasAudio: false,
                  ...(state.width ? { width: state.width } : {}),
                  ...(state.height ? { height: state.height } : {}),
                },
              },
            ],
          },
        ],
      },
    ],
  }),
}));
vi.mock('@/shared/models/director-agent', () => ({
  getDirectorProductionSettingsForStory: async () => null,
}));
vi.mock('@/shared/models/director-clip', () => ({
  listDirectorClips: async () => state.clips,
}));
vi.mock('@/shared/models/director-quality-dialogue', () => ({
  readDirectorQualityDialogue: async () => [],
  directorVoiceRequiresCaptions: () => true,
}));
const {
  buildDirectorExportSnapshot,
  DirectorExportIncompleteError,
  DirectorExportResolutionError,
} = await import('@/shared/models/director-export');
const { DirectorExportInput } = await import('@/shared/contracts/director');

const clip = (over: Partial<DirectorClip> = {}): DirectorClip => ({
  id: 'c',
  trackId: 's:video',
  kind: 'shot',
  shotId: 'shot',
  order: 'a',
  resourceUrl: null,
  resourceType: null,
  timelineStartMs: 0,
  durationMs: 2000,
  sourceInMs: 1000,
  sourceOutMs: 5000,
  speed: 2,
  volume: 0,
  text: null,
  style: null,
  position: null,
  ...over,
});
const snapshot = () =>
  buildDirectorExportSnapshot('u', 's', DirectorExportInput.parse({}));
beforeEach(() => {
  state.clips = [];
  state.versionType = 'video';
  state.episodeNo = null;
  state.width = null;
  state.height = null;
});

describe('reuse edit export snapshot', () => {
  it('preserves selected VO source windows and rate rather than restarting the paid line', async () => {
    state.clips = [
      clip(),
      clip({
        id: 'voice',
        trackId: 's:vo',
        kind: 'resource',
        shotId: null,
        resourceUrl: 'https://media.example.com/voice.mp3',
        resourceType: 'audio',
        volume: 1,
      }),
    ];
    const result = await snapshot();
    expect(result?.vo[0]).toMatchObject({
      sourceInMs: 1000,
      sourceOutMs: 5000,
      speed: 2,
      durationMs: 2000,
    });
  });
  it('exports an intentional still insert but continues rejecting a mere starting frame', async () => {
    state.clips = [
      clip({
        kind: 'resource',
        shotId: null,
        resourceType: 'image',
        resourceUrl: 'https://media.example.com/insert.jpg',
        sourceInMs: null,
        sourceOutMs: null,
        durationMs: 4200,
        speed: 1,
      }),
    ];
    expect((await snapshot())?.video[0]).toMatchObject({
      mediaType: 'image',
      sourceInMs: 0,
      sourceOutMs: 4200,
      volume: 0,
      hasAudio: false,
    });
    state.clips = [clip()];
    state.versionType = 'image';
    await expect(snapshot()).rejects.toBeInstanceOf(
      DirectorExportIncompleteError
    );
  });
  it('uses durationMs for footage with an in point but no explicit out point', async () => {
    state.clips = [
      clip({
        sourceOutMs: null,
        sourceInMs: 500,
        speed: 1.5,
        durationMs: 1000,
      }),
    ];
    expect((await snapshot())?.video[0]).toMatchObject({
      sourceInMs: 500,
      sourceOutMs: 2000,
      speed: 1.5,
    });
  });
});

describe('episode reuse completeness', () => {
  const still = () =>
    clip({
      kind: 'resource',
      resourceType: 'image',
      resourceUrl: 'https://media.example.com/hold.png',
      sourceInMs: null,
      sourceOutMs: null,
      durationMs: 30000,
      speed: 1,
    });
  it('accepts a deliberate still linked to the story shot and marks the export as rough', async () => {
    state.episodeNo = 1;
    state.versionType = 'image';
    state.clips = [still()];
    const result = await snapshot();
    expect(result?.video).toHaveLength(1);
    expect(result?.isRoughCut).toBe(true);
  });
  it.each([
    { shotId: null },
    { shotId: 'foreign-shot' },
    { resourceUrl: 'https://example.com/hold.png' },
    { resourceType: 'audio' as const },
    { durationMs: null },
  ])(
    'does not count unrelated or invalid resource placeholders: %j',
    async (over) => {
      state.episodeNo = 1;
      state.clips = [{ ...still(), ...over }];
      await expect(snapshot()).rejects.toBeInstanceOf(
        DirectorExportIncompleteError
      );
    }
  );
  it('accepts an existing video linked to its shot without treating it as a static rough cut', async () => {
    state.episodeNo = 1;
    state.clips = [
      clip({
        kind: 'resource',
        resourceType: 'video',
        resourceUrl: 'https://media.example.com/reused.mp4',
      }),
    ];
    const result = await snapshot();
    expect(result?.video[0].url).toBe('https://media.example.com/reused.mp4');
    expect(result?.isRoughCut).not.toBe(true);
  });
});


describe('native 768 export guard', () => {
  it('refuses to label 1280x720 media as 768p', async () => {
    state.width = 1280;
    state.height = 720;
    state.clips = [clip()];
    await expect(
      buildDirectorExportSnapshot(
        'u',
        's',
        DirectorExportInput.parse({ resolution: '768p' })
      )
    ).rejects.toBeInstanceOf(DirectorExportResolutionError);
  });

  it('refuses a 768p export when native dimensions are unknown', async () => {
    state.clips = [clip()];
    await expect(
      buildDirectorExportSnapshot(
        'u',
        's',
        DirectorExportInput.parse({ resolution: '768p' })
      )
    ).rejects.toBeInstanceOf(DirectorExportResolutionError);
  });

  it('renders 768p vertically at 768x1366 from a native 768 video', async () => {
    state.width = 1366;
    state.height = 768;
    state.clips = [clip()];
    const result = await buildDirectorExportSnapshot(
      'u',
      's',
      DirectorExportInput.parse({ resolution: '768p' })
    );
    expect(result?.format).toMatchObject({
      width: 768,
      height: 1366,
    });
  });

  it('fails closed for a trusted unbound resource video with unknown dimensions at 768p', async () => {
    state.clips = [
      clip({
        kind: 'resource',
        shotId: null,
        resourceType: 'video',
        resourceUrl: 'https://media.example.com/upload.mp4',
        sourceInMs: null,
        sourceOutMs: null,
        durationMs: 4200,
        speed: 1,
      }),
    ];
    await expect(
      buildDirectorExportSnapshot(
        'u',
        's',
        DirectorExportInput.parse({ resolution: '768p' })
      )
    ).rejects.toBeInstanceOf(DirectorExportResolutionError);
  });

  it('fails closed for a bound resource video whose verified size is 720p', async () => {
    state.width = 1280;
    state.height = 720;
    state.clips = [
      clip({
        kind: 'resource',
        shotId: 'shot',
        resourceType: 'video',
        resourceUrl: 'https://media.example.com/shot.mp4',
        sourceInMs: null,
        sourceOutMs: null,
        durationMs: 4200,
        speed: 1,
      }),
    ];
    await expect(
      buildDirectorExportSnapshot(
        'u',
        's',
        DirectorExportInput.parse({ resolution: '768p' })
      )
    ).rejects.toBeInstanceOf(DirectorExportResolutionError);
  });
});
