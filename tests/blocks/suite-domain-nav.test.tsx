// @vitest-environment happy-dom
/**
 * 左栏顶部域分段导航 `Video | Image | Audio | Character | World`
 *
 * 钉四件事:
 *
 * 1. 五枚、顺序 Video Image Audio Character World、都是 button,nav 带
 *    "Creation modes";
 * 2. 几何:nav h-14 p-2,行 gap-0.5,项 h-8 flex-1 全圆角 12px/600;
 * 3. 选中态:底 rgba(217,237,254,.15) 白字 + 发光层(mix-blend-exclusion、
 * 4. 行为:点别的域 → 该域最近的工具,没有就 hub;点当前域不动;
 *    SuiteShell 传 domain 才渲染它,不传(聊天页)没有。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ACTIVE_GLOW,
  SuiteDomainNav,
} from '@/shared/blocks/image-suite/suite-domain-nav';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

const push = vi.fn();

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push, replace: push, back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/suite/image',
}));

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => {
  act(() => {
    root.render(node);
  });
};

const nav = () => {
  const el = host.querySelector<HTMLElement>('[data-slot="suite-domain-nav"]');
  if (!el) throw new Error('no nav');
  return el;
};

const tab = (domain: string) => {
  const el = nav().querySelector<HTMLElement>(`[data-domain="${domain}"]`);
  if (!el) throw new Error(`no ${domain} tab`);
  return el;
};

const click = (el: HTMLElement) => {
  act(() => {
    el.click();
  });
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  push.mockReset();
  window.sessionStorage.clear();
  // 本仓的 happy-dom 只给 sessionStorage 不给 localStorage(探针实测),而
  // SuiteShell 挂载时读 localStorage 里记住的面板宽度;给一个内存替身。
  const mem = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, String(v)),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
    },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('suite domain nav', () => {
  it('五枚 button,顺序 Video Image Audio Character World,nav 叫 Creation modes', () => {
    render(<SuiteDomainNav active="image" />);
    expect(nav().tagName).toBe('NAV');
    expect(nav().getAttribute('aria-label')).toBe('Creation modes');
    const tabs = [...nav().querySelectorAll<HTMLElement>('button')];
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Video',
      'Image',
      'Audio',
      'Character',
      'World',
    ]);
    expect(tabs.map((t) => t.dataset.domain)).toEqual([
      'video',
      'image',
      'audio',
      'character',
      'world',
    ]);
  });

  it('nav h-14 p-2,行 gap-0.5 全圆角,项 h-8 flex-1 全圆角 12px/600', () => {
    render(<SuiteDomainNav active="image" />);
    for (const cls of [
      'h-14',
      'p-2',
      'w-full',
      'shrink-0',
      'overflow-hidden',
    ]) {
      expect(nav().className, cls).toContain(cls);
    }
    const row = nav().firstElementChild as HTMLElement;
    for (const cls of ['gap-0.5', 'rounded-full', 'flex-1', 'min-w-0']) {
      expect(row.className, cls).toContain(cls);
    }
    for (const cls of [
      'h-8',
      'flex-1',
      'min-w-0',
      'rounded-full',
      'text-[12px]',
      'leading-[16px]',
      'font-semibold',
    ]) {
      expect(tab('audio').className, cls).toContain(cls);
    }
    // 文字 span truncate,长标题(Character)不撑破 135 宽。
    expect(tab('character').querySelector('span.truncate')).not.toBeNull();
  });

  it('选中:浅底白字 + 发光层(排除混合、径向渐变);未选:#696e77 无发光层', () => {
    render(<SuiteDomainNav active="image" />);
    const active = tab('image');
    expect(active.getAttribute('aria-current')).toBe('page');
    expect(active.className).toContain('bg-[rgba(217,237,254,0.15)]');
    expect(active.className).toContain('text-white');
    const glow = active.querySelector<HTMLElement>('[data-slot="glow"]');
    expect(glow).not.toBeNull();
    for (const cls of [
      'absolute',
      'inset-0',
      'rounded-full',
      'bg-cover',
      'mix-blend-exclusion',
      'pointer-events-none',
    ]) {
      expect(glow!.className, cls).toContain(cls);
    }
    // 断言常量而不是 DOM 上的内联 style:happy-dom 的 CSS 解析器会把这串
    // data URL 整个丢掉(读回来是空),浏览器没这个问题。
    const bg = decodeURIComponent(ACTIVE_GLOW);
    expect(bg.startsWith('url("data:image/svg+xml;utf8,')).toBe(true);
    expect(bg).toContain('radialGradient');
    expect(bg).toContain('viewBox="0 0 75.2 32"');
    expect(bg).toContain('rgba(146,153,166,1)');
    expect(bg).toContain('rgba(0,0,0,0)');

    const idle = tab('video');
    expect(idle.getAttribute('aria-current')).toBeNull();
    expect(idle.className).toContain('text-[#696e77]');
    expect(idle.className).toContain('hover:bg-[rgba(221,234,248,0.08)]');
    expect(idle.className).not.toMatch(/(^|\s)bg-\[/);
    expect(idle.querySelector('[data-slot="glow"]')).toBeNull();
  });

  it('点别的域 → hub;该域记过工具 → 工具;点当前域不动', () => {
    render(<SuiteDomainNav active="image" />);
    click(tab('image'));
    expect(push).not.toHaveBeenCalled();

    click(tab('video'));
    expect(push).toHaveBeenLastCalledWith('/suite/video');

    window.sessionStorage.setItem(
      'lqwart:suite:last-tool:video',
      '/suite/text-to-video'
    );
    click(tab('video'));
    expect(push).toHaveBeenLastCalledWith('/suite/text-to-video');

    // character / world 不记工具,永远 hub。
    window.sessionStorage.setItem(
      'lqwart:suite:last-tool:world',
      '/suite/world/create-world'
    );
    click(tab('world'));
    expect(push).toHaveBeenLastCalledWith('/suite/world');
  });

  it('SuiteShell:传 domain 才在左面板顶部渲染它;不传(聊天页)没有', () => {
    render(
      <SuiteShell
        domain="audio"
        left={<div data-testid="left">left</div>}
        right={<div>right</div>}
      />
    );
    const panel = nav().parentElement as HTMLElement;
    expect(panel.className).toContain('rounded-[20px]');
    // 分段导航是面板的第一个子节点,在页面自己的 header 之上。
    expect(panel.firstElementChild).toBe(nav());
    expect(nav().nextElementSibling?.getAttribute('data-testid')).toBe('left');
    expect(tab('audio').getAttribute('aria-current')).toBe('page');

    render(<SuiteShell left={<div>left</div>} right={<div>right</div>} />);
    expect(host.querySelector('[data-slot="suite-domain-nav"]')).toBeNull();
  });
});
