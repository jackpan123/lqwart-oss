// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** LQW-246: sidebar group headers collapse. */

vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
  usePathname: () => '/home',
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: null }),
}));
vi.mock('@/shared/hooks/use-pinned-tools', () => ({
  usePinnedTools: () => ({ pinnedKeys: [], loading: false }),
}));
vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => (
    <img {...props} />
  ),
}));

const { AppSidebar } = await import('@/shared/blocks/home/app-sidebar');
const { SIDEBAR_GROUPS } = await import('@/shared/blocks/home/data');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<AppSidebar collapsed={false} onToggle={() => {}} />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const header = (name: string) =>
  Array.from(container.querySelectorAll('button[aria-expanded]')).find(
    (b) => b.textContent?.trim().toLowerCase() === name.toLowerCase()
  ) as HTMLButtonElement;

describe('sidebar group collapse (LQW-246)', () => {
  it('defaults: four groups open, Pinned Tools closed', () => {
    for (const n of ['Agents', 'Tools', 'Assets', 'Inspire']) {
      expect(header(n).getAttribute('aria-expanded')).toBe('true');
    }
    expect(header('Pinned Tools').getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('All Tools');
  });

  it.each(['Agents', 'Tools', 'Assets', 'Inspire'])(
    'toggling %s hides and restores its items',
    (name) => {
      const items = SIDEBAR_GROUPS.find((g) => g.label === name)!.items;
      const first = items[0].label;
      expect(container.textContent).toContain(first);
      act(() => header(name).click());
      expect(header(name).getAttribute('aria-expanded')).toBe('false');
      expect(container.textContent).not.toContain(first);
      act(() => header(name).click());
      expect(header(name).getAttribute('aria-expanded')).toBe('true');
      expect(container.textContent).toContain(first);
    }
  );

  it('Pinned Tools opens to show the All Tools row', () => {
    act(() => header('Pinned Tools').click());
    expect(header('Pinned Tools').getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('All Tools');
    act(() => header('Pinned Tools').click());
    expect(container.textContent).not.toContain('All Tools');
  });

  it('Tools group has no MCP entry and no promo copy', () => {
    const tools = SIDEBAR_GROUPS.find((g) => g.label === 'Tools')!.items;
    expect(tools.some((i) => i.href === '/mcp')).toBe(false);
    expect(container.textContent).not.toContain('10% Off');
  });

  it('group state survives collapsing the whole sidebar', () => {
    act(() => header('Tools').click());
    act(() => root.render(<AppSidebar collapsed onToggle={() => {}} />));
    act(() => root.render(<AppSidebar collapsed={false} onToggle={() => {}} />));
    expect(header('Tools').getAttribute('aria-expanded')).toBe('false');
  });
});
