// @vitest-environment happy-dom
/**
 * 点 Enter 后地址栏**纹丝不动**(全程 /suite/world),开的是一层盖在本页上的
 * 全屏世界视口。此前我们 `router.push('/suite/3d-world-cam?template=…')`,
 * URL 变了 —— 这个用例就是钉住那次回归不再发生。
 *
 * 左面板与重型弹层全部桩掉:这里只管「Enter 打开了什么、有没有跳路由」。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';
import type { WorldSuiteModels } from '@/shared/blocks/world-suite/data';

const push = vi.fn();
vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push, replace: push, back: vi.fn(), prefetch: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: { id: 'u1' }, setIsShowSignModal: vi.fn() }),
}));
vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span data-testid="img">{alt}</span>,
}));
// 右面板只保留 Templates 视图(要点它的 Enter);外壳直接摊平。
vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: React.ReactNode; right: React.ReactNode }) => (
    <div>
      {left}
      {right}
    </div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: ({ templatesView }: { templatesView: React.ReactNode }) => (
    <div>{templatesView}</div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({ SuiteDock: () => null }));
// Quick Start 卡自带钉选钮(usePinnedTools 需要 Provider)——本用例不测钉选,
// 摊平成一颗只透传 onSelect 的按钮,免得为它搭整个 PinnedToolsProvider。
vi.mock('@/shared/blocks/characters-worlds/quick-start-card', () => ({
  SuiteQuickStartCard: ({
    title,
    onSelect,
    testId,
  }: {
    title: string;
    onSelect: () => void;
    testId?: string;
  }) => (
    <button type="button" data-testid={testId} onClick={onSelect}>
      {title}
    </button>
  ),
}));
vi.mock('@/shared/blocks/world-suite/create-world-dialog', () => ({
  CreateWorldDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="create-open" /> : null,
}));
vi.mock('@/shared/blocks/world-suite/choose-world-dialog', () => ({
  ChooseWorldDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="choose-open" /> : null,
}));
vi.mock('@/shared/blocks/world-suite/world-library-view', () => ({
  WorldLibraryView: () => null,
}));
vi.mock('@/shared/blocks/world-suite/world-entities', () => ({
  listWorlds: () => Promise.resolve([]),
  reconcileWorlds: (worlds: unknown) => Promise.resolve(worlds),
}));
// 覆盖层本体(three.js + 泼溅)桩掉,只报「开了没、开的是哪个世界、是否直落拍摄态」。
vi.mock('@/shared/blocks/world-suite/cam-overlay', () => ({
  CamOverlay: ({
    state,
  }: {
    state:
      | { kind: 'template'; template: TemplatePreset; autoTakeShots: boolean }
      | { kind: 'world'; world: { name: string }; autoTakeShots: boolean }
      | null;
  }) =>
    state ? (
      <div
        data-testid="cam-overlay"
        data-name={
          state.kind === 'template' ? state.template.name : state.world.name
        }
        data-auto={String(state.autoTakeShots)}
      />
    ) : null,
}));

const { WorldSuiteHome } = await import('@/shared/blocks/world-suite/world-suite-home');

const MODELS: WorldSuiteModels = { pano: [], scene: [], shot: [] } as unknown as WorldSuiteModels;
const TEMPLATE: TemplatePreset = {
  id: 'k58xzFS3vU6KfE09Yupq',
  name: 'Traditional Japanese Interior with Garden View',
  poster: 'https://media.test/cover.webp',
  posterWidth: 1200,
  posterHeight: 675,
  prompt: 'A traditional Japanese room',
  resourceType: 'world',
  tool: 'create-pano',
  panoUrl: 'https://media.test/pano.png',
  splatUrl: 'https://media.test/splat.spz',
} as TemplatePreset;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  push.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('WorldSuiteHome · Templates 的 Enter', () => {
  it('开同页覆盖层,不跳路由', async () => {
    await act(async () =>
      root.render(
        <WorldSuiteHome models={MODELS} templates={[TEMPLATE]} templatesIntro={null} />
      )
    );
    expect(container.querySelector('[data-testid="cam-overlay"]')).toBeNull();

    const enter = container.querySelector<HTMLButtonElement>(
      '[data-testid="world-template-enter"]'
    );
    expect(enter).not.toBeNull();
    await act(async () => enter!.click());

    const overlay = container.querySelector('[data-testid="cam-overlay"]');
    expect(overlay?.getAttribute('data-name')).toBe(
      'Traditional Japanese Interior with Garden View'
    );
    // Enter 是纯漫游:不带 autoTakeShots(工具入口那条路才带)。
    expect(overlay?.getAttribute('data-auto')).toBe('false');
    expect(push).not.toHaveBeenCalled();
  });

  it('?tool= 工具入口:挂载即弹 Choose a World,并 replace 抹掉参数', async () => {
    await act(async () =>
      root.render(
        <WorldSuiteHome
          models={MODELS}
          templates={[TEMPLATE]}
          templatesIntro={null}
          initialTool="create-3d-world"
        />
      )
    );
    expect(container.querySelector('[data-testid="choose-open"]')).not.toBeNull();
    expect(push).toHaveBeenCalledWith('/suite/world', { scroll: false });
    // 弹的是选择器,不是覆盖层 —— 覆盖层等选中世界才开。
    expect(container.querySelector('[data-testid="cam-overlay"]')).toBeNull();
  });

  it('已下架的 Recreate 与 Create World 不再出现', async () => {
    await act(async () =>
      root.render(
        <WorldSuiteHome models={MODELS} templates={[TEMPLATE]} templatesIntro={null} />
      )
    );
    const recreate = container.querySelector<HTMLButtonElement>(
      '[data-testid="world-template-recreate"]'
    );
    expect(recreate).toBeNull();
    expect(container.querySelector('[data-testid="world-create-entry"]')).toBeNull();
    expect(container.querySelector('[data-testid="create-open"]')).toBeNull();
    expect(container.querySelector('[data-testid="cam-overlay"]')).toBeNull();
  });
});
