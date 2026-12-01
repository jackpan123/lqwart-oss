// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AssetsHub } from '@/shared/blocks/assets/assets-hub';

const state = vi.hoisted(() => ({ query: '', mobile: true, replace: vi.fn() }));
const router = { replace: state.replace };
vi.mock('@/core/i18n/navigation', () => ({ useRouter: () => router }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock('@/shared/blocks/assets/media-library', () => ({
  MediaLibrary: () => <div>Real media library</div>,
}));
vi.mock('@/shared/blocks/assets/brand-kit', () => ({
  BrandKit: () => <div>Real brand kits</div>,
}));
vi.mock('@/shared/blocks/characters-worlds/characters-worlds', () => ({
  CharactersWorlds: () => <div>Real characters and worlds</div>,
}));
vi.mock('@/shared/blocks/director/director-projects-page', () => ({
  DirectorProjectsPage: ({ embedded }: { embedded?: boolean }) => (
    <div>{embedded ? 'Embedded projects' : 'Standalone projects'}</div>
  ),
}));

beforeEach(() => {
  state.query = '';
  state.mobile = true;
  state.replace.mockReset();
  window.history.replaceState(null, '', '/suite/assets');
  vi.stubGlobal('matchMedia', () => ({
    matches: state.mobile,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AssetsHub navigation and shared surfaces', () => {
  it('does not redirect during mobile hydration and opens the shared media library', () => {
    render(<AssetsHub />);
    expect(screen.getByText('Real media library')).toBeTruthy();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it('opens a Director deep link with embedded projects rather than the standalone header', () => {
    state.query = 'tab=director-projects';
    render(<AssetsHub />);
    expect(screen.getByText('Embedded projects')).toBeTruthy();
    expect(
      screen
        .getByRole('tab', { name: 'Director Projects' })
        .getAttribute('aria-selected')
    ).toBe('true');
  });

  it('replaces the tab URL while preserving other modal params, locale and hash', () => {
    window.history.replaceState(
      null,
      '',
      '/zh/suite/assets?creditLedger=user_menu#library'
    );
    const push = vi.spyOn(window.history, 'pushState');
    render(<AssetsHub />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Brand Kit' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(window.location.pathname).toBe('/zh/suite/assets');
    expect(
      new URLSearchParams(window.location.search).get('creditLedger')
    ).toBe('user_menu');
    expect(new URLSearchParams(window.location.search).get('tab')).toBe(
      'brand-kit'
    );
    expect(window.location.hash).toBe('#library');
    expect(push).not.toHaveBeenCalled();
  });

  it('removes the tab query for Media', () => {
    state.query = 'tab=brand-kit&creditLedger=user_menu';
    window.history.replaceState(null, '', `/suite/assets?${state.query}`);
    render(<AssetsHub />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Media' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(window.location.search).toBe('?creditLedger=user_menu');
  });

  it('responds to URL restoration with the corresponding shared panel', () => {
    const view = render(<AssetsHub />);
    state.query = 'tab=characters-and-worlds';
    view.rerender(<AssetsHub />);
    expect(screen.getByText('Real characters and worlds')).toBeTruthy();
    expect(screen.queryByText('Real media library')).toBeNull();
  });

  it('uses the observed desktop destination even with a tab query', () => {
    state.mobile = false;
    state.query = 'tab=brand-kit';
    render(<AssetsHub />);
    expect(state.replace).toHaveBeenCalledWith('/suite/characters-and-worlds');
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});
