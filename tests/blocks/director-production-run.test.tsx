// @vitest-environment happy-dom
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DirectorProductionRun } from '@/shared/blocks/director/director-production-run';

vi.mock('@/shared/blocks/studio/studio-episode-preparation', () => ({
  StudioEpisodePreparation: () => null,
}));

const board = {
  story: { id: 'story' },
  scenes: [{ shots: [{ id: 'shot', title: 'Meeting' }] }],
} as any;
const catalog = {
  i2v: [
    {
      slug: 'seedance-2.5',
      name: 'Video model',
      resolutions: ['720p', '1080p'],
      durations: [5],
    },
  ],
} as any;
const review = {
  run: {
    id: 'run',
    status: 'waiting_review',
    committedCredits: 195,
    budgetLimit: 1000,
    lastSeq: 3,
    error: null,
  },
  events: [],
  steps: [
    {
      id: 'review',
      shotId: 'shot',
      stage: 'frame_review',
      status: 'waiting_review',
      resultVersionId: 'version',
      resultUrl: 'https://media.test/frame.png',
      jobId: null,
      error: null,
      candidateNo: 1,
    },
  ],
};
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('production browser is a status/review surface', () => {
  it('starts selected shots once and does not send hidden continuation messages', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) =>
      Response.json({
        success: true,
        data: url.includes('catalog')
          ? [{ slug: 'seedream-5.0-pro', name: 'Frame model' }]
          : init?.method === 'POST'
            ? {
                ...review,
                run: { ...review.run, status: 'running' },
                steps: [],
              }
            : null,
      })
    );
    vi.stubGlobal('fetch', fetcher);
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Produce selected shots' })
          .hasAttribute('disabled')
      ).toBe(false)
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Produce selected shots' })
    );
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([, init]) => init?.method === 'POST')
      ).toBe(true)
    );
    const post = fetcher.mock.calls.find(
      ([, init]) => init?.method === 'POST'
    )!;
    expect(JSON.parse(String(post[1]?.body))).toMatchObject({
      shotIds: ['shot'],
      imageModelSlug: 'seedream-5.0-pro',
      videoModelSlug: 'seedance-2.5',
      resolution: '720p',
    });
    expect(fetcher.mock.calls.some(([url]) => url.includes('/messages'))).toBe(
      false
    );
  });
  it('restores the persisted candidate and selects its exact review step', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) =>
      Response.json({
        success: true,
        data: url.includes('catalog')
          ? []
          : init?.method === 'PATCH'
            ? { ...review, steps: [] }
            : review,
      })
    );
    vi.stubGlobal('fetch', fetcher);
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    await screen.findByAltText('Starting frame candidate');
    fireEvent.click(
      screen.getByRole('button', { name: 'Use frame and generate video' })
    );
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')
      ).toBe(true)
    );
    const patch = fetcher.mock.calls.find(
      ([, init]) => init?.method === 'PATCH'
    )!;
    expect(JSON.parse(String(patch[1]?.body))).toEqual({
      runId: 'run',
      action: 'select',
      stepId: 'review',
    });
  });

  it.each(['network', 'json'])(
    'clears a temporary %s read error when polling recovers',
    async (failure) => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let reads = 0;
      let failFirstRead!: () => void;
      const fetcher = vi.fn(async (url: string) => {
        if (url.includes('catalog'))
          return Response.json({ success: true, data: [] });
        if (++reads === 1) {
          return new Promise<Response>((resolve, reject) => {
            failFirstRead = () => {
              if (failure === 'network') reject(new Error('Failed to fetch'));
              else resolve(new Response(''));
            };
          });
        }
        return Response.json({ success: true, data: review });
      });
      vi.stubGlobal('fetch', fetcher);
      render(<DirectorProductionRun board={board} catalog={catalog} />);
      expect(reads).toBe(1);
      expect(screen.queryByRole('alert')).toBeNull();
      // Freezing the polling interval also freezes waitFor's fallback interval.
      // Release the response inside act so this assertion does not race its
      // real-time timeout when the database suites run in parallel.
      await act(async () => failFirstRead());
      expect(screen.getByRole('alert').textContent).toMatch(
        failure === 'network' ? /Failed to fetch/ : /JSON/
      );

      await act(async () => vi.advanceTimersByTimeAsync(5000));

      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByAltText('Starting frame candidate')).toBeTruthy();
      expect(reads).toBe(2);
    }
  );

  it('keeps a failed review action visible after a successful status poll', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let reads = 0;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('catalog'))
        return Response.json({ success: true, data: [] });
      if (init?.method === 'PATCH')
        return Response.json({
          success: false,
          error: {
            message: 'The shot specification changed. Start a new run.',
          },
        });
      reads++;
      return Response.json({ success: true, data: review });
    });
    vi.stubGlobal('fetch', fetcher);
    await act(async () => {
      render(<DirectorProductionRun board={board} catalog={catalog} />);
    });
    expect(screen.getByAltText('Starting frame candidate')).toBeTruthy();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Use frame and generate video' })
      );
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'The shot specification changed. Start a new run.'
    );

    await act(async () => vi.advanceTimersByTimeAsync(5000));

    expect(reads).toBe(2);
    expect(screen.getByRole('alert').textContent).toBe(
      'The shot specification changed. Start a new run.'
    );
    expect(screen.getByAltText('Starting frame candidate')).toBeTruthy();
  });

  it('recovers the complete unknown start request after reopening without changing its budget or key', async () => {
    let attempts = 0;
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          if (++attempts === 1) throw new Error('Failed to fetch');
          return Response.json({ success: true, data: review });
        }
        return Response.json({
          success: true,
          data: url.includes('catalog')
            ? [{ slug: 'seedream-5.0-pro', name: 'Frame model' }]
            : null,
        });
      })
    );
    const first = render(
      <DirectorProductionRun board={board} catalog={catalog} />
    );
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'Produce selected shots',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    expect(screen.queryByLabelText('Maximum production credits')).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Produce selected shots' })
    );
    await screen.findByRole('alert');
    first.unmount();
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Recover production request' })
    );
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[1]).not.toHaveProperty('budgetLimit');
  });

  it('previews typed audio as audio and reports its measured duration', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json({
          success: true,
          data: url.includes('catalog')
            ? []
            : {
                ...review,
                steps: [
                  {
                    ...review.steps[0],
                    stage: 'dialogue',
                    status: 'waiting_external',
                    subject: {
                      type: 'dialogue_line',
                      id: 'line',
                      revision: 'audio-input',
                    },
                    output: {
                      type: 'audio',
                      assetId: 'asset',
                      jobId: 'audio-job',
                      url: 'https://media.test/voice.mp3',
                      durationMs: 2300,
                    },
                  },
                ],
              },
        })
      )
    );
    const { container } = render(
      <DirectorProductionRun board={board} catalog={catalog} />
    );
    await screen.findByText('2.30 seconds measured');
    expect(container.querySelector('audio')?.getAttribute('src')).toBe(
      'https://media.test/voice.mp3'
    );
    expect(container.querySelector('img')).toBeNull();
  });

  it('uploads a native crop before freezing one rework request and reuses that upload on recovery', async () => {
    const draw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: draw,
    } as any);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      (callback) => callback(new Blob(['png'], { type: 'image/png' }))
    );
    const posts: any[] = [];
    let uploads = 0;
    const asset = {
      id: 'cropped-asset',
      createdAt: 1,
      groupKey: '2026-10',
      kind: 'image',
      contentType: 'image/png',
      url: 'https://media.test/crop.png',
      thumbUrl: null,
      width: 768,
      height: 1344,
      durationMs: null,
      resolutionLabel: '1K',
      prompt: null,
      title: null,
      modelSlug: null,
      toolSlug: null,
      favorite: false,
      labelIds: [],
      folderId: null,
      jobId: null,
      source: 'upload',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/assets/upload') {
          uploads++;
          expect(init?.body).toBeInstanceOf(FormData);
          return Response.json({
            success: true,
            data: { items: [asset], skipped: [] },
          });
        }
        if (url.endsWith('/rework')) {
          posts.push(JSON.parse(String(init?.body)));
          if (posts.length === 1) throw new Error('network response unknown');
        }
        return Response.json({
          success: true,
          data: url.includes('catalog') ? [] : review,
        });
      })
    );
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Crop saved frame' })
    );
    const original = screen.getByRole('img', { name: 'Original saved frame' });
    Object.defineProperties(original, {
      naturalWidth: { value: 1024 },
      naturalHeight: { value: 1792 },
    });
    expect(
      screen.getByRole('button', { name: 'Save cropped frame' })
    ).toHaveProperty('disabled', true);
    fireEvent.load(original);
    expect(screen.queryByLabelText('Rework image model')).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: 'Confirm scoped rework',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'Save cropped frame',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    expect(draw).toHaveBeenCalledWith(
      expect.anything(),
      128,
      90,
      768,
      1344,
      0,
      0,
      768,
      1344
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save cropped frame' }));
    await screen.findByRole('button', { name: 'Crop saved' });
    fireEvent.change(screen.getByLabelText('Crop top percent'), {
      target: { value: '10' },
    });
    expect(
      (
        screen.getByRole('button', {
          name: 'Confirm scoped rework',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save cropped frame' }));
    await screen.findByRole('button', { name: 'Crop saved' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm scoped rework' })
    );
    await screen.findByRole('button', { name: 'Recover same rework request' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Recover same rework request' })
    );
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual(posts[0]);
    expect(uploads).toBe(2);
    expect(posts[0]).toMatchObject({
      scope: 'frame',
      frameCrop: {
        sourceVersionId: 'version',
        assetId: 'cropped-asset',
        x: 0.125,
        y: 0.1,
        scale: 0.75,
      },
    });
    expect(posts[0]).not.toHaveProperty('imageModelSlug');
  });

  it('offers review-only retry for invalid responses and submits the exact frame-review scope', async () => {
    const posts: any[] = [];
    const invalid = {
      ...review,
      run: { ...review.run, status: 'paused' },
      steps: [
        {
          ...review.steps[0],
          status: 'failed',
          error: JSON.stringify([
            {
              code: 'invalid_type',
              path: ['checks'],
              message: 'Expected checks',
            },
          ]),
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/rework')) posts.push(JSON.parse(String(init?.body)));
        return Response.json({
          success: true,
          data: url.includes('catalog') ? [] : invalid,
        });
      })
    );
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry frame review only' })
    );
    expect(screen.queryByLabelText('Rework image model')).toBeNull();
    fireEvent.change(screen.getByLabelText('Rework reason'), {
      target: { value: 'Invalid report, preserve frame.' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm scoped rework' })
    );
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ stepId: 'review', scope: 'frame_review' });
  });

  it('keeps the exact scoped rework payload and reason when its response is unknown across reopen', async () => {
    const posts: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/rework')) {
          posts.push(JSON.parse(String(init?.body)));
          if (posts.length === 1) throw new Error('Failed to fetch');
          return Response.json({ success: true, data: review });
        }
        return Response.json({
          success: true,
          data: url.includes('catalog')
            ? [{ slug: 'gemini-3-pro-image', name: 'Nano Banana Pro' }]
            : review,
        });
      })
    );
    const first = render(
      <DirectorProductionRun board={board} catalog={catalog} />
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Reject and rework' })
    );
    fireEvent.change(screen.getByLabelText('Rework reason'), {
      target: { value: 'The face does not match Maya.' },
    });
    fireEvent.change(screen.getByLabelText('Rework credit limit'), {
      target: { value: '1200' },
    });
    fireEvent.click(screen.getByLabelText('Allow one additional candidate'));
    fireEvent.change(screen.getByLabelText('Rework image model'), {
      target: { value: 'gemini-3-pro-image' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm scoped rework' })
    );
    await screen.findByRole('alert');
    first.unmount();
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Recover same rework request' })
    );
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[1]).toMatchObject({
      runId: 'run',
      stepId: 'review',
      scope: 'frame',
      reason: 'The face does not match Maya.',
      budgetLimit: 1200,
      allowAdditionalCandidate: true,
      imageModelSlug: 'gemini-3-pro-image',
    });
  });

  it('offers a failed render retry with an explicit free-render scope, preserving the source media', async () => {
    const posts: any[] = [];
    const failedRender = {
      ...review,
      run: { ...review.run, status: 'paused' },
      steps: [
        {
          ...review.steps[0],
          shotId: null,
          stage: 'preview',
          status: 'failed',
          subject: { type: 'story', id: 'story', revision: 'cut-v1' },
          output: {
            type: 'export',
            exportId: 'failed-preview',
            purpose: 'preview',
            fingerprint: 'a'.repeat(64),
          },
          resultUrl: null,
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
        return Response.json({
          success: true,
          data: url.includes('catalog') ? [] : failedRender,
        });
      })
    );
    render(<DirectorProductionRun board={board} catalog={catalog} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry render' })
    );
    expect(screen.getByText(/Rendering is free/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Rework reason'), {
      target: { value: 'Retry the renderer after its temporary failure.' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm scoped rework' })
    );
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      scope: 'export',
      stepId: 'review',
      budgetLimit: 1000,
    });
  });
});

