// @vitest-environment jsdom

/**
 * 批④ v2 组(Lip-Sync / Motion Sync)的行为烟测:
 *
 * ① kling-avatar 面摆 Mode 卡(0071 pro 影子条):切 Pro 价签换 1362、
 *    提交打 lip-sync:kling-avatar-pro;
 * ② omnihuman 面:Mode 默认 Pro + Resolution 默认 1080p,且 1080p 档下
 *    音频时长 caption 收窄成 3s - 30s(maxByResolution —— 面上写的必须
 *    是端点真收的);
 * ③ Record Audio 入口开的是录音弹框(不再是文件选择器);
 * ④ motion 池按秒计价(0071):没探出参考视频时长前价签按 1s 报底价。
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
    user: { id: 'lipsync-batch4-test-user' },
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

/** 池条目按 0071 上线后的投影形状造(小池:durations/resolutions 空)。 */
const POOL_BASE = {
  tagline: 'x',
  durations: [] as number[],
  resolutions: [] as string[],
  t2vAspectRatios: [] as string[],
  audio: false,
  order: 0,
};

const KLING_AVATAR = {
  ...POOL_BASE,
  slug: 'kling-avatar',
  name: 'Kling Avatar',
  credits: 672,
  unit: 'job',
  routeSlug: 'kling-avatar',
  pro: { slug: 'kling-avatar-pro', credits: 1362, unit: 'job' },
};

const OMNIHUMAN = {
  ...POOL_BASE,
  slug: 'omnihuman-1.5',
  name: 'Byte Plus Omni Human 1.5',
  credits: 1892,
  unit: 'job',
  routeSlug: 'byte-plus-omni-human-1-5',
  order: 1,
};

const KLING_MOTION = {
  ...POOL_BASE,
  slug: 'kling-v3-motion',
  name: 'Kling 3.0',
  credits: 195,
  unit: 'second',
  routeSlug: 'kling-v3',
  pro: { slug: 'kling-v3-motion-pro', credits: 248, unit: 'second' },
};

const LIP_TOOL = videoToolBySlug('lip-sync')!;
const MOTION_TOOL = videoToolBySlug('motion-sync')!;

const fetchMock = vi.fn();

const generateButton = () =>
  screen
    .getAllByRole('button')
    .find((node) => node.textContent?.includes('Generate'))!;

const submitCall = () =>
  fetchMock.mock.calls.find(([url]) =>
    String(url).includes('/api/forms/creations/')
  ) as [string, RequestInit] | undefined;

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

describe('Lip-Sync 批④', () => {
  it('kling-avatar 摆 Mode 卡,默认 Standard;空态钮不带价签、钮下无提示(账本 6-2)', () => {
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, OMNIHUMAN] as never}
        activeSlug="kling-avatar"
      />
    );
    expect(screen.getByText('Mode')).toBeTruthy();
    expect(screen.getByText('Standard')).toBeTruthy();
    /*
     * ;此前这里断言 672 是我们自己的
     * 旧形态(8 秒锚一口价 + 空态带价)。
     */
    expect(generateButton().textContent).not.toMatch(/\d/);
    expect(screen.queryByText(/to continue\./)).toBeNull();
  });

  it('切 Pro:仍是灰钮无价(提交缺主输入被闸住,不发请求)', () => {
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, OMNIHUMAN] as never}
        activeSlug="kling-avatar"
      />
    );
    fireEvent.click(screen.getByText('Mode').closest('button')!);
    fireEvent.click(screen.getByRole('radio', { name: /Pro/ }));
    expect(generateButton().textContent).not.toMatch(/\d/);
    // 缺 image+audio,Generate 必须是灰的 —— 影子条不改缺件闸。
    expect((generateButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(generateButton());
    expect(submitCall()).toBeUndefined();
  });

  it('omnihuman:Mode 默认 Pro、Resolution 默认 1080p,音频 caption 收窄到 30s', () => {
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, OMNIHUMAN] as never}
        activeSlug="omnihuman-1.5"
      />
    );
    expect(screen.getByText('Mode')).toBeTruthy();
    expect(screen.getByText('Resolution')).toBeTruthy();
    expect(screen.getByText('Pro')).toBeTruthy();
    expect(screen.getByText('1080p')).toBeTruthy();
    // 1080p 档端点只收 <30s 音频 —— caption 必须跟档位说真话。
    expect(screen.getByText('Duration: 3s - 30s')).toBeTruthy();
  });

  it('Record Audio 开录音弹框(标题 Record Voiceover + 权限态)', () => {
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, OMNIHUMAN] as never}
        activeSlug="kling-avatar"
      />
    );
    fireEvent.click(screen.getByText('Record Audio').closest('button')!);
    expect(screen.getByText('Record Voiceover')).toBeTruthy();
    expect(screen.getByText('2s–300s available')).toBeTruthy();
    expect(screen.getByText('Microphone Permission Required')).toBeTruthy();
  });

  it('选完主体前:样例条在、并卡 prompt 不渲染', () => {
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR, OMNIHUMAN] as never}
        activeSlug="kling-avatar"
      />
    );
    expect(screen.getByText('Sample characters')).toBeTruthy();
    expect(
      screen.queryByPlaceholderText(/micro-expressions/)
    ).toBeNull();
  });
});

describe('Motion Sync 批④', () => {
  it('空态钮不带价签、钮下无提示(设计稿 Motion Sync 账本 6-4;此前断言 1s 底价 195 是旧形态)', () => {
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_MOTION] as never}
        activeSlug="kling-v3-motion"
      />
    );
    expect(generateButton().textContent).not.toMatch(/\d/);
    expect(screen.queryByText(/to continue\./)).toBeNull();
  });

  it('Record video 开录像弹框(标题 Record Video + Minimum 3s required)', () => {
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_MOTION] as never}
        activeSlug="kling-v3-motion"
      />
    );
    fireEvent.click(screen.getByText('Record video').closest('button')!);
    expect(screen.getByText('Record Video')).toBeTruthy();
    expect(screen.getByText('Minimum 3s required')).toBeTruthy();
    expect(screen.getByText('Camera Permission Required')).toBeTruthy();
  });
});
