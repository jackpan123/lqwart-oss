// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MobileBottomNav } from '@/shared/blocks/home/mobile-bottom-nav';

const state = vi.hoisted(() => ({ pathname: '/suite/assets', mobile: true }));
vi.mock('@/core/i18n/navigation', () => ({
  usePathname: () => state.pathname,
  Link: (props: ComponentProps<'a'>) => (
    <a
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        event.preventDefault();
      }}
    />
  ),
}));
vi.mock('@/shared/hooks/use-mobile', () => ({
  useIsMobile: () => state.mobile,
}));

beforeEach(() => {
  state.pathname = '/suite/assets';
  state.mobile = true;
});
afterEach(cleanup);

describe('shared mobile navigation', () => {
  it('links to canonical functional Suite entries and marks the active asset section', () => {
    render(<MobileBottomNav />);
    expect(
      screen.getByRole('link', { name: 'Home' }).getAttribute('href')
    ).toBe('/suite/home');
    expect(screen.queryByRole('link', { name: 'Inspire' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Tools' }).getAttribute('href')
    ).toBe('/suite/ai-tools');
    expect(
      screen.getByRole('link', { name: 'Assets' }).getAttribute('aria-current')
    ).toBe('page');
  });

  it('keeps the asset section active on the existing standalone pages', () => {
    state.pathname = '/suite/director/projects';
    render(<MobileBottomNav />);
    expect(
      screen.getByRole('link', { name: 'Assets' }).getAttribute('aria-current')
    ).toBe('page');
  });

  it('opens a focused accessible Create dialog with all observed tool routes', () => {
    render(<MobileBottomNav />);
    fireEvent.click(screen.getByRole('button', { name: 'Open create menu' }));
    expect(document.activeElement).toBe(
      screen.getByRole('dialog', { name: 'Create' })
    );
    const routes = {
      'Chat Mode': '/suite/chat',
      'Director Mode': '/suite/director',
      Video: '/suite/animate-video',
      Image: '/suite/create-image',
      Audio: '/suite/create-voice-over/eleven_multilingual_v2',
      Character: '/suite/character',
      World: '/suite/world',
    };
    for (const [name, href] of Object.entries(routes)) {
      expect(
        screen
          .getByRole('link', { name: new RegExp(name.replace('/', '\\/')) })
          .getAttribute('href')
      ).toBe(href);
    }
  });

  it('closes the drawer when a tool is chosen', () => {
    render(<MobileBottomNav />);
    fireEvent.click(screen.getByRole('button', { name: 'Open create menu' }));
    fireEvent.click(screen.getByRole('link', { name: 'Video' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Escape closes and restores focus to the Create trigger', async () => {
    render(<MobileBottomNav />);
    const trigger = screen.getByRole('button', { name: 'Open create menu' });
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('does not leave a mobile drawer open after moving to a desktop viewport', () => {
    const view = render(<MobileBottomNav />);
    fireEvent.click(screen.getByRole('button', { name: 'Open create menu' }));
    state.mobile = false;
    view.rerender(<MobileBottomNav />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
