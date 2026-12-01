// @vitest-environment happy-dom
/**
 * 钉五件事:
 *
 *    加回来这里当场红;
 * 2. 几何逐条:壳 h-14 / gap 2 / p-2,药丸 h-10 / 全圆角 / px-3 py-2.5 /
 *    gap 1.5 / 12px 700,图标 20;
 * 3. 取色 + 选中态跟 `active` 走:chat 态 Chat 白底黑字、Tools 灰;创作态反过来;
 *    NEW 徽标只在 Chat 上(34×16、#bfff40、9px/800、r8 —— 不是 rounded-lg);
 * 4. 行为:在聊天页点 Tools → 去**切走前的创作面**,冷启动没记忆 → /suite/video;
 *    在创作面点 Chat → /suite/chat;点选中的那枚不导航;
 * 5. 记忆:创作面挂载即写 sessionStorage(整体一份 + video/image/audio 按域一份,
 *    域 hub 不当工具记),聊天页不写。
 *
 * 宽度 337 不断言:那是 698 壳下 `flex-1` 等分的结果(happy-dom 也量不出布局)。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import {
  resolveDomainPath,
  resolveToolsPath,
} from '@/shared/blocks/image-suite/suite-surface-memory';

const push = vi.fn();
let pathname = '/suite/chat';

/*
 * `@/core/i18n/navigation` 在 vitest 下装不起来(next-intl 的 createNavigation
 * 去它自己那层 node_modules 找 `next/navigation`)。替身只给 router 与 pathname。
 */
vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push, replace: push, back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => pathname,
}));

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => {
  act(() => {
    root.render(node);
  });
};

const dock = () => {
  const el = host.querySelector<HTMLElement>('[data-slot="suite-dock"]');
  if (!el) throw new Error('no dock');
  return el;
};

