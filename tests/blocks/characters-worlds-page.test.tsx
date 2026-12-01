// @vitest-environment happy-dom
/**
 * - All 视图:胶囊行 + 五个分区(h2 + Show more ↗),每区 Create 卡打头,
 *   实体卡名字在卡下,世界卡脚注写「N shot(s)」并带最近一张 shot 头像;
 * - Show more ↗ / 点胶囊 = 切到该档:无分区标题的网格;
 * - Worlds 档:World / World Draft 双 tab + Show all World Shots 开关 →
 *   World shots (N) 区;
 * - Create 的去向:Character → /suite/character?create=1;World →
 *   /suite/create-world;Objects 等 → 本页建实体弹窗;
 * - Use ⌄:四项「Open in」,选中即带参跳目标面。
 *
 * 重型弹层(资产详情 / 编辑 / 建实体 / 确认框 / 浮层)全部桩掉 —— 它们各有
 * 自己的测试,这里只管页面把它们开在了正确的时机。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  CreativeEntity,
  WorldShot,
} from '@/shared/contracts/creative-entities';

const push = vi.fn();
const setIsShowSignModal = vi.fn();
let currentUser: { id: string } | null = { id: 'u1' };

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push, replace: push, back: vi.fn(), prefetch: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: currentUser, setIsShowSignModal }),
}));
vi.mock('@/shared/blocks/image-suite/asset-detail-dialog', () => ({
  AssetDetailDialog: ({ assetId }: { assetId: string | null }) =>
    assetId ? <div data-testid="stub-asset-detail">{assetId}</div> : null,
}));
vi.mock('@/shared/blocks/image-suite/entity-edit-dialog', () => ({
  EntityEditDialog: ({ entity }: { entity: CreativeEntity | null }) =>
    entity ? <div data-testid="stub-entity-edit">{entity.name}</div> : null,
}));
vi.mock('@/shared/blocks/image-suite/entity-create-dialog', () => ({
  EntityCreateDialog: ({ open, kind }: { open: boolean; kind: string }) =>
    open ? <div data-testid="stub-entity-create">{kind}</div> : null,
}));
vi.mock('@/shared/blocks/image-suite/asset-confirm-dialog', () => ({
  AssetConfirmDialog: ({
    open,
    onConfirm,
  }: {
    open: boolean;
    onConfirm: () => void;
  }) =>
    open ? (
      <button type="button" data-testid="stub-confirm" onClick={onConfirm}>
        confirm
      </button>
    ) : null,
}));
vi.mock('@/shared/blocks/image-suite/asset-anchored-popover', () => ({
  AssetAnchoredPopover: ({
    children,
    testId,
  }: {
    children: React.ReactNode;
    testId: string;
  }) => <div data-testid={testId}>{children}</div>,
}));
vi.mock('@/shared/blocks/image-suite/asset-download', () => ({
  downloadAsset: vi.fn(async () => ({ ok: true })),
}));
const stash = vi.fn();
vi.mock('@/shared/blocks/image-suite/handoff', () => ({
  stashHandoff: (payload: unknown) => stash(payload),
}));

vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const { CharactersWorlds } = await import(
  '@/shared/blocks/characters-worlds/characters-worlds'
);

function entity(
  id: string,
  kind: CreativeEntity['kind'],
  name: string,
  extra: Partial<CreativeEntity> = {}
): CreativeEntity {
  return {
    id,
    kind,
    name,
    description: null,
    thumbUrl: `https://media.test/e/${id}.png`,
    refs: [`https://media.test/e/${id}.png`],
    backgroundStory: null,
    voiceId: null,
    voiceName: null,
    characterSource: null,
    world: null,
    createdAt: 1,
    ...extra,
  };
}

const READY_WORLD = entity('w1', 'world', 'Misty Lake', {
  description: 'A quiet lakeside pine forest',
  world: {
    status: 'ready',
    panoR2Key: 'gen/p/o0.jpg',
    sceneR2Key: 'gen/s/o0.zip',
    sceneContentType: 'application/zip',
    panoJobId: 'j1',
    sceneJobId: 'j2',
  },
});
const DRAFT_WORLD = entity('w2', 'world', 'Sketch', {
  world: {
    status: 'draft',
    panoR2Key: null,
    sceneR2Key: null,
    sceneContentType: null,
    panoJobId: null,
    sceneJobId: null,
  },
});
const ENTITIES: CreativeEntity[] = [
  entity('c1', 'character', 'Lucy'),
  entity('c2', 'character', 'John'),
  READY_WORLD,
  DRAFT_WORLD,
  entity('o1', 'object', 'Lantern'),
];
const SHOTS: WorldShot[] = [
  {
    worldId: 'w1',
    asset: {
      id: 'shot1',
      createdAt: 2,
      groupKey: '2026-08',
      kind: 'image',
      contentType: 'image/png',
      url: 'https://media.test/gen/shot1.png',
      thumbUrl: 'https://media.test/gen/shot1-thumb.png',
      width: 1024,
      height: 576,
      durationMs: null,
      resolutionLabel: '1K',
      prompt: null,
      title: null,
      modelSlug: null,
      toolSlug: 'take-photo',
      favorite: false,
      labelIds: [],
      folderId: null,
      jobId: 'job1',
      source: 'kernel',
    },
  },
];

const fetchMock = vi.fn(
  async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    if (url.endsWith('/api/creative-entities/world-shots')) {
      return json({ success: true, data: { shots: SHOTS } });
    }
    if (url.endsWith('/api/creative-entities')) {
      return json({ success: true, data: { entities: ENTITIES } });
    }
    if (url.includes('/api/assets/batch')) {
      return json({
        success: true,
        data: { applied: JSON.parse(String(init?.body)).assetIds, skipped: [] },
      });
    }
    if (init?.method === 'DELETE')
      return json({ success: true, data: { ok: true } });
    throw new Error(`unexpected fetch ${url}`);
  }
);

let container: HTMLDivElement;
let root: Root;

async function mount() {
  await act(async () => root.render(<CharactersWorlds />));
  // 两条请求(fetch → json → Promise.all)落地后的那一帧:用宏任务把整条
  // microtask 链冲干净,比数 Promise.resolve() 的个数可靠。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const $ = <T extends Element = HTMLElement>(selector: string) =>
  container.querySelector<T>(selector);
const $$ = (selector: string) => [
  ...container.querySelectorAll<HTMLElement>(selector),
];
const click = async (el: Element | null) => {
  if (!el) throw new Error('element not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  currentUser = { id: 'u1' };
  push.mockClear();
  stash.mockClear();
  setIsShowSignModal.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('CharactersWorlds —— All 视图', () => {
  it('胶囊行六项、五个分区各带 h2 + Show more ↗、Create 卡打头、名字在卡下、世界卡脚注计数', async () => {
    await mount();

    const pills = $$('[role="tab"]').map((el) => el.textContent?.trim());
    expect(pills).toEqual([
      'All',
      'Characters',
      'Worlds',
      'Objects',
      'Backgrounds',
      'Styles',
    ]);
    expect(
      $('[data-testid="cw-filter-all"]')?.getAttribute('aria-selected')
    ).toBe('true');

    expect(
      $$('[data-testid^="cw-section-"]').map(
        (el) => el.querySelector('h2')?.textContent
      )
    ).toEqual(['Characters', 'Worlds', 'Objects', 'Backgrounds', 'Styles']);
    expect(
      $$('[data-testid^="cw-show-more-"]').map((el) => el.textContent)
    ).toEqual(Array(5).fill('Show more ↗'));
    expect(
      $$('[data-testid^="cw-create-"]').map((el) => el.textContent)
    ).toEqual([
      'Create Character',
      'Create World',
      'Create Objects',
      'Create Backgrounds',
      'Create Styles',
    ]);
    // Create 卡的 3D 小图指向我们 R2 上的转存件。
    expect(
      $('[data-testid="cw-create-characters"] img')?.getAttribute('src')
    ).toBe(
      'https://media.test/suite/presets/characters-and-worlds/v1/create-character.webp'
    );

    // 角色分区:两张卡,名字在卡外那行 <p>,卡上没有「N references」。
    const characters = $('[data-testid="cw-section-characters"]')!;
    const cards = [
      ...characters.querySelectorAll('[data-testid="cw-entity-card"]'),
    ];
    expect(cards.map((card) => card.querySelector('p')?.textContent)).toEqual([
      'Lucy',
      'John',
    ]);
    expect(characters.textContent).not.toContain('reference');
    // 只有角色有 Use ⌄;物件没有。
    expect(
      cards[0].querySelector('[data-testid="cw-entity-use"]')
    ).not.toBeNull();
    expect(
      $('[data-testid="cw-section-objects"] [data-testid="cw-entity-use"]')
    ).toBeNull();

    // 世界分区:两张世界卡(草稿也在 All 视图里),脚注计数来自 world-shots。
    const worldCards = $$('[data-testid="cw-world-card"]');
    expect(worldCards).toHaveLength(2);
    expect(
      worldCards[0].querySelector('[data-testid="cw-world-shots"]')?.textContent
    ).toBe('1 shot');
    expect(
      worldCards[0]
        .querySelector('[data-testid="cw-world-shot-avatar"] img')
        ?.getAttribute('src')
    ).toBe('https://media.test/gen/shot1-thumb.png');
    expect(
      worldCards[1].querySelector('[data-testid="cw-world-shots"]')?.textContent
    ).toBe('0 shots');
    expect(
      worldCards[1].querySelector('[data-testid="cw-world-shot-avatar"]')
    ).toBeNull();
    expect(worldCards[0].getAttribute('data-world-status')).toBe('ready');
    expect(worldCards[0].textContent).toContain('3D World');
    expect(worldCards[1].textContent).toContain('World Draft');
  });

  it('Show more ↗ = 切到该档:无分区标题的网格,胶囊跟着激活', async () => {
    await mount();
    await click($('[data-testid="cw-show-more-characters"]'));
    expect($('[data-testid="cw-grid-characters"]')).not.toBeNull();
    expect($$('[data-testid^="cw-section-"]')).toHaveLength(0);
    expect($('h2')).toBeNull();
    expect(
      $('[data-testid="cw-filter-characters"]')?.getAttribute('aria-selected')
    ).toBe('true');
    // 网格里只有角色,Create 卡仍打头。
    const grid = $('[data-testid="cw-grid-characters"]')!;
    expect(
      grid.querySelector('[data-testid="cw-create-characters"]')
    ).not.toBeNull();
    expect(
      [...grid.querySelectorAll('[data-testid="cw-entity-card"]')].map((c) =>
        c.getAttribute('data-entity-kind')
      )
    ).toEqual(['character', 'character']);
    // 回 All。
    await click($('[data-testid="cw-filter-all"]'));
    expect($$('[data-testid^="cw-section-"]')).toHaveLength(5);
  });

  it('Create 的去向:Character 深链角色域、World 深链建世界、Objects 开本页弹窗', async () => {
    await mount();
    await click($('[data-testid="cw-create-characters"]'));
    expect(push).toHaveBeenLastCalledWith('/suite/character?create=1');
    await click($('[data-testid="cw-create-worlds"]'));
    expect(push).toHaveBeenLastCalledWith('/suite/create-world');
    await click($('[data-testid="cw-create-objects"]'));
    expect($('[data-testid="stub-entity-create"]')?.textContent).toBe('object');
  });

  it('未登录:Create 卡弹登录,不跳转、不开弹窗', async () => {
    currentUser = null;
    await mount();
    await click($('[data-testid="cw-create-characters"]'));
    expect(setIsShowSignModal).toHaveBeenCalledWith(true);
    expect(push).not.toHaveBeenCalled();
    expect($('[data-testid="stub-entity-create"]')).toBeNull();
    // 访客只看得到五张 Create 卡。
    expect($$('[data-testid="cw-entity-card"]')).toHaveLength(0);
  });

  it('Use ⌄:Open in 四项,选中即 stash handoff 并跳目标面', async () => {
    await mount();
    await click(
      $('[data-testid="cw-section-characters"] [data-testid="cw-entity-use"]')
    );
    const menu = $('[data-testid="cw-entity-use-menu"]')!;
    expect(menu.textContent).toContain('Open in');
    const items = [...menu.querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent
    );
    expect(items).toEqual([
      'Character Image',
      'Character Video',
      'Talking Video',
      'Motion Sync',
    ]);
    await click(menu.querySelector('[role="menuitem"]'));
    expect(stash).toHaveBeenCalledWith(
      expect.objectContaining({
        tool: 'create-image',
        characterId: 'c1',
        characterName: 'Lucy',
      })
    );
    expect(push).toHaveBeenLastCalledWith('/suite/create-image');
  });

  it('⚙ 开编辑、🗑 经确认后乐观移除并请求 DELETE', async () => {
    await mount();
    await click(
      $('[data-testid="cw-section-characters"] [data-testid="cw-entity-edit"]')
    );
    expect($('[data-testid="stub-entity-edit"]')?.textContent).toBe('Lucy');
    await click(
      $(
        '[data-testid="cw-section-characters"] [data-testid="cw-entity-delete"]'
      )
    );
    await click($('[data-testid="stub-confirm"]'));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/creative-entities/c1',
      expect.objectContaining({ method: 'DELETE' })
    );
  });
});

describe('CharactersWorlds —— Worlds 档', () => {
  it('World / World Draft 双 tab 各见其类;开关开出 World shots (N) 区;Enter 按状态分流', async () => {
    await mount();
    await click($('[data-testid="cw-filter-worlds"]'));
    const view = $('[data-testid="cw-worlds-view"]')!;
    expect(
      view.querySelector('[data-testid="cw-create-worlds"]')
    ).not.toBeNull();
    expect(
      [...view.querySelectorAll('[data-testid="cw-world-card"]')].map(
        (c) => c.textContent
      )
    ).toEqual([expect.stringContaining('Misty Lake')]);

    await click($('[data-testid="cw-world-tab-draft"]'));
    expect(
      [...view.querySelectorAll('[data-testid="cw-world-card"]')].map(
        (c) => c.textContent
      )
    ).toEqual([expect.stringContaining('Sketch')]);

    expect($('[data-testid="cw-world-shots-section"]')).toBeNull();
    await click($('[data-testid="cw-show-shots"]'));
    const section = $('[data-testid="cw-world-shots-section"]')!;
    expect(section.querySelector('h2')?.textContent).toBe('World shots (1)');
    expect(
      section.querySelectorAll('[data-testid="cw-shot-tile"]')
    ).toHaveLength(1);

    // 点 shot 开资产详情(桩)。
    await click(section.querySelector('[data-testid="cw-shot-tile"] button'));
    expect($('[data-testid="stub-asset-detail"]')?.textContent).toBe('shot1');

    // 草稿(无全景)的 Continue → 回 Create 流程续建;建好的 → 3D World Cam。
    await click(
      view.querySelector('[data-testid="cw-world-card"] [role="button"]')
    );
    expect(push).toHaveBeenLastCalledWith('/suite/world?resume=w2');
    await click($('[data-testid="cw-world-tab-ready"]'));
    await click(
      view.querySelector('[data-testid="cw-world-card"] [role="button"]')
    );
    expect(push).toHaveBeenLastCalledWith('/suite/3d-world-cam?world=w1');
  });

  it('shot 头像开「{world} Shots (N)」画廊;删一张 shot 经确认后走资产库 hide', async () => {
    await mount();
    await click($('[data-testid="cw-world-shot-avatar"]'));
    const dialog = document.querySelector(
      '[data-testid="cw-world-shots-dialog"]'
    )!;
    expect(dialog.textContent).toContain('Misty Lake Shots (1)');
    expect(
      dialog.querySelectorAll('[data-testid="cw-shot-tile"]')
    ).toHaveLength(1);

    await click(dialog.querySelector('[aria-label="Delete shot"]'));
    await click(document.querySelector('[data-testid="stub-confirm"]'));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/assets/batch',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          action: 'hide',
          assetIds: ['shot1'],
          value: true,
        }),
      })
    );
    // 乐观移除:脚注归零。
    expect($('[data-testid="cw-world-shots"]')?.textContent).toBe('0 shots');
  });
});
