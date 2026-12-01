import type { DirectorClip } from '@/shared/contracts/director';

export interface DirectorClipTiming {
  durationMs?: number | null;
  sourceInMs?: number | null;
  sourceOutMs?: number | null;
  speed?: number;
}

/** Source windows are authoritative for timed media; stills and text use holds. */
export function directorClipDurationMs(
  clip: DirectorClipTiming,
  fallbackMs = 3000
): number {
  if (clip.sourceOutMs != null) {
    return Math.max(
      0,
      Math.round(
        (clip.sourceOutMs - (clip.sourceInMs ?? 0)) / (clip.speed ?? 1)
      )
    );
  }
  return Math.max(0, clip.durationMs ?? fallbackMs);
}

export function directorClipSourceTimeMs(
  clip: DirectorClipTiming & { timelineStartMs: number },
  timelineMs: number
): number {
  return (
    (clip.sourceInMs ?? 0) +
    Math.max(0, timelineMs - clip.timelineStartMs) * (clip.speed ?? 1)
  );
}

/** Changing speed preserves the selected source, including audio without an out point. */
export function directorClipSpeedPatch(
  clip: DirectorClipTiming,
  speed: number
): {
  sourceInMs: number;
  sourceOutMs: number;
  speed: number;
  durationMs: number;
} | null {
  if (clip.sourceOutMs == null && clip.durationMs == null) return null;
  const sourceInMs = clip.sourceInMs ?? 0;
  const sourceOutMs =
    clip.sourceOutMs ??
    Math.round(sourceInMs + clip.durationMs! * (clip.speed ?? 1));
  return {
    sourceInMs,
    sourceOutMs,
    speed,
    durationMs: Math.max(1, Math.round((sourceOutMs - sourceInMs) / speed)),
  };
}

/** Later starts overlay earlier starts; equal starts retain saved input order. */
export function directorClipsInLayerOrder<
  T extends { timelineStartMs: number },
>(clips: readonly T[]): T[] {
  return clips
    .map((clip, index) => ({ clip, index }))
    .sort(
      (a, b) =>
        a.clip.timelineStartMs - b.clip.timelineStartMs || a.index - b.index
    )
    .map(({ clip }) => clip);
}

/** Same topmost picture as the export overlay stack; gaps remain empty. */
export function directorPictureClipAt<
  T extends DirectorClipTiming & { timelineStartMs: number },
>(clips: readonly T[], timelineMs: number): T | null {
  let shown: T | null = null;
  for (const clip of directorClipsInLayerOrder(clips)) {
    if (
      timelineMs >= clip.timelineStartMs &&
      timelineMs < clip.timelineStartMs + directorClipDurationMs(clip)
    )
      shown = clip;
  }
  return shown;
}

/** Still holds have no source window; timed resources advance their source on left trim. */
export function directorResourceLeftTrimPatch(
  clip: DirectorClip,
  deltaMs: number
) {
  return {
    timelineStartMs: Math.max(0, Math.round(clip.timelineStartMs + deltaMs)),
    durationMs: Math.round(directorClipDurationMs(clip) - deltaMs),
    ...(clip.kind === 'resource' && clip.resourceType !== 'image'
      ? {
          sourceInMs: Math.max(
            0,
            Math.round((clip.sourceInMs ?? 0) + deltaMs * (clip.speed || 1))
          ),
        }
      : {}),
  };
}

/** Preview one scene using the saved edit, including crossing audio and captions. */
export function directorScenePreviewClips(
  clips: DirectorClip[],
  shotIds: ReadonlySet<string>,
  videoTrackId: string,
  sceneWindow?: { sceneStartMs: number; targetDurationMs: number } | null
): DirectorClip[] {
  const pictures = clips.filter(
    (clip) =>
      clip.trackId === videoTrackId && clip.shotId && shotIds.has(clip.shotId)
  );
  if (!sceneWindow && pictures.length === 0) return [];
  const start =
    sceneWindow?.sceneStartMs ??
    Math.min(...pictures.map((clip) => clip.timelineStartMs));
  const end = sceneWindow
    ? start + sceneWindow.targetDurationMs
    : Math.max(
        ...pictures.map(
          (clip) => clip.timelineStartMs + directorClipDurationMs(clip)
        )
      );
  // Sort before clipping: two crossing layers may both rebase to zero, but
  // their original stacking order must still match the full export.
  return directorClipsInLayerOrder(clips).flatMap((clip) => {
    const from = Math.max(start, clip.timelineStartMs);
    const to = Math.min(
      end,
      clip.timelineStartMs + directorClipDurationMs(clip)
    );
    if (to <= from) return [];
    const timed = clip.kind !== 'text' && clip.kind !== 'filter' && clip.resourceType !== 'image';
    const sourceInMs = directorClipSourceTimeMs(clip, from);
    return [
      {
        ...clip,
        timelineStartMs: from - start,
        durationMs: to - from,
        ...(timed
          ? { sourceInMs, sourceOutMs: sourceInMs + (to - from) * clip.speed }
          : { sourceInMs: null, sourceOutMs: null }),
      },
    ];
  });
}
