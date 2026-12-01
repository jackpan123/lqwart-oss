// @vitest-environment happy-dom
/**
 * ## 1. 图钉是**真按钮**,不是角标
 *
 * Lip-Sync 与 Motion Sync)。旧版把它当成设计,在 data.ts 里写死 `pinned: true`
 * 画了个不可点的粉圆点 —— 五张卡里恰好那两张长着一枚点不动的钉子。
 *
 * 所以这里钉死三件事:每张卡都有钉选钮、钉没钉只由 usePinnedTools 决定、点它
 * 落到正确的 tool key 上。任何一条回归都会让「假 pin」以另一种形式长回来。
 *
 * ## 2. 卡形是「正方图 + 图下方标题」
 *
 * 底部的 `@me in Y2K outfit` 之类标签。这里只断言结构(图区 aspect-square、标题
 * 在图区之后且不是覆盖层),像素级的边框渐变交给线上肉眼验收。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const togglePin = vi.fn();
let pinnedKeys = new Set<string>();

vi.mock('@/shared/hooks/use-pinned-tools', () => ({
  usePinnedTools: () => ({
    pinnedKeys: [...pinnedKeys],
    loading: false,
    isPinned: (key: string) => pinnedKeys.has(key),
    togglePin,
  }),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));

const { QuickStartCard } = await import(
  '@/shared/blocks/character-suite/quick-start-card'
);
const { CHARACTER_QUICK_STARTS } = await import(
  '@/shared/blocks/character-suite/data'
);

const card = (key: string) => {
  const hit = CHARACTER_QUICK_STARTS.find((entry) => entry.key === key);
  if (!hit) throw new Error(`no quick start ${key}`);
  return hit;
};

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => {
  act(() => {
    root.render(node);
  });
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  togglePin.mockClear();
  pinnedKeys = new Set();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('character quick start card', () => {
  it('每张卡都有一枚可点的钉选钮', () => {
    for (const entry of CHARACTER_QUICK_STARTS) {
      render(<QuickStartCard card={entry} onSelect={() => {}} />);
      const pin = host.querySelector('button[aria-label="Pin to sidebar"]');
      expect(pin, `${entry.key} 缺钉选钮`).not.toBeNull();
      expect(pin?.getAttribute('aria-pressed')).toBe('false');
    }
  });

  it('钉没钉由 usePinnedTools 决定,不是卡的静态属性', () => {
    // Talking Video 就是旧版写死 `pinned: true` 的那张:没钉的时候必须是「未钉」。
    render(<QuickStartCard card={card('talking-video')} onSelect={() => {}} />);
    expect(
      host.querySelector('button[aria-label="Unpin from sidebar"]')
    ).toBeNull();

    pinnedKeys = new Set(['lip-sync']);
    render(<QuickStartCard card={card('talking-video')} onSelect={() => {}} />);
    const pinned = host.querySelector(
      'button[aria-label="Unpin from sidebar"]'
    );
    expect(pinned).not.toBeNull();
    expect(pinned?.getAttribute('aria-pressed')).toBe('true');
  });

  it('点钉选钮翻转的是卡真正带你去的那个工具,且不触发卡本身的动作', () => {
    const onSelect = vi.fn();
    render(<QuickStartCard card={card('talking-video')} onSelect={onSelect} />);
    const pin = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Pin to sidebar"]'
    );
    act(() => pin?.click());
    expect(togglePin).toHaveBeenCalledWith('lip-sync');
    // 钉选钮是卡内的第二个按钮,不能嵌在卡面按钮里 —— 嵌了这里就会连带触发。
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('卡形 = 正方图区 + 图下方的标题行(不是压在图上的标题条)', () => {
    render(
      <QuickStartCard card={card('character-image')} onSelect={() => {}} />
    );
    const action = host.querySelector<HTMLElement>(
      '[data-testid="character-quickstart-character-image"]'
    );
    expect(action).not.toBeNull();
    const [media, caption] = Array.from(action!.children) as HTMLElement[];
    expect(media.className).toContain('aspect-square');
    expect(caption.textContent).toBe('Character Image');
    expect(caption.className).not.toContain('absolute');
  });
});
