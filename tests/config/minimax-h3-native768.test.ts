import { describe, expect, it } from 'vitest';

import { buildVideoCreationForms } from '@/config/tools/video-forms';
import { VIDEO_REFERENCE_SUPPORT } from '@/config/tools/video-references';
import {
  MINIMAX_H3_DURATION,
  MINIMAX_VIDEO_LIMITS,
  isNativeMinimaxH3Route,
  minimaxH3UpstreamCost,
  normalizeMinimaxResolution,
  validateMinimaxVideoContent,
} from '@/shared/contracts/minimax-h3';
import {
  DIRECTOR_PRODUCTION_RESOLUTIONS,
  directorProductionResolutionFor,
} from '@/shared/contracts/director-production';
import { exportResolution } from '@/shared/contracts/director';
import type { VideoModel } from '@/shared/models/video-catalog';
import { klingLipSyncSize } from '@/platform/render/lipsync-input';

const IMG = (i: number) => `https://media.test/ref-${i}.png`;
const VID = (i: number) => `https://media.test/ref-${i}.mp4`;
const AUD = (i: number) => `https://media.test/ref-${i}.mp3`;
const durations = Array.from(
  { length: MINIMAX_H3_DURATION.max - MINIMAX_H3_DURATION.min + 1 },
  (_, i) => MINIMAX_H3_DURATION.min + i
);

const H3: VideoModel = {
  slug: 'minimax-h3',
  name: 'MiniMax H3',
  credits: 114,
  unit: 'second',
  routeSlug: 'minimax-h3',
  tagline: '',
  durations,
  resolutions: ['768P', '2K'],
  resolutionDefault: '768P',
  t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  audio: false,
  order: 1,
};

const createForm = () =>
  buildVideoCreationForms([], [H3]).find(
    (form) => form.formId === 'create-video:minimax-h3'
  )!;
const animateForm = () =>
  buildVideoCreationForms([H3], []).find(
    (form) => form.formId === 'animate-video:minimax-h3'
  )!;

describe('MiniMax H3 shared contract', () => {
  it('normalizes only at the provider boundary and rejects wrong-model tiers', () => {
    expect(normalizeMinimaxResolution('MiniMax-H3', '768p')).toBe('768P');
    expect(normalizeMinimaxResolution('MiniMax-H3', '2k')).toBe('2K');
    expect(normalizeMinimaxResolution('MiniMax-H3', '720p')).toBeUndefined();
    expect(
      normalizeMinimaxResolution('MiniMax-H3-Max', '2K')
    ).toBeUndefined();
    expect(normalizeMinimaxResolution('MiniMax-H3-Max', '480p')).toBe('480P');
  });

  it('rejects first/last mixing, missing first frame and over-count reference roles', () => {
    expect(
      validateMinimaxVideoContent({
        firstFrame: IMG(1),
        lastFrame: IMG(2),
      }).mode
    ).toBe('i2v');
    expect(
      validateMinimaxVideoContent({ lastFrame: IMG(1) }).errors.join(' ')
    ).toMatch(/first_frame/);
    expect(
      validateMinimaxVideoContent({
        firstFrame: IMG(1),
        referenceImages: [IMG(2)],
      }).errors.join(' ')
    ).toMatch(/mutually exclusive/);
    expect(
      validateMinimaxVideoContent({
        referenceImages: Array.from(
          { length: MINIMAX_VIDEO_LIMITS.maxReferenceImages + 1 },
          (_, i) => IMG(i)
        ),
      }).errors.join(' ')
    ).toMatch(/reference images/);
    expect(
      validateMinimaxVideoContent({
        referenceVideos: Array.from(
          { length: MINIMAX_VIDEO_LIMITS.maxReferenceVideos + 1 },
          (_, i) => VID(i)
        ),
      }).errors.join(' ')
    ).toMatch(/reference videos/);
    expect(
      validateMinimaxVideoContent({
        referenceAudios: Array.from(
          { length: MINIMAX_VIDEO_LIMITS.maxReferenceAudios + 1 },
          (_, i) => AUD(i)
        ),
      }).errors.join(' ')
    ).toMatch(/reference audio/);
  });

  it('prices output + input video + extra images separately from retail credits', () => {
    expect(
      minimaxH3UpstreamCost({ resolution: '768P', outputSeconds: 5 })
        .totalUsd
    ).toBeCloseTo(0.4, 6);
    expect(
      minimaxH3UpstreamCost({ resolution: '2K', outputSeconds: 5 }).totalUsd
    ).toBeCloseTo(0.65, 6);
    // First 5 images free; the 6th and 7th add $0.04 each.
    expect(
      minimaxH3UpstreamCost({
        resolution: '768P',
        outputSeconds: 5,
        referenceImageCount: 7,
      }).extraImageUsd
    ).toBeCloseTo(0.08, 6);
    // Reference video input is $0.08/s; reference audio is free.
    expect(
      minimaxH3UpstreamCost({
        resolution: '768P',
        outputSeconds: 5,
        inputVideoSeconds: 10,
        referenceImageCount: 5,
      }).totalUsd
    ).toBeCloseTo(1.2, 6);
  });
});

