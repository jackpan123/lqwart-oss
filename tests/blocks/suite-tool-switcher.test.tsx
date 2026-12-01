// @vitest-environment jsdom
import { useState, type ComponentProps } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SuiteToolSwitcher } from '@/shared/blocks/image-suite/suite-tool-switcher';

const { togglePin } = vi.hoisted(() => ({ togglePin: vi.fn() }));
vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    replace,
    ...props
  }: ComponentProps<'a'> & { replace?: boolean }) => (
    <a {...props} data-replace={replace} />
  ),
}));
vi.mock('@/shared/hooks/use-pinned-tools', () => ({
  usePinnedTools: () => ({
    isPinned: (key: string) => key === 'modify-video',
    togglePin,
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function Harness({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<'list' | 'grid'>('list');
  return (
    <SuiteToolSwitcher
      domain="video"
      selectedSlug="create-video"
      view={view}
      onViewChange={setView}
      onClose={onClose}
    />
  );
}

describe('Suite tool switcher', () => {
  it('loads one muted demo on hover and releases it on leaving without navigating', () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    expect(document.querySelectorAll('video')).toHaveLength(0);
    const dub = screen.getByRole('link', { name: /Dub Video/ });
    fireEvent.mouseEnter(dub.parentElement!);
    const video = document.querySelector('video');
    expect(document.querySelectorAll('video')).toHaveLength(1);
    expect(video?.src).toMatch(/ai-tools\/dub-video\.mp4$/);
    expect(video?.muted).toBe(true);
    expect(video?.loop).toBe(true);
    expect(play).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseLeave(dub.parentElement!);
    expect(document.querySelectorAll('video')).toHaveLength(0);
  });

  it('changes presentation while preserving routes, selected tool and sidebar pin identity', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const selected = screen.getByRole('link', { name: /Create Video.*HOT/ });
    expect(selected.getAttribute('aria-current')).toBe('page');
    const dub = screen.getByRole('link', { name: /Dub Video/ });
    expect(dub.getAttribute('href')).toBe('/suite/dub-video');
    expect(dub.getAttribute('data-replace')).toBe('true');
    fireEvent.click(
      within(dub.parentElement!).getByRole('button', { name: 'Pin to sidebar' })
    );
    expect(togglePin).toHaveBeenCalledWith('dub-video');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Grid view' }));
    expect(
      screen
        .getByRole('button', { name: 'Grid view' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      screen
        .getByRole('link', { name: /Create Video.*HOT/ })
        .getAttribute('aria-current')
    ).toBe('page');
    const edit = screen.getByRole('link', { name: /Edit Video/ });
    expect(
      within(edit.parentElement!).getByRole('button', {
        name: 'Unpin from sidebar',
      })
    ).toBeTruthy();
  });

  it('restores the grid preference on a new mount', () => {
    window.localStorage.setItem('suite-tool-picker-view', 'grid');
    render(<Harness onClose={vi.fn()} />);
    expect(
      screen
        .getByRole('button', { name: 'Grid view' })
        .getAttribute('aria-pressed')
    ).toBe('true');
  });

  it('closes on selecting a real tool route and on the close control', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const dub = screen.getByRole('link', { name: /Dub Video/ });
    dub.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(dub);
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
