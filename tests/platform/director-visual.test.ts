import { buildFfmpegPlan } from '@/platform/render/ffmpeg-plan';
import { describe, expect, it } from 'vitest';

import { DirectorClipPatchInput } from '@/shared/contracts/director';
import {
  directorExportVisual,
  directorPictureStyle,
  directorVisualTransform,
} from '@/shared/contracts/director-visual';
import {
  directorQualityFingerprint,
  directorSceneSlice,
} from '@/shared/models/director-quality-snapshot';

describe('canvas transforms', () => {
  it('validates finite transform ranges rather than interpolating arbitrary filter expressions', () => {
    for (const visual of [
      { rotation: '0, movie=/etc/passwd' },
      { width: 0 },
      { x: 101 },
      { y: -1 },
      { rotation: 361 },
      { width: Infinity },
    ])
      expect(
        DirectorClipPatchInput.safeParse({ style: { visual } }).success
      ).toBe(false);
    expect(directorVisualTransform(null)).toEqual({
      width: 100,
      x: 50,
      y: 50,
      rotation: 0,
    });
  });
  it('maps the same center, width and clockwise rotation into preview and export', () => {
    const visual = { width: 50, x: 25, y: 75, rotation: 90 };
    expect(directorPictureStyle(visual)).toMatchObject({
      left: '25%',
      top: '75%',
      transform: 'translate(-50%, -50%) rotate(90deg) scale(0.5)',
    });
    const plan = buildFfmpegPlan({
      format: { width: 640, height: 360, fps: 30, sampleRate: 48000 },
      video: [
        {
          url: 'test.mp4',
          timelineStartMs: 0,
          sourceInMs: 0,
          sourceOutMs: 1000,
          speed: 1,
          volume: 0,
          hasAudio: false,
          visual,
        },
      ],
      bgm: [],
      vo: [],
      captions: [],
    });
    expect(plan.filterComplex).toContain(
      'scale=320:180,format=rgba,rotate=1.57079633'
    );
    expect(plan.filterComplex).toContain(
      'overlay=x=160-overlay_w/2:y=270-overlay_h/2:'
    );
  });
});

it('preserves scene-cut transforms and neutral legacy review fingerprints', async () => {
  const video = {
    url: 'test.mp4',
    timelineStartMs: 0,
    sourceInMs: 0,
    sourceOutMs: 4000,
    speed: 1,
    volume: 1,
    hasAudio: true,
  };
  const legacy = {
    format: { width: 640, height: 360, fps: 30, sampleRate: 48000 },
    video: [video],
    bgm: [],
    vo: [],
    captions: [],
  };
  const neutral = {
    ...legacy,
    video: [
      {
        ...video,
        ...directorExportVisual({
          visual: { width: 100, x: 50, y: 50, rotation: 0 },
        }),
      },
    ],
  };
  expect(await directorQualityFingerprint(neutral)).toBe(
    await directorQualityFingerprint(legacy)
  );
  const visual = { width: 80, x: 35, y: 60, rotation: 30 };
  const edited = { ...legacy, video: [{ ...video, visual }] };
  expect(directorSceneSlice(edited, 1000, 3000).video[0]).toMatchObject({
    visual,
    sourceInMs: 1000,
    sourceOutMs: 3000,
  });
  expect(await directorQualityFingerprint(edited)).not.toBe(
    await directorQualityFingerprint(legacy)
  );
});
