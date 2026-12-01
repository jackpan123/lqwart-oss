'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type VideoHTMLAttributes,
} from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface PreviewVideoPlaybackDecision {
  active: boolean;
  inView: boolean;
  reducedMotion: boolean;
  hoverOnly: boolean;
  hovered: boolean;
  focused: boolean;
}

export interface PreviewVideoPlaybackState {
  /** Last playback request applied to the element; null means uninitialised. */
  requested: boolean | null;
}

export type PreviewIntersectionObserverFactory = (
  callback: IntersectionObserverCallback,
  options: IntersectionObserverInit
) => Pick<IntersectionObserver, 'observe' | 'disconnect'>;

export interface PreviewMediaQueryList {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

export type PreviewMatchMedia = (query: string) => PreviewMediaQueryList;

export function shouldPlayPreviewVideo({
  active,
  inView,
  reducedMotion,
  hoverOnly,
  hovered,
  focused,
}: PreviewVideoPlaybackDecision): boolean {
  const interactionReady = !hoverOnly || hovered || focused;
  return active && inView && !reducedMotion && interactionReady;
}

/**
 * Applies a playback decision once per transition. Keeping rejected play
 * requests marked as requested prevents repeated autoplay attempts on renders.
 */
export function applyPreviewVideoPlayback(
  video: Pick<HTMLVideoElement, 'play' | 'pause'>,
  shouldPlay: boolean,
  state: PreviewVideoPlaybackState
): void {
  if (state.requested === shouldPlay) return;
  state.requested = shouldPlay;

  if (!shouldPlay) {
    video.pause();
    return;
  }

  try {
    void video.play().catch(() => undefined);
  } catch {
    // Some test doubles and older engines can throw synchronously. Autoplay is
    // opportunistic, so failure leaves the poster in place.
  }
}

export function cleanupPreviewVideoPlayback(
  video: Pick<HTMLVideoElement, 'pause'>,
  state: PreviewVideoPlaybackState
): void {
  video.pause();
  state.requested = null;
}

/**
 * Rewinds to the first frame and, where playback is currently allowed, starts
 * it again.
 *
 * Neither `play()` nor re-activating the clip can express this: both resume
 * wherever the clip was paused, and `applyPreviewVideoPlayback` dedupes a repeat
 * request away entirely. Marking the request as applied keeps that dedupe
 * honest — the playback effect must not fire a second `play()` for the state
 * this call has already established.
 */
export function restartPreviewVideo(
  video: Pick<HTMLVideoElement, 'currentTime' | 'play'>,
  shouldPlay: boolean,
  state: PreviewVideoPlaybackState
): void {
  try {
    video.currentTime = 0;
  } catch {
    // Assigning currentTime throws while the element has no loaded metadata. An
    // unbuffered clip is already sitting on its first frame, so nothing is lost.
  }

  if (!shouldPlay) return;
  state.requested = true;

  try {
    void video.play().catch(() => undefined);
  } catch {
    // Same contract as applyPreviewVideoPlayback: playback is opportunistic.
  }
}

export function syncPreviewVideoMuted(
  video: Pick<HTMLVideoElement, 'muted'>,
  muted: boolean
): void {
  video.muted = muted;
}

/**
 * Observes a video continuously so scrolling off-screen pauses it. A null
 * factory explicitly selects the no-IntersectionObserver fallback for tests.
 */
export function observePreviewVideoVisibility(
  target: Element,
  onChange: (inView: boolean) => void,
  observerFactory?: PreviewIntersectionObserverFactory | null
): () => void {
  const factory =
    observerFactory === undefined
      ? typeof IntersectionObserver === 'undefined'
        ? null
        : (
            callback: IntersectionObserverCallback,
            options: IntersectionObserverInit
          ) => new IntersectionObserver(callback, options)
      : observerFactory;

  if (!factory) {
    onChange(true);
    return () => undefined;
  }

  const observer = factory(
    (entries) => {
      const entry = entries.find((candidate) => candidate.target === target);
      if (entry) onChange(entry.isIntersecting);
    },
    { threshold: 0.1 }
  );
  observer.observe(target);

  return () => observer.disconnect();
}

export function watchPreviewVideoReducedMotion(
  onChange: (reducedMotion: boolean) => void,
  matchMediaOverride?: PreviewMatchMedia | null
): () => void {
  const matchMedia =
    matchMediaOverride === undefined
      ? typeof window === 'undefined' || typeof window.matchMedia !== 'function'
        ? null
        : window.matchMedia.bind(window)
      : matchMediaOverride;

  if (!matchMedia) {
    onChange(false);
    return () => undefined;
  }

  const query = matchMedia(REDUCED_MOTION_QUERY);
  const sync = () => onChange(query.matches);
  sync();
  query.addEventListener('change', sync);
  return () => query.removeEventListener('change', sync);
}

export interface PreviewVideoProps
  extends Omit<
    VideoHTMLAttributes<HTMLVideoElement>,
    | 'aria-label'
    | 'autoPlay'
    | 'loop'
    | 'muted'
    | 'onBlur'
    | 'onFocus'
    | 'onPointerEnter'
    | 'onPointerLeave'
    | 'playsInline'
    | 'poster'
    | 'preload'
    | 'src'
  > {
  src: string;
  poster: string;
  label: string;
  active?: boolean;
  muted?: boolean;
  /**
   * Play only while the element itself is hovered or focused. Use it when the
   * video *is* the interactive target; a clip nested inside a link or button
   * must instead take that ancestor's hover/focus state through `active`, since
   * focus events bubble up and never reach a descendant.
   */
  hoverOnly?: boolean;
  /**
   * Bump to rewind to the first frame and replay. The showcase hand-off has to
   * *restart* the reel every time the visitor scrolls back down into it, which
   * neither `active` nor a repeat `play()` can express — both resume mid-clip.
   */
  restartKey?: number;
  /**
   * How long an ineligible clip is left running before it is actually paused.
   * A clip that is crossfading out is still on screen, and pausing on the
   * fade's first frame freezes the picture in full view. Defaults to 0, which
   * pauses immediately.
   */
  pauseDelayMs?: number;
}

/** Native homepage preview video with one shared playback policy. */
export function PreviewVideo({
  src,
  poster,
  label,
  active = true,
  muted = true,
  hoverOnly = false,
  restartKey,
  pauseDelayMs = 0,
  ...videoProps
}: PreviewVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playbackState = useRef<PreviewVideoPlaybackState>({ requested: null });
  /* Seeded to the incoming value so mounting is never itself a restart. */
  const appliedRestartKey = useRef(restartKey);
  const [inView, setInView] = useState(false);
  /*
   * Latched on the first intersection and never cleared. The homepage mounts
   * ~45 of these at once, so `preload` stays at `none` until a clip is actually
   * reachable — otherwise every one of them fetches metadata on load, which is
   * exactly the eager-fetch storm the visibility gate exists to avoid. Once a
   * clip has been seen its buffer is worth keeping, so scrolling away only
   * pauses playback.
   */
  const [everInView, setEverInView] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  const handleVisibilityChange = useCallback((visible: boolean) => {
    setInView(visible);
    if (visible) setEverInView(true);
  }, []);

  useEffect(() => watchPreviewVideoReducedMotion(setReducedMotion), []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    return observePreviewVideoVisibility(video, handleVisibilityChange);
  }, [handleVisibilityChange]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) syncPreviewVideoMuted(video, muted);
  }, [muted]);

  const shouldPlay = shouldPlayPreviewVideo({
    active,
    inView,
    reducedMotion,
    hoverOnly,
    hovered,
    focused,
  });

  /*
   * Declared ahead of the playback effect on purpose. Restarting marks the play
   * request as applied, so the playback effect below dedupes its own `play()`
   * away and the clip starts exactly once, from its first frame, on a render
   * that both re-activates the clip and asks for a restart.
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video || appliedRestartKey.current === restartKey) return;
    appliedRestartKey.current = restartKey;
    restartPreviewVideo(video, shouldPlay, playbackState.current);
  }, [restartKey, shouldPlay]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const state = playbackState.current;

    if (shouldPlay || pauseDelayMs <= 0) {
      applyPreviewVideoPlayback(video, shouldPlay, state);
      return;
    }

    // Deferred pause. Re-running this effect *is* the reference's "still
    // inactive?" re-check: if the clip became eligible again inside the window,
    // cleanup clears the timer and playback never broke in the first place.
    const timer = window.setTimeout(() => {
      applyPreviewVideoPlayback(video, false, state);
    }, pauseDelayMs);
    return () => window.clearTimeout(timer);
  }, [shouldPlay, pauseDelayMs]);

  useEffect(() => {
    const video = videoRef.current;
    const state = playbackState.current;
    if (!video) return;
    return () => cleanupPreviewVideoPlayback(video, state);
  }, []);

  return (
    <video
      {...videoProps}
      ref={videoRef}
      /* An empty clip (no showcase media configured) shows the poster only. */
      src={src || undefined}
      poster={poster}
      muted={muted}
      loop
      playsInline
      preload={src && everInView ? 'metadata' : 'none'}
      aria-label={label}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    />
  );
}