it('freezes the exact saved repair image and recovers the same request without an upload', async () => {
  const posts: any[] = [];
  const failed = {
    ...review,
    steps: [
      {
        ...review.steps[0],
        status: 'failed',
        error: 'Visible wardrobe defect',
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).not.toBe('/api/assets/upload');
      if (url.endsWith('/rework')) {
        posts.push(JSON.parse(String(init?.body)));
        if (posts.length === 1) throw new Error('unknown outcome');
      }
      return Response.json({
        success: true,
        data: url.includes('catalog')
          ? [{ slug: 'gemini-3-pro-image', name: 'Nano Banana Pro' }]
          : failed,
      });
    })
  );
  render(<DirectorProductionRun board={board} catalog={catalog} />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Repair saved frame' })
  );
  expect(
    screen
      .getByRole('img', { name: 'Saved frame to repair' })
      .getAttribute('src')
  ).toBe('https://media.test/frame.png');
  fireEvent.change(screen.getByLabelText('Rework image model'), {
    target: { value: 'gemini-3-pro-image' },
  });
  fireEvent.change(screen.getByLabelText('Rework reason'), {
    target: { value: 'Fix only the jacket.' },
  });
  fireEvent.click(screen.getByLabelText('Allow one additional candidate'));
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm scoped rework' })
  );
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({
    frameRepairVersionId: 'version',
    imageModelSlug: 'gemini-3-pro-image',
    allowAdditionalCandidate: true,
    budgetLimit: 1000,
  });
  fireEvent.click(
    await screen.findByRole('button', { name: 'Recover same rework request' })
  );
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toEqual(posts[0]);
});

