/**
 * 时间轴轨道开关的读写面(0077)。
 *
 * `useState`,刷新即丢。
 *
 * ## 懒建行
 *
 * 四条轨的**默认值写在代码里**(全开),库里一行都不预种。用户真拨了某轨
 * 才 upsert 出那一行,读面把有的行覆盖到默认上。好处:
 * - 老 story 不被追写(建 story 的链路一个字都不用改);
 * - 「点第 2 轨」和「点第 4 轨」落库确实是两条不同的行 —— 不是装饰开关。
 *
 * 属主校验沿 director-clip.ts 的纪律:先 `getDirectorStory` 过一次属主,
 * 拿不到就当 story 不存在(别人的 id 与不存在同为 null)。
 */
import 'server-only';

import { and, eq } from 'drizzle-orm';

import { directorTimelineTrack } from '@/config/db/schema';
import { db } from '@/core/db';
import {
  DIRECTOR_TRACK_NAMES,
  directorTrackId,
  type DirectorTimelineTrackPatchInput,
  type DirectorTimelineTrackState,
  type DirectorTrackName,
} from '@/shared/contracts/director';
import { getUuid } from '@/shared/lib/hash';

import { getDirectorStory } from './director';

interface TrackRow {
  trackId: string;
  muted: boolean;
  hidden: boolean;
}

/** 四条轨的出厂值:全开。库里的行只覆盖它。 */
function defaultsFor(storyId: string): DirectorTimelineTrackState[] {
  return DIRECTOR_TRACK_NAMES.map((track) => ({
    track,
    trackId: directorTrackId(storyId, track),
    muted: false,
    hidden: false,
  }));
}

/** `{storyId}:{track}` 反解;不是本 story 的轨、或轨名不认识都返回 null。 */
export function parseDirectorTrackId(
  trackId: string
): { storyId: string; track: DirectorTrackName } | null {
  const sep = trackId.lastIndexOf(':');
  if (sep <= 0) return null;
  const storyId = trackId.slice(0, sep);
  const track = trackId.slice(sep + 1);
  if (!(DIRECTOR_TRACK_NAMES as readonly string[]).includes(track)) return null;
  return { storyId, track: track as DirectorTrackName };
}

export async function listDirectorTimelineTracks(
  userId: string,
  storyId: string
): Promise<DirectorTimelineTrackState[] | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;
  const rows = (await db()
    .select({
      trackId: directorTimelineTrack.trackId,
      muted: directorTimelineTrack.muted,
      hidden: directorTimelineTrack.hidden,
    })
    .from(directorTimelineTrack)
    .where(
      and(
        eq(directorTimelineTrack.storyId, storyId),
        eq(directorTimelineTrack.userId, userId)
      )
    )) as TrackRow[];
  const byId = new Map(rows.map((row) => [row.trackId, row]));
  return defaultsFor(storyId).map((track) => {
    const row = byId.get(track.trackId);
    return row ? { ...track, muted: row.muted, hidden: row.hidden } : track;
  });
}

/**
 * 拨一条轨的开关。行不存在就建(upsert on track_id),存在就只改传进来的
 * 那几位 —— `muted` 与 `hidden` 各自独立,拨其中一位不会把另一位抹回默认。
 */
export async function patchDirectorTimelineTrack(
  userId: string,
  trackId: string,
  input: DirectorTimelineTrackPatchInput
): Promise<DirectorTimelineTrackState | null> {
  const parsed = parseDirectorTrackId(trackId);
  if (!parsed) return null;
  const story = await getDirectorStory(userId, parsed.storyId);
  if (!story) return null;

  const patch: { muted?: boolean; hidden?: boolean } = {};
  if (input.muted !== undefined) patch.muted = input.muted;
  if (input.hidden !== undefined) patch.hidden = input.hidden;
  if (Object.keys(patch).length === 0) return null;

  const [row] = (await db()
    .insert(directorTimelineTrack)
    .values({
      id: `dtt_${getUuid()}`,
      userId,
      storyId: parsed.storyId,
      trackId,
      muted: patch.muted ?? false,
      hidden: patch.hidden ?? false,
    })
    .onConflictDoUpdate({
      target: directorTimelineTrack.trackId,
      set: { ...patch, updatedAt: new Date() },
    })
    .returning({
      trackId: directorTimelineTrack.trackId,
      muted: directorTimelineTrack.muted,
      hidden: directorTimelineTrack.hidden,
    })) as TrackRow[];
  if (!row) return null;
  return {
    track: parsed.track,
    trackId: row.trackId,
    muted: row.muted,
    hidden: row.hidden,
  };
}
