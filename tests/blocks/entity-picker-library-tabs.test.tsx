// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CHARACTER_LIBRARY_PREFIX,
  CHARACTER_LIBRARY_TEMPLATES,
} from '@/shared/blocks/image-suite/character-library-templates';
import { EntityPickerDialog } from '@/shared/blocks/image-suite/entity-picker-dialog';
import { ReferencePickerPanel } from '@/shared/blocks/image-suite/reference-picker-panel';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';

vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));
// 建实体弹框与 Image 页签各有自己的测试;这里只管来源页签。
vi.mock('@/shared/blocks/image-suite/entity-create-dialog', () => ({
  EntityCreateDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-image-history" /> : null,
}));

const TEMPLATE_NAMES = [
  'Blake',
  'Bram',
  'Ethan',
  'Freya',
  'Jingles',
  'Kane',
  'Kira',
  'Leo',
  'Lola',
  'Maeve',
  'Marcus',
  'Marlowe',
  'Misty',
  'Noah',
  'Nutmeg',
  'Onyx',
  'Prism',
  'Riven',
  'Rusty',
  'Sandy',
  'Tasha',
  'Vera',
  'Viola',
];

const CATEGORY_LABELS = [
  'All',
  'Characters',
  'World shots',
  'Objects',
  'Backgrounds',
  'Styles',
];

const BLAKE_URL = `https://media.example.com/${CHARACTER_LIBRARY_PREFIX}/uVQ08OVtwCI0x9mTDlyL.webp`;

const MINE: CreativeEntity = {
  id: 'e1',
  kind: 'character',
  name: 'Mine',
  description: null,
  thumbUrl: 'https://media.example.com/e/e1.png',
  refs: [
    'https://media.example.com/e/e1.png',
    'https://media.example.com/e/e2.png',
  ],
  backgroundStory: null,
  voiceId: null,
  voiceName: null,
  characterSource: null,
  world: null,
  createdAt: 1,
};

let host: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ success: true, data: { entities: [MINE] } }),
        { headers: { 'content-type': 'application/json' } }
      )
  );
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(node: React.ReactNode): Promise<void> {
  await act(async () => {
    root.render(node);
  });
  // 实体列表是开面板时拉的:等 fetch → json → setState 落定。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function byTestId(id: string): HTMLElement | null {
  return host.querySelector(`[data-testid="${id}"]`);
}

function allByTestId(id: string): HTMLElement[] {
  return [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
}

function libraryTabLabels(): string[] {
  return allByTestId('entity-picker-library-row').flatMap((row) =>
    [...row.querySelectorAll('[aria-label="Library"] button')].map(
      (button) => button.textContent ?? ''
    )
  );
}

function categoryLabels(): string[] {
  return CATEGORY_LABELS.filter((_, index) =>
    Boolean(
      byTestId(
        `entity-picker-tab-${['all', 'character', 'world', 'object', 'background', 'style'][index]}`
      )
    )
  );
}

async function click(element: HTMLElement | null): Promise<void> {
  if (!element) throw new Error('element to click is missing');
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('EntityPickerDialog 来源页签', () => {
  it('缺省(Director 右栏 / Ori My Assets 的用法)不摆来源行,六芯片 + Create 卡照旧', async () => {
    await render(
      <EntityPickerDialog
        embedded
        open
        onClose={vi.fn()}
        onPick={vi.fn()}
        remainingSlots={4}
      />
    );

    expect(byTestId('entity-picker-library-row')).toBeNull();
    expect(host.textContent).not.toContain('My Library');
    expect(host.textContent).not.toContain('lqwart Library');
    expect(categoryLabels()).toEqual(CATEGORY_LABELS);
    expect(byTestId('entity-picker-create')).not.toBeNull();
    expect(allByTestId('entity-picker-item')).toHaveLength(1);
  });

  it('general:My Library(默认选中)‖ lqwart Library,My Library 下竖线后接六芯片', async () => {
    await render(
      <EntityPickerDialog
        embedded
        open
        onClose={vi.fn()}
        onPick={vi.fn()}
        remainingSlots={4}
        libraryTabs="general"
      />
    );

    expect(libraryTabLabels()).toEqual(['My Library', 'lqwart Library']);

    expect(
      byTestId('entity-picker-library-my-library')?.getAttribute(
        'aria-selected'
      )
    ).toBe('true');
    expect(byTestId('entity-picker-library-divider')).not.toBeNull();
    expect(categoryLabels()).toEqual(CATEGORY_LABELS);
    expect(byTestId('entity-picker-create')).not.toBeNull();
    expect(allByTestId('entity-picker-item')).toHaveLength(1);
    expect(allByTestId('entity-picker-template')).toHaveLength(0);
  });
});

describe('ReferencePickerPanel 按面摆来源页签', () => {
  const base = {
    open: true,
    tab: 'entities' as const,
    onTabChange: vi.fn(),
    onClose: vi.fn(),
    onPickImage: vi.fn(),
    remainingSlots: 4,
  };

  it('Seedance 2.x 面(mediaTabs):只有 My Library,没有 lqwart Library', async () => {
    await render(
      <ReferencePickerPanel
        {...base}
        onPickEntity={vi.fn()}
        mediaTabs
        onPickVideo={vi.fn()}
        onPickAudio={vi.fn()}
      />
    );

    expect(libraryTabLabels()).toEqual(['My Library']);
    expect(host.textContent).not.toContain('lqwart Library');
    expect(byTestId('entity-picker-library-house-library')).toBeNull();
    expect(categoryLabels()).toEqual(CATEGORY_LABELS);
    expect(byTestId('entity-picker-create')).not.toBeNull();
    // 四个大页签照旧(Video / Audio 只在这类面上摆)。
    expect(byTestId('reference-picker-tab-videos')).not.toBeNull();
    expect(byTestId('reference-picker-tab-audios')).not.toBeNull();
  });
});
