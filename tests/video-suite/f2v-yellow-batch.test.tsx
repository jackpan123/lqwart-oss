// @vitest-environment jsdom

/**
 * LQW-66:Frame to Video 🟡 细节批。
 *
 * ② 3-10 animate-video 钮下不摆缺件 / 缺提示词两行(声明 quietMissingHint),
 *    价签照旧、钮照旧灰;create-video 仍摆;
 *    enhanceNeedsStartFrame),Expand 大框同样;
 * ④ 7-3 视频在途卡不渲染模型名(showModelName=false);
 * ⑤ 7-6 视频工作台受理与结单各刷一次顶栏积分(refreshCredits)。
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

import { saveVideoDraft } from '@/shared/blocks/image-suite/creation-memory';
import {
  VIDEO_MODEL_DECOR,
  type VideoModelDecor,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { ENHANCE_NEEDS_START_FRAME_COPY } from '@/shared/blocks/video-suite/fields';
import { videoModelToSelectorEntry } from '@/shared/blocks/video-suite/model-selector-data';

const refreshCredits = vi.fn(async () => {});

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-66-test-user' },
    setIsShowSignModal: vi.fn(),
    refreshCredits,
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

// 资产库:把首格(在途卡)原样摆出来,好读在途卡的 props。
vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: ({ leadingCells }: { leadingCells?: ReactNode[] }) => (
    <div data-testid="asset-library">{leadingCells}</div>
  ),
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

// 在途卡:记下 showModelName,并给一颗「结单」钮触发 onSettled。
vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: ({
    jobId,
    showModelName,
    onSettled,
  }: {
    jobId: string;
    showModelName?: boolean;
    onSettled: (jobId: string, view: unknown) => void;
  }) => (
    <button
      type="button"
      data-testid="live-cell"
      data-show-model-name={String(showModelName ?? true)}
      onClick={() => onSettled(jobId, { status: 'completed' })}
    >
      settle
    </button>
  ),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

function decorOf(slug: string): VideoModelDecor {
  const decor = VIDEO_MODEL_DECOR[slug];
  if (!decor) throw new Error(`no decor ${slug}`);
  return decor;
}

/* ------------------------------------------------------------------ *
 * ① 芯片与徽标
 * ------------------------------------------------------------------ */

const rowOf = (slug: string, name: string) => {
  const entry = videoModelToSelectorEntry({ ...decorOf(slug), slug, name });
  return { flags: entry.flags, chips: entry.chips.map((chip) => chip.label) };
};