const pill = (name: 'chat' | 'tools') => {
  const el = dock().querySelector<HTMLElement>(`[data-slot="${name}"]`);
  if (!el) throw new Error(`no ${name} pill`);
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
  pathname = '/suite/chat';
  window.sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('suite dock · 形态', () => {
  it('只有两枚药丸、都是 button,文案 Chat / Tools(不是六格坞)', () => {
    render(<SuiteDock active="chat" />);
    const pills = [...dock().querySelectorAll<HTMLElement>('button')];
    expect(pills).toHaveLength(2);
    expect(pills[0].dataset.slot).toBe('chat');
    expect(pills[1].dataset.slot).toBe('tools');
    // NEW 徽标也在 Chat 那枚里,所以按前缀比而不是全等。
    expect(pills[0].textContent).toBe('ChatNEW');
    expect(pills[1].textContent).toBe('Tools');
    expect(dock().textContent).not.toMatch(/Video|Image|Character|World|Audio/);
    expect(dock().tagName).toBe('FOOTER');
    expect(dock().getAttribute('aria-label')).toBe('Chat or Tools');
  });

  it('壳 h-14 / gap-2 / p-2,两枚药丸 flex-1 等分', () => {
    render(<SuiteDock active="chat" />);
    for (const cls of ['h-14', 'gap-2', 'p-2', 'w-full', 'shrink-0']) {
      expect(dock().className, cls).toContain(cls);
    }
    for (const name of ['chat', 'tools'] as const) {
      expect(pill(name).className, name).toContain('flex-1');
    }
  });

  it('药丸 h-10 / 全圆角 / px-3 py-2.5 / gap-1.5 / 12px 700,图标 20', () => {
    render(<SuiteDock active="chat" />);
    for (const name of ['chat', 'tools'] as const) {
      for (const cls of [
        'h-10',
        'rounded-full',
        'px-3',
        'py-2.5',
        'gap-1.5',
        'text-[12px]',
        'leading-[16px]',
        'font-bold',
      ]) {
        expect(pill(name).className, `${name} ${cls}`).toContain(cls);
      }
      const icon = pill(name).querySelector('svg');
      expect(icon?.getAttribute('width'), name).toBe('20');
      expect(icon?.getAttribute('height'), name).toBe('20');
    }
  });

  it('选中态跟 active 走:chat 态 Chat 白底黑字、Tools 灰;创作态反过来', () => {
    render(<SuiteDock active="chat" />);
    expect(pill('chat').className).toContain('bg-[rgba(255,255,255,0.95)]');
    expect(pill('chat').className).toContain('text-black');
    expect(pill('chat').getAttribute('aria-current')).toBe('page');
    expect(pill('tools').className).toContain('text-[#b0b4ba]');
    expect(pill('tools').className).toContain(
      'hover:bg-[rgba(221,234,248,0.08)]'
    );
    expect(pill('tools').className).not.toMatch(/(^|\s)bg-\[/);
    expect(pill('tools').getAttribute('aria-current')).toBeNull();

    render(<SuiteDock active="video" />);
    expect(pill('tools').className).toContain('bg-[rgba(255,255,255,0.95)]');
    expect(pill('tools').getAttribute('aria-current')).toBe('page');
    expect(pill('chat').className).toContain('text-[#b0b4ba]');
    expect(pill('chat').getAttribute('aria-current')).toBeNull();
  });

  it('NEW 徽标只挂在 Chat 上:34×16、#bfff40、9px/800、r8(不是 rounded-lg)、锚在 left-full', () => {
    render(<SuiteDock active="image" />);
    const badges = [...dock().querySelectorAll('span')].filter(
      (el) => el.textContent === 'NEW'
    );
    expect(badges).toHaveLength(1);
    expect(pill('chat').contains(badges[0])).toBe(true);
    for (const cls of [
      'absolute',
      'left-full',
      'top-[-14px]',
      'h-4',
      'w-[34px]',
      'rounded-[8px]',
      'bg-[#bfff40]',
      'text-[9px]',
      'font-extrabold',
      'text-black',
    ]) {
      expect(badges[0].className, cls).toContain(cls);
    }
    expect(badges[0].className).not.toContain('rounded-lg');
    // 锚点是「图标 + 文字」那个 relative 盒子,不是药丸。
    expect(badges[0].parentElement?.className).toContain('relative');
    expect(badges[0].parentElement).not.toBe(pill('chat'));
  });
});

describe('suite dock · 行为与记忆', () => {
  it('聊天页点 Tools:没记忆去 /suite/video;点 Chat 不动', () => {
    render(<SuiteDock active="chat" />);
    click(pill('chat'));
    expect(push).not.toHaveBeenCalled();
    click(pill('tools'));
    expect(push).toHaveBeenCalledWith('/suite/video');
  });

  it('创作面点 Chat 去 /suite/chat;点 Tools 不动', () => {
    pathname = '/suite/image';
    render(<SuiteDock active="image" />);
    click(pill('tools'));
    expect(push).not.toHaveBeenCalled();
    click(pill('chat'));
    expect(push).toHaveBeenCalledWith('/suite/chat');
  });

  it('创作面挂载即记住自己;之后聊天页的 Tools 回到那里(设计稿:切走前的创作面)', () => {
    pathname = '/suite/create-image/gpt-image-2';
    render(<SuiteDock active="image" />);
    expect(resolveToolsPath()).toBe('/suite/create-image/gpt-image-2');
    // 按域记工具:Image 分段以后回到这面。
    expect(resolveDomainPath('image')).toBe('/suite/create-image/gpt-image-2');

    pathname = '/suite/chat';
    render(<SuiteDock active="chat" />);
    click(pill('tools'));
    expect(push).toHaveBeenCalledWith('/suite/create-image/gpt-image-2');
  });

  it('域 hub 记「最近创作面」但不当工具记;character/world 永远回 hub;聊天页不写', () => {
    pathname = '/suite/create-image/gpt-image-2';
    render(<SuiteDock active="image" />);
    pathname = '/suite/image';
    render(<SuiteDock active="image" />);
    expect(resolveToolsPath()).toBe('/suite/image');
    expect(resolveDomainPath('image')).toBe('/suite/create-image/gpt-image-2');

    pathname = '/suite/character/create-character';
    render(<SuiteDock active="character" />);
    expect(resolveToolsPath()).toBe('/suite/character/create-character');
    expect(resolveDomainPath('character')).toBe('/suite/character');

    window.sessionStorage.clear();
    pathname = '/suite/chat';
    render(<SuiteDock active="chat" />);
    expect(window.sessionStorage.length).toBe(0);
    expect(resolveToolsPath()).toBe('/suite/video');
  });

  it('存储里不是 /suite/* 的值不当去处(同源脚本可改写 sessionStorage)', () => {
    window.sessionStorage.setItem(
      'lqwart:suite:last-creation-path',
      'https://evil.example/x'
    );
    window.sessionStorage.setItem(
      'lqwart:suite:last-tool:video',
      '//evil.example'
    );
    expect(resolveToolsPath()).toBe('/suite/video');
    expect(resolveDomainPath('video')).toBe('/suite/video');
  });
});
