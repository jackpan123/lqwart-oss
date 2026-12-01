import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  cameraMoveById,
  clearCameraMove,
  composeCameraPrompt,
  replaceCameraMove,
  VIDEO_CAMERA_MOVES,
  type VideoCameraMove,
} from '@/shared/blocks/video-suite/camera-movement';

const expectedMoves: VideoCameraMove[] = [
  {
    id: 'pan_left',
    label: 'Pan Left',
    description: 'Pan smoothly right to left.',
    imageKey: '/suite/presets/camera-movement/pan_left.webp',
    stillImageKey: '/suite/presets/camera-movement/pan_left_still.webp',
  },
  {
    id: 'pan_right',
    label: 'Pan Right',
    description: 'Pan smoothly left to right.',
    imageKey: '/suite/presets/camera-movement/pan_right.webp',
    stillImageKey: '/suite/presets/camera-movement/pan_right_still.webp',
  },
  {
    id: 'tilt_up',
    label: 'Tilt Up',
    description: 'Tilt upward to reveal.',
    imageKey: '/suite/presets/camera-movement/tilt_up.webp',
    stillImageKey: '/suite/presets/camera-movement/tilt_up_still.webp',
  },
  {
    id: 'tilt_down',
    label: 'Tilt Down',
    description: 'Tilt downward onto the subject.',
    imageKey: '/suite/presets/camera-movement/tilt_down.webp',
    stillImageKey: '/suite/presets/camera-movement/tilt_down_still.webp',
  },
  {
    id: 'zoom_in',
    label: 'Zoom In',
    description: 'Smooth optical zoom in.',
    imageKey: '/suite/presets/camera-movement/zoom_in.webp',
    stillImageKey: '/suite/presets/camera-movement/zoom_in_still.webp',
  },
  {
    id: 'zoom_out',
    label: 'Zoom Out',
    description: 'Smooth optical pull back.',
    imageKey: '/suite/presets/camera-movement/zoom_out.webp',
    stillImageKey: '/suite/presets/camera-movement/zoom_out_still.webp',
  },
  {
    id: 'tracking_shot',
    label: 'Tracking Shot',
    description: 'Track alongside the subject.',
    imageKey: '/suite/presets/camera-movement/tracking_shot.webp',
    stillImageKey: '/suite/presets/camera-movement/tracking_shot_still.webp',
  },
  {
    id: 'follow_shot',
    label: 'Follow Shot',
    description: 'Follow behind the subject.',
    imageKey: '/suite/presets/camera-movement/follow_shot.webp',
    stillImageKey: '/suite/presets/camera-movement/follow_shot_still.webp',
  },
  {
    id: 'orbit_360',
    label: 'Orbit 360',
    description: 'Circle fully around.',
    imageKey: '/suite/presets/camera-movement/orbit_360.webp',
    stillImageKey: '/suite/presets/camera-movement/orbit_360_still.webp',
  },
  {
    id: 'crane_shot',
    label: 'Crane Shot',
    description: 'Rise up on a crane.',
    imageKey: '/suite/presets/camera-movement/crane_shot.webp',
    stillImageKey: '/suite/presets/camera-movement/crane_shot_still.webp',
  },
  {
    id: 'jib_shot',
    label: 'Jib Shot',
    description: 'Arc high to low.',
    imageKey: '/suite/presets/camera-movement/jib_shot.webp',
    stillImageKey: '/suite/presets/camera-movement/jib_shot_still.webp',
  },
  {
    id: 'drone_fly_through',
    label: 'Drone Fly-through',
    description: 'Aerial fly-through.',
    imageKey: '/suite/presets/camera-movement/drone_fly_through.webp',
    stillImageKey:
      '/suite/presets/camera-movement/drone_fly_through_still.webp',
  },
  {
    id: 'fpv_drone',
    label: 'FPV Drone',
    description: 'Fast reactive FPV.',
    imageKey: '/suite/presets/camera-movement/fpv_drone.webp',
    stillImageKey: '/suite/presets/camera-movement/fpv_drone_still.webp',
  },
];

type ExpectedCameraMoveId =
  | 'pan_left'
  | 'pan_right'
  | 'tilt_up'
  | 'tilt_down'
  | 'zoom_in'
  | 'zoom_out'
  | 'tracking_shot'
  | 'follow_shot'
  | 'orbit_360'
  | 'crane_shot'
  | 'jib_shot'
  | 'drone_fly_through'
  | 'fpv_drone';

