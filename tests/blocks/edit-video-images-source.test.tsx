// @vitest-environment jsdom
/**
 * Edit Video 参考区的两颗来源钮:
 * 面板(Characters & Worlds ‖ Image 分段 + 勾选多选),只是默认页签不同;此前
 * `Images` 开的是 Image History(单选 `Use`),两颗钮两种弹框。
 */
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children, ...rest }: { children: ReactNode; href?: string }) => (
    <a href={rest.href}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'edit-video-images-source-test' },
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
  ImageHistoryDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="image-history-open" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: ({ open, tab }: { open: boolean; tab: string }) =>
    open ? <div data-testid="reference-picker-open" data-tab={tab} /> : null,
}));
vi.mock('@/shared/blocks/image-suite/brand-kit-panel', () => ({
  BrandKitPanel: () => null,
}));
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (next: string) => void;
  }) => (
    <textarea
      aria-label="Prompt"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

// 这套 jsdom 没有 storage;面板的草稿 / 模型记忆要一份内存版(video-form-panel 测试同款)。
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

const MODIFY_VIDEO = videoToolBySlug('modify-video')!;
const KLING_O1 = {
  slug: 'kling-o1-edit',
  name: 'Kling O1',
  credits: 248,
  unit: 'second',
  creditsByVariant: { '720p': 195, '1080p': 248 },
  routeSlug: 'kling-O1',
  tagline: 'Multimodal model with video editing and multi-element control',
  durations: [],
  resolutions: ['1080p', '720p'],
  t2vAspectRatios: [],
  audio: false,
  order: 5,
};

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Edit Video 参考区来源钮', () => {
  const renderPanel = () =>
    render(
      <VideoFormPanel
        mode="chat"
        tool={MODIFY_VIDEO}
        models={[KLING_O1] as never}
        initialModelSlug={KLING_O1.slug}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );

  it('`Images` 开「Add visual references」面板的 Image 页签,而不是 Image History', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /^Images/ }));
    const panel = screen.getByTestId('reference-picker-open');
    expect(panel.dataset.tab).toBe('images');
    expect(screen.queryByTestId('image-history-open')).toBeNull();
  });

  it('`Characters & Worlds` 开同一张面板的 Characters & Worlds 页签', () => {
    renderPanel();
    fireEvent.click(
      screen.getByRole('button', { name: /^Characters & Worlds/ })
    );
    expect(screen.getByTestId('reference-picker-open').dataset.tab).toBe(
      'entities'
    );
  });
});
