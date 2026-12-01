// @vitest-environment jsdom

/**
 * Smart Shot 的 Video Mode(2026-08-31)。
 *
 * 这一档与 wan-3.0 那张 Mode 卡**不是一回事**:那个切的是同一条模型的
 * Seedance 2.0 / 2.5 两个端点)。所以要钉住的是四件事:
 *
 * ② 切档换的是**提交打哪条 canonical**,价签跟着那条按秒重算;
 * ③ 切到低档时时长**夹**到该模型的上限,而不是弹回端点默认
 *    (20s → 15s;弹回首项会变成 5s,比用户选的短四倍);
 * ④ 两条里少一条 → 整节不摆(不做选了必 400 的假开关)。
 */
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'smart-shot-test-user' },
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

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));

/*
 * TipTap 在 jsdom 里没有可靠的「打字」入口(contenteditable + ProseMirror
 * 事务)。这一组测试要的只是「prompt 非空 → 两颗钮亮」,换一块受控 textarea
 * 就够,且不会把 TipTap 自己的行为混进断言。
 */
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

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

/** Pro 档:4–30s(与 video-decor 的真档位同形,测试里截短) */
const PRO = {
  slug: 'seedance-2.5',
  name: 'Seedance 2.5',
  credits: 10,
  unit: 'second',
  routeSlug: 'byte-plus-seedance-2-5',
  tagline: 'x',
  durations: [5, 15, 20, 30],
  resolutions: ['720p', '480p'] as const,
  t2vAspectRatios: ['16:9', '9:16'],
  audio: true,
  order: 0,
};

/** Standard 档:上限 15s、分辨率档比 Pro 多(两条端点的真实差异) */
const STANDARD = {
  slug: 'seedance-2.0',
  name: 'Seedance 2.0',
  credits: 4,
  unit: 'second',
  routeSlug: 'byte-plus-seedance-2',
  tagline: 'x',
  durations: [5, 10, 15],
  resolutions: ['720p', '480p', '1080p'] as const,
  t2vAspectRatios: ['16:9', '9:16'],
  audio: true,
  order: 2,
};

const TOOL = videoToolBySlug('smart-shot')!;
const SHEET = { slug: 'gemini-3.1-flash-image', name: 'Gemini', credits: 2 };

const fetchMock = vi.fn();

const renderWorkbench = (models: unknown[]) =>
  render(
    <VideoWorkbench
      tool={TOOL}
      models={models as never}
      activeSlug={TOOL.modePair?.pro.slug}
      sheetModel={SHEET}
    />
  );

const button = (text: string) =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.includes(text))!;

const openVideoOutput = () =>
  fireEvent.click(screen.getByText('Video Output').closest('button')!);

const submitCall = () =>
  fetchMock.mock.calls.find(([url]) =>
    String(url).includes('/api/forms/creations/create-video')
  ) as [string, RequestInit] | undefined;

beforeEach(() => {
  fetchMock.mockReset();
  /*
   * 分镜预约那一记必须给真信封 —— Create Video 走的是「没导演词就先预约
   * 再提交」,预约失败就根本不会走到提交那步,断言会永远等不到。
   */
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes('/api/prompt/shot-plan')) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: { videoPrompt: 'plan', sheetPrompt: 'sheet' },
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('crypto', { randomUUID: () => 'test-idempotency-key' });
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Smart Shot 的 Video Mode', () => {
  it('两条都在:摆 Standard|Pro 两档,默认 Pro,时长锚 20s', () => {
    renderWorkbench([PRO, STANDARD]);
    openVideoOutput();
    const pro = screen.getByRole('radio', { name: 'Pro' });
    expect(pro.getAttribute('aria-checked')).toBe('true');
    expect(
      screen.getByRole('radio', { name: 'Standard' }).getAttribute('aria-checked')
    ).toBe('false');
    expect(screen.getByText('16:9 | 480p | Pro | 20s')).toBeTruthy();
    // 价签 = 10/s × 20s。
    expect(button('Create Video').textContent).toContain('200');
  });

  it('切 Standard:时长夹到 15s(不弹回端点默认 5s),价签按新条重算', () => {
    renderWorkbench([PRO, STANDARD]);
    openVideoOutput();
    fireEvent.click(screen.getByRole('radio', { name: 'Standard' }));
    expect(screen.getByText('16:9 | 480p | Standard | 15s')).toBeTruthy();
    // 4/s × 15s;若夹取失效落到 5s 会是 20 —— 这条断言就是那个 bug 的哨兵。
    expect(button('Create Video').textContent).toContain('60');
  });

  it('切 Standard 后提交打的是 Standard 那条 canonical', async () => {
    renderWorkbench([PRO, STANDARD]);
    openVideoOutput();
    fireEvent.click(screen.getByRole('radio', { name: 'Standard' }));
    // prompt 必填(promptRequired),空着两颗钮都是灰的。
    fireEvent.change(screen.getByLabelText('Describe your scene'), {
      target: { value: 'a girl playing piano' },
    });
    fireEvent.click(button('Create Video'));
    await vi.waitFor(() => expect(submitCall()).toBeTruthy());
    const [url, init] = submitCall()!;
    expect(url).toBe(
      `/api/forms/creations/${encodeURIComponent('create-video:seedance-2.0')}`
    );
    /*
     * 档位不进 toolParams:模型本身已经由 formId 说完了,再塞一条
     * `__modelMode` 就是往 job.input 里存一个谁也不消费的脏字段
     * (2026-08-31 生产抓包抓到过一次)。服务端的 toolParams 是
     * `z.record(z.unknown())`,不会拦 —— 只能靠这条断言拦。
     */
    const body = JSON.parse(String(init.body)) as {
      input: { duration?: number; toolParams?: Record<string, unknown> };
    };
    expect(Object.keys(body.input.toolParams ?? {})).not.toContain(
      '__modelMode'
    );
    // 时长发的是夹取后的 15,不是面上曾经的 20。
    expect(body.input.duration).toBe(15);
  });

  it('只注入一条:整节不摆(不做假开关)', () => {
    renderWorkbench([PRO]);
    openVideoOutput();
    expect(screen.queryByRole('radio', { name: 'Standard' })).toBeNull();
    // 卡面退回三段 —— 没有档位那一段。
    expect(screen.getByText('16:9 | 480p | 20s')).toBeTruthy();
  });
});
