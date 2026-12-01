// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest} />
  ),
}));

vi.mock('@/core/auth/client', () => ({ signOut: vi.fn() }));

vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt="" {...props} />
  ),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: { name: 'Tester', email: 't@example.com' } }),
}));

const { AccountMenu } = await import('@/shared/blocks/home/account-menu');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('AccountMenu', () => {
  it('lists Manage Workspace between Manage Account and Credits History', async () => {
    await act(async () => {
      root.render(<AccountMenu avatarSrc="/a.png" onOpenLedger={() => {}} />);
    });
    const trigger = container.querySelector('button[aria-label="Account"]')!;
    await act(async () => {
      trigger.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, button: 0 })
      );
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const items = Array.from(
      document.body.querySelectorAll('[role="menuitem"]')
    ).map((el) => el.textContent?.trim());
    expect(items).toEqual([
      'View Profile',
      'Manage Account',
      'Manage Workspace',
      'Credits History',
      'Sign Out',
    ]);
    const link = Array.from(document.body.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Manage Workspace'
    );
    expect(link?.getAttribute('href')).toBe('/settings/workspace');
  });
});