it('requests review of the saved cut without letting the browser supply a trim window or a model', async () => {
  const posts: any[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/rework')) posts.push(JSON.parse(String(init?.body)));
      return Response.json({
        success: true,
        data: url.includes('catalog')
          ? []
          : {
              ...review,
              steps: [
                {
                  ...review.steps[0],
                  stage: 'video_review',
                  status: 'failed',
                  resultUrl: 'https://media.test/video.mp4',
                },
              ],
            },
      });
    })
  );
  render(<DirectorProductionRun board={board} catalog={catalog} />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Review planned cut' })
  );
  expect(screen.queryByLabelText('Rework image model')).toBeNull();
  expect(screen.queryByLabelText('Allow one additional candidate')).toBeNull();
  fireEvent.change(screen.getByLabelText('Rework reason'), {
    target: { value: 'Review the actual scheduled insert.' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm scoped rework' })
  );
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({
    scope: 'video_review',
    stepId: 'review',
    budgetLimit: 1000,
  });
  expect(posts[0]).not.toHaveProperty('reviewWindowMs');
});

it('pauses automatic rework without cancelling production or changing a budget', async () => {
  const changes: any[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') changes.push(JSON.parse(String(init.body)));
      return Response.json({
        success: true,
        data: url.includes('catalog')
          ? []
          : {
              ...review,
              run: {
                ...review.run,
                status: 'running',
                autoReworksPerStage: changes.length ? 0 : 2,
              },
            },
      });
    })
  );
  render(<DirectorProductionRun board={board} catalog={catalog} />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Pause automatic rework' })
  );
  await screen.findByText(/Automatic paid reworks paused/);
  expect(changes).toEqual([{ runId: 'run', action: 'pause_reworks' }]);
  expect(
    screen.queryByRole('button', { name: 'Pause automatic rework' })
  ).toBeNull();
});

