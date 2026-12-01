// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** 页头积分 chip:可用积分与「N held」固定 en-US 千分位(LQW-234)。 */

vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'en',
}));

vi.mock('sonner', () => ({ toast: vi.fn() }));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'u1', name: 'T', image: '' },
    credits: {
      balanceCredits: 41388,
      heldCredits: 1234,
      availableCredits: 40154,
    },
    isCheckSign: false,
    openSignModal: vi.fn(),
    refreshCredits: vi.fn(),
  }),
}));

vi.mock('@/shared/hooks/use-pinned-tools', () => ({
  usePinnedTools: () => ({ isPinned: () => false }),
}));

const { AppTopbar } = await import('@/shared/blocks/home/app-topbar');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, json: async () => ({}) }))
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('AppTopbar credits chip', () => {
  it('formats available and held credits with thousands separators', async () => {
    await act(async () => {
      root.render(<AppTopbar />);
    });
    const chip = container.querySelector('button[aria-label="Credits"]');
    expect(chip?.textContent).toContain('40,154');
    expect(chip?.textContent).toContain('1,234 held');
  });
});
