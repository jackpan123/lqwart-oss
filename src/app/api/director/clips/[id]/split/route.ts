/**
 * POST /api/director/clips/[id]/split —— 在播放头处切开一条 clip。
 *
 * - 播放头必须**严格落在** clip 内,且切完两半各自 `*(speed??1) >= 100ms`;
 * - 字幕(`kind === 'text'`)不可切;
 * - 切镜头 clip 会 `createShot(...{clip:{order:rightOrder,
 *   timelineStartMs:n, sourceInMs:sourceSplit, sourceOutMs:原 out,
 *   speed, muted}})` —— **右半是一个真正的新镜头**,不是同一镜头的第二段。
 *
 * 我们照做:右半新建镜头(同场景、排在原镜头之后),把原镜头的激活版本
 * 复制过去(同一支素材、同一份 metadata),再在视频轨上建右半的 clip。
 * 这样两半各有独立的版本历史,后续对右半 Recreate/Modify 不会污染左半。
 */
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { directorClip } from '@/config/db/schema';
import { db } from '@/core/db';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  createDirectorShot,
  createDirectorShotVersion,
  getDirectorBoard,
} from '@/shared/models/director-board';
import {
  createDirectorClip,
  patchDirectorClip,
} from '@/shared/models/director-clip';
import { getSignUser } from '@/shared/models/user';

const MIN_CLIP_SPAN_MS = 100;

const SplitInput = z.object({
  atMs: z.number().int().min(0).max(86_400_000),
});

interface ClipRow {
  id: string;
  storyId: string;
  trackId: string;
  kind: string;
  shotId: string | null;
  resourceUrl: string | null;
  resourceType: string | null;
  timelineStartMs: number;
  durationMs: number | null;
  sourceInMs: number | null;
  sourceOutMs: number | null;
  speed: number;
  volume: number;
}

function timelineDurationMs(row: ClipRow): number {
  if (row.durationMs) return row.durationMs;
  if (row.sourceOutMs != null) {
    return Math.max(
      0,
      Math.round((row.sourceOutMs - (row.sourceInMs ?? 0)) / (row.speed || 1))
    );
  }
  return 3000;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = SplitInput.safeParse(await request.json());
    if (!parsed.success) return errorJson('validation', 'invalid split point');
    const { id } = await params;

    const [row] = (await db()
      .select({
        id: directorClip.id,
        storyId: directorClip.storyId,
        trackId: directorClip.trackId,
        kind: directorClip.kind,
        shotId: directorClip.shotId,
        resourceUrl: directorClip.resourceUrl,
        resourceType: directorClip.resourceType,
        timelineStartMs: directorClip.timelineStartMs,
        durationMs: directorClip.durationMs,
        sourceInMs: directorClip.sourceInMs,
        sourceOutMs: directorClip.sourceOutMs,
        speed: directorClip.speed,
        volume: directorClip.volume,
      })
      .from(directorClip)
      .where(
        and(
          eq(directorClip.id, id),
          eq(directorClip.userId, user.id),
          isNull(directorClip.deletedAt)
        )
      )
      .limit(1)) as ClipRow[];
    if (!row) return errorJson('validation', 'clip not found');

    if (row.kind === 'text') {
      return errorJson('validation', 'captions cannot be split');
    }

    const speed = row.speed || 1;
    const startMs = row.timelineStartMs;
    const endMs = startMs + timelineDurationMs(row);
    const atMs = parsed.data.atMs;
    if (atMs <= startMs || atMs >= endMs) {
      return errorJson('validation', 'playhead is not inside the clip');
    }
    if (
      (atMs - startMs) * speed < MIN_CLIP_SPAN_MS ||
      (endMs - atMs) * speed < MIN_CLIP_SPAN_MS
    ) {
      return errorJson('validation', 'both halves must stay above 100ms');
    }

    const track = (row.trackId.split(':').pop() ?? 'video') as
      | 'video'
      | 'bgm'
      | 'vo'
      | 'captions';
    const offsetMs = atMs - startMs;

    /* ---------------- 镜头 clip:右半建新镜头 ---------------- */
    if (row.kind === 'shot' && row.shotId) {
      const board = await getDirectorBoard(user.id, row.storyId);
      if (!board) return errorJson('validation', 'story not found');
      const scene = board.scenes.find((s) =>
        s.shots.some((shot) => shot.id === row.shotId)
      );
      const shot = scene?.shots.find((s) => s.id === row.shotId);
      if (!scene || !shot) return errorJson('validation', 'shot not found');

      const sourceIn = row.sourceInMs ?? 0;
      const sourceOut = row.sourceOutMs ?? sourceIn + timelineDurationMs(row);
      const sourceSplit = Math.round(sourceIn + offsetMs * speed);

      const newShotId = await createDirectorShot(user.id, scene.id, {
        afterShotId: shot.id,
      });
      if (!newShotId) return errorJson('validation', 'could not create shot');

      const active = shot.versions.find((v) => v.id === shot.activeVersionId);
      if (active) {
        await createDirectorShotVersion(
          user.id,
          newShotId,
          {
            type: active.type,
            resourceUrl: active.resourceUrl,
            ...(active.resourceThumbnailUrl
              ? { resourceThumbnailUrl: active.resourceThumbnailUrl }
              : {}),
            ...(active.resourceMetadata
              ? { resourceMetadata: active.resourceMetadata }
              : {}),
          },
          { source: 'uploaded' }
        );
      }

      const patched = await patchDirectorClip(user.id, row.id, {
        sourceOutMs: sourceSplit,
      });
      if (!patched) return errorJson('validation', 'could not trim left half');

      const rightClipId = await createDirectorClip(user.id, row.storyId, {
        track: 'video',
        kind: 'shot',
        shotId: newShotId,
        afterClipId: row.id,
        timelineStartMs: atMs,
        sourceInMs: sourceSplit,
        sourceOutMs: sourceOut,
        speed,
        volume: row.volume,
      });
      if (!rightClipId) {
        return errorJson('validation', 'could not create right half');
      }
      return itemJson({ clipId: rightClipId, shotId: newShotId });
    }

    /* ---------------- 音频 clip:同一支素材切成两段 ---------------- */
    if (row.kind === 'resource' && row.resourceUrl) {
      const leftDuration = offsetMs;
      const rightDuration = endMs - atMs;
      const sourceIn = row.sourceInMs ?? 0;
      const sourceSplit = Math.round(sourceIn + offsetMs * speed);

      const patched = await patchDirectorClip(user.id, row.id, {
        durationMs: leftDuration,
        sourceOutMs: sourceSplit,
      });
      if (!patched) return errorJson('validation', 'could not trim left half');

      const rightClipId = await createDirectorClip(user.id, row.storyId, {
        track,
        kind: 'resource',
        resourceUrl: row.resourceUrl,
        resourceType: (row.resourceType ?? 'audio') as 'audio',
        afterClipId: row.id,
        timelineStartMs: atMs,
        durationMs: rightDuration,
        sourceInMs: sourceSplit,
        ...(row.sourceOutMs != null ? { sourceOutMs: row.sourceOutMs } : {}),
        speed,
        volume: row.volume,
      });
      if (!rightClipId) {
        return errorJson('validation', 'could not create right half');
      }
      return itemJson({ clipId: rightClipId });
    }

    return errorJson('validation', 'this clip has no media to split');
  } catch (err) {
    console.error('[api/director/clips/:id/split] failed', err);
    return errorJson('internal', 'clip split failed');
  }
}
