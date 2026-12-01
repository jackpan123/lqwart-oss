// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => <img alt="" {...props} />,
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: { name: 'admin', email: 'a@b.c' } }),
}));

let orgs: { id: string; name: string }[] = [];
let active: { id: string; name: string } | null = null;
vi.mock('@/core/auth/client', () => ({
  authClient: {
    useListOrganizations: () => ({ data: orgs }),
    useActiveOrganization: () => ({ data: active }),
    organization: { setActive: vi.fn() },
  },
}));

const { WorkspaceSwitcher } = await import(
  '@/shared/blocks/home/workspace-switcher'
);

let container: HTMLDivElement;
let root: Root;

async function open() {
  await act(async () => {
    root.render(<WorkspaceSwitcher avatarSrc="/a.png" />);
  });
  const trigger = container.querySelector('button') as HTMLButtonElement;
  await act(async () => {
    trigger.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0 })
    );
    trigger.click();
  });
  return document.body.querySelector('[role="menu"]') as HTMLElement | null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  orgs = [];
  active = null;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('WorkspaceSwitcher menu copy/style', () => {
  it('personal state: 300 wide, plain title, badge on right, no check, no Business button', async () => {
    const menu = await open();
    expect(menu).toBeTruthy();
    expect(menu!.className).toContain('w-[300px]');
    const title = menu!.querySelector('p')!;
    expect(title.textContent).toBe('title');
    expect(title.className).not.toMatch(/uppercase|tracking/);
    expect(title.className).toContain('text-[12px]');
    const rows = menu!.querySelectorAll('[role="menuitem"]');
    const personal = rows[0] as HTMLElement;
    expect(personal.className).toContain('bg-[rgba(211,237,248,0.11)]');
    expect(personal.textContent).toContain('personal_badge');
    expect(personal.querySelector('svg')).toBeNull();
    expect(Array.from(rows).some((r) => r.textContent === 'create_team')).toBe(false);
  });

  it('org state: current org row highlighted, others not', async () => {
    orgs = [
      { id: 'o1', name: 'Acme' },
      { id: 'o2', name: 'Beta' },
    ];
    active = orgs[0];
    const menu = await open();
    const rows = Array.from(menu!.querySelectorAll('[role="menuitem"]'));
    const acme = rows.find((r) => r.textContent?.includes('Acme'))!;
    const beta = rows.find((r) => r.textContent?.includes('Beta'))!;
    expect(acme.className).toContain('bg-[rgba(211,237,248,0.11)]');
    expect(beta.className).not.toContain('bg-[rgba(211,237,248,0.11)]');
    expect(rows[0].className).not.toContain('bg-[rgba(211,237,248,0.11)]');
  });
});
