/**
 * 在一条 clip 改了长度/位置之后,把它后面的所有 clip 依次贴紧,不留空洞。
 **/
import type { DirectorClip } from '@/shared/contracts/director';

import { clipDurationMs, clipTimelineEndMs } from './timeline-model';
import type { TimelineTrackKey } from './timeline-model';

/** 只有主视频轨吃涟漪。 */
export function rippleAppliesTo(track: TimelineTrackKey): boolean {
  return track === 'video';
}

export interface RippleUpdate {
  clipId: string;
  timelineStartMs: number;
}

/**
 * 求「被改动的那条之后」需要跟移的 clip 列表。
 *
 * @param trackClips 同一条轨上的所有 clip(顺序无所谓,内部按起点排)
 * @param changed    已经带着新几何的那条(调用方先把 draft 合并进去)
 */
export function rippleUpdates(
  trackClips: DirectorClip[],
  changed: DirectorClip
): RippleUpdate[] {
  const ordered = [...trackClips]
    .map((c) => (c.id === changed.id ? changed : c))
    .sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  const index = ordered.findIndex((c) => c.id === changed.id);
  if (index === -1) return [];

  const updates: RippleUpdate[] = [];
  let cursor = clipTimelineEndMs(ordered[index]);
  for (let i = index + 1; i < ordered.length; i++) {
    const clip = ordered[i];
    if (clip.timelineStartMs !== cursor) {
      updates.push({ clipId: clip.id, timelineStartMs: cursor });
    }
    cursor = cursor + clipDurationMs(clip);
  }
  return updates;
}