function preflightReport(name: string, resolution: string) {
  return {
    ok: true,
    model: { slug: 'seedance-2.5', name },
    resolution,
    route: {
      id: 'route',
      providerSlug: 'fal',
      providerModelId: 'test/video',
      priority: 50,
    },
    nativeMinimaxH3: false,
    lipsyncNative768: 'not_applicable',
    dimensions: { width: 1280, height: 720 },
    shots: [],
    costs: {
      imageCredits: 100,
      videoCredits: 100,
      dialogueCredits: 0,
      lipsyncCredits: 0,
      reviewBudgetUsd: 10,
      totalKnownCredits: 200,
      complete: true,
      assumption: 'all_regeneration',
      upstream: null,
      notes: [],
    },
    issues: [],
  };
}

function deferredPreflightHarness() {
  const pending: Array<{
    resolve: (value: Response) => void;
    reject: (reason?: unknown) => void;
  }> = [];
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('catalog'))
      return Response.json({
        success: true,
        data: [{ slug: 'seedream-5.0-pro', name: 'Frame model' }],
      });
    if (url.endsWith('/preflight'))
      return new Promise<Response>((resolve, reject) => {
        pending.push({ resolve, reject });
      });
    return Response.json({ success: true, data: null });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<DirectorProductionRun board={board} catalog={catalog} />);
  const button = () =>
    screen.getByRole('button', { name: 'Check readiness & quote' });
  return { pending, fetcher, button };
}

