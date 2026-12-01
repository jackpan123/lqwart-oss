// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';

import messages from '@/config/locale/messages/en/pages/director-studio.json';
import { DirectorExportButton } from '@/shared/blocks/director/director-export-button';

vi.mock('@/shared/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children, onOpenChange }: any) => (
    <div onClick={() => onOpenChange(true)}>{children}</div>
  ),
  DropdownMenuContent: ({ children }: any) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: any) => <div>{children}</div>,
}));
vi.mock('@/shared/blocks/director/director-topbar-tool-button', () => ({
  DirectorToolButton: ({ children, icon, tooltip, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock('@/shared/blocks/director/director-topbar-export-status', () => ({
  DirectorExportStatusCard: () => null,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const setup = (allowed: boolean) => {
  const posts: any[] = [];
  const settings = {
    resolution: '1080p',
    fps: 60,
    aspectRatio: '9:16',
    endCard: false,
    nextEpisodeTeaser: false,
    fileFormat: 'mp4',
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({ success: true, data: { exportId: 'render' } });
      }
      if (url.endsWith('/quality'))
        return Response.json({
          success: true,
          data: {
            finalGate: {
              allowed,
              reasons: allowed ? [] : ['A voice observation is unknown.'],
            },
            renderSettings: settings,
          },
        });
      return Response.json({ success: true, data: { export: null } });
    })
  );
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ pages: { 'director-studio': messages } }}
    >
      <DirectorExportButton storyId="story" onPlaybackReview={vi.fn()} />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByTestId('menu-export-video'));
  return { posts, settings };
};

it('allows rendering a preview while the unknown review blocks the final option', async () => {
  const { posts } = setup(false);
  await screen.findByText('Final: A voice observation is unknown.');
  expect(
    (screen.getByRole('button', { name: 'Final' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Render preview' }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].purpose).toBe('preview');
});

it('locks final format controls to the reviewed render and submits those actual settings', async () => {
  const { posts, settings } = setup(true);
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Final' }) as HTMLButtonElement)
        .disabled
    ).toBe(false)
  );
  fireEvent.click(screen.getByRole('button', { name: 'Final' }));
  expect(screen.getByText('1080×1920')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: '30 fps' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Final export' }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ ...settings, purpose: 'final' });
});
