// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CameraMovementPopover } from '@/shared/blocks/video-suite/camera-movement-popover';

const NOTE =
  'Note: The camera movement template works best when using Kling Omni or Seedance 2.0.';

let resizeObserverCallback: ResizeObserverCallback | null = null;

class MockResizeObserver implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeObserverCallback = callback;
  }

  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: height,
  });
};

const createAnchor = (rect: Partial<DOMRect> = {}) => {
  const anchor = document.createElement('button');
  anchor.dataset.testAnchor = 'true';
  anchor.getBoundingClientRect = vi.fn(
    () =>
      ({
        bottom: 114,
        height: 50,
        left: 738,
        right: 1352,
        toJSON: () => ({}),
        top: 64,
        width: 614,
        x: 738,
        y: 64,
        ...rect,
      }) as DOMRect
  );
  document.body.append(anchor);
  return anchor;
};

const renderPopover = ({
  anchor = createAnchor(),
  selectedId = 'tracking_shot',
}: {
  anchor?: HTMLElement;
  selectedId?: string | null;
} = {}) => {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const result = render(
    <CameraMovementPopover
      anchor={anchor}
      selectedId={selectedId}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
  return { ...result, anchor, onClose, onSelect };
};

afterEach(() => {
  cleanup();
  document
    .querySelectorAll('[data-test-anchor="true"]')
    .forEach((anchor) => anchor.remove());
  setViewport(1024, 768);
  resizeObserverCallback = null;
  vi.unstubAllGlobals();
});

describe('CameraMovementPopover', () => {
  it('portals the fixed dialog out of transformed and clipped ancestors', () => {
    setViewport(1360, 1213);
    const anchor = createAnchor();
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <div style={{ overflow: 'hidden', transform: 'translateZ(0)' }}>
        <CameraMovementPopover
          anchor={anchor}
          selectedId={null}
          onSelect={onSelect}
          onClose={onClose}
        />
      </div>
    );

    const wrapper = container.firstElementChild;
    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });
    expect(wrapper?.contains(dialog)).toBe(false);
    expect(dialog.parentElement).toBe(document.body);
  });

  it('focuses the close button and restores the previously active element on unmount', () => {
    setViewport(1360, 1213);
    const trigger = document.createElement('button');
    trigger.dataset.testAnchor = 'true';
    trigger.textContent = 'Open camera movement';
    document.body.append(trigger);
    trigger.focus();

    const { unmount } = renderPopover({ anchor: createAnchor() });
    const close = screen.getByRole('button', {
      name: 'Close camera movement',
    });
    expect(document.activeElement).toBe(close);

    unmount();
    expect(document.activeElement).toBe(trigger);
  });

  it('renders the canonical local-image registry with accessible selection state', () => {
    setViewport(1360, 1213);
    renderPopover();

    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });
    expect(dialog.getAttribute('aria-modal')).toBe('false');
    expect(screen.getByText(NOTE).textContent).toBe(NOTE);

    const movementButtons = dialog.querySelectorAll('button[aria-pressed]');
    expect(movementButtons).toHaveLength(13);
    expect(
      screen
        .getByRole('button', { name: 'Tracking Shot' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      screen
        .getByRole('button', { name: 'Pan Left' })
        .getAttribute('aria-pressed')
    ).toBe('false');

    const images = [...dialog.querySelectorAll('img')];
    const reducedMotionSources = [
      ...dialog.querySelectorAll(
        'picture source[media="(prefers-reduced-motion: reduce)"]'
      ),
    ];
    expect(images).toHaveLength(13);
    expect(reducedMotionSources).toHaveLength(13);
    expect(
      reducedMotionSources.every((source) =>
        source.getAttribute('srcset')?.endsWith('_still.webp')
      )
    ).toBe(true);
    expect(
      images.every((image) =>
        image.getAttribute('src')?.startsWith('/suite/presets/')
      )
    ).toBe(true);
    expect(
      images.every((image) => image.getAttribute('loading') === 'lazy')
    ).toBe(true);
    expect(
      images.every((image) => image.getAttribute('decoding') === 'async')
    ).toBe(true);
  });

  it('selects without closing (the panel stays open, 设计稿 2026-09-08 实测), falls back after an image error, and closes on Escape', () => {
    setViewport(1360, 1213);
    const { onClose, onSelect } = renderPopover();

    const panLeft = screen.getByRole('button', { name: 'Pan Left' });
    fireEvent.error(
      within(panLeft).getByRole('img', { name: 'Pan Left preview' })
    );
    expect(screen.getByTestId('camera-thumb-fallback-pan_left')).toBeTruthy();

    fireEvent.click(panLeft);
    expect(onSelect).toHaveBeenCalledWith('pan_left');
    // 选中不关:卡描边 + 芯片进编辑器,用户可以继续换一张。
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('closes on an outside press without selecting but ignores panel presses', () => {
    setViewport(1360, 1213);
    const { onClose, onSelect } = renderPopover();
    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });

    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens 800 wide when the viewport has room (设计稿 800×754), 604 when it does not', () => {
    setViewport(1920, 818);
    renderPopover();
    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });
    expect(dialog.style.width).toBe('800px');
  });

  it('uses the desktop geometry and recomputes a rounded bottom sheet on resize', () => {
    setViewport(1360, 1213);
    renderPopover();
    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });

    expect(dialog.style.position).toBe('fixed');
    expect(dialog.style.left).toBe('740px');
    expect(dialog.style.top).toBe('64px');
    expect(dialog.style.width).toBe('604px');
    expect(dialog.style.height).toBe('1149px');
    expect(dialog.className).toContain('rounded-[20px]');
    expect(dialog.dataset.sheet).toBe('false');
    expect(dialog.querySelector('.overscroll-contain')?.className).toContain(
      'pb-5'
    );

    setViewport(390, 800);
    fireEvent(window, new Event('resize'));

    expect(dialog.style.left).toBe('8px');
    expect(dialog.style.top).toBe('200px');
    expect(dialog.style.width).toBe('374px');
    expect(dialog.style.height).toBe('600px');
    expect(dialog.className).toContain('rounded-t-[20px]');
    expect(dialog.className).toContain('rounded-b-none');
    expect(dialog.dataset.sheet).toBe('true');
  });

  it('uses a sheet unless the complete 604px desktop panel and right gutter fit', () => {
    setViewport(1220, 900);
    renderPopover({ anchor: createAnchor({ left: 738, top: 64 }) });

    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });
    expect(dialog.dataset.sheet).toBe('true');
    expect(dialog.style.width).toBe('1204px');
  });

  it('follows anchor resize and captured scroll without resetting focus, then cleans up', () => {
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    setViewport(1360, 1213);
    let left = 738;
    const anchor = createAnchor();
    vi.mocked(anchor.getBoundingClientRect).mockImplementation(
      () =>
        ({
          bottom: 114,
          height: 50,
          left,
          right: left + 614,
          toJSON: () => ({}),
          top: 64,
          width: 614,
          x: left,
          y: 64,
        }) as DOMRect
    );
    const removeWindowListener = vi.spyOn(window, 'removeEventListener');

    const { unmount } = renderPopover({ anchor });
    const dialog = screen.getByRole('dialog', { name: 'Camera movement' });
    const close = screen.getByRole('button', {
      name: 'Close camera movement',
    });
    expect(dialog.style.left).toBe('740px');
    expect(document.activeElement).toBe(close);

    left = 650;
    act(() => resizeObserverCallback?.([], {} as ResizeObserver));
    expect(dialog.style.left).toBe('652px');
    expect(document.activeElement).toBe(close);

    left = 620;
    fireEvent.scroll(window);
    expect(dialog.style.left).toBe('622px');
    expect(document.activeElement).toBe(close);

    unmount();
    expect(removeWindowListener).toHaveBeenCalledWith(
      'scroll',
      expect.any(Function),
      true
    );
    removeWindowListener.mockRestore();
  });

  it('styles only movement as gradient and keeps mobile scroll contained with safe-area padding', () => {
    setViewport(390, 800);
    renderPopover();

    const title = screen.getByRole('heading', { level: 2 });
    const prefix = title.querySelector('[data-camera-title-prefix]');
    expect(prefix?.textContent).toBe('Camera ');
    expect(prefix?.className).toContain('text-white');
    const gradient = title.querySelector('[data-camera-movement-gradient]');
    expect(gradient?.textContent).toBe('movement');
    expect(gradient?.className).toContain('bg-gradient-to-r');
    expect(title.className).not.toContain('bg-gradient-to-r');

    const scroller = title.parentElement;
    expect(scroller?.className).toContain('overscroll-contain');
    expect(scroller?.className).toContain(
      'pb-[calc(1.25rem+env(safe-area-inset-bottom))]'
    );
  });

  it('replaces and cleans up document listeners across rerenders and unmount', () => {
    setViewport(1360, 1213);
    const anchor = createAnchor();
    const firstClose = vi.fn();
    const nextClose = vi.fn();
    const onSelect = vi.fn();
    const { rerender, unmount } = render(
      <CameraMovementPopover
        anchor={anchor}
        selectedId={null}
        onSelect={onSelect}
        onClose={firstClose}
      />
    );

    rerender(
      <CameraMovementPopover
        anchor={anchor}
        selectedId={null}
        onSelect={onSelect}
        onClose={nextClose}
      />
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(firstClose).not.toHaveBeenCalled();
    expect(nextClose).toHaveBeenCalledTimes(1);

    unmount();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(nextClose).toHaveBeenCalledTimes(1);
  });
});
