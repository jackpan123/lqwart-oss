// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useDirectorTimeline } from '@/shared/blocks/director/use-director-timeline';
import { useTimelineHistory } from '@/shared/blocks/director/use-timeline-history';
import { DirectorClip } from '@/shared/contracts/director';
import { clipEditState } from '@/shared/contracts/director-clip-edit';
import { DIRECTOR_FILTERS } from '@/shared/contracts/director-filter';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const clip = DirectorClip.parse({
  id: 'dcl_left',
  shotId: null,
  resourceUrl: null,
  resourceType: null,
  sourceInMs: null,
  sourceOutMs: null,
  text: null,
  position: null,
  trackId: 'story:filters',
  kind: 'filter',
  order: 'a0',
  timelineStartMs: 0,
  durationMs: 3000,
  speed: 1,
  volume: 1,
  style: { filter: { id: DIRECTOR_FILTERS[0].id, intensity: 0.7 } },
});

it.each([true, false])(
  'reconciles a lost split response only if both halves committed: %s',
  async (committed) => {
    let rows = [clip];
    let postCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/edit')) {
        postCount++;
        if (committed)
          rows = [
            { ...clip, durationMs: 1000 },
            {
              ...clip,
              id: 'dcl_right',
              timelineStartMs: 1000,
              durationMs: 2000,
            },
          ];
        throw new TypeError('lost response');
      }
      return Response.json({
        success: true,
        data: url.endsWith('/tracks') ? { tracks: [] } : { clips: rows },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useTimelineHistory(useDirectorTimeline('story', true))
    );
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const state = clipEditState(clip);
    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.editClips!({
        changes: [
          {
            id: clip.id,
            expected: state,
            next: { ...state, durationMs: 1000 },
          },
          {
            id: 'dcl_right',
            expected: null,
            next: { ...state, timelineStartMs: 1000, durationMs: 2000 },
          },
        ],
      });
    });
    expect(ok).toBe(committed);
    expect(result.current.canUndo).toBe(committed);
    expect(result.current.clips).toHaveLength(committed ? 2 : 1);
    expect(postCount).toBe(1);
  }
);

it('retries a failed refresh after a committed edit without replaying the write', async () => {
  let rows = [clip];
  let failRead = false;
  let postCount = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        postCount++;
        rows = [{ ...clip, durationMs: 1000 }];
        failRead = true;
        return Response.json({ success: true, data: { updated: true } });
      }
      if (url.endsWith('/clips') && failRead) {
        failRead = false;
        throw new TypeError('read interrupted');
      }
      return Response.json({
        success: true,
        data: url.endsWith('/tracks') ? { tracks: [] } : { clips: rows },
      });
    })
  );
  const { result } = renderHook(() => useDirectorTimeline('story', true));
  await waitFor(() => expect(result.current.loaded).toBe(true));
  const state = clipEditState(clip);
  await act(async () => {
    expect(
      await result.current.editClips({
        changes: [
          {
            id: clip.id,
            expected: state,
            next: { ...state, durationMs: 1000 },
          },
        ],
      })
    ).toBe(true);
  });
  expect(result.current.clips[0].durationMs).toBe(1000);
  expect(postCount).toBe(1);
});