it('releases invalidated preflight loading, allows a new quote, and isolates stale success', async () => {
  const { pending, button } = deferredPreflightHarness();
  await waitFor(() => expect(button().hasAttribute('disabled')).toBe(false));

  fireEvent.click(button());
  await waitFor(() => expect(pending).toHaveLength(1));
  expect(button().hasAttribute('disabled')).toBe(true);

  fireEvent.change(screen.getByLabelText('Production resolution'), {
    target: { value: '1080p' },
  });
  await waitFor(() => expect(button().hasAttribute('disabled')).toBe(false));

  fireEvent.click(button());
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(button().hasAttribute('disabled')).toBe(true);

  await act(async () => {
    pending[0].resolve(
      Response.json({
        success: true,
        data: preflightReport('Stale model', '720p'),
      })
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.queryByText(/Stale model/)).toBeNull();
  expect(screen.queryByText(/Ready to produce/)).toBeNull();
  expect(button().hasAttribute('disabled')).toBe(true);

  await act(async () => {
    pending[1].resolve(
      Response.json({
        success: true,
        data: preflightReport('Current model', '1080p'),
      })
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  await waitFor(() => expect(screen.getByText(/Current model/)).toBeTruthy());
  expect(screen.queryByText(/Stale model/)).toBeNull();
  expect(screen.getByText(/Ready to produce/)).toBeTruthy();
  expect(button().hasAttribute('disabled')).toBe(false);
});

it('ignores a stale preflight rejection without clearing the newer loading state', async () => {
  const { pending, button } = deferredPreflightHarness();
  await waitFor(() => expect(button().hasAttribute('disabled')).toBe(false));

  fireEvent.click(button());
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(screen.getByLabelText('Production resolution'), {
    target: { value: '1080p' },
  });
  await waitFor(() => expect(button().hasAttribute('disabled')).toBe(false));

  fireEvent.click(button());
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(button().hasAttribute('disabled')).toBe(true);

  await act(async () => {
    pending[0].reject(new Error('stale preflight failed'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.queryByText(/stale preflight failed/)).toBeNull();
  expect(screen.queryByText(/Ready to produce/)).toBeNull();
  expect(button().hasAttribute('disabled')).toBe(true);

  await act(async () => {
    pending[1].resolve(
      Response.json({
        success: true,
        data: preflightReport('Current model', '1080p'),
      })
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  await waitFor(() => expect(screen.getByText(/Current model/)).toBeTruthy());
  expect(button().hasAttribute('disabled')).toBe(false);
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
