// @vitest-environment jsdom
/**
 * Veo 3.1 的三档 Mode 卡(LQW-74,0103)在真面板上的行为:
 *
 * ① 卡面 `Mode | Lite`(默认 Lite),浮层三段钮 Lite / Fast / Quality;价签跟档走
 *    (Lite 1080p 4s 音轨开 124×4 = 496,关 356;Fast 920;Quality 2408);
 * ② Lite 只有 720p / 1080p,Fast / Quality 多一档 4K;4K 只能 8s;Fast 选 4K 切回
 *    Lite 分辨率落回 1080p;
 * ③ 放参考图:Lite 自动切 Fast、时长只剩 8s;删图回 Lite。手动选的 Quality 放图删图不动;
 * ④ 提交打当前档的 canonical(Lite = create-video:veo-3.1-lite)、toolParams.videoMode 带档值。
 *
 * 面板用 chat 模式挂(initialInput 灌参考图最直接);提交交给宿主 onSubmit,不打网络。
 */
import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'veo-mode-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: () => null,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (next: string) => void;
    ariaLabel?: string;
  }) => (
    <textarea
      aria-label={ariaLabel ?? 'Prompt'}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

// node 26 下 jsdom 没有 window.localStorage(与 tests/blocks/video-form-panel 同款补丁)。
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  };
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  const storage = memoryStorage();
  Object.defineProperty(window, name, { value: storage, configurable: true });
  Object.defineProperty(globalThis, name, {
    value: storage,
    configurable: true,
  });
}

const { VideoFormPanel } = await import(
  '@/shared/blocks/video-suite/video-form-panel'
);

const REF_URL = 'https://media.test/refs/paper-crane.png';
const REF_QUALITY = {
  maxImages: 3,
  resolutions: ['720p', '1080p', '4k'],
  durations: [8],
};
const REF_FAST = {
  maxImages: 3,
  resolutions: ['720p', '1080p'],
  durations: [8],
};

/** 目录投影后的 veo-3.1(decor 形态逐位照 video-decor + 0098 / 0103 价)。 */
const VEO = {
  slug: 'veo-3.1',
  name: 'Veo 3.1',
  credits: 884,
  unit: 'second',
  creditsByVariant: {
    '720p': 301,
    '720p+audio': 602,
    '1080p': 301,
    '1080p+audio': 602,
    '4k': 602,
    '4k+audio': 884,
  },
  routeSlug: 'veo3-1',
  tagline: 'x',
  durations: [4, 6, 8],
  resolutions: ['720p', '1080p', '4k'],
  resolutionDefault: '1080p',
  t2vAspectRatios: ['16:9', '9:16'],
  audio: true,
  refHint: 'JPEG/PNG/WEBP, 20 MB max',
  refImagesMax: 3,
  refSourceLabels: { media: 'Images', entity: 'Characters & Worlds' },
  order: 13,
  modeTiers: [
    { value: 'lite', slug: 'veo-3.1-lite', resolutions: ['720p', '1080p'] },
    { value: 'fast', slug: 'veo-3.1-fast' },
    { value: 'quality' },
  ],
  referenceModeSwitch: { from: 'lite', to: 'fast' },
  durationsByResolution: { '4k': [8] },
  referenceVideo: REF_QUALITY,
  tiers: [
    {
      value: 'lite',
      slug: 'veo-3.1-lite',
      credits: 124,
      unit: 'second',
      creditsByVariant: {
        '720p': 54,
        '720p+audio': 89,
        '1080p': 89,
        '1080p+audio': 124,
      },
      resolutions: ['720p', '1080p'],
    },
    {
      value: 'fast',
      slug: 'veo-3.1-fast',
      credits: 531,
      unit: 'second',
      creditsByVariant: {
        '720p': 160,
        '720p+audio': 230,
        '1080p': 160,
        '1080p+audio': 230,
        '4k': 442,
        '4k+audio': 531,
      },
      referenceVideo: REF_FAST,
    },
  ],
};

const CREATE_VIDEO = videoToolBySlug('create-video')!;

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      /^(Generate|Generating)/.test(node.textContent ?? '')
    ) as HTMLButtonElement;
const cardButton = (title: string) =>
  screen
    .getAllByRole('button')
    // `Mode` 与 `Model` 卡同前缀:标题后紧跟的不能是字母。
    .find((node) =>
      new RegExp(`^${title}(?![a-z])`).test(node.textContent ?? '')
    )!;
const openCard = (title: string) => fireEvent.click(cardButton(title));
const radioNames = () =>
  screen.getAllByRole('radio').map((node) => node.textContent?.trim());

