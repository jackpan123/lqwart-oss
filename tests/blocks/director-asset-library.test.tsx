// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DirectorAssetLibrary } from '@/shared/blocks/director/director-asset-library';

vi.mock('next-intl', () => ({ useLocale: () => 'zh' }));
vi.mock('@/shared/blocks/director/director-studio-i18n', () => ({
  useDirectorStudioT: () => (key: string) => key,
}));
vi.mock('@/shared/blocks/director/import-media-dialog', () => ({
  ImportMediaDialog: ({ open, onSelect }: any) =>
    open ? (
      <button
        onClick={() =>
          onSelect([
            {
              assetId: 'a1',
              url: 'https://media.test/lin.png',
              thumbnailUrl: null,
              type: 'image',
            },
          ])
        }
      >
        Choose existing image
      </button>
    ) : null,
}));
vi.mock('@/shared/blocks/audio-suite/voice-data', () => ({
  ELEVEN_LIBRARY_VOICES: [],
  MINIMAX_LIBRARY_VOICES: [
    {
      id: 'voice1',
      name: 'Voice One',
      tags: [],
      meta: '',
      accent: 'zh',
      gender: 'female',
      age: 'young',
      useCases: [],
      previewUrl: 'https://media.test/voice.mp3',
      gradient: '',
    },
  ],
}));
const lin = {
  id: 'lin',
  name: '林晚',
  kind: 'character',
  refs: ['https://media.test/lin.png'],
};
const insertReference = vi.fn();
const close = vi.fn();
let fetcher: ReturnType<typeof vi.fn>;
const ok = (data: unknown) =>
  Promise.resolve({ ok: true, json: async () => ({ success: true, data }) });
const mount = () =>
  render(
    <DirectorAssetLibrary
      storyId="story"
      anchor={null}
      onClose={close}
      api={{
        disabled: false,
        fillText: vi.fn(),
        toggleMentionPicker: vi.fn(),
        insertReference,
      }}
    />
  );
beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('inserts a stable owned character reference without generation or duplicating an existing binding', async () => {
  fetcher = vi.fn((url: string) =>
    ok({ entities: url.includes('/stories/') ? [lin] : [] })
  );
  vi.stubGlobal('fetch', fetcher);
  mount();
  fireEvent.click(
    await screen.findByRole('button', { name: 'assetLibrary.use 林晚' })
  );
  expect(insertReference).toHaveBeenCalledWith({
    kind: 'entity',
    id: 'lin',
    label: '林晚',
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalled();
});
it('binds an existing voice to the selected story character without submitting TTS', async () => {
  fetcher = vi.fn((url: string, options?: RequestInit) =>
    options?.method === 'PATCH' ? ok(lin) : ok({ entities: [lin] })
  );
  vi.stubGlobal('fetch', fetcher);
  mount();
  await screen.findByRole('button', { name: 'assetLibrary.use 林晚' });
  fireEvent.click(screen.getByRole('tab', { name: 'assetLibrary.voices' }));
  expect(
    screen.queryByRole('combobox', { name: 'voiceCatalog.source' })
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.filters' }));
  fireEvent.change(
    screen.getByRole('combobox', { name: 'voiceCatalog.source' }),
    { target: { value: 'connected' } }
  );
  expect(screen.getByRole('checkbox', { name: 'zh' })).toBeTruthy();
  fireEvent.change(
    screen.getByRole('combobox', { name: 'assetLibrary.bindTo' }),
    { target: { value: 'lin' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'publicActors.confirm' }));
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.use' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/creative-entities/lin',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          voiceId: 'voice1',
          voiceName: 'Voice One',
          voiceAssetId: null,
        }),
      })
    )
  );
  expect(
    fetcher.mock.calls.every(
      ([url]) =>
        String(url).includes('/creative-entities') ||
        String(url).endsWith('/entities')
    )
  ).toBe(true);
});
it('retries a failed attachment with the saved entity ID instead of creating a second asset', async () => {
  let attaches = 0;
  fetcher = vi.fn((url: string, options?: RequestInit) => {
    if (!options?.method) return ok({ entities: [] });
    if (url === '/api/creative-entities')
      return ok({ ...lin, id: 'created-lin' });
    attaches++;
    return attaches === 1
      ? Promise.resolve({ ok: false, json: async () => ({ success: false }) })
      : ok({ entities: [lin] });
  });
  vi.stubGlobal('fetch', fetcher);
  mount();
  fireEvent.click(
    await screen.findByRole('button', { name: 'assetLibrary.import' })
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose existing image' })
  );
  fireEvent.change(
    screen.getByRole('textbox', { name: 'assetLibrary.name 1' }),
    { target: { value: '林晚' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.save' }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'assetLibrary.save',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.save' }));
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'assetLibrary.save' })
    ).toBeNull()
  );
  expect(
    fetcher.mock.calls.filter(
      ([url, options]) =>
        url === '/api/creative-entities' && options?.method === 'POST'
    )
  ).toHaveLength(1);
  expect(attaches).toBe(2);
  expect(
    fetcher.mock.calls
      .filter(
        ([url, options]) =>
          String(url).endsWith('/entities') && options?.method === 'POST'
      )
      .map(([, options]) => options.body)
  ).toEqual([
    JSON.stringify({ entityId: 'created-lin' }),
    JSON.stringify({ entityId: 'created-lin' }),
  ]);
});

