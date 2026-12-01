// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppTopbar } from '@/shared/blocks/home/app-topbar';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('@/core/i18n/navigation', () => ({
  Link: (props: ComponentProps<'a'>) => <a {...props} />,
  usePathname: () => '/suite/create-video/byte-plus-seedance-2',
  useRouter: () => router,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/shared/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('@/shared/hooks/use-pinned-tools', () => ({
  usePinnedTools: () => ({ isPinned: () => false }),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'u1', name: 'Test', plan: null },
    credits: { availableCredits: 120, heldCredits: 0 },
    isCheckSign: false,
    openSignModal: vi.fn(),
  }),
}));
vi.mock('@/shared/blocks/home/account-menu', () => ({
  AccountMenu: ({ onOpenLedger }: { onOpenLedger: () => void }) => (
    <button onClick={onOpenLedger}>Account history</button>
  ),
}));
vi.mock('@/shared/blocks/home/help-menu', () => ({ HelpMenu: () => null }));
vi.mock('@/shared/blocks/home/workspace-switcher', () => ({
  WorkspaceSwitcher: () => null,
}));
vi.mock('@/shared/blocks/home/feedback-modal', () => ({
  FeedbackModal: () => null,
}));
vi.mock('@/shared/blocks/home/credits-history-modal', () => ({
  CreditsHistoryModal: ({
    open,
    onOpenChange,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) =>
    open ? (
      <div role="dialog" aria-label="Ledger">
        <button onClick={() => onOpenChange(false)}>Dismiss ledger</button>
      </div>
    ) : null,
}));

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  window.history.replaceState(
    null,
    '',
    '/zh/suite/create-video/byte-plus-seedance-2?duration=8&feedback=1#prompt'
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('observed ledger history contract', () => {
  it('replaces the navigation entry, preserves locale/model/query/hash, and avoids server navigation', () => {
    const push = vi.spyOn(window.history, 'pushState');
    const historyLength = window.history.length;
    render(<AppTopbar />);
    fireEvent.click(screen.getByRole('button', { name: 'Credits' }));
    expect(window.location.pathname).toBe(
      '/zh/suite/create-video/byte-plus-seedance-2'
    );
    const params = new URLSearchParams(window.location.search);
    expect(params.get('creditLedger')).toBe('nav_credit_display');
    expect(params.get('duration')).toBe('8');
    expect(params.get('feedback')).toBe('1');
    expect(window.location.hash).toBe('#prompt');
    expect(window.history.length).toBe(historyLength);
    expect(push).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('uses the same replacement contract with the account source', () => {
    render(<AppTopbar />);
    fireEvent.click(screen.getByRole('button', { name: 'Account history' }));
    expect(
      new URLSearchParams(window.location.search).get('creditLedger')
    ).toBe('user_menu');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('clears only the ledger query immediately, retaining the underlying tool page', () => {
    const view = render(<AppTopbar />);
    fireEvent.click(screen.getByRole('button', { name: 'Credits' }));
    view.rerender(<AppTopbar />);
    expect(screen.getByRole('dialog', { name: 'Ledger' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss ledger' }));
    expect(window.location.search).toBe('?duration=8&feedback=1');
    expect(window.location.hash).toBe('#prompt');
    expect(router.replace).not.toHaveBeenCalled();
    view.rerender(<AppTopbar />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
