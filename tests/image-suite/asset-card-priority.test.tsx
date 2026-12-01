// @vitest-environment happy-dom
/**
 * 首屏卡的抓取优先级(LQW-208)。
 *
 * 工具页 / 资产库的 LCP 元素是网格里的缩略图。钉死三件事,每件都会**静默**
 * 退化(不报错,只是 LCP 又慢回去,或把整屏带宽让给看不见的卡):
 * 2. priority 卡(图片与视频封面两条分支)是 eager + high;
 * 3. 网格只给首屏行传 priority,overscan 预渲染的行仍是懒加载。
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AssetCard } from '@/shared/blocks/image-suite/asset-card';
import { AssetGrid, isAboveFold } from '@/shared/blocks/image-suite/asset-grid';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

class StubResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

const IMAGE_ITEM: AssetLibraryItem = {
  id: 'asset-1',
  createdAt: 1_754_000_000_000,
  groupKey: '2026-08',
  kind: 'image',
  contentType: 'image/png',
  url: 'https://media.example.com/gen/job-1/a1/o0.png',
  thumbUrl:
    'https://media.example.com/cdn-cgi/image/width=640,format=auto,onerror=redirect/gen/job-1/a1/o0.png',
  width: 1024,
  height: 1024,
  durationMs: null,
  resolutionLabel: '1K',
  prompt: 'A lighthouse at dawn',
  title: null,
  modelSlug: null,
  toolSlug: null,
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'kernel',
};

const VIDEO_ITEM: AssetLibraryItem = {
  ...IMAGE_ITEM,
  id: 'video-1',
  kind: 'video',
  contentType: 'video/mp4',
  url: 'https://media.example.com/gen/job-2/a1/o0.mp4',
  thumbUrl: null,
  durationMs: 4_000,
  resolutionLabel: null,
};

const NOOP = () => undefined;

let container: HTMLDivElement;
let root: Root;

function renderCard(item: AssetLibraryItem, priority?: boolean): HTMLImageElement {
  act(() =>
    root.render(
      <AssetCard
        item={item}
        width={200}
        height={200}
        selected={false}
        useMenuOpen={false}
        cardMenuOpen={false}
        onToggleSelect={NOOP}
        onToggleFavorite={NOOP}
        onUseMenuOpenChange={NOOP}
        onCardMenuOpenChange={NOOP}
        {...(priority === undefined ? {} : { priority })}
      />
    )
  );
  const img = container.querySelector('img');
  if (!img) throw new Error('card rendered no <img>');
  return img;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AssetCard priority', () => {
  it('缺省:图片卡懒加载、无 fetchpriority(与引入前同形)', () => {
    const img = renderCard(IMAGE_ITEM);
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('fetchpriority')).toBeNull();
    // 缩略图位仍是变换 URL,不因本票改走原图。
    expect(img.getAttribute('src')).toBe(IMAGE_ITEM.thumbUrl);
  });

  it('priority:图片卡 eager + high', () => {
    const img = renderCard(IMAGE_ITEM, true);
    expect(img.getAttribute('loading')).toBe('eager');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('src')).toBe(IMAGE_ITEM.thumbUrl);
  });

  it('视频封面:缺省懒加载,priority 时 eager + high', () => {
    const lazy = renderCard(VIDEO_ITEM);
    expect(lazy.getAttribute('loading')).toBe('lazy');
    expect(lazy.getAttribute('fetchpriority')).toBeNull();

    const eager = renderCard(VIDEO_ITEM, true);
    expect(eager.getAttribute('loading')).toBe('eager');
    expect(eager.getAttribute('fetchpriority')).toBe('high');
  });
});

describe('isAboveFold', () => {
  it('行顶在首屏高度之内才算首屏;未量到一律判否', () => {
    expect(isAboveFold(0, 800)).toBe(true);
    expect(isAboveFold(799, 800)).toBe(true);
    expect(isAboveFold(800, 800)).toBe(false);
    expect(isAboveFold(1100, 800)).toBe(false);
    expect(isAboveFold(0, 0)).toBe(false);
  });
});

describe('AssetGrid 首屏判定', () => {
  it('首屏行 eager + high,overscan 行仍懒加载', () => {
    // 容器 800 宽、滚动视口 800 高;happy-dom 的 rect 全是 0 → 网格顶边偏移 0,
    // 首屏高度 = 800。60 张方图 4 列 ≈ 200px 一行,首屏 4 行,overscan 再 2 行。
    vi.spyOn(window.HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
      800
    );
    vi.spyOn(
      window.HTMLElement.prototype,
      'clientHeight',
      'get'
    ).mockReturnValue(800);

    const scroller = document.createElement('div');
    container.append(scroller);
    const scrollRef = createRef<HTMLDivElement>();
    (scrollRef as { current: HTMLDivElement | null }).current = scroller;

    const items = Array.from({ length: 60 }, (_, i) => ({
      ...IMAGE_ITEM,
      id: `asset-${i}`,
    }));

    act(() =>
      root.render(
        <AssetGrid
          items={items}
          selected={new Set()}
          scrollRef={scrollRef}
          onToggleSelect={NOOP}
          onToggleSelectMany={NOOP}
          onToggleFavorite={NOOP}
          onOpenDetail={NOOP}
        />
      )
    );

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('[role="row"]')
    );
    expect(rows.length).toBeGreaterThan(0);

    let eagerRows = 0;
    let lazyRows = 0;
    for (const row of rows) {
      const top = Number.parseFloat(row.style.top);
      const imgs = Array.from(row.querySelectorAll('img'));
      expect(imgs.length).toBeGreaterThan(0);
      for (const img of imgs) {
        if (top < 800) {
          expect(img.getAttribute('loading')).toBe('eager');
          expect(img.getAttribute('fetchpriority')).toBe('high');
        } else {
          expect(img.getAttribute('loading')).toBe('lazy');
          expect(img.getAttribute('fetchpriority')).toBeNull();
        }
      }
      if (top < 800) eagerRows += 1;
      else lazyRows += 1;
    }
    // 两种行都真的出现过,否则上面的循环什么都没证明。
    expect(eagerRows).toBeGreaterThan(0);
    expect(lazyRows).toBeGreaterThan(0);
  });

  it('量不到滚动容器时整层退回懒加载', () => {
    vi.spyOn(window.HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
      800
    );
    act(() =>
      root.render(
        <AssetGrid
          items={[IMAGE_ITEM]}
          selected={new Set()}
          scrollRef={createRef<HTMLDivElement>()}
          onToggleSelect={NOOP}
          onToggleSelectMany={NOOP}
          onToggleFavorite={NOOP}
          onOpenDetail={NOOP}
        />
      )
    );
    const imgs = Array.from(container.querySelectorAll('img'));
    expect(imgs.length).toBe(1);
    expect(imgs[0].getAttribute('loading')).toBe('lazy');
    expect(imgs[0].getAttribute('fetchpriority')).toBeNull();
  });
});
