// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PreviewVideo } from '@/shared/blocks/home-landing/preview-video';

/**
 * Client-side counterpart to the SSR contract test. The eager-fetch guard is
 * only worth anything if the clip still upgrades once it is reachable, and that
 * transition needs real effects — so this file mounts the component for real.
 */

/** Entries handed to the single live IntersectionObserver callback. */
let notifyIntersection: ((isIntersecting: boolean) => void) | undefined;
let disconnected = false;

class StubIntersectionObserver {
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element): void {
    notifyIntersection = (isIntersecting) => {
      this.callback(
        [{ target, isIntersecting } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver
      );
    };
  }

  disconnect(): void {
    disconnected = true;
  }
}

/** happy-dom ships no media pipeline, so playback has to be stubbed out. */
const stubPause = () =>
  vi
    .spyOn(window.HTMLMediaElement.prototype, 'pause')
    .mockReturnValue(undefined);

let container: HTMLDivElement;
let root: Root;
let pause: ReturnType<typeof stubPause>;

beforeEach(() => {
  notifyIntersection = undefined;
  disconnected = false;

  // Without this React logs an "environment is not configured to support
  // act(...)" warning for every update below.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', StubIntersectionObserver);
  // Without a stub the playback effect throws before it can touch `preload`.
  vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(
    undefined
  );
  pause = stubPause();

  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const video = () => {
  const element = container.querySelector('video');
  if (!element) throw new Error('PreviewVideo rendered no <video>');
  return element;
};

function mountPreview() {
  act(() => {
    root.render(
      <PreviewVideo
        src="https://media.example/preview.mp4"
        poster="https://media.example/poster.webp"
        label="Video generation preview"
      />
    );
  });
}

describe('PreviewVideo network gating', () => {
  it('holds preload at none until the clip first intersects', () => {
    mountPreview();

    expect(video().getAttribute('preload')).toBe('none');

    act(() => notifyIntersection?.(true));

    expect(video().getAttribute('preload')).toBe('metadata');
  });

  it('keeps the buffer after the clip scrolls back out of view', () => {
    mountPreview();
    act(() => notifyIntersection?.(true));
    act(() => notifyIntersection?.(false));

    // Playback stops, but re-arming `preload="none"` would only throw away a
    // buffer the visitor already paid for.
    expect(video().getAttribute('preload')).toBe('metadata');
    expect(pause).toHaveBeenCalled();
  });

  it('disconnects its observer on unmount', () => {
    mountPreview();
    act(() => root.unmount());

    expect(disconnected).toBe(true);
    // The shared afterEach unmount must stay a no-op after this.
    root = createRoot(container);
  });
});
