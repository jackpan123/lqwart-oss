import type { DirectorClip } from '@/shared/contracts/director';
import {
  clipEditState,
  type ClipEditState,
  type DirectorClipEdit,
} from '@/shared/contracts/director-clip-edit';

import { directorClipDurationMs } from './director-timeline-timing';

/** Source-window edits reuse media; they never alter the original shot or submit jobs. */
export function planInlineVideoEdit({
  kind,
  clip,
  shotId,
  url,
  totalMs,
  splitMs,
  clips,
  leftId,
  rightId,
  volume = 1,
}: {
  kind: 'split' | 'audio';
  clip?: DirectorClip;
  shotId: string;
  url: string;
  totalMs: number;
  splitMs: number;
  clips: DirectorClip[];
  leftId: string;
  rightId: string;
  volume?: number;
}): DirectorClipEdit {
  const expected = clip ? clipEditState(clip) : null;
  const start = Math.max(
    0,
    ...clips
      .filter((c) => c.trackId.endsWith(':video'))
      .map((c) => c.timelineStartMs + directorClipDurationMs(c))
  );
  const base: ClipEditState = expected ?? {
    track: 'video',
    kind: 'shot',
    shotId,
    timelineStartMs: start,
    sourceInMs: 0,
    sourceOutMs: totalMs,
    speed: 1,
    volume,
  };
  const sourceIn = base.sourceInMs ?? 0;
  const sourceOut = base.sourceOutMs ?? totalMs;
  if (sourceIn < 0 || sourceOut > totalMs || sourceIn >= sourceOut)
    throw new Error('invalid source range');
  const id = clip?.id ?? leftId;
  if (kind === 'split') {
    if (splitMs - sourceIn < 100 || sourceOut - splitMs < 100)
      throw new Error('both halves require 100ms');
    const leftDuration = Math.round((splitMs - sourceIn) / base.speed);
    const rightDuration = Math.round((sourceOut - splitMs) / base.speed);
    return {
      changes: [
        {
          id,
          expected,
          next: {
            ...base,
            sourceInMs: sourceIn,
            sourceOutMs: splitMs,
            durationMs: leftDuration,
          },
        },
        {
          id: rightId,
          expected: null,
          next: {
            ...base,
            timelineStartMs: base.timelineStartMs + leftDuration,
            sourceInMs: splitMs,
            sourceOutMs: sourceOut,
            durationMs: rightDuration,
          },
        },
      ],
    };
  }
  if (base.volume === 0) throw new Error('clip is already silent');
  return {
    changes: [
      {
        id,
        expected,
        next: {
          ...base,
          sourceInMs: sourceIn,
          sourceOutMs: sourceOut,
          volume: 0,
        },
      },
      {
        id: rightId,
        expected: null,
        next: {
          track: 'vo',
          kind: 'resource',
          resourceUrl: url,
          resourceType: 'audio',
          timelineStartMs: base.timelineStartMs,
          sourceInMs: sourceIn,
          sourceOutMs: sourceOut,
          durationMs: Math.round((sourceOut - sourceIn) / base.speed),
          speed: base.speed,
          volume: base.volume,
        },
      },
    ],
  };
}
