// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import { useTimelineHistory } from '@/shared/blocks/director/use-timeline-history';
import {
  inverseClipEdit,
  type DirectorClipEdit,
} from '@/shared/contracts/director-clip-edit';
import { planInlineVideoEdit } from '@/shared/lib/director-inline-video-edit';

const edit = planInlineVideoEdit({
  kind: 'split',
  shotId: 'shot',
  url: 'https://media.example.com/video.mp4',
  totalMs: 4000,
  splitMs: 2000,
  clips: [],
  leftId: 'dcl_left',
  rightId: 'dcl_right',
});
describe('atomic timeline history', () => {
  it('records both clips as one undo step and preserves a failed undo for retry', async () => {
    const editClips = vi.fn(async (_edit: DirectorClipEdit) => true);
    const timeline = {
      clips: [],
      editClips,
      createClip: vi.fn(),
      patchClip: vi.fn(),
      deleteClip: vi.fn(),
      reload: vi.fn(),
    } as unknown as DirectorTimelineApi;
    const { result } = renderHook(() => useTimelineHistory(timeline));
    await act(async () => {
      expect(await result.current.editClips!(edit)).toBe(true);
    });
    expect(result.current.canUndo).toBe(true);
    editClips.mockResolvedValueOnce(false);
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
    await act(async () => {
      await result.current.undo();
    });
    expect(editClips).toHaveBeenLastCalledWith(inverseClipEdit(edit));
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
    await act(async () => {
      await result.current.redo();
    });
    expect(editClips).toHaveBeenLastCalledWith(edit);
    expect(result.current.canUndo).toBe(true);
  });
});

it('timeline split preserves the current shot, accounts for trim and speed, and supports one-step undo/redo', async () => {
  const clip = {
    id: 'dcl_original',
    kind: 'shot',
    shotId: 'existing-shot',
    trackId: 'story:video',
    timelineStartMs: 1000,
    sourceInMs: 500,
    sourceOutMs: 2500,
    durationMs: null,
    speed: 2,
    volume: 0.6,
  };
  const editClips = vi.fn(async (_edit: DirectorClipEdit) => true),
    legacySplit = vi.fn();
  const timeline = {
    clips: [clip],
    editClips,
    splitClip: legacySplit,
    createClip: vi.fn(),
    patchClip: vi.fn(),
    deleteClip: vi.fn(),
    reload: vi.fn(),
  } as unknown as DirectorTimelineApi;
  const { result } = renderHook(() => useTimelineHistory(timeline));
  let rightId: string | null = null;
  await act(async () => {
    rightId = await result.current.splitClip(clip.id, 1500);
  });
  expect(rightId).toMatch(/^dcl_/);
  expect(legacySplit).not.toHaveBeenCalled();
  const operation = editClips.mock.calls[0][0];
  expect(operation.changes.map((change: any) => change.next)).toMatchObject([
    {
      shotId: clip.shotId,
      sourceInMs: 500,
      sourceOutMs: 1500,
      timelineStartMs: 1000,
      durationMs: 500,
      speed: 2,
      volume: 0.6,
    },
    {
      shotId: clip.shotId,
      sourceInMs: 1500,
      sourceOutMs: 2500,
      timelineStartMs: 1500,
      durationMs: 500,
      speed: 2,
      volume: 0.6,
    },
  ]);
  expect(result.current.canUndo).toBe(true);
  await act(async () => {
    await result.current.undo();
  });
  expect(editClips).toHaveBeenLastCalledWith(inverseClipEdit(operation));
  expect(result.current.canRedo).toBe(true);
  await act(async () => {
    await result.current.redo();
  });
  expect(editClips).toHaveBeenLastCalledWith(operation);
});

