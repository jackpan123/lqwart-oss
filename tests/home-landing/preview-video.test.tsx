import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  applyPreviewVideoPlayback,
  cleanupPreviewVideoPlayback,
  observePreviewVideoVisibility,
  PreviewVideo,
  shouldPlayPreviewVideo,
  syncPreviewVideoMuted,
  watchPreviewVideoReducedMotion,
  type PreviewVideoPlaybackState,
} from '@/shared/blocks/home-landing/preview-video';

function createVideo() {
  return {
    muted: false,
    pause: vi.fn(),
    play: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  } as unknown as HTMLVideoElement;
}

function playbackState(): PreviewVideoPlaybackState {
  return { requested: null };
}

describe('PreviewVideo', () => {
  it('renders the native video contract without fetching or a tab stop', () => {
    const markup = renderToStaticMarkup(
      <PreviewVideo
        src="https://media.example/preview.mp4"
        poster="https://media.example/poster.webp"
        label="Video generation preview"
        muted
        hoverOnly
      />
    );

    expect(markup).toContain('src="https://media.example/preview.mp4"');
    expect(markup).toContain('poster="https://media.example/poster.webp"');
    expect(markup).toContain('aria-label="Video generation preview"');
    expect(markup).toContain('muted=""');
    expect(markup).toContain('loop=""');
    expect(markup).toContain('playsInline=""');
    expect(markup).not.toContain('autoplay');
    // The homepage mounts ~45 of these at once. Nothing may fetch before the
    // clip has intersected, so the first paint has to ship `preload="none"`.
    expect(markup).toContain('preload="none"');
    expect(markup).not.toContain('preload="metadata"');
    // A preview is never its own tab stop: every call site nests it inside a
    // link, where a focusable descendant is invalid and unreachable anyway.
    expect(markup).not.toContain('tabindex');
  });

  it.each([
    ['active and visible', true, true, false, false, false, false, true],
    ['inactive', false, true, false, false, false, false, false],
    ['offscreen', true, false, false, false, false, false, false],
    ['reduced motion', true, true, true, false, false, false, false],
    ['hover-only idle', true, true, false, true, false, false, false],
    ['hover-only pointer', true, true, false, true, true, false, true],
    ['hover-only focus', true, true, false, true, false, true, true],
  ])(
    'computes the %s playback decision',
    (
      _label,
      active,
      inView,
      reducedMotion,
      hoverOnly,
      hovered,
      focused,
      expected
    ) => {
      expect(
        shouldPlayPreviewVideo({
          active,
          inView,
          reducedMotion,
          hoverOnly,
          hovered,
          focused,
        })
      ).toBe(expected);
    }
  );

  it('plays once while eligible and pauses when eligibility is lost', () => {
    const video = createVideo();
    const state = playbackState();

    applyPreviewVideoPlayback(video, true, state);
    applyPreviewVideoPlayback(video, true, state);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.pause).not.toHaveBeenCalled();

    applyPreviewVideoPlayback(video, false, state);
    applyPreviewVideoPlayback(video, false, state);
    expect(video.pause).toHaveBeenCalledTimes(1);

    applyPreviewVideoPlayback(video, true, state);
    expect(video.play).toHaveBeenCalledTimes(2);
  });

  it('absorbs autoplay rejection without starting a repeat play storm', async () => {
    const video = createVideo();
    const rejection = new DOMException('Autoplay blocked', 'NotAllowedError');
    vi.mocked(video.play).mockRejectedValue(rejection);
    const state = playbackState();

    applyPreviewVideoPlayback(video, true, state);
    await Promise.resolve();
    applyPreviewVideoPlayback(video, true, state);

    expect(video.play).toHaveBeenCalledTimes(1);
  });

  it('syncs external mute changes to the media element', () => {
    const video = createVideo();

    syncPreviewVideoMuted(video, true);
    expect(video.muted).toBe(true);
    syncPreviewVideoMuted(video, false);
    expect(video.muted).toBe(false);
  });

  it('reports visibility changes and disconnects its observer', () => {
    const target = {} as Element;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const onChange = vi.fn();
    let callback: IntersectionObserverCallback | undefined;

    const cleanup = observePreviewVideoVisibility(
      target,
      onChange,
      (next, options) => {
        callback = next;
        expect(options).toEqual({ threshold: 0.1 });
        return { observe, disconnect };
      }
    );

    expect(observe).toHaveBeenCalledWith(target);
    callback?.(
      [{ target, isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
    callback?.(
      [{ target, isIntersecting: false } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
    expect(onChange.mock.calls).toEqual([[true], [false]]);

    cleanup();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('uses a visible fallback when IntersectionObserver is unavailable', () => {
    const onChange = vi.fn();

    const cleanup = observePreviewVideoVisibility(
      {} as Element,
      onChange,
      null
    );

    expect(onChange).toHaveBeenCalledWith(true);
    expect(cleanup).toBeTypeOf('function');
  });

  it('tracks reduced motion changes and removes the media-query listener', () => {
    let matches = true;
    let listener: (() => void) | undefined;
    const addEventListener = vi.fn((_type: 'change', next: () => void) => {
      listener = next;
    });
    const removeEventListener = vi.fn();
    const onChange = vi.fn();

    const cleanup = watchPreviewVideoReducedMotion(onChange, () => {
      return {
        get matches() {
          return matches;
        },
        addEventListener,
        removeEventListener,
      };
    });

    expect(onChange).toHaveBeenCalledWith(true);
    matches = false;
    listener?.();
    expect(onChange).toHaveBeenLastCalledWith(false);

    cleanup();
    expect(removeEventListener).toHaveBeenCalledWith('change', listener);
  });

  it('pauses and resets request state during unmount cleanup', () => {
    const video = createVideo();
    const state = playbackState();
    applyPreviewVideoPlayback(video, true, state);

    cleanupPreviewVideoPlayback(video, state);

    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(state.requested).toBeNull();
  });
});
