/**
 * Timeline geometry for dragging and trimming clips within one track.
 *
 * Snap targets are the timeline origin, the playhead and both edges of every
 * other clip. While dragging, either edge of the moving clip may lock onto a
 * target, so a clip can butt against its neighbour from the left or the right.
 */
import type { DirectorClip } from '@/shared/contracts/director';

import { SNAP_THRESHOLD_PX, clipDurationMs, clipTimelineEndMs } from './timeline-model';

export type SnapPointType = 'timeline-start' | 'playhead' | 'clip-start' | 'clip-end';

export interface SnapPoint {
  timeMs: number;
  type: SnapPointType;
}

/** Positions a clip edge can lock onto, excluding the clip being moved. */
export function collectSnapPoints(clips: DirectorClip[], playheadMs: number, excludeClipId: string | null): SnapPoint[] {
  const edges = clips
    .filter((clip) => clip.id !== excludeClipId)
    .flatMap((clip): SnapPoint[] => [
      { timeMs: clip.timelineStartMs, type: 'clip-start' },
      { timeMs: clipTimelineEndMs(clip), type: 'clip-end' },
    ]);
  return [{ timeMs: 0, type: 'timeline-start' }, { timeMs: playheadMs, type: 'playhead' }, ...edges];
}

export interface SnapResult {
  startMs: number;
  snapped: boolean;
  /** Where to draw the snap guide; null when nothing snapped. */
  indicatorMs: number | null;
}

/**
 * Adjusts a proposed start so that the clip's leading or trailing edge sits
 * exactly on the nearest target within `thresholdPx` on screen. A result that
 * would start before zero does not count as a snap.
 */
export function snapStart(
  rawStartMs: number,
  durationMs: number,
  points: SnapPoint[],
  pxPerSec: number,
  thresholdPx: number = SNAP_THRESHOLD_PX
): SnapResult {
  const reachMs = (thresholdPx * 1000) / Math.max(1, pxPerSec);
  let winner: { startMs: number; at: number; gap: number } | undefined;

  for (const { timeMs } of points) {
    // Leading edge on the target, or trailing edge on the target.
    for (const startMs of [timeMs, timeMs - durationMs]) {
      const gap = Math.abs(startMs - rawStartMs);
      if (gap <= reachMs && (!winner || gap < winner.gap)) winner = { startMs, at: timeMs, gap };
    }
  }

  return winner && winner.startMs >= 0
    ? { startMs: winner.startMs, snapped: true, indicatorMs: winner.at }
    : { startMs: Math.max(0, rawStartMs), snapped: false, indicatorMs: null };
}

const intersects = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && bStart < aEnd;

/** True when [startMs, startMs + durationMs) would overlap another clip in the track. */
export function overlapsExisting(clips: DirectorClip[], clipId: string, startMs: number, durationMs: number): boolean {
  return clips.some(
    (other) =>
      other.id !== clipId && intersects(startMs, startMs + durationMs, other.timelineStartMs, clipTimelineEndMs(other))
  );
}

/** Rounding slack when comparing neighbouring edges, in ms. */
const EDGE_SLACK_MS = 10;

/** End of the closest clip before `startMs` (lower bound for trimming the left edge). */
export function prevClipEndMs(clips: DirectorClip[], clipId: string, startMs: number): number {
  return clips
    .filter((other) => other.id !== clipId)
    .map(clipTimelineEndMs)
    .filter((end) => end <= startMs + EDGE_SLACK_MS)
    .reduce((latest, end) => Math.max(latest, end), 0);
}

/** Start of the closest clip after `startMs` (upper bound for trimming the right edge); Infinity if none. */
export function nextClipStartMs(clips: DirectorClip[], clipId: string, startMs: number): number {
  return clips
    .filter((other) => other.id !== clipId && other.timelineStartMs >= startMs - EDGE_SLACK_MS)
    .reduce((earliest, other) => Math.min(earliest, other.timelineStartMs), Number.POSITIVE_INFINITY);
}

/**
 * Where a clip dropped at `pointerMs` lands when reordering a packed track:
 * right after the last clip whose midpoint the pointer has passed, or at 0.
 */
export function reorderInsertionMs(ordered: DirectorClip[], draggedId: string, pointerMs: number): number | null {
  let landing = 0;
  for (const clip of ordered) {
    if (clip.id === draggedId) continue;
    if (pointerMs >= clip.timelineStartMs + clipDurationMs(clip) / 2) landing = clipTimelineEndMs(clip);
  }
  return landing;
}