const readWebPChunkTypes = (contents: Buffer): string[] => {
  if (contents.length < 12) throw new Error('WebP is shorter than its header');
  if (contents.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('WebP is missing its RIFF header');
  }
  if (contents.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('RIFF payload is not WebP');
  }

  const declaredFileSize = contents.readUInt32LE(4) + 8;
  if (declaredFileSize !== contents.length) {
    throw new Error('WebP RIFF size does not match the file length');
  }

  const chunkTypes: string[] = [];
  let offset = 12;
  while (offset < contents.length) {
    if (offset + 8 > contents.length) {
      throw new Error('WebP chunk header extends past the file');
    }

    const chunkType = contents.toString('ascii', offset, offset + 4);
    const chunkSize = contents.readUInt32LE(offset + 4);
    const payloadEnd = offset + 8 + chunkSize;
    const paddedEnd = payloadEnd + (chunkSize % 2);
    if (payloadEnd > contents.length || paddedEnd > contents.length) {
      throw new Error(`WebP ${chunkType} chunk extends past the file`);
    }

    chunkTypes.push(chunkType);
    offset = paddedEnd;
  }

  if (offset !== contents.length) {
    throw new Error('WebP chunks do not end at the file boundary');
  }
  return chunkTypes;
};

describe('VIDEO_CAMERA_MOVES', () => {
  it('keeps the canonical order, copy, and local image paths', () => {
    expect(VIDEO_CAMERA_MOVES).toEqual(expectedMoves);
  });

  it('preserves literal ids and readonly move fields at type level', () => {
    expectTypeOf<
      (typeof VIDEO_CAMERA_MOVES)[number]['id']
    >().toEqualTypeOf<ExpectedCameraMoveId>();

    const typedMove: VideoCameraMove = VIDEO_CAMERA_MOVES[0];
    if (false) {
      // @ts-expect-error canonical move fields are readonly
      typedMove.id = 'pan_right';
    }

    expect(typedMove.id).toBe('pan_left');
  });
});

describe('camera movement selection', () => {
  it('looks up known ids and rejects unknown or empty ids', () => {
    expect(cameraMoveById('tilt_down')).toEqual(expectedMoves[3]);
    expect(cameraMoveById('stale_move')).toBeNull();
    expect(cameraMoveById(null)).toBeNull();
  });

  it('replaces the current selection instead of accumulating movements', () => {
    expect(replaceCameraMove('pan_left', 'zoom_in')).toBe('zoom_in');
    expect(replaceCameraMove(null, 'follow_shot')).toBe('follow_shot');
    expect(replaceCameraMove('pan_left', 'stale_move')).toBeNull();
    expect(replaceCameraMove('pan_left', null)).toBeNull();
  });

  it('clears any current selection', () => {
    expect(clearCameraMove('orbit_360')).toBeNull();
    expect(clearCameraMove(null)).toBeNull();
  });

  it('replaces one field selection without changing another field', () => {
    const previous: Record<number, string | null> = {
      2: 'pan_left',
      5: 'tilt_up',
    };
    const next = {
      ...previous,
      2: replaceCameraMove(previous[2] ?? null, 'zoom_in'),
    };

    expect(next).toEqual({ 2: 'zoom_in', 5: 'tilt_up' });
  });
});

describe('composeCameraPrompt', () => {
  it('trims text and joins it to the selected movement with one space', () => {
    expect(composeCameraPrompt('  A cyclist at dusk.  ', 'tracking_shot')).toBe(
      'A cyclist at dusk. Track alongside the subject.'
    );
  });

  it('supports text-only and movement-only prompts', () => {
    expect(composeCameraPrompt('  A quiet lake.  ', null)).toBe(
      'A quiet lake.'
    );
    expect(composeCameraPrompt('   ', 'zoom_out')).toBe(
      'Smooth optical pull back.'
    );
  });

  it('falls back to trimmed text for stale movement ids', () => {
    expect(
      composeCameraPrompt('  Keep the subject centered.  ', 'old_move')
    ).toBe('Keep the subject centered.');
    expect(composeCameraPrompt('   ', 'old_move')).toBe('');
  });
});
