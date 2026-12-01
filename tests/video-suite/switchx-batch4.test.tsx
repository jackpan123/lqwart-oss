// @vitest-environment jsdom

/**
 * switchx 两面(Replace Background / Relight Video;VFX 已随 LQW-302 关停)批④收尾:
 *
 * ① 【资金】无模型池面的价签回落分支 ×条数:lightx-relight 1185/job,
 *    数量 1→2 时按钮数字 1185→2370(与 generate() 的 batch 同一个
 *    `min(count, videoCountMax)`,面上数字 = 实扣总数);
 * ② lightx 两面的 Resolution 是**静态行**(端点无分辨率维度,OpenAPI
 *    2026-09-01 重拉实证)—— 卡面写 Auto 且不渲染成 button;
 * ③ 区块标题进卡(Choose reference background/lighting)。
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
    user: { id: 'switchx-test-user' },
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

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

// 与迁移同数的真价(0052:lightx-relight 1185/job)。
const RELIGHT_MODEL = {
  slug: 'lightx-relight',
  name: 'LightX Relight',
  credits: 1185,
};

const fetchMock = vi.fn();

const renderTool = (
  slug: 'relight-video' | 'replace-background',
  toolModel: { slug: string; name: string; credits: number }
) => {
  const tool = videoToolBySlug(slug)!;
  return render(<VideoWorkbench tool={tool} toolModel={toolModel} />);
};

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.includes('Generate'))!;

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('switchx 三面批④收尾', () => {
  it('【资金】relight 价签 = 1185 × 条数,加到 2 显示 2370', () => {
    renderTool('relight-video', RELIGHT_MODEL);
    expect(generateButton().textContent).toContain('1185');
    fireEvent.click(
      screen.getByRole('button', { name: /increase video count/i })
    );
    expect(generateButton().textContent).toContain('2370');
  });

  it('lightx 面的 Resolution 是静态行(Auto,不渲染成 button)', () => {
    renderTool('relight-video', RELIGHT_MODEL);
    const value = screen.getByText('Auto');
    expect(value.closest('button')).toBeNull();
  });

  it('区块标题进卡:Choose reference lighting / background 都在', () => {
    renderTool('relight-video', RELIGHT_MODEL);
    expect(screen.getByText('Choose reference lighting')).toBeTruthy();
    cleanup();
    renderTool('replace-background', RELIGHT_MODEL);
    expect(screen.getByText('Choose reference background')).toBeTruthy();
    expect(screen.getByText('Clean Creator Studio')).toBeTruthy();
  });

  it('灯光画廊:四来源 tab + 三分类胶囊 + Upload 磁贴', () => {
    renderTool('relight-video', RELIGHT_MODEL);
    // 点开 Lighting 卡(卡面值 = 默认预设 Golden Hour Glow)。
    fireEvent.click(screen.getByText('Golden Hour Glow').closest('button')!);
    for (const tab of ['Presets', 'Creations', 'Uploads', 'Favorites']) {
      expect(screen.getByRole('tab', { name: tab })).toBeTruthy();
    }
    // 分类胶囊一次只渲染当前组:Mood 组的首条此时不在网格里。
    expect(screen.getByRole('button', { name: 'Mood' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Atmosphere' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeTruthy();
  });
});