it('binds the exact public catalog voice without submitting a provider job', async () => {
  const { default: voices } = await import(
    '@/shared/data/director/public-voices.json'
  );
  fetcher = vi.fn((url: string, options?: RequestInit) =>
    options?.method === 'PATCH' ? ok(lin) : ok({ entities: [lin] })
  );
  vi.stubGlobal('fetch', fetcher);
  mount();
  await screen.findByRole('button', { name: 'assetLibrary.use 林晚' });
  fireEvent.click(screen.getByRole('tab', { name: 'assetLibrary.voices' }));
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.filters' }));
  fireEvent.change(
    screen.getByRole('combobox', { name: 'assetLibrary.bindTo' }),
    { target: { value: 'lin' } }
  );
  fireEvent.change(
    screen.getByRole('textbox', { name: 'assetLibrary.search' }),
    { target: { value: '灿灿' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'publicActors.confirm' }));
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.use' }));
  const voice = voices.find((v) => v.displayNameI18n.zh === '灿灿')!;
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/creative-entities/lin',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          voiceId: voice.id,
          voiceName: '灿灿',
          voiceAssetId: null,
        }),
      })
    )
  );
  expect(
    fetcher.mock.calls.filter(([, o]) => o?.method && o.method !== 'GET')
  ).toHaveLength(1);
});

it('stages multi-select voice filters until confirm', async () => {
  const { directorVoiceCatalog, matchesVoiceFilters } = await import(
    '@/shared/blocks/director/director-voice-catalog'
  );
  fetcher = vi.fn(() => ok({ entities: [lin] }));
  vi.stubGlobal('fetch', fetcher);
  mount();
  await screen.findByRole('button', { name: 'assetLibrary.use 林晚' });
  fireEvent.click(screen.getByRole('tab', { name: 'assetLibrary.voices' }));
  const catalog = directorVoiceCatalog('zh', 'public');
  // Rows are identified by the voice display name (catalog voices ship
  // without preview audio, so there is no per-row preview button).
  const previews = () =>
    catalog.filter((v) => screen.queryAllByText(v.name).length > 0);
  const total = previews().length;
  expect(total).toBe(catalog.length);
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.filters' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '女' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '中文（普通话）' }));
  // Closing does not apply the draft.
  fireEvent.click(
    screen.getByRole('button', { name: 'voiceCatalog.closeFilters' })
  );
  expect(previews()).toHaveLength(total);
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.filters' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '女' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '中文（普通话）' }));
  fireEvent.click(screen.getByRole('button', { name: 'publicActors.confirm' }));
  const femaleChinese = catalog.filter((v) =>
    matchesVoiceFilters(v, { gender: ['female'], languages: ['zh-CN'] })
  ).length;
  expect(femaleChinese).toBeGreaterThan(0);
  expect(previews()).toHaveLength(femaleChinese);
  fireEvent.click(screen.getByRole('button', { name: 'assetLibrary.filters' }));
  fireEvent.click(screen.getByRole('button', { name: 'publicActors.clear' }));
  fireEvent.click(screen.getByRole('button', { name: 'publicActors.confirm' }));
  expect(previews()).toHaveLength(total);
  expect(fetcher.mock.calls.every(([, options]) => !options?.method)).toBe(
    true
  );
});

it('combines values within a voice dimension with OR and different dimensions with AND', async () => {
  const { directorVoiceCatalog, matchesVoiceFilters } = await import(
    '@/shared/blocks/director/director-voice-catalog'
  );
  const voices = directorVoiceCatalog('zh', 'public');
  const count = (filters: Parameters<typeof matchesVoiceFilters>[1]) =>
    voices.filter((v) => matchesVoiceFilters(v, filters)).length;
  // OR within a dimension: both genders = female + male.
  expect(count({ gender: ['female', 'male'] })).toBe(
    count({ gender: ['female'] }) + count({ gender: ['male'] })
  );
  // AND across dimensions: adding a language never widens the result.
  const both = count({ gender: ['female', 'male'], languages: ['zh-CN'] });
  expect(both).toBeGreaterThan(0);
  expect(both).toBeLessThanOrEqual(count({ gender: ['female', 'male'] }));
  expect(both).toBeLessThanOrEqual(count({ languages: ['zh-CN'] }));
  expect(count({ languages: ['ja-JP'], gender: ['female'] })).toBe(0);
});
