/**
 * Director 时间线 clip 读写面(P5a,0058)。
 *
 * 纪律沿 director-board.ts:属主校验在 where、软删 deleted_at、同轨排序
 * 分数索引(safeKeyBetween 并发降级)。轨不建表:track_id =
 * `{storyId}:{track}` 现拼,读面按 story 全量返回(单 story clip 量小,
 * 导出与 NLE UI 都要整条时间线)。shot_id 是裸指针,读面不校验悬空
 * (镜头删掉后 clip 留在轨上,UI/导出各自跳过)。
 */
import 'server-only';

import { and, asc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorClip,
  directorShot,
  directorShotVersion,
  directorStory,
} from '@/config/db/schema';
import {
  DirectorClipCreateInput,
  directorTrackId,
  type DirectorCaptionStyle,
  type DirectorClip,
  type DirectorClipPatchInput,
  type DirectorClipPosition,
} from '@/shared/contracts/director';
import { getUuid } from '@/shared/lib/hash';

import { getDirectorStory } from './director';
import { byOrder, safeKeyBetween } from './director-board';

export const DIRECTOR_CLIP_MAX = 1000;

interface ClipRow {
  id: string;
  trackId: string;
  kind: string;
  shotId: string | null;
  resourceUrl: string | null;
  resourceType: string | null;
  sortOrder: string;
  timelineStartMs: number;
  durationMs: number | null;
  sourceInMs: number | null;
  sourceOutMs: number | null;
  speed: number;
  volume: number;
  text: string | null;
  style: unknown;
  position: unknown;
}

const clipSelection = {
  id: directorClip.id,
  trackId: directorClip.trackId,
  kind: directorClip.kind,
  shotId: directorClip.shotId,
  resourceUrl: directorClip.resourceUrl,
  resourceType: directorClip.resourceType,
  sortOrder: directorClip.sortOrder,
  timelineStartMs: directorClip.timelineStartMs,
  durationMs: directorClip.durationMs,
  sourceInMs: directorClip.sourceInMs,
  sourceOutMs: directorClip.sourceOutMs,
  speed: directorClip.speed,
  volume: directorClip.volume,
  text: directorClip.text,
  style: directorClip.style,
  position: directorClip.position,
};

function toContract(row: ClipRow): DirectorClip {
  return {
    id: row.id,
    trackId: row.trackId,
    kind:
      row.kind === 'filter'
        ? 'filter'
        : row.kind === 'resource'
          ? 'resource'
          : row.kind === 'text'
            ? 'text'
            : 'shot',
    order: row.sortOrder,
    shotId: row.shotId,
    resourceUrl: row.resourceUrl,
    resourceType: row.resourceType,
    timelineStartMs: row.timelineStartMs,
    durationMs: row.durationMs,
    sourceInMs: row.sourceInMs,
    sourceOutMs: row.sourceOutMs,
    speed: row.speed,
    volume: row.volume,
    text: row.text,
    style: (row.style ?? null) as DirectorCaptionStyle | null,
    position: (row.position ?? null) as DirectorClipPosition | null,
  };
}

const notDeleted = isNull(directorClip.deletedAt);

export async function listDirectorClips(
  userId: string,
  storyId: string
): Promise<DirectorClip[] | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;
  const rows = (await db()
    .select(clipSelection)
    .from(directorClip)
    .where(
      and(
        eq(directorClip.storyId, storyId),
        eq(directorClip.userId, userId),
        notDeleted
      )
    )
    .orderBy(asc(directorClip.trackId))) as ClipRow[];
  return rows
    .map((row) => ({ ...row, sortOrder: row.sortOrder }))
    .sort((a, b) =>
      a.trackId !== b.trackId ? (a.trackId < b.trackId ? -1 : 1) : byOrder(a, b)
    )
    .map(toContract);
}

async function trackSiblings(
  userId: string,
  trackId: string,
  database: any = db()
): Promise<{ id: string; sortOrder: string }[]> {
  const rows = (await database
    .select({ id: directorClip.id, sortOrder: directorClip.sortOrder })
    .from(directorClip)
    .where(
      and(
        eq(directorClip.trackId, trackId),
        eq(directorClip.userId, userId),
        notDeleted
      )
    )) as { id: string; sortOrder: string }[];
  return rows.sort(byOrder);
}

