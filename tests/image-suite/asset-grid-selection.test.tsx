// @vitest-environment jsdom
/**
 * AssetGrid 的两种多选交互 —— shift 连选与框选的**接线**。
 *
 * 几何已经在 `asset-marquee.test.ts` 里以纯函数钉死,这里不重复它;这份测的是
 * 「点/拖真的会转成那几个回调」,而这正是最容易悄悄坏掉的一层:
 *
 *   ① shift 点第二张卡 ⇒ 走 `onSelectRange(anchor, target, 网格序)`,**不是**
 *      再 toggle 一次。锚点是上一次不带 shift 的那张,连续 shift 点击都从
 *      同一个锚点重新拉一段(浏览器/文件管理器的语义)。
 *   ② 拖过若干张卡 ⇒ `onToggleSelectMany(ids, true)`;拖完那一下的 click
 *      必须被吞掉 —— 卡片上铺着一个透明的「打开详情」钮,不吞的话每次框选
 *      结束都会顺手弹开一个详情弹层。
 *   ③ 没越过阈值的按下-抬起是**普通点击**,详情照常打开(否则卡片点不开)。
 *
 * jsdom 不做布局,`getBoundingClientRect` 恒为 0 —— 所以容器与卡片的 rect
 * 都要显式桩掉,否则命中判定拿到的全是零矩形。
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';

import { AssetGrid } from '@/shared/blocks/image-suite/asset-grid';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

/*
 * 卡片经 `AssetUseMenu` 拖进 next-intl 的导航,而它在 vitest 的 ESM 解析下
 * 取不到 `next/navigation`(仓库里另外四个组件测试同款处理)。本测不碰跳转,
 * 桩掉即可。
 */
vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/suite/create-image',
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 六张同尺寸方图、同一个月 —— 与 asset-marquee.test.ts 同一份 fixture 形状。 */
const ITEMS: AssetLibraryItem[] = Array.from({ length: 6 }, (_, index) => ({
  id: `a${index}`,
  groupKey: '2026-08',
  kind: 'image',
  url: `https://media.test/${index}.png`,
  thumbUrl: null,
  contentType: 'image/png',
  width: 100,
  height: 100,
  durationMs: null,
  prompt: `prompt ${index}`,
  title: null,
  modelSlug: null,
  toolSlug: null,
  resolutionLabel: null,
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'kernel',
  createdAt: Date.UTC(2026, 7, 10) - index * 1000,
}));

const GRID_WIDTH = 620;

/**
 * 让 jsdom 里的布局「有尺寸」:
 * - 容器宽度走 `clientWidth`(useContainerWidth 读它)
 * - 容器 rect 固定在原点(框选的坐标换算基准)
 */
function stubLayout() {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return this.getAttribute('role') === 'grid' ? GRID_WIDTH : 0;
    },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: GRID_WIDTH,
        bottom: 2000,
        width: GRID_WIDTH,
        height: 2000,
        toJSON: () => ({}),
      } as DOMRect;
    }
  );
}

class ResizeObserverStub {
  observe() {}
  disconnect() {}
}

function renderGrid(overrides: Partial<Parameters<typeof AssetGrid>[0]> = {}) {
  const onToggleSelect = vi.fn();
  const onToggleSelectMany = vi.fn();
  const onSelectRange = vi.fn();
  const onOpenDetail = vi.fn();

  render(
    <AssetGrid
      items={ITEMS}
      selected={new Set<string>()}
      scrollRef={createRef<HTMLDivElement>()}
      onToggleSelect={onToggleSelect}
      onToggleSelectMany={onToggleSelectMany}
      onSelectRange={onSelectRange}
      onToggleFavorite={vi.fn()}
      onOpenDetail={onOpenDetail}
      {...overrides}
    />
  );

  return { onToggleSelect, onToggleSelectMany, onSelectRange, onOpenDetail };
}

const checkboxFor = (index: number) =>
  screen.getByLabelText(`Select prompt ${index}`);

