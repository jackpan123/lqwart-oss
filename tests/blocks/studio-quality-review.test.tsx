// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  qualityCheckpointTimes,
  StudioQualityReview,
} from '@/shared/blocks/studio/studio-quality-review';
import type { DirectorQualityState } from '@/shared/contracts/director-quality';

vi.mock('@/shared/components/ui/dialog', () => ({
  Dialog: ({ open, children }: any) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h1>{children}</h1>,
  DialogDescription: ({ children }: any) => <p>{children}</p>,
}));
const board = {
  story: { id: 'story', aspectRatio: '16:9' },
  scenes: [{ shots: [{ id: 'shot', title: 'Maya reads' }] }],
} as any;
const checks = [
  'Identity',
  'Wardrobe',
  'Scene & props',
  'Action',
  'Speaker',
  'Voice',
  'Lip sync',
  'Subtitles',
];
let state: DirectorQualityState;
let writes: Array<{ url: string; body: any }>;
let conflict = false;
beforeEach(() => {
  sessionStorage.clear();
  writes = [];
  conflict = false;
  state = {
    storyId: 'story',
    exportId: 'preview',
    fingerprint: 'a'.repeat(64),
    status: 'unreviewed',
    current: true,
    technical: [
      { id: 'duration', result: 'pass', notes: 'Measured six seconds.' },
    ],
    shots: [
      {
        clipId: 'clip-a',
        shotId: 'shot',
        versionId: 'video-v1',
        startMs: 0,
        endMs: 6000,
      },
    ],
    review: null,
    history: [],
    finalGate: {
      allowed: false,
      reasons: ['Human observations are still required.'],
    },
    renderSettings: {
      fileFormat: 'mp4',
      resolution: '1080p',
      fps: 60,
      aspectRatio: '16:9',
      endCard: true,
      nextEpisodeTeaser: false,
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        writes.push({ url, body });
        if (url.endsWith('/export'))
          return Response.json({
            success: true,
            data: { exportId: 'final-render' },
          });
        if (conflict)
          return Response.json(
            {
              success: false,
              error: { message: 'The cut changed. Render a new preview.' },
            },
            { status: 409 }
          );
        return Response.json({
          success: true,
          data: { ...state, status: 'unknown' },
        });
      }
      return Response.json({
        success: true,
        data: url.includes('/exports/')
          ? {
              export: { id: 'preview', storyId: 'story', status: 'done' },
              shareUrl: 'https://media.test/preview.mp4',
            }
          : state,
      });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const mount = async () => {
  const view = render(
    <StudioQualityReview open onOpenChange={vi.fn()} board={board} />
  );
  await screen.findByText('Maya reads');
  await waitFor(() =>
    expect(view.container.querySelector('video')).not.toBeNull()
  );
  return view.container.querySelector('video')!;
};
const observe = async (video: HTMLVideoElement) => {
  fireEvent.play(video);
  Object.defineProperty(video, 'paused', { configurable: true, value: false });
  video.currentTime = 1;
  fireEvent.timeUpdate(video);
  fireEvent.click(
    screen.getByLabelText('I watched the full preview with sound.')
  );
  fireEvent.click(
    screen.getByLabelText('I watched this entire shot with sound.')
  );
  for (const name of ['First frame', 'Middle frame', 'Last frame']) {
    fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.seeked(video);
  }
  for (const label of checks) {
    fireEvent.change(screen.getByLabelText(`Clip 1 ${label} result`), {
      target: { value: 'unknown' },
    });
    fireEvent.change(screen.getByLabelText(`Clip 1 ${label} notes`), {
      target: { value: `Could not confirm ${label} at 3 seconds.` },
    });
  }
};

it('keeps technical success separate from unreviewed human checks and blocks final export', async () => {
  await mount();
  expect(
    (screen.getByRole('button', { name: 'Final export' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  expect(
    (screen.getByLabelText('Clip 1 Identity result') as HTMLSelectElement).value
  ).toBe('');
  expect(screen.getByText(/do not certify visual identity/)).toBeTruthy();
  expect(
    (
      screen.getByRole('button', {
        name: 'Render preview',
      }) as HTMLButtonElement
    ).disabled
  ).toBe(false);
});

it('stores actual checkpoint times and unknown observations against the exact viewed fingerprint and candidate', async () => {
  const video = await mount();
  await observe(video);
  fireEvent.click(screen.getByRole('button', { name: 'Save observed review' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].body).toMatchObject({
    exportId: 'preview',
    expectedFingerprint: 'a'.repeat(64),
    playbackConfirmed: true,
    shots: [
      {
        clipId: 'clip-a',
        shotId: 'shot',
        versionId: 'video-v1',
        checkpointsMs: [1000, 3000, 5000],
        fullPlaybackConfirmed: true,
        checks: {
          identity: {
            result: 'unknown',
            notes: 'Could not confirm Identity at 3 seconds.',
          },
        },
      },
    ],
  });
  expect(
    (screen.getByRole('button', { name: 'Final export' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
});

it('preserves stale observations and stops saving them until the user reloads the cut', async () => {
  const video = await mount();
  await observe(video);
  conflict = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save observed review' }));
  await screen.findByRole('alert');
  expect(
    (screen.getByLabelText('Clip 1 Identity notes') as HTMLTextAreaElement)
      .value
  ).toContain('Could not confirm');
  expect(
    (
      screen.getByRole('button', {
        name: 'Save observed review',
      }) as HTMLButtonElement
    ).disabled
  ).toBe(true);
  expect(writes).toHaveLength(1);
});

it('submits a final render using the exact reviewed format and extras', async () => {
  state.finalGate = { allowed: true, reasons: [] };
  state.status = 'passed';
  await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Final export' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].body).toMatchObject({
    ...state.renderSettings,
    purpose: 'final',
    requestKey: expect.any(String),
  });
});

it('places default checkpoint targets inside the three actual shot thirds', () => {
  expect(
    qualityCheckpointTimes({
      clipId: 'clip-a',
      shotId: 'shot',
      versionId: 'version',
      startMs: 6000,
      endMs: 12000,
    })
  ).toEqual([7000, 9000, 11000]);
});

it('restores an unfinished server render after reopen and clears a transient polling read error when it recovers', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let polls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/stories/story/export'))
        return Response.json({
          success: true,
          data: { export: { id: 'pending-render', status: 'rendering' } },
        });
      if (url.includes('/quality'))
        return Response.json({
          success: true,
          data: {
            ...state,
            exportId: url.includes('pending-render')
              ? 'pending-render'
              : 'preview',
          },
        });
      if (url.endsWith('/exports/pending-render')) {
        if (++polls === 1) throw new Error('Temporary render status error');
        return Response.json({
          success: true,
          data: {
            export: {
              id: 'pending-render',
              status: 'done',
              purpose: 'preview',
            },
            shareUrl: 'https://media.test/recovered.mp4',
          },
        });
      }
      return Response.json({
        success: true,
        data: {
          export: { id: 'preview', status: 'done' },
          shareUrl: 'https://media.test/preview.mp4',
        },
      });
    })
  );
  await mount();
  await screen.findByText('Rendering pending-render…');
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Temporary render status error'
  );
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(
    screen.getByText('Viewing review preview · pending-render')
  ).toBeTruthy();
});

it.each(['unknown', 'rejected'] as const)(
  'keeps unknown final-render requests frozen but renews a definitively %s request only after reload',
  async (outcome) => {
    state.finalGate = { allowed: true, reasons: [] };
    state.status = 'passed';
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          writes.push({ url, body: JSON.parse(String(init.body)) });
          if (++attempts === 1) {
            if (outcome === 'unknown') throw new Error('Failed to fetch');
            return Response.json(
              {
                success: false,
                error: {
                  message:
                    'Final export requires playback approval for this exact cut. Render a preview, inspect every shot and save the quality review.',
                },
              },
              { status: 409 }
            );
          }
          return Response.json({
            success: true,
            data: { exportId: 'accepted' },
          });
        }
        return Response.json({
          success: true,
          data: url.includes('/exports/')
            ? {
                export: { id: 'preview', status: 'done' },
                shareUrl: 'https://media.test/preview.mp4',
              }
            : state,
        });
      })
    );
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Final export' }));
    await screen.findByRole('alert');
    state = {
      ...state,
      renderSettings: { ...state.renderSettings!, resolution: '720p', fps: 30 },
    };
    fireEvent.click(screen.getByRole('button', { name: 'Reload current cut' }));
    await waitFor(() =>
      expect(screen.queryByText('Loading preview…')).toBeNull()
    );
    fireEvent.click(screen.getByRole('button', { name: 'Final export' }));
    await waitFor(() => expect(writes).toHaveLength(2));
    if (outcome === 'unknown') expect(writes[1].body).toEqual(writes[0].body);
    else {
      expect(writes[1].body.requestKey).not.toBe(writes[0].body.requestKey);
      expect(writes[1].body).toMatchObject({ resolution: '720p', fps: 30 });
    }
  }
);

it('keeps observations separate for repeated shot clips and includes unversioned asset clips', async () => {
  state.shots = [
    state.shots[0],
    { ...state.shots[0], clipId: 'clip-b', startMs: 6000, endMs: 12000 },
    {
      clipId: 'asset-clip',
      shotId: null,
      versionId: null,
      startMs: 12000,
      endMs: 18000,
    },
  ];
  render(<StudioQualityReview open onOpenChange={vi.fn()} board={board} />);
  await screen.findByText('Asset clip 3');
  fireEvent.change(screen.getByLabelText('Clip 1 Identity result'), {
    target: { value: 'fail' },
  });
  fireEvent.change(screen.getByLabelText('Clip 1 Identity notes'), {
    target: { value: 'Maya changes in this first clip.' },
  });
  expect(
    (screen.getByLabelText('Clip 2 Identity result') as HTMLSelectElement).value
  ).toBe('');
  expect(
    (screen.getByLabelText('Clip 2 Identity notes') as HTMLTextAreaElement)
      .value
  ).toBe('');
  expect(screen.getByLabelText('Clip 3 Identity result')).toBeTruthy();
  expect(screen.getByLabelText('Clip 3 Voice result')).toBeTruthy();
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
