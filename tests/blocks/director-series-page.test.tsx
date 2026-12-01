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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DirectorSeriesPage } from '@/shared/blocks/director/director-series-page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  error: vi.fn(),
  user: { id: 'u1' },
}));
vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: mocks.user,
    isCheckSign: false,
    openSignModal: vi.fn(),
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.error } }));
vi.mock('@/shared/blocks/director/director-project-card', () => ({
  DirectorProjectCard: ({ title }: any) => <span>{title}</span>,
  DirectorProjectCardSkeleton: () => <span>Loading</span>,
}));

const project = { id: 'p1', name: 'Coffee', seriesBible: 'Original bible' };
const episode = {
  story: {
    id: 'e1',
    title: 'Note',
    episodeNo: 1,
    seasonNo: 1,
    recapText: 'Found the note.',
    cliffhangerText: 'Who wrote it?',
  },
  shotCount: 1,
  renderedShotCount: 0,
  latestExportStatus: null,
  latestExportId: null,
};
const initial = {
  project,
  items: [episode],
  plan: {
    episodeCount: 2,
    episodeSeconds: 90,
    outline: 'Arc',
    episodes: [
      {
        index: 2,
        title: 'Stranger',
        synopsis: 'The stranger enters.',
        sceneBeats: ['A stranger enters the cafe.', 'He recognizes the note.'],
      },
    ],
  },
};
const envelope = (data: unknown) => Response.json({ success: true, data });
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  fetchSpy = vi.fn(async () => envelope(initial));
  vi.stubGlobal('fetch', fetchSpy);
  Object.defineProperty(document, 'visibilityState', {
    value: 'visible',
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  render(<DirectorSeriesPage projectId="p1" />);
  await screen.findByRole('textbox', { name: 'Series name' });
}

describe('series production dashboard', () => {
  it('Escape cancels rename without issuing a PATCH', async () => {
    await mount();
    const input = screen.getByRole('textbox', { name: 'Series name' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Discard me' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect((input as HTMLInputElement).value).toBe('Coffee');
    expect(
      fetchSpy.mock.calls.every(([, init]: any) => init?.method !== 'PATCH')
    ).toBe(true);
  });
  it('opens the next planned episode with optional production direction', async () => {
    await mount();
    expect(screen.getAllByText('The stranger enters.').length).toBeGreaterThan(
      0
    );
    fetchSpy.mockResolvedValueOnce(envelope({ story: { id: 'e2' } }));
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Next episode production notes' }),
      { target: { value: 'End on the letter' } }
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Create EP2 & open editor' })
    );
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/suite/director/e2?projectId=p1')
    );
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({
      brief: 'End on the letter',
    });
  });
  it('polling refreshes export status and its current download without overwriting a bible draft', async () => {
    await mount();
    fireEvent.change(
      screen.getByPlaceholderText(
        'World, characters, tone — the notes every episode should inherit.'
      ),
      { target: { value: 'Unsaved direction' } }
    );
    vi.useFakeTimers();
    fetchSpy.mockResolvedValueOnce(envelope(initial));
    fetchSpy.mockResolvedValue(
      envelope({
        ...initial,
        items: [
          {
            ...episode,
            latestExportStatus: 'done',
            latestExportId: 'export-new',
          },
        ],
      })
    );
    // First real timer must be replaced by a controlled poll; remount under fake timers.
    cleanup();
    render(<DirectorSeriesPage projectId="p1" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    const bible = screen.getByPlaceholderText(
      'World, characters, tone — the notes every episode should inherit.'
    );
    fireEvent.change(bible, { target: { value: 'Unsaved direction' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Batch' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(
      screen.getByRole('link', { name: 'Download' }).getAttribute('href')
    ).toBe('/api/director/exports/export-new/download');
    expect((bible as HTMLTextAreaElement).value).toBe('Unsaved direction');
  });
  it('cannot create past the agreed episode count', async () => {
    fetchSpy.mockResolvedValueOnce(
      envelope({ ...initial, plan: { ...initial.plan, episodeCount: 1 } })
    );
    await mount();
    expect(screen.queryByRole('button', { name: /Create EP/ })).toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'Plan complete' })
        .hasAttribute('disabled')
    ).toBe(true);
  });

  it('shows uncreated episode beats without presenting them as finished continuity', async () => {
    await mount();
    const summary = screen.getByText(/EP2 · Stranger/);
    fireEvent.click(summary);
    expect(screen.getByText('He recognizes the note.')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Review EP2 continuity' })
    ).toBeNull();
  });

  it('saves only changed notes with the original values as an atomic baseline', async () => {
    await mount();
    fireEvent.click(
      screen.getByRole('button', { name: 'Review EP1 continuity' })
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Episode recap/ }), {
      target: { value: 'Found a second note.' },
    });
    fetchSpy.mockResolvedValueOnce(
      envelope({ ...episode.story, recapText: 'Found a second note.' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save continuity' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [, init] = fetchSpy.mock.calls.find(
      ([, options]: any) => options?.method === 'PATCH'
    )!;
    expect(JSON.parse(init.body)).toEqual({
      recapText: 'Found a second note.',
      expectedNotes: {
        recapText: 'Found the note.',
        cliffhangerText: 'Who wrote it?',
      },
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Batch' }));
    expect(screen.getByText('Found a second note.')).toBeTruthy();
  });

  it('preserves a draft after failure and explicitly reloads a concurrent director edit', async () => {
    await mount();
    fireEvent.click(
      screen.getByRole('button', { name: 'Review EP1 continuity' })
    );
    const recap = screen.getByRole('textbox', { name: /Episode recap/ });
    fireEvent.change(recap, { target: { value: 'My unsaved recap' } });
    fetchSpy.mockResolvedValueOnce(
      Response.json(
        {
          success: false,
          error: { code: 'conflict', message: 'Episode notes changed.' },
        },
        { status: 409 }
      )
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save continuity' }));
    await screen.findByRole('alert');
    expect((recap as HTMLTextAreaElement).value).toBe('My unsaved recap');
    expect(
      screen
        .getByRole('button', { name: 'Save continuity' })
        .hasAttribute('disabled')
    ).toBe(true);
    fetchSpy.mockResolvedValueOnce(
      envelope({ ...episode.story, recapText: 'Director updated recap' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload saved notes' }));
    await waitFor(() =>
      expect((recap as HTMLTextAreaElement).value).toBe(
        'Director updated recap'
      )
    );
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a progress poll never replaces the open episode draft or its save baseline', async () => {
    vi.useFakeTimers();
    render(<DirectorSeriesPage projectId="p1" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Review EP1 continuity' })
    );
    const recap = screen.getByRole('textbox', { name: /Episode recap/ });
    fireEvent.change(recap, { target: { value: 'Draft while rendering' } });
    fetchSpy.mockResolvedValueOnce(
      envelope({
        ...initial,
        items: [
          {
            ...episode,
            story: { ...episode.story, recapText: 'Concurrent update' },
          },
        ],
      })
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect((recap as HTMLTextAreaElement).value).toBe('Draft while rendering');
    fetchSpy.mockResolvedValueOnce(
      envelope({ ...episode.story, recapText: 'Draft while rendering' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save continuity' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    const [, init] = fetchSpy.mock.calls.find(
      ([, options]: any) => options?.method === 'PATCH'
    )!;
    expect(JSON.parse(init.body).expectedNotes.recapText).toBe(
      'Found the note.'
    );
  });

  it('a poll started before saving cannot restore stale notes after the save lands', async () => {
    vi.useFakeTimers();
    render(<DirectorSeriesPage projectId="p1" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Batch' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Review EP1 continuity' })
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Episode recap/ }), {
      target: { value: 'Saved during a slow poll' },
    });
    let finishPoll!: (response: Response) => void;
    fetchSpy.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishPoll = resolve;
        })
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    fetchSpy.mockResolvedValueOnce(
      envelope({ ...episode.story, recapText: 'Saved during a slow poll' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save continuity' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await act(async () => {
      finishPoll(envelope(initial));
    });
    expect(screen.getByText('Saved during a slow poll')).toBeTruthy();
    expect(screen.queryByText('Found the note.')).toBeNull();
  });
});

describe('episode delivery status', () => {
  it('labels an older file as a previous export when current shots are still images', async () => {
    fetchSpy.mockResolvedValue(
      envelope({
        ...initial,
        items: [
          {
            ...episode,
            shotCount: 3,
            renderedShotCount: 0,
            latestExportStatus: 'done',
            latestExportId: 'old-export',
            latestExportStale: true,
          },
        ],
      })
    );
    await mount();
    fireEvent.click(screen.getByRole('tab', { name: 'Batch' }));
    expect(screen.getByText('Previous export · Needs new export')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Download' }).getAttribute('href')
    ).toBe('/api/director/exports/old-export/download');
  });
});
