// @vitest-environment jsdom

/**
 * Frame to Video 只有尾帧时 Generate 置灰(LQW-191):sourceImages 首项即
 * 起始帧,只剩尾帧会把尾帧当起始帧送去图生视频端点。交换钮把图挪到起始位后
 * 恢复可点;只放起始帧(尾帧可选)与起止都放照旧可点。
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

import {
  VIDEO_MODEL_DECOR,
  type VideoModelDecor,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-191-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: ReactNode; right: ReactNode }) => (
    <div>
      <main>{left}</main>
      <aside>{right}</aside>
    </div>
  ),
}));

vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: () => <div data-testid="asset-library" />,
}));

// 模型弹框:渲染一颗直切 Kling 3.0 Omni 的钮(真弹框的交互不在本票范围)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ onSelect }: { onSelect: (slug: string) => void }) => (
    <button type="button" onClick={() => onSelect('kling-3-omni-video')}>
      mock-select-kling
    </button>
  ),
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

// History 弹层:开着时给一颗「选一张图」的钮,每次点选一张不同的图。
let pickCount = 0;
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: ({
    open,
    onPick,
  }: {
    open: boolean;
    onPick: (src: string) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() =>
          onPick(`https://media.example.com/test/frame-${(pickCount += 1)}.png`)
        }
      >
        mock-pick-history
      </button>
    ) : null,
}));

// 参考面板:开着时给一颗「选一张图」的钮。
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: ({
    open,
    onPickImage,
  }: {
    open: boolean;
    onPickImage: (src: string) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => onPickImage('https://media.example.com/test/crane.png')}
      >
        mock-pick-image
      </button>
    ) : null,
}));

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));


const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const PIXVERSE = {
  ...VIDEO_MODEL_DECOR['pixverse-v6'],
  slug: 'pixverse-v6',
  name: 'PixVerse V6',
  credits: 300,
  unit: 'job',
};

const fetchMock = vi.fn();

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: {
      configurable: true,
      value: () => new DOMRect(),
    },
  });
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const generate = () =>
  screen.getByRole('button', { name: /^Generate/ }) as HTMLButtonElement;

async function renderWithPrompt() {
  render(
    <VideoWorkbench
      tool={videoToolBySlug('animate-video')!}
      models={[PIXVERSE] as never}
      activeSlug="pixverse-v6"
    />
  );
  const editor = screen.getAllByRole('textbox')[0];
  editor.querySelector('p')?.append(document.createTextNode('A crane.'));
  fireEvent.input(editor, { inputType: 'insertText', data: 'A crane.' });
}

/** 点某一格的 History 链接并在弹层里选一张图。 */
function pickInto(slotIndex: 0 | 1) {
  fireEvent.click(screen.getAllByText('History')[slotIndex]);
  fireEvent.click(screen.getByText('mock-pick-history'));
}

describe('Frame to Video 只有尾帧时 Generate 置灰', () => {
  it('起止都放可点;移除起始帧 → 置灰;交换 → 恢复可点,全程不发提交请求', async () => {
    await renderWithPrompt();
    pickInto(0);
    // 起始帧就位后尾帧格才可点(其 History 链接是第 1 个,起始格已是有图态)。
    pickInto(0);
    await waitFor(() => expect(generate().disabled).toBe(false));

    fireEvent.click(screen.getAllByLabelText('Remove')[0]);
    await waitFor(() => expect(generate().disabled).toBe(true));

    fireEvent.click(screen.getByLabelText('Swap start and end frame'));
    await waitFor(() => expect(generate().disabled).toBe(false));

    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).startsWith('/api/forms/creations/')
      )
    ).toBe(false);
  });

  it('只放起始帧(尾帧可选)仍可点', async () => {
    await renderWithPrompt();
    pickInto(0);
    await waitFor(() => expect(generate().disabled).toBe(false));
  });
});