describe('2-4 模型选择器芯片与徽标(设计稿原文)', () => {
  it('Gemini Omni Flash:无 New,芯片 720p · 3-10s', () => {
    expect(rowOf('gemini-omni-flash', 'Gemini Omni Flash')).toEqual({
      flags: [],
      chips: ['720p', '3-10s'],
    });
  });

  it('Gemini Omni 1.1 Flash:New,芯片 Reference · Start/End · 360-4k · 3-10s', () => {
    expect(rowOf('gemini-omni-flash-1.1', 'Gemini Omni 1.1 Flash')).toEqual({
      flags: ['New'],
      chips: ['Reference', 'Start/End', '360-4k', '3-10s'],
    });
  });

  it('LTX 2.5:New · Fast,芯片 Start/End · Audio · 720p-4K · 6-20s', () => {
    expect(rowOf('ltx-2.5', 'LTX 2.5')).toEqual({
      flags: ['New', 'Fast'],
      chips: ['Start/End', 'Audio', '720p-4K', '6-20s'],
    });
  });

  it('Seedance 2.0:芯片 Reference · Start/End · Audio · 480-4k · 4-15s', () => {
    const row = rowOf('seedance-2.0', 'Seedance 2.0');
    expect(row.flags).toEqual([]);
    expect(row.chips).toEqual([
      'Reference',
      'Start/End',
      'Audio',
      '480-4k',
      '4-15s',
    ]);
  });

  it('MiniMax H3 Max:New,芯片 Reference · Start/End · Audio · 480p-768p · 5-15s', () => {
    expect(rowOf('minimax-h3-max', 'MiniMax H3 Max')).toEqual({
      flags: ['New'],
      chips: ['Reference', 'Start/End', 'Audio', '480p-768p', '5-15s'],
    });
  });

  it('MiniMax H3:New,芯片 Start/End · Audio · 768p-2k · 4-15s (R2V not advertised)', () => {
    expect(rowOf('minimax-h3', 'MiniMax H3')).toEqual({
      flags: ['New'],
      chips: ['Start/End', 'Audio', '768p-2k', '4-15s'],
    });
  });

  it('未声明 resolutionChipLabel 的模型仍按档位生成(Wan 3.0 不变)', () => {
    expect(rowOf('wan-3.0', 'Wan 3.0').chips).toEqual([
      'Reference',
      'Start/End',
      'Audio',
      '480-1080p',
      '2-30s',
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * 面板
 * ------------------------------------------------------------------ */

const SEEDANCE = {
  ...decorOf('seedance-2.0'),
  slug: 'seedance-2.0',
  name: 'Seedance 2.0',
  credits: 2300,
  unit: 'job',
};

const KLING = {
  ...decorOf('kling-3-omni-video'),
  slug: 'kling-3-omni-video',
  name: 'Kling 3.0 Omni',
  credits: 885,
  unit: 'job',
};

const FRAME_URL = 'https://media.example.com/test/crane.png';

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
  refreshCredits.mockClear();
  window.history.replaceState = vi.fn();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const generate = () =>
  screen.getByRole('button', { name: /^Generate/ }) as HTMLButtonElement;

function renderFace(
  toolSlug: 'animate-video' | 'create-video',
  model: typeof SEEDANCE,
  draftInput?: Record<string, unknown>
) {
  if (draftInput) {
    saveVideoDraft(toolSlug, {
      modelSlug: model.slug,
      input: { tool: toolSlug, ...draftInput },
    });
  }
  render(
    <VideoWorkbench
      tool={videoToolBySlug(toolSlug)!}
      models={[model] as never}
      activeSlug={model.slug}
    />
  );
}

describe('3-10 钮下缺件提示(quietMissingHint 只挂 animate-video)', () => {
  it('animate-video Seedance 2.0 帧槽空:钮下无 Add an image to continue.,价签照旧、钮灰', () => {
    renderFace('animate-video', SEEDANCE);
    expect(videoToolBySlug('animate-video')?.quietMissingHint).toBe(true);
    expect(screen.queryByText(/to continue\./)).toBeNull();
    expect(generate().disabled).toBe(true);
    expect(generate().textContent).toContain('2300');
  });

  it('animate-video Kling 3.0 Omni 放起始帧、提示词空:钮下无 Add a prompt to continue.,钮灰', async () => {
    renderFace('animate-video', KLING, { prompt: '', imageUrls: [FRAME_URL] });
    await waitFor(() =>
      expect(document.querySelector(`img[src*="crane.png"]`)).not.toBeNull()
    );
    expect(screen.queryByText('Add a prompt to continue.')).toBeNull();
    expect(generate().disabled).toBe(true);
  });

  it('create-video 未声明:提示词空时仍摆 Add a prompt to continue.', () => {
    expect(videoToolBySlug('create-video')?.quietMissingHint).toBeUndefined();
    renderFace('create-video', SEEDANCE);
    expect(screen.getByText('Add a prompt to continue.')).toBeTruthy();
  });
});

describe('4-9 Enhance 起始帧门(enhanceNeedsStartFrame)', () => {
  const enhanceButtons = () =>
    screen.queryAllByRole('button', { name: ENHANCE_NEEDS_START_FRAME_COPY });

  it('帧槽空、提示词非空:Enhance aria-label/title 为原句且 disabled;Expand 大框同样', async () => {
    renderFace('animate-video', SEEDANCE, { prompt: 'A paper crane.' });
    await waitFor(() => expect(enhanceButtons().length).toBe(1));
    const [button] = enhanceButtons() as HTMLButtonElement[];
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('title')).toBe(ENHANCE_NEEDS_START_FRAME_COPY);
    expect(screen.queryByRole('button', { name: 'Enhance Prompt' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand prompt' }));
    await waitFor(() => expect(enhanceButtons().length).toBe(2));
    for (const node of enhanceButtons() as HTMLButtonElement[]) {
      expect(node.disabled).toBe(true);
    }
  });

  it('起始帧就位、提示词非空:aria-label 回到 Enhance Prompt 且可点', async () => {
    renderFace('animate-video', SEEDANCE, {
      prompt: 'A paper crane.',
      imageUrls: [FRAME_URL],
    });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Enhance Prompt' })
      ).toBeTruthy()
    );
    const button = screen.getByRole('button', {
      name: 'Enhance Prompt',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(enhanceButtons().length).toBe(0);
  });

  it('create-video 未声明:没有起始帧也不挡 Enhance', async () => {
    renderFace('create-video', SEEDANCE, { prompt: 'A paper crane.' });
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'Enhance Prompt',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    expect(enhanceButtons().length).toBe(0);
  });
});

describe('7-3 / 7-6 视频工作台在途卡与顶栏积分', () => {
  it('受理后刷一次积分、在途卡不摆模型名;结单再刷一次', async () => {
    fetchMock.mockImplementation(async (input: unknown) =>
      String(input).startsWith('/api/forms/creations/')
        ? {
            ok: true,
            json: async () => ({
              success: true,
              data: { jobId: 'job-lqw-66', state: 'ACCEPTED' },
            }),
          }
        : { ok: false, json: async () => ({}) }
    );
    renderFace('animate-video', SEEDANCE, {
      prompt: 'A paper crane unfolds its wings slowly',
      imageUrls: [FRAME_URL],
    });
    await waitFor(() => expect(generate().disabled).toBe(false));
    expect(refreshCredits).not.toHaveBeenCalled();

    fireEvent.click(generate());
    const cell = await screen.findByTestId('live-cell');
    expect(cell.getAttribute('data-show-model-name')).toBe('false');
    await waitFor(() => expect(refreshCredits).toHaveBeenCalledTimes(1));

    fireEvent.click(cell);
    await waitFor(() => expect(refreshCredits).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('live-cell')).toBeNull();
  });
});
