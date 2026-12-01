import { requestHash } from '@/platform/kernel/ids';
import type { ExportSnapshot } from '@/platform/render/ffmpeg-plan';

import type { DirectorQualityShotWindow } from '@/shared/contracts/director-quality';
import { directorExportVisual } from '@/shared/contracts/director-visual';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

import type { DirectorQualityDialogueLine } from './director-quality-dialogue';

/** Renderers ignore this provenance; reviews include it in their content hash. */
export interface DirectorQualitySnapshot extends ExportSnapshot {
  directorQuality?: {
    version: 1 | 2;
    storyId: string;
    selectedVersions: {
      clipId?: string;
      shotId: string;
      versionId: string | null;
      currentSpecRevisionId?: string | null;
      versionSpecRevisionId?: string | null;
    }[];
    shots: DirectorQualityShotWindow[];
    clips: { id: string; shotId: string | null; kind: string }[];
    dialogue?: DirectorQualityDialogueLine[];
  };
}

export function readDirectorQualitySnapshot(
  value: unknown
): DirectorQualitySnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as DirectorQualitySnapshot;
  return snapshot.format &&
    ['video', 'bgm', 'vo', 'captions'].every((key) =>
      Array.isArray((value as Record<string, unknown>)[key])
    )
    ? snapshot
    : null;
}

export function directorQualityFingerprint(
  snapshot: ExportSnapshot
): Promise<string> {
  return requestHash({ version: 2, snapshot });
}

/** Pure render-equivalent scene cut, shared by legacy review and final export. */
export function directorSceneSlice(
  snapshot: ExportSnapshot,
  start: number,
  end: number
) {
  const timed = (clip: {
    timelineStartMs: number;
    sourceInMs?: number | null;
    sourceOutMs?: number | null;
    durationMs?: number | null;
    speed?: number;
  }) => {
    const from = Math.max(start, clip.timelineStartMs);
    const to = Math.min(
      end,
      clip.timelineStartMs + directorClipDurationMs(clip, 0)
    );
    if (to <= from) return null;
    const speed = clip.speed ?? 1;
    const sourceInMs =
      (clip.sourceInMs ?? 0) + (from - clip.timelineStartMs) * speed;
    return {
      timelineStartMs: from - start,
      sourceInMs,
      sourceOutMs: sourceInMs + (to - from) * speed,
      speed,
    };
  };
  return {
    format: snapshot.format,
    ...(snapshot.soundBeds
      ? {
          soundBeds: snapshot.soundBeds.flatMap((bed) => {
            const from = Math.max(start, bed.timelineStartMs),
              to = Math.min(end, bed.timelineStartMs + bed.durationMs);
            return to > from
              ? [
                  {
                    ...bed,
                    timelineStartMs: from - start,
                    durationMs: to - from,
                  },
                ]
              : [];
          }),
        }
      : {}),
    video: snapshot.video.flatMap((clip) => {
      const time = timed(clip);
      return time
        ? [
            {
              ...time,
              ...directorExportVisual({ visual: clip.visual }),
              url: clip.url,
              mediaType: clip.mediaType ?? 'video',
              volume: clip.volume,
              hasAudio: clip.hasAudio !== false,
            },
          ]
        : [];
    }),
    bgm: snapshot.bgm.flatMap((clip) => {
      const time = timed(clip);
      return time ? [{ ...time, url: clip.url, volume: clip.volume }] : [];
    }),
    vo: snapshot.vo.flatMap((clip) => {
      const time = timed(clip);
      return time ? [{ ...time, url: clip.url, volume: clip.volume }] : [];
    }),
    ...(snapshot.filters
      ? {
          filters: snapshot.filters.flatMap((clip) => {
            const from = Math.max(start, clip.timelineStartMs),
              to = Math.min(end, clip.timelineStartMs + clip.durationMs);
            return to > from
              ? [
                  {
                    ...clip,
                    timelineStartMs: from - start,
                    durationMs: to - from,
                  },
                ]
              : [];
          }),
        }
      : {}),
    captions: snapshot.captions.flatMap((clip) => {
      const from = Math.max(start, clip.timelineStartMs);
      const to = Math.min(end, clip.timelineStartMs + clip.durationMs);
      return to > from
        ? [{ ...clip, timelineStartMs: from - start, durationMs: to - from }]
        : [];
    }),
  };
}
