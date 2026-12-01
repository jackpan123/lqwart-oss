// @vitest-environment jsdom
/**
 * 设置卡浮层(CardSettingsPanel:Output / Mode / Replace Mode …)的关闭契约
 * :
 *   - Esc 关得掉(此前没有 Esc 处理);
 *   - 点浮层外面即关,**且那一下点击照常落到目标**(此前铺一整屏透明按钮当背板,
 *     用户选完档位去点 Generate,第一下被背板吃掉 —— 看起来就是「按钮没反应」);
 *   - 点浮层里面不关。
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
    user: { id: 'card-settings-panel-close-test' },
    setIsShowSignModal: vi.fn(),
  }),
}));
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ open }: { open: boolean }) =>
    open ? <div data-testid="model-dialog-open" /> : null,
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

const outputCard = () =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.startsWith('Output'))!;
const modelCard = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      Array.from(node.querySelectorAll('span')).some(
        (span) => span.textContent === 'Model'
      )
    )!;
const popover = () => screen.queryByRole('group', { name: 'Output' });

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('设置卡浮层的关闭契约', () => {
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

  it('Esc 关得掉', () => {
    renderPanel();
    fireEvent.click(outputCard());
    expect(popover()).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(popover()).toBeNull();
  });

  it('点浮层外面即关,且那一下点击照常落到目标(点模型卡 → 浮层关 + 模型弹框开)', () => {
    renderPanel();
    fireEvent.click(outputCard());
    expect(popover()).not.toBeNull();
    // 此前这里有一整屏透明背板:pointerdown 落在背板上,模型卡收不到点击。
    expect(
      document.querySelector('button[aria-label="Close"].fixed')
    ).toBeNull();
    fireEvent.pointerDown(modelCard());
    fireEvent.click(modelCard());
    expect(popover()).toBeNull();
    expect(screen.getByTestId('model-dialog-open')).toBeTruthy();
  });

  it('点浮层里面不关;选档位后浮层留着(设计稿同款)', () => {
    renderPanel();
    fireEvent.click(outputCard());
    const option = screen.getByRole('radio', { name: '720p' });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    expect(popover()).not.toBeNull();
    expect(outputCard().textContent).toContain('720p');
  });
});