it('rejects invalid split points and a rejected edit without erasing prior history', async () => {
  const clip = {
    id: 'dcl_audio',
    kind: 'resource',
    resourceType: 'audio',
    resourceUrl: 'https://media.example.com/test.wav',
    trackId: 'story:vo',
    timelineStartMs: 1000,
    sourceInMs: 500,
    sourceOutMs: null,
    durationMs: 2000,
    speed: 1,
    volume: 1,
  };
  const editClips = vi.fn(async (_edit: DirectorClipEdit) => true);
  const timeline = {
    clips: [clip],
    editClips,
    createClip: vi.fn(),
    patchClip: vi.fn(async () => true),
    deleteClip: vi.fn(),
    reload: vi.fn(),
  } as unknown as DirectorTimelineApi;
  const { result } = renderHook(() => useTimelineHistory(timeline));
  await act(async () => {
    await result.current.patchClip(clip.id, { volume: 0.5 });
  });
  for (const point of [1000, 1050, 3000, Number.NaN]) {
    await act(async () => {
      expect(await result.current.splitClip(clip.id, point)).toBeNull();
    });
  }
  expect(editClips).not.toHaveBeenCalled();
  editClips.mockResolvedValueOnce(false);
  await act(async () => {
    expect(await result.current.splitClip(clip.id, 2000)).toBeNull();
  });
  expect(result.current.canUndo).toBe(true);
  await act(async () => {
    expect(await result.current.splitClip(clip.id, 2000)).toMatch(/^dcl_/);
  });
  expect(editClips.mock.calls.at(-1)?.[0].changes[1].next).toMatchObject({
    resourceType: 'audio',
    sourceInMs: 1500,
    sourceOutMs: 2500,
    durationMs: 1000,
    timelineStartMs: 2000,
  });
});

it('can delete a split half, undo its deletion, then undo the split with stable IDs', async () => {
  const { clipEditState, sameClipEditState } = await import(
    '@/shared/contracts/director-clip-edit'
  );
  const original = {
    id: 'dcl_original',
    kind: 'shot',
    shotId: 'existing-shot',
    trackId: 'story:video',
    timelineStartMs: 0,
    sourceInMs: 0,
    sourceOutMs: 4000,
    durationMs: null,
    speed: 1,
    volume: 1,
  } as import('@/shared/contracts/director').DirectorClip;
  let clips = [original];
  const editClips = vi.fn(async (edit: DirectorClipEdit) => {
    for (const change of edit.changes) {
      const current = clips.find((clip) => clip.id === change.id);
      if (
        !sameClipEditState(
          current ? clipEditState(current) : null,
          change.expected
        )
      )
        return false;
    }
    for (const change of edit.changes) {
      clips = clips.filter((clip) => clip.id !== change.id);
      if (change.next)
        clips.push({
          ...original,
          ...change.next,
          id: change.id,
          trackId: `story:${change.next.track}`,
        } as typeof original);
    }
    return true;
  });
  const rawDelete = vi.fn();
  const timeline = {
    get clips() {
      return clips;
    },
    editClips,
    deleteClip: rawDelete,
    createClip: vi.fn(),
    patchClip: vi.fn(),
    reload: vi.fn(),
  } as unknown as DirectorTimelineApi;
  const { result } = renderHook(() => useTimelineHistory(timeline));
  let rightId: string | null = null;
  await act(async () => {
    rightId = await result.current.splitClip(original.id, 2000);
  });
  expect(clips).toHaveLength(2);
  await act(async () => {
    expect(await result.current.deleteClip(rightId!)).toBe(true);
  });
  expect(clips).toHaveLength(1);
  expect(rawDelete).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.undo();
  });
  expect(clips.map((clip) => clip.id)).toContain(rightId);
  await act(async () => {
    await result.current.undo();
  });
  expect(clips).toHaveLength(1);
  expect(clipEditState(clips[0])).toEqual(clipEditState(original));
  await act(async () => {
    await result.current.redo();
  });
  expect(clips).toHaveLength(2);
  expect(new Set(clips.map((clip) => clip.shotId))).toEqual(
    new Set([original.shotId])
  );
});