export async function createDirectorClip(
  userId: string,
  storyId: string,
  input: DirectorClipCreateInput,
  options: { database?: any; clipId?: string } = {}
): Promise<string | null> {
  // UI routes and agent tools share this validation, including explicit still holds.
  const parsed = DirectorClipCreateInput.safeParse(input);
  if (!parsed.success) return null;
  input = parsed.data;
  const database = options.database ?? db();
  const [story] = await database
    .select({ id: directorStory.id })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.userId, userId),
        eq(directorStory.id, storyId),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  if (!story) return null;

  const all = (await database
    .select({ id: directorClip.id })
    .from(directorClip)
    .where(
      and(
        eq(directorClip.storyId, storyId),
        eq(directorClip.userId, userId),
        notDeleted
      )
    )) as { id: string }[];
  if (all.length >= DIRECTOR_CLIP_MAX) return null;

  const trackId = directorTrackId(storyId, input.track);
  const siblings = await trackSiblings(userId, trackId, database);
  let sortOrder: string;
  if (input.afterClipId) {
    const idx = siblings.findIndex((s) => s.id === input.afterClipId);
    if (idx === -1) return null;
    sortOrder = safeKeyBetween(
      siblings[idx].sortOrder,
      siblings[idx + 1]?.sortOrder ?? null,
      siblings
    );
  } else {
    sortOrder = safeKeyBetween(
      siblings.length ? siblings[siblings.length - 1].sortOrder : null,
      null,
      siblings
    );
  }

  // A lip-synced shot using the separate VO track must stay silent when added
  // after reconciliation too; otherwise the same voice plays twice on export.
  let volume = input.volume;
  if (input.track === 'video' && input.kind === 'shot' && input.shotId) {
    const [active] = await database
      .select({ metadata: directorShotVersion.resourceMetadata })
      .from(directorShot)
      .innerJoin(
        directorShotVersion,
        eq(directorShot.activeVersionId, directorShotVersion.id)
      )
      .where(
        and(
          eq(directorShot.id, input.shotId),
          eq(directorShot.userId, userId),
          eq(directorShot.storyId, storyId),
          isNull(directorShot.deletedAt),
          isNull(directorShotVersion.deletedAt)
        )
      )
      .limit(1);
    if (
      (active?.metadata as Record<string, unknown> | null)
        ?.dialogueAudioTrack === 'vo'
    )
      volume = 0;
  }

  const clipId = options.clipId ?? `dcl_${getUuid()}`;
  await database.insert(directorClip).values({
    id: clipId,
    userId,
    storyId,
    trackId,
    kind: input.kind,
    shotId: input.shotId ?? null,
    resourceUrl: input.resourceUrl ?? null,
    resourceType: input.resourceType ?? null,
    sortOrder,
    timelineStartMs: input.timelineStartMs,
    durationMs: input.durationMs ?? null,
    sourceInMs: input.sourceInMs ?? null,
    sourceOutMs: input.sourceOutMs ?? null,
    speed: input.speed,
    volume,
    text: input.text ?? null,
    style: input.style ?? null,
    position: input.position ?? null,
  });
  return clipId;
}

export async function patchDirectorClip(
  userId: string,
  clipId: string,
  input: DirectorClipPatchInput
): Promise<boolean> {
  const [row] = (await db()
    .select({
      id: directorClip.id,
      trackId: directorClip.trackId,
      resourceType: directorClip.resourceType,
      kind: directorClip.kind,
    })
    .from(directorClip)
    .where(
      and(
        eq(directorClip.id, clipId),
        eq(directorClip.userId, userId),
        notDeleted
      )
    )
    .limit(1)) as {
    id: string;
    trackId: string;
    resourceType: string | null;
    kind: string;
  }[];
  if (!row) return false;
  if (
    (row.resourceType === 'image' || row.kind === 'filter') &&
    (input.sourceInMs !== undefined ||
      input.sourceOutMs !== undefined ||
      (input.speed !== undefined && input.speed !== 1))
  )
    return false;

  if (row.kind === 'filter' && input.style !== undefined && !input.style.filter)
    return false;
  const patch: Record<string, unknown> = {};
  if (input.timelineStartMs !== undefined)
    patch.timelineStartMs = input.timelineStartMs;
  if (input.durationMs !== undefined) patch.durationMs = input.durationMs;
  if (input.sourceInMs !== undefined) patch.sourceInMs = input.sourceInMs;
  if (input.sourceOutMs !== undefined) patch.sourceOutMs = input.sourceOutMs;
  if (input.speed !== undefined) patch.speed = input.speed;
  if (input.volume !== undefined) patch.volume = input.volume;
  if (input.text !== undefined) patch.text = input.text;
  if (input.style !== undefined) patch.style = input.style;
  if (input.position !== undefined) patch.position = input.position;

  if (input.beforeClipId !== undefined || input.afterClipId !== undefined) {
    const siblings = (await trackSiblings(userId, row.trackId)).filter(
      (s) => s.id !== clipId
    );
    let anchorIdx = -1;
    let before: string | null = null;
    let after: string | null = null;
    if (input.afterClipId) {
      anchorIdx = siblings.findIndex((s) => s.id === input.afterClipId);
      if (anchorIdx === -1) return false;
      before = siblings[anchorIdx].sortOrder;
      after = siblings[anchorIdx + 1]?.sortOrder ?? null;
    } else if (input.beforeClipId) {
      anchorIdx = siblings.findIndex((s) => s.id === input.beforeClipId);
      if (anchorIdx === -1) return false;
      before = siblings[anchorIdx - 1]?.sortOrder ?? null;
      after = siblings[anchorIdx].sortOrder;
    } else {
      // 两锚都显式为 null = 追加轨尾。
      before = siblings.length ? siblings[siblings.length - 1].sortOrder : null;
      after = null;
    }
    patch.sortOrder = safeKeyBetween(before, after, siblings);
  }

  if (Object.keys(patch).length === 0) return false;
  const updated = await db()
    .update(directorClip)
    .set(patch)
    .where(
      and(
        eq(directorClip.id, clipId),
        eq(directorClip.userId, userId),
        notDeleted
      )
    )
    .returning({ id: directorClip.id });
  return updated.length > 0;
}

export async function softDeleteDirectorClip(
  userId: string,
  clipId: string
): Promise<boolean> {
  const updated = await db()
    .update(directorClip)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(directorClip.id, clipId),
        eq(directorClip.userId, userId),
        notDeleted
      )
    )
    .returning({ id: directorClip.id });
  return updated.length > 0;
}
