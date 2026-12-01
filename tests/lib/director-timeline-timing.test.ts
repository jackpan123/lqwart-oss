import { describe, expect, it } from 'vitest';

import type { DirectorClip } from '@/shared/contracts/director';
import {
  directorClipDurationMs,
  directorClipsInLayerOrder,
  directorClipSourceTimeMs,
  directorClipSpeedPatch,
  directorPictureClipAt,
  directorResourceLeftTrimPatch,
  directorScenePreviewClips,
} from '@/shared/lib/director-timeline-timing';

const clip = (over: Partial<DirectorClip> = {}): DirectorClip => ({
  id: 'c',
  trackId: 's:video',
  kind: 'shot',
  shotId: 'shot',
  order: 'a',
  resourceUrl: null,
  resourceType: null,
  timelineStartMs: 10000,
  durationMs: 5000,
  sourceInMs: 1000,
  sourceOutMs: 5000,
  speed: 2,
  volume: 1,
  text: null,
  style: null,
  position: null,
  ...over,
});

describe('shared edit timing', () => {
  it('trimmed footage takes two seconds at 2x in preview and export, not stale durationMs', () => {
    const c = clip();
    expect(directorClipDurationMs(c)).toBe(2000);
    expect(directorClipSourceTimeMs(c, 11250)).toBe(3500);
  });
  it('an explicit still hold keeps its intended duration', () => {
    expect(
      directorClipDurationMs(
        clip({
          resourceType: 'image',
          sourceInMs: null,
          sourceOutMs: null,
          durationMs: 4200,
        })
      )
    ).toBe(4200);
  });
  it('scene preview rebases actual edits, clips a crossing voice and caption, and excludes out-of-window clips', () => {
    const picture = clip();
    const voice = clip({
      id: 'vo',
      trackId: 's:vo',
      kind: 'resource',
      shotId: null,
      resourceType: 'audio',
      timelineStartMs: 9000,
      sourceInMs: 500,
      sourceOutMs: 8500,
      speed: 2,
    });
    const caption = clip({
      id: 'cap',
      trackId: 's:captions',
      kind: 'text',
      shotId: null,
      timelineStartMs: 9500,
      durationMs: 5000,
      sourceInMs: null,
      sourceOutMs: null,
      speed: 1,
      text: '对白',
    });
    const still = clip({
      id: 'hold',
      kind: 'resource',
      shotId: null,
      resourceType: 'image',
      timelineStartMs: 11500,
      durationMs: 1500,
      sourceInMs: null,
      sourceOutMs: null,
      speed: 1,
    });
    const other = clip({ id: 'next', shotId: 'other', timelineStartMs: 12000 });
    const result = directorScenePreviewClips(
      [picture, voice, caption, still, other],
      new Set(['shot']),
      's:video'
    );
    expect(result.map((c) => c.id)).toEqual(['vo', 'cap', 'c', 'hold']);
    const byId = new Map(result.map((item) => [item.id, item]));
    expect(byId.get('c')).toMatchObject({
      timelineStartMs: 0,
      sourceInMs: 1000,
      sourceOutMs: 5000,
      durationMs: 2000,
    });
    expect(byId.get('vo')).toMatchObject({
      timelineStartMs: 0,
      sourceInMs: 2500,
      sourceOutMs: 6500,
      durationMs: 2000,
      speed: 2,
    });
    expect(byId.get('cap')).toMatchObject({
      timelineStartMs: 0,
      durationMs: 2000,
      sourceInMs: null,
      sourceOutMs: null,
    });
    expect(byId.get('hold')).toMatchObject({
      timelineStartMs: 1500,
      durationMs: 500,
      sourceInMs: null,
      sourceOutMs: null,
    });
    expect(
      directorScenePreviewClips([other], new Set(['shot']), 's:video')
    ).toEqual([]);
  });
});

describe('planned scene window with reusable resource footage', () => {
  it('plays a pure still-image rough cut and its crossing audio using the scene plan', () => {
    const still = clip({
      id: 'hold',
      kind: 'resource',
      shotId: null,
      resourceType: 'image',
      timelineStartMs: 5000,
      durationMs: 30000,
      sourceInMs: null,
      sourceOutMs: null,
      speed: 1,
    });
    const voice = clip({
      id: 'voice',
      trackId: 's:vo',
      kind: 'resource',
      shotId: null,
      resourceType: 'audio',
      timelineStartMs: 4000,
      durationMs: 40000,
      sourceInMs: 0,
      sourceOutMs: null,
      speed: 1,
    });
    const outside = clip({
      id: 'outside',
      kind: 'resource',
      shotId: null,
      resourceType: 'image',
      timelineStartMs: 35000,
      durationMs: 3000,
      sourceInMs: null,
      sourceOutMs: null,
      speed: 1,
    });
    const result = directorScenePreviewClips(
      [still, voice, outside],
      new Set(),
      's:video',
      { sceneStartMs: 5000, targetDurationMs: 30000 }
    );
    expect(result.map((c) => c.id)).toEqual(['voice', 'hold']);
    const byId = new Map(result.map((item) => [item.id, item]));
    expect(byId.get('hold')).toMatchObject({
      timelineStartMs: 0,
      durationMs: 30000,
      sourceInMs: null,
      sourceOutMs: null,
    });
    expect(byId.get('voice')).toMatchObject({
      timelineStartMs: 0,
      durationMs: 30000,
      sourceInMs: 1000,
      sourceOutMs: 31000,
    });
  });
  it('uses the plan boundary ahead of a shot inferred window', () => {
    const result = directorScenePreviewClips(
      [clip()],
      new Set(['shot']),
      's:video',
      { sceneStartMs: 11000, targetDurationMs: 500 }
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      timelineStartMs: 0,
      durationMs: 500,
      sourceInMs: 3000,
      sourceOutMs: 4000,
    });
  });
});