const renderPanel = (
  input: Record<string, unknown> = {},
  onSubmit = vi.fn(async () => true),
  initialModelSlug = 'veo-3.1'
) =>
  render(
    <VideoFormPanel
      mode="chat"
      tool={CREATE_VIDEO}
      models={[VEO] as never}
      initialModelSlug={initialModelSlug}
      initialInput={{
        tool: 'create-video',
        prompt: 'a paper crane unfolding on a desk',
        ...input,
      }}
      onSubmit={onSubmit}
      onClose={vi.fn()}
    />
  );

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('panel must not fetch');
    })
  );
  window.localStorage.clear();
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Veo 3.1 的 Mode 卡(Lite | Fast | Quality)', () => {
  it('默认 Lite:卡面 Mode | Lite、Output 16:9 | 1080p | 4s,价签 124×4 = 496,关音轨 356', () => {
    renderPanel();
    expect(cardButton('Mode').textContent).toContain('Lite');
    expect(cardButton('Output').textContent).toContain('16:9 | 1080p | 4s');
    expect(generateButton().textContent).toContain('496');
    fireEvent.click(screen.getByRole('switch', { name: 'Audio' }));
    expect(generateButton().textContent).toContain('356');
  });

  it('浮层三段钮依次 Lite / Fast / Quality;切 Fast 920、切 Quality 2408', () => {
    renderPanel();
    openCard('Mode');
    expect(radioNames()).toEqual(['Lite', 'Fast', 'Quality']);
    fireEvent.click(screen.getByRole('radio', { name: 'Fast' }));
    expect(generateButton().textContent).toContain('920');
    fireEvent.click(screen.getByRole('radio', { name: 'Quality' }));
    expect(generateButton().textContent).toContain('2408');
  });

  it('Lite 只有 720p / 1080p;Fast 多 4K,选 4K 时长落 8s;切回 Lite 分辨率回 1080p', () => {
    renderPanel();
    openCard('Output');
    expect(screen.queryByRole('radio', { name: '4K' })).toBeNull();
    expect(screen.getByRole('radio', { name: '720p' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });

    openCard('Mode');
    fireEvent.click(screen.getByRole('radio', { name: 'Fast' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    openCard('Output');
    fireEvent.click(screen.getByRole('radio', { name: '4K' }));
    expect(cardButton('Output').textContent).toContain('4K | 8s');
    // Fast 4K 音轨开 531 × 8。
    expect(generateButton().textContent).toContain('4248');
    // 切回 1080p:4s 恢复。
    fireEvent.click(screen.getByRole('radio', { name: '1080p' }));
    expect(cardButton('Output').textContent).toContain('1080p | 4s');
    fireEvent.click(screen.getByRole('radio', { name: '4K' }));
    fireEvent.keyDown(document, { key: 'Escape' });

    openCard('Mode');
    fireEvent.click(screen.getByRole('radio', { name: 'Lite' }));
    expect(cardButton('Output').textContent).toContain('16:9 | 1080p | 4s');
  });

  it('LQW-214:Quality 1080p·4s → Fast 4K → Lite → 回 Quality,分辨率不冒出旧的 4K·8s', () => {
    renderPanel();
    const pickMode = (name: string) => {
      openCard('Mode');
      fireEvent.click(screen.getByRole('radio', { name }));
      fireEvent.keyDown(document, { key: 'Escape' });
    };
    pickMode('Quality');
    expect(cardButton('Output').textContent).toContain('1080p | 4s');
    pickMode('Fast');
    openCard('Output');
    fireEvent.click(screen.getByRole('radio', { name: '4K' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(cardButton('Output').textContent).toContain('4K | 8s');
    // Lite 没有 4K:卡面回 1080p,回落值要真写回表单状态。
    pickMode('Lite');
    expect(cardButton('Output').textContent).toContain('1080p | 4s');
    pickMode('Quality');
    expect(cardButton('Output').textContent).toContain('16:9 | 1080p | 4s');
    expect(cardButton('Output').textContent).not.toContain('4K');
    // Quality 1080p 4s 音轨开 = 602 × 4。
    expect(generateButton().textContent).toContain('2408');
  });

  it('放一张参考图:Lite 自动切 Fast、时长只剩 8s(230×8 = 1840);删图回 Lite', async () => {
    renderPanel({ visualReferences: [REF_URL] });
    await waitFor(() =>
      expect(cardButton('Mode').textContent).toContain('Fast')
    );
    expect(cardButton('Output').textContent).toContain('1080p | 8s');
    expect(generateButton().textContent).toContain('1840');

    fireEvent.click(screen.getByRole('button', { name: 'Remove reference' }));
    await waitFor(() =>
      expect(cardButton('Mode').textContent).toContain('Lite')
    );
    expect(cardButton('Output').textContent).toContain('1080p | 4s');
    expect(generateButton().textContent).toContain('496');
  });

  it('手动选的 Quality 放图删图保持 Quality(只有被自动切过去的才回退)', async () => {
    renderPanel({
      visualReferences: [REF_URL],
      toolParams: { videoMode: 'quality' },
    });
    await waitFor(() =>
      expect(cardButton('Mode').textContent).toContain('Quality')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove reference' }));
    await waitFor(() =>
      expect(cardButton('Output').textContent).toContain('1080p | 4s')
    );
    expect(cardButton('Mode').textContent).toContain('Quality');
  });

  it('提交:Lite · 720p · 4s · 音轨关 → create-video:veo-3.1-lite,216,videoMode=lite,没有参考图键', async () => {
    const onSubmit = vi.fn(async () => true);
    renderPanel(
      { duration: 4, resolution: '720p', generateAudio: false },
      onSubmit
    );
    expect(generateButton().textContent).toContain('216');
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(meta.formId).toBe('create-video:veo-3.1-lite');
    expect(meta.credits).toBe(216);
    expect(input).toMatchObject({
      duration: 4,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: false,
      toolParams: { videoMode: 'lite' },
    });
    expect(input.imageUrls).toBeUndefined();
    expect(input.visualReferences).toBeUndefined();
  });

  it('提案打影子 slug(veo-3.1-fast):落父条 + Fast 档,提交打 Fast 的 formId', async () => {
    const onSubmit = vi.fn(async () => true);
    renderPanel(
      { duration: 4, resolution: '720p', generateAudio: false },
      onSubmit,
      'veo-3.1-fast'
    );
    expect(cardButton('Mode').textContent).toContain('Fast');
    expect(generateButton().textContent).toContain('640');
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string },
    ];
    expect(meta.formId).toBe('create-video:veo-3.1-fast');
  });
});
