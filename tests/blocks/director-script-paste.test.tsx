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

import { quickStartSpec } from '@/shared/blocks/director/quick-start-config';
import { QuickStartDialog } from '@/shared/blocks/director/quick-start-dialog';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'u1' },
    credits: { availableCredits: 1000 },
    setIsShowSignModal: vi.fn(),
  }),
}));
vi.mock('@/shared/blocks/director/quick-start-draft', () => ({
  saveQuickStartDraft: vi.fn(),
  clearQuickStartDraft: vi.fn(),
}));

const source =
  '第一集：林夏接到来自明天的电话，陈默递给她一封红色信封。'.repeat(10);
const parsed = {
  title: 'Parsed series',
  logline: 'The call',
  characters: [],
  locations: [],
  episodes: [
    { index: 1, title: 'Old episode', synopsis: 'Old source', sceneBeats: [] },
  ],
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ success: true, data: parsed }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(
  initialDraft?: import('@/shared/blocks/director/quick-start-draft').QuickStartDraft
) {
  render(
    <QuickStartDialog
      spec={quickStartSpec('micro-drama')}
      initialTextValues={
        initialDraft ? undefined : { episodes: '3', episodeLength: '30' }
      }
      initialDraft={initialDraft}
      onClose={() => {}}
    />
  );
}

describe('full script paste and parse', () => {
  it('uses a five-minute preset in the real parse request and invalidates an old parsed draft', async () => {
    mount();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Full series script' }),
      { target: { value: source } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Parse script' }));
    await screen.findByText('Parsed series');
    fireEvent.click(screen.getByRole('button', { name: '5 min' }));
    expect(screen.queryByText('Parsed series')).toBeNull();
    expect(
      screen
        .getByRole('slider', { name: 'Episode length' })
        .getAttribute('aria-valuenow')
    ).toBe('300');
    fireEvent.click(screen.getByRole('button', { name: 'Parse script' }));
    await screen.findByText('Parsed series');
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body))
        .episodeSeconds
    ).toBe(300);
  });

  it('parses pasted text with the selected episode count and duration', async () => {
    mount();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Full series script' }),
      { target: { value: source } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Parse script' }));
    await screen.findByText('Parsed series');
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe('/api/director/scripts/parse');
    expect(JSON.parse(String(init?.body))).toEqual({
      text: source,
      targetEpisodes: 3,
      episodeSeconds: 30,
    });
  });

  it('discards a pending parse when its source or episode settings change', async () => {
    let finish!: (value: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          })
      )
    );
    mount();
    const input = screen.getByRole('textbox', { name: 'Full series script' });
    fireEvent.change(input, { target: { value: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Parse script' }));
    fireEvent.change(input, { target: { value: source + '改写结局。' } });
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    await act(async () =>
      finish(Response.json({ success: true, data: parsed }))
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Parse script' })
          .hasAttribute('disabled')
      ).toBe(false)
    );
    expect(screen.queryByText('Parsed series')).toBeNull();
    expect((input as HTMLTextAreaElement).value).toBe(source + '改写结局。');
  });
});

it('posts persistent character IDs when importing library assets, including assets without pictures', async () => {
  const entity = {
    id: 'ent_saved',
    kind: 'character',
    name: '林夏',
    description: 'a lead',
    thumbUrl: null,
    refs: [],
    backgroundStory: null,
    voiceId: 'custom-voice',
    voiceName: '林夏声音',
    voiceAssetId: 'voice-saved',
    characterSource: null,
    world: null,
    createdAt: 1,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      url === '/api/creative-entities?kind=character'
        ? Response.json({ success: true, data: { entities: [entity] } })
        : Response.json({
            success: true,
            data: { project: { id: 'p' }, story: { id: 's' } },
          })
    )
  );
  mount();
  fireEvent.change(screen.getByPlaceholderText('e.g. The Last Train Home'), {
    target: { value: '回声来电' },
  });
  fireEvent.change(
    screen.getByPlaceholderText(
      'Premise, the main conflict, and how the season unfolds…'
    ),
    { target: { value: '林夏 receives a mysterious call.' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Import character' }));
  fireEvent.click(await screen.findByRole('button', { name: /林夏/ }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Plan my series' })
  );
  await waitFor(() =>
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => url === '/api/director/stories')
    ).toBe(true)
  );
  const [, init] = vi
    .mocked(fetch)
    .mock.calls.find(([url]) => url === '/api/director/stories')!;
  expect(JSON.parse(String(init?.body))).toMatchObject({
    entityIds: ['ent_saved'],
    series: { name: '回声来电' },
  });
});

it('preserves a reviewed plan through draft restoration, editing, reordering and the actual creation payload', async () => {
  const reviewed = {
    ...parsed,
    episodes: [
      {
        ...parsed.episodes[0]!,
        sceneBeats: ['验证来电', '烧掉信封', '门铃响起'],
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        success: true,
        data: { project: { id: 'p' }, story: { id: 's' } },
      })
    )
  );
  mount({
    configId: 'micro-drama',
    values: {
      episodes: '1',
      episodeLength: '300',
      seriesName: '回声来电',
      story: '林夏用可见证据验证来电。',
      script: source,
    },
    parsedScript: reviewed,
  });
  expect(
    screen.getByRole('textbox', { name: 'Full series script' })
  ).toHaveProperty('value', source);
  fireEvent.change(screen.getByRole('textbox', { name: 'EP1 synopsis' }), {
    target: { value: '她选择保留证据。' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'EP1 scene 2' }), {
    target: { value: '保留红信封，主动试探陈默' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Move EP1 scene 3 up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add EP1 scene' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'EP1 scene 4' }), {
    target: { value: '  ' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Plan my series' })
  );
  await waitFor(() =>
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => url === '/api/director/stories')
    ).toBe(true)
  );
  const [, init] = vi
    .mocked(fetch)
    .mock.calls.find(([url]) => url === '/api/director/stories')!;
  expect(JSON.parse(String(init?.body)).series).toMatchObject({
    episodeCount: 1,
    episodeSeconds: 300,
    scriptText: source,
    parsed: {
      episodes: [
        {
          synopsis: '她选择保留证据。',
          sceneBeats: ['验证来电', '门铃响起', '保留红信封，主动试探陈默'],
        },
      ],
    },
  });
});