describe('speed edits preserve paid source audio', () => {
  it('makes an implicit audio source window explicit and changes the timeline length', () => {
    const voice = clip({
      kind: 'resource',
      resourceType: 'audio',
      sourceInMs: 1000,
      sourceOutMs: null,
      durationMs: 4000,
      speed: 1,
    });
    const fast = directorClipSpeedPatch(voice, 2);
    expect(fast).toEqual({
      sourceInMs: 1000,
      sourceOutMs: 5000,
      durationMs: 2000,
      speed: 2,
    });
    expect(directorClipDurationMs({ ...voice, ...fast })).toBe(2000);
    const slow = directorClipSpeedPatch({ ...voice, ...fast }, 0.5);
    expect(slow).toEqual({
      sourceInMs: 1000,
      sourceOutMs: 5000,
      durationMs: 8000,
      speed: 0.5,
    });
  });
  it('retains a selected source window and refuses to invent an unknown duration', () => {
    expect(
      directorClipSpeedPatch(
        clip({
          sourceInMs: 1000,
          sourceOutMs: 5000,
          durationMs: 9000,
          speed: 1,
        }),
        2
      )
    ).toEqual({
      sourceInMs: 1000,
      sourceOutMs: 5000,
      durationMs: 2000,
      speed: 2,
    });
    expect(
      directorClipSpeedPatch({ sourceOutMs: null, durationMs: null }, 2)
    ).toBeNull();
  });
});

describe('picture layers and real still trims', () => {
  it('shows the last active overlay, retains saved ties, and reveals the base again', () => {
    const base = clip({
      id: 'base',
      timelineStartMs: 0,
      sourceInMs: null,
      sourceOutMs: null,
      durationMs: 4000,
      speed: 1,
    });
    const top = { ...base, id: 'top', timelineStartMs: 1000, durationMs: 1000 };
    const sameStart = { ...top, id: 'same', durationMs: 500 };
    const layers = [top, base, sameStart];
    expect(directorClipsInLayerOrder(layers).map((item) => item.id)).toEqual([
      'base',
      'top',
      'same',
    ]);
    expect(directorPictureClipAt(layers, 500)?.id).toBe('base');
    expect(directorPictureClipAt(layers, 1200)?.id).toBe('same');
    expect(directorPictureClipAt(layers, 1500)?.id).toBe('top');
    expect(directorPictureClipAt(layers, 2500)?.id).toBe('base');
    expect(directorPictureClipAt(layers, 4000)).toBeNull();
  });
  it('keeps other-scene overlaps and their original layer order when both rebase to zero', () => {
    const base = clip({
      id: 'base',
      timelineStartMs: 0,
      sourceInMs: null,
      sourceOutMs: null,
      durationMs: 4000,
      speed: 1,
    });
    const top = {
      ...base,
      id: 'other-scene',
      shotId: 'other',
      timelineStartMs: 1000,
      durationMs: 1000,
    };
    const result = directorScenePreviewClips(
      [top, base],
      new Set(['shot']),
      's:video',
      { sceneStartMs: 1500, targetDurationMs: 1000 }
    );
    expect(result.map((item) => item.id)).toEqual(['base', 'other-scene']);
    expect(result.map((item) => item.timelineStartMs)).toEqual([0, 0]);
    expect(directorPictureClipAt(result, 100)?.id).toBe('other-scene');
    expect(directorPictureClipAt(result, 500)?.id).toBe('base');
  });
  it('left trims still holds without introducing an invalid source window', () => {
    const still = clip({
      kind: 'resource',
      resourceType: 'image',
      sourceInMs: null,
      sourceOutMs: null,
      durationMs: 4200,
      speed: 1,
    });
    expect(directorResourceLeftTrimPatch(still, 700)).toEqual({
      timelineStartMs: 10700,
      durationMs: 3500,
    });
    expect(
      directorResourceLeftTrimPatch(
        { ...still, resourceType: 'audio', sourceInMs: 500, speed: 2 },
        700
      )
    ).toEqual({ timelineStartMs: 10700, durationMs: 3500, sourceInMs: 1900 });
  });
});
