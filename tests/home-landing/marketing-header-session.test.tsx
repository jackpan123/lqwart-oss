// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IntlWrapper } from '../helpers/intl';

/**
 * 此前不管登没登录都只画一颗 Start for Free。这里钉住三个状态各画什么。
 */

const push = vi.fn();
vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
  useRouter: () => ({ push }),
  usePathname: () => '/pricing',
}));

vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));

vi.mock('@/shared/blocks/common', () => ({
  BrandMark: () => <span data-testid="brand" />,
  LocaleSelector: () => <span data-testid="locale" />,
}));

vi.mock('@/shared/blocks/home/account-menu', () => ({
  AccountMenu: ({ avatarSrc }: { avatarSrc: string }) => (
    <div data-testid="account-menu" data-avatar={avatarSrc} />
  ),
}));

const openSignModal = vi.fn();
const appState: {
  user: { id: string; email: string; image: string | null } | null;
  isCheckSign: boolean;
} = { user: null, isCheckSign: true };
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ ...appState, openSignModal }),
}));

const { MarketingHeader } = await import(
  '@/shared/blocks/home-landing/marketing-header'
);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  openSignModal.mockReset();
  push.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const render = () =>
  act(() =>
    root.render(
      <IntlWrapper>
        <MarketingHeader />
      </IntlWrapper>
    )
  );
const texts = () =>
  [...container.querySelectorAll('a, button')].map((el) =>
    (el.textContent || '').trim()
  );

describe('MarketingHeader 登录态', () => {
  it('会话检查中:只画骨架,不闪未登录壳', async () => {
    appState.user = null;
    appState.isCheckSign = true;
    await render();
    expect(texts()).not.toContain('Log in');
    expect(texts()).not.toContain('Get started');
    expect(container.querySelector('[data-testid="account-menu"]')).toBeNull();
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
  });

  it('signed out: Log in opens the sign-in modal and Get started goes to /home', async () => {
    appState.user = null;
    appState.isCheckSign = false;
    await render();
    const loginButtons = [...container.querySelectorAll('button')].filter(
      (el) => el.textContent?.trim() === 'Log in'
    );
    expect(loginButtons.length).toBeGreaterThanOrEqual(1);
    const ctas = [...container.querySelectorAll('a')].filter(
      (el) => el.textContent?.trim() === 'Get started'
    );
    expect(ctas.length).toBeGreaterThanOrEqual(1);
    expect(ctas.every((a) => a.getAttribute('href') === '/home')).toBe(true);

    await act(async () => loginButtons[0].click());
    expect(openSignModal).toHaveBeenCalledWith('sign-in');
  });

  it('signed in: Open studio and the account menu, no Get started / Log in', async () => {
    appState.user = { id: 'u1', email: 'u1@example.com', image: null };
    appState.isCheckSign = false;
    await render();
    expect(texts()).not.toContain('Get started');
    expect(texts()).not.toContain('Log in');
    const studio = [...container.querySelectorAll('a')].filter(
      (el) => el.textContent?.trim() === 'Open studio'
    );
    expect(studio.length).toBeGreaterThanOrEqual(1);
    expect(studio.every((a) => a.getAttribute('href') === '/home')).toBe(true);
    const menu = container.querySelector('[data-testid="account-menu"]');
    expect(menu?.getAttribute('data-avatar')).toBe('/imgs/avatar-default.svg');
  });
});