describe('MiniMax H3 creation forms reject before acceptance', () => {
  it('does not advertise H3 reference-to-video while metadata/cost validation is incomplete', () => {
    expect(VIDEO_REFERENCE_SUPPORT['minimax-h3']).toBeUndefined();
    const form = createForm();
    for (const input of [
      { visualReferences: [IMG(1)] },
      { videoReferences: [VID(1)] },
      { audioReferences: [AUD(1)] },
    ]) {
      expect(
        form.inputSchema.safeParse({
          tool: 'create-video',
          prompt: 'x',
          ...input,
        }).success
      ).toBe(false);
    }
  });

  it('keeps native 768P and explicit 9:16 on the supported text-to-video lane', () => {
    const form = createForm();
    const parsed = form.inputSchema.parse({
      tool: 'create-video',
      prompt: 'a quiet close-up',
      duration: 5,
      aspectRatio: '9:16',
    });
    const route = form.resolve(parsed as Record<string, unknown>);
    expect(route.capability).toBe('video.t2v');
    const input = route.input as Record<string, unknown>;
    expect(input.resolution).toBe('768P');
    expect(input.aspectRatio).toBe('9:16');
    expect(input.duration).toBe(5);
  });

  it('rejects invalid H3 durations and resolutions instead of clamping them', () => {
    const form = createForm();
    for (const duration of [3, 16, 7.5]) {
      expect(() =>
        form.resolve({
          tool: 'create-video',
          prompt: 'x',
          duration,
        })
      ).toThrow(/duration/);
    }
    expect(() =>
      form.resolve({
        tool: 'create-video',
        prompt: 'x',
        duration: 5,
        resolution: '720p',
      })
    ).toThrow(/not a valid resolution/);
  });

  it('keeps native image-to-video 768P and rejects a fake 720 request', () => {
    const form = animateForm();
    const route = form.resolve({
      tool: 'animate-video',
      prompt: 'x',
      imageUrls: [IMG(1)],
      duration: 5,
      resolution: '768p',
    });
    expect((route.input as Record<string, unknown>).resolution).toBe('768P');
    expect(() =>
      form.resolve({
        tool: 'animate-video',
        prompt: 'x',
        imageUrls: [IMG(1)],
        duration: 5,
        resolution: '720p',
      })
    ).toThrow(/not a valid resolution/);
    expect(() =>
      form.resolve({
        tool: 'animate-video',
        prompt: 'x',
        imageUrls: [IMG(1)],
        duration: 16,
      })
    ).toThrow(/duration/);
  });
});

describe('native 768 render and lip-sync geometry', () => {
  it('propagates a real even 768 tier, distinct from 720', () => {
    expect(exportResolution('16:9', '768p')).toEqual({
      width: 1366,
      height: 768,
    });
    expect(exportResolution('9:16', '768p')).toEqual({
      width: 768,
      height: 1366,
    });
    expect(exportResolution('1:1', '768p')).toEqual({
      width: 768,
      height: 768,
    });
    expect(exportResolution('16:9', '720p')).toEqual({
      width: 1280,
      height: 720,
    });
  });

  it('retains 768P lip-sync output and only scales outside Kling’s envelope', () => {
    expect(klingLipSyncSize(1366, 768)).toEqual({ width: 1366, height: 768 });
    expect(klingLipSyncSize(768, 1366)).toEqual({ width: 768, height: 1366 });
    expect(klingLipSyncSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(klingLipSyncSize(2560, 1440)).toEqual({ width: 1920, height: 1080 });
    expect(klingLipSyncSize(640, 360)).toEqual({ width: 1280, height: 720 });
  });
});


describe('production resolution selection', () => {
  it('never drifts from H3 native 768 to 2K or a fake 720', () => {
    expect(DIRECTOR_PRODUCTION_RESOLUTIONS).toContain('768p');
    expect(directorProductionResolutionFor(['768P', '2K'])).toBe('768p');
    expect(directorProductionResolutionFor(['768P', '2K'], '2K')).toBe('768p');
    expect(directorProductionResolutionFor(['768P', '2K'], '720p')).toBe(
      '768p'
    );
    expect(directorProductionResolutionFor(['480p', '720p', '1080p'])).toBe(
      '720p'
    );
    expect(directorProductionResolutionFor(['480p', '720p', '1080p'], '1080p')).toBe(
      '1080p'
    );
  });

  it('accepts only the native minimax/MiniMax-H3 route as H3', () => {
    expect(
      isNativeMinimaxH3Route({
        providerSlug: 'minimax',
        providerModelId: 'MiniMax-H3',
      })
    ).toBe(true);
    expect(
      isNativeMinimaxH3Route({
        providerSlug: 'fal',
        providerModelId: 'minimax/h3/image-to-video',
      })
    ).toBe(false);
    expect(
      isNativeMinimaxH3Route({
        providerSlug: 'minimax',
        providerModelId: 'MiniMax-H3-Max',
      })
    ).toBe(false);
  });
});
