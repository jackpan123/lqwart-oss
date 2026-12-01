// @vitest-environment jsdom

/**
 * 15px / 22px / mt 12,无清空钮)。只由 LIPSYNC_PROMPT_FIELD 的 `plain`
 * 声明打开;PromptField 的缺省外观(Motion Sync、Create Video 等十几个面
 * 共用)不能跟着变。jsdom 没有布局,这里断言类名 / style 与按钮在不在。
 */
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

// 样例条点了要能解析出素材 URL(assetUrl 缺配置回 null,主体就放不进去)。
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
});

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

const { PromptField } = await import('@/shared/blocks/video-suite/fields');

const LIP_TOOL = videoToolBySlug('lip-sync')!;
const MOTION_TOOL = videoToolBySlug('motion-sync')!;

const PLACEHOLDER =
  'Describe the character’s micro-expressions and subtle movements while speaking.';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) })
  );
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LQW-130 纯输入框声明', () => {
  it('只有 lip-sync 的并卡 prompt 声明 plain', () => {
    const lipPrompts = JSON.stringify(LIP_TOOL).match(/"plain":true/g) ?? [];
    expect(lipPrompts.length).toBeGreaterThan(0);
    expect(JSON.stringify(MOTION_TOOL)).not.toContain('"plain":true');
    expect(JSON.stringify(videoToolBySlug('create-video') ?? {})).not.toContain(
      '"plain":true'
    );
  });
});

describe('PromptField plain', () => {
  it('不摆工具条(即使给了 onClear),框与编辑区按设计稿类名', async () => {
    render(
      <PromptField
        bare
        plain
        title=""
        placeholder={PLACEHOLDER}
        value=""
        onChange={() => {}}
        onClear={() => {}}
      />
    );
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    expect(screen.queryByRole('button', { name: 'Clear Prompt' })).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(editor.className).toContain('text-[15px]');
    expect(editor.className).toContain('leading-[22px]');
    expect(editor.getAttribute('style')).toMatch(/min-height:\s*112px/);
    const box = editor.closest('div.rounded-\\[14px\\]') as HTMLElement;
    expect(box).toBeTruthy();
    for (const cls of ['min-h-[120px]', 'px-[6px]', 'py-[4px]', 'mt-2']) {
      expect(box.className).toContain(cls);
    }
  });

  it('缺省外观不变:仍有 Clear Prompt、13px / 20px', async () => {
    render(
      <PromptField
        bare
        title=""
        placeholder="x"
        value=""
        onChange={() => {}}
        onClear={() => {}}
      />
    );
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    expect(screen.getByRole('button', { name: 'Clear Prompt' })).toBeTruthy();
    expect(editor.className).toContain('text-[13px]');
    expect(editor.className).toContain('leading-[20px]');
    expect(editor.closest('div.rounded-\\[14px\\]')).toBeNull();
  });
});

describe('工作台并卡区', () => {
  it('lip-sync:主体空无提示词框;放主体后浮出纯输入框、没有 Clear Prompt', async () => {
    render(
      <VideoWorkbench
        tool={LIP_TOOL}
        models={[KLING_AVATAR] as never}
        activeSlug="kling-avatar"
      />
    );
    expect(screen.queryByRole('textbox', { name: 'Prompt' })).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Community character 1' })
    );
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    expect(editor.className).toContain('text-[15px]');
    expect(screen.queryByRole('button', { name: 'Clear Prompt' })).toBeNull();
  });

  it('motion-sync:并卡 prompt 仍是缺省外观,带 Clear Prompt', async () => {
    render(
      <VideoWorkbench
        tool={MOTION_TOOL}
        models={[KLING_MOTION] as never}
        activeSlug="kling-v3-motion"
      />
    );
    const editors = await screen.findAllByRole('textbox', { name: 'Prompt' });
    expect(editors[0].className).toContain('text-[13px]');
    expect(
      screen.getAllByRole('button', { name: 'Clear Prompt' }).length
    ).toBeGreaterThan(0);
  });
});
