// @vitest-environment happy-dom
import type { ComponentProps } from 'react';
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { StudioProjects } from '@/shared/blocks/studio/studio-projects';
import type { ContextValue } from '@/shared/contexts/app';

import { renderDirector } from '../helpers/director-intl';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    prefetch: _,
    ...props
  }: ComponentProps<'a'> & { prefetch?: boolean }) => <a {...props} />,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next/image', () => ({
  default: (props: ComponentProps<'img'>) => <img {...props} />,
}));
vi.mock('@/core/auth/client', () => ({ signOut: vi.fn() }));
vi.mock('@/shared/contexts/app', () => ({ useAppContext: () => app }));
vi.mock('@/shared/blocks/director/director-project-actions', () => ({
  useDirectorProjects: () => list,
}));
let app: Partial<ContextValue>;
const project = {
  id: 'project-a',
  name: 'The Envelope',
  latestStoryId: 'story-a',
  episodeCount: 1,
  coverUrl: null,
  updatedAt: Date.UTC(2026, 9, 15, 8),
};
const list = {
  projects: [project],
  loaded: true,
  hasMore: false,
  loadingMore: false,
  reload: vi.fn(),
  loadMore: vi.fn(),
  onMenuAction: vi.fn(),
  renamingId: null,
  deleteTarget: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  app = {
    user: {
      id: 'u1',
      name: 'Maya Owner',
      email: 'maya@example.test',
      image: '/avatar.png',
    } as ContextValue['user'],
    credits: {
      availableCredits: 1095,
      heldCredits: 5,
      balanceCredits: 1100,
      remainingCredits: 1095,
    },
    isCheckSign: false,
    openSignModal: vi.fn(),
    refreshCredits: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ code: 0, data: { items: [], nextCursor: null } })
      )
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('retains real creation and asset navigation, search and refresh beside the project heading', () => {
  renderDirector(<StudioProjects />);
  const nav = within(
    screen.getByRole('navigation', { name: 'Studio navigation' })
  );
  expect(nav.getByRole('link', { name: 'Home' }).getAttribute('href')).toBe(
    '/home'
  );
  expect(nav.getByRole('link', { name: 'Assets' }).getAttribute('href')).toBe(
    '/suite/media'
  );
  expect(
    screen.getByRole('link', { name: 'New project' }).getAttribute('href')
  ).toBe('/suite/director/new');
  expect(
    screen.getByRole('link', { name: /Start creating/ }).getAttribute('href')
  ).toBe('/suite/director/new');
  expect(
    screen.getByRole('link', { name: /The Envelope/ }).getAttribute('href')
  ).toContain('/suite/director/story-a');
  expect(screen.getByText('2026-10-15')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search projects'), {
    target: { value: 'missing' },
  });
  expect(screen.queryByRole('link', { name: /The Envelope/ })).toBeNull();
  expect(screen.getByText('No projects match this search.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(list.reload).toHaveBeenCalledTimes(1);
});

it('shows the available balance and opens the credit ledger', async () => {
  renderDirector(<StudioProjects />);
  const credits = screen.getByRole('button', { name: 'Credits' });
  expect(credits.textContent).toContain('1,095');
  expect(credits.textContent).toContain('5 held');
  expect(screen.queryByRole('link', { name: 'Membership' })).toBeNull();
  expect(
    screen.getByRole('link', { name: 'Get credits' }).getAttribute('href')
  ).toBe('/pricing');
  expect(screen.getByRole('button', { name: 'Account' })).toBeTruthy();
  fireEvent.click(credits);
  await screen.findByRole('dialog');
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/user/get-credit-ledger',
      expect.objectContaining({ method: 'POST' })
    )
  );
  expect(app.refreshCredits).toHaveBeenCalledTimes(1);
});

it('does not substitute a fake zero balance or flash sign-in while the account is loading', () => {
  app.credits = null;
  const view = renderDirector(<StudioProjects />);
  expect(screen.getByLabelText('Loading credits')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Credits' }).textContent).toBe('');
  app.user = null;
  app.isCheckSign = true;
  view.rerender(<StudioProjects />);
  expect(screen.getByLabelText('Checking account')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  app.isCheckSign = false;
  view.rerender(<StudioProjects />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(app.openSignModal).toHaveBeenCalledWith('sign-in');
});