const grid = () => screen.getByRole('grid', { name: 'Assets' });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AssetGrid — shift 连选', () => {
  it('先普通勾一张,再 shift 勾另一张 ⇒ 走区间加选而不是逐个 toggle', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onToggleSelect, onSelectRange } = renderGrid();

    // 第一次不带 shift:落锚点 + 普通勾选。
    fireEvent.click(checkboxFor(0));
    expect(onToggleSelect).toHaveBeenCalledWith('a0');
    expect(onSelectRange).not.toHaveBeenCalled();

    // 第二次带 shift:区间加选,**不再**多 toggle 一次。
    fireEvent.click(checkboxFor(3), { shiftKey: true });
    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    expect(onSelectRange).toHaveBeenCalledWith(
      'a0',
      'a3',
      ITEMS.map((item) => item.id)
    );
  });

  it('连续 shift 点击都从同一个锚点重新拉(不是逐段接龙)', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onSelectRange } = renderGrid();

    fireEvent.click(checkboxFor(1));
    fireEvent.click(checkboxFor(4), { shiftKey: true });
    fireEvent.click(checkboxFor(2), { shiftKey: true });

    expect(onSelectRange).toHaveBeenNthCalledWith(1, 'a1', 'a4', expect.any(Array));
    // 锚点仍是 a1 —— 若挪成 a4,这里会变成 ('a4','a2')。
    expect(onSelectRange).toHaveBeenNthCalledWith(2, 'a1', 'a2', expect.any(Array));
  });

  it('第一下就按 shift(还没有锚点)退化成普通勾选', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onToggleSelect, onSelectRange } = renderGrid();

    fireEvent.click(checkboxFor(2), { shiftKey: true });
    expect(onToggleSelect).toHaveBeenCalledWith('a2');
    expect(onSelectRange).not.toHaveBeenCalled();
  });
});

describe('AssetGrid — 框选', () => {
  it('拖出一个覆盖全网格的框 ⇒ 把框到的 id 一次性选上', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onToggleSelectMany } = renderGrid();

    const surface = grid();
    fireEvent.pointerDown(surface, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: GRID_WIDTH, clientY: 1500 });
    fireEvent.pointerUp(window);

    expect(onToggleSelectMany).toHaveBeenCalled();
    const picked = onToggleSelectMany.mock.calls.flatMap(([ids]) => ids);
    expect(picked.sort()).toEqual(ITEMS.map((item) => item.id).sort());
    // 绝对目标态恒为 true(加选),不是翻转。
    for (const [, value] of onToggleSelectMany.mock.calls) {
      expect(value).toBe(true);
    }
  });

  it('拖完那一下的 click 被吞掉 —— 不会顺手弹开详情', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onOpenDetail } = renderGrid();

    const surface = grid();
    fireEvent.pointerDown(surface, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: 400, clientY: 300 });
    fireEvent.pointerUp(window);

    // 拖拽结束后浏览器会补发一次 click,它落在铺满卡片的「打开详情」钮上。
    fireEvent.click(screen.getAllByTestId('asset-card-open')[0]);
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it('没越过阈值的按下-抬起仍是普通点击,详情照常打开', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onOpenDetail, onToggleSelectMany } = renderGrid();

    const surface = grid();
    fireEvent.pointerDown(surface, { button: 0, clientX: 100, clientY: 100 });
    // 2px 抖动 —— 阈值是 6px。
    fireEvent.pointerMove(window, { clientX: 102, clientY: 101 });
    fireEvent.pointerUp(window);

    expect(onToggleSelectMany).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByTestId('asset-card-open')[0]);
    expect(onOpenDetail).toHaveBeenCalledWith('a0');
  });

  it('在卡内控件上按下不起框(那里按下是要点它们)', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onToggleSelectMany } = renderGrid();

    fireEvent.pointerDown(checkboxFor(0), {
      button: 0,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerMove(window, { clientX: GRID_WIDTH, clientY: 1500 });
    fireEvent.pointerUp(window);

    expect(onToggleSelectMany).not.toHaveBeenCalled();
  });

  it('右键不起框(要留给上下文菜单)', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    stubLayout();
    const { onToggleSelectMany } = renderGrid();

    const surface = grid();
    fireEvent.pointerDown(surface, { button: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: GRID_WIDTH, clientY: 1500 });
    fireEvent.pointerUp(window);

    expect(onToggleSelectMany).not.toHaveBeenCalled();
  });
});
