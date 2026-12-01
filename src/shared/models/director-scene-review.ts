import 'server-only';

import { requestHash } from '@/platform/kernel/ids';
import type { ExportSnapshot } from '@/platform/render/ffmpeg-plan';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorExport,
  directorQualityReview,
  directorScene,
  directorStory,
} from '@/config/db/schema';
import { DirectorExportInput } from '@/shared/contracts/director';
import {
  DirectorSceneReview,
  DirectorSceneReviewInput,
  type DirectorSceneReviewState,
  type DirectorSceneReviewSummary,
  type DirectorStoryReviewState,
} from '@/shared/contracts/director-scene-review';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

import { getDirectorBoard } from './director-board';
import { listDirectorClips } from './director-clip';
import { buildDirectorExportSnapshot } from './director-export';
import {
  readDirectorQualitySnapshot as exportSnapshot,
  directorSceneSlice as sceneSlice,
} from './director-quality-snapshot';

type ReviewFailure = {
  ok: false;
  code: 'not_found' | 'validation' | 'conflict';
  message: string;
};

async function reviewContext(userId: string, sceneId: string) {
  const [row] = (await db()
    .select({
      storyId: directorScene.storyId,
      storedReview: directorScene.productionReview,
    })
    .from(directorScene)
    .innerJoin(
      directorStory,
      and(
        eq(directorStory.id, directorScene.storyId),
        eq(directorStory.userId, directorScene.userId)
      )
    )
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1)) as {
    storyId: string;
    storedReview: unknown;
  }[];
  if (!row) return null;
  const [board, allClips] = await Promise.all([
    getDirectorBoard(userId, row.storyId),
    listDirectorClips(userId, row.storyId),
  ]);
  const scene = board?.scenes.find((item) => item.id === sceneId);
  if (!board || !scene || !allClips) return null;
  const allShots = new Map(
    board.scenes.flatMap((item) => item.shots).map((shot) => [shot.id, shot])
  );
  const expanded = allClips.map((clip) => {
    if (
      clip.kind !== 'shot' ||
      clip.sourceOutMs !== null ||
      clip.durationMs !== null
    )
      return clip;
    const shot = clip.shotId ? allShots.get(clip.shotId) : null;
    const version = shot?.versions.find(
      (item) => item.id === shot.activeVersionId
    );
    const duration = version?.resourceMetadata?.duration;
    return typeof duration === 'number'
      ? { ...clip, sourceOutMs: Math.round(duration * 1000) }
      : clip;
  });
  const sceneShotIds = new Set(scene.shots.map((shot) => shot.id));
  const pictures = expanded.filter(
    (clip) =>
      clip.trackId === `${row.storyId}:video` &&
      clip.shotId &&
      sceneShotIds.has(clip.shotId)
  );
  const plan = scene.productionPlan ?? null;
  const start =
    plan?.sceneStartMs ??
    (pictures.length
      ? Math.min(...pictures.map((clip) => clip.timelineStartMs))
      : null);
  const end =
    start === null
      ? null
      : plan
        ? start + plan.targetDurationMs
        : Math.max(
            ...pictures.map(
              (clip) => clip.timelineStartMs + directorClipDurationMs(clip)
            )
          );
  if (start === null || end === null || end <= start)
    return {
      sceneId,
      storyId: row.storyId,
      storedReview: row.storedReview,
      fingerprint: null,
      window: null,
      versions: [],
    };
  // Include every actual overlapping layer, even an accidental foreign-scene
  // overlay. Rendering the whole story uses those layers too.
  const clips = expanded
    .filter(
      (clip) =>
        clip.timelineStartMs < end &&
        clip.timelineStartMs + directorClipDurationMs(clip) > start
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const usedShotIds = new Set([
    ...sceneShotIds,
    ...clips.flatMap((clip) => (clip.shotId ? [clip.shotId] : [])),
  ]);
  const selected = [...usedShotIds].sort().map((shotId) => {
    const shot = allShots.get(shotId);
    const version = shot?.versions.find(
      (item) => item.id === shot.activeVersionId
    );
    return {
      shotId,
      versionId: version?.id ?? null,
      type: version?.type ?? null,
      url: version?.resourceUrl ?? null,
      duration: version?.resourceMetadata?.duration ?? null,
      hasAudio: version?.resourceMetadata?.hasAudio ?? null,
    };
  });
  const versions = selected.flatMap((item) =>
    item.versionId ? [{ shotId: item.shotId, versionId: item.versionId }] : []
  );
  const fingerprint = await requestHash({
    version: 1,
    sceneId,
    storyId: row.storyId,
    plan,
    sceneStartMs: start,
    targetDurationMs: end - start,
    aspectRatio: board.story.aspectRatio,
    clips,
    versions: selected,
  });
  return {
    sceneId,
    storyId: row.storyId,
    storedReview: row.storedReview,
    fingerprint,
    window: { start, end },
    versions,
  };
}

async function ownedExport(userId: string, storyId: string, exportId: string) {
  const [row] = (await db()
    .select({
      id: directorExport.id,
      status: directorExport.status,
      outputKey: directorExport.outputKey,
      snapshot: directorExport.snapshot,
      format: directorExport.format,
    })
    .from(directorExport)
    .where(
      and(
        eq(directorExport.id, exportId),
        eq(directorExport.userId, userId),
        eq(directorExport.storyId, storyId)
      )
    )
    .limit(1)) as {
    id: string;
    status: string;
    outputKey: string | null;
    snapshot: unknown;
    format: unknown;
  }[];
  return row ?? null;
}

export async function getDirectorSceneReview(
  userId: string,
  sceneId: string
): Promise<DirectorSceneReviewState | null> {
  const context = await reviewContext(userId, sceneId);
  if (!context) return null;
  const parsed = DirectorSceneReview.safeParse(context.storedReview);
  const review = parsed.success ? parsed.data : null;
  const rows: { payload: unknown }[] = await db()
    .select({ payload: directorQualityReview.payload })
    .from(directorQualityReview)
    .where(
      and(
        eq(directorQualityReview.userId, userId),
        eq(directorQualityReview.storyId, context.storyId),
        eq(directorQualityReview.subjectType, 'scene'),
        eq(directorQualityReview.subjectId, sceneId)
      )
    )
    .orderBy(desc(directorQualityReview.createdAt))
    .limit(100);
  const history = rows.flatMap((row) => {
    const parsed = DirectorSceneReview.safeParse(row.payload);
    return parsed.success ? [parsed.data] : [];
  });
  if (
    review &&
    !history.some(
      (item) =>
        item.reviewedAt === review.reviewedAt &&
        item.exportId === review.exportId
    )
  )
    history.unshift(review);
  const base = {
    sceneId,
    storyId: context.storyId,
    fingerprint: context.fingerprint,
    review,
    history,
  };
  if (!review) return { ...base, status: 'unreviewed' };
  if (review.fingerprint !== context.fingerprint)
    return {
      ...base,
      status: 'stale',
      reason:
        'The plan, picture versions, timing, dialogue or captions changed after playback review.',
    };
  const exported = await ownedExport(userId, context.storyId, review.exportId);
  if (
    exported?.status !== 'done' ||
    exported.outputKey !== review.exportOutputKey
  )
    return {
      ...base,
      status: 'stale',
      reason: 'The reviewed export is no longer available.',
    };
  return { ...base, status: review.status };
}

export async function saveDirectorSceneReview(
  userId: string,
  sceneId: string,
  input: DirectorSceneReviewInput
): Promise<ReviewFailure | { ok: true; state: DirectorSceneReviewState }> {
  const parsed = DirectorSceneReviewInput.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      code: 'validation',
      message:
        'Provide actual playback confirmation, a current fingerprint and observations for all four checks.',
    };
  const context = await reviewContext(userId, sceneId);
  if (!context)
    return { ok: false, code: 'not_found', message: 'Scene not found.' };
  if (!context.fingerprint || !context.window)
    return {
      ok: false,
      code: 'validation',
      message:
        'The scene needs a planned or edited playback window before review.',
    };
  if (context.fingerprint !== input.expectedFingerprint)
    return {
      ok: false,
      code: 'conflict',
      message:
        'The scene changed while it was being reviewed. Play the current cut before saving a verdict.',
    };
  const exported = await ownedExport(userId, context.storyId, input.exportId);
  const snapshot = exportSnapshot(exported?.snapshot);
  if (exported?.status !== 'done' || !exported.outputKey || !snapshot)
    return {
      ok: false,
      code: 'validation',
      message:
        'Review requires a completed, downloadable export from this story.',
    };
  const format = (exported.format ?? {}) as Record<string, unknown>;
  const exportInput = DirectorExportInput.safeParse({
    resolution: format.resolution,
    fps: format.fps,
    endCard: false,
    nextEpisodeTeaser: false,
  });
  if (!exportInput.success)
    return {
      ok: false,
      code: 'validation',
      message: 'The export format cannot be verified.',
    };
  let current: ExportSnapshot | null;
  try {
    current = await buildDirectorExportSnapshot(
      userId,
      context.storyId,
      exportInput.data
    );
  } catch {
    return {
      ok: false,
      code: 'conflict',
      message:
        'The current cut is incomplete. Export and play it after finishing the edit.',
    };
  }
  const { start, end } = context.window;
  if (
    !current ||
    !sceneSlice(current, start, end).video.length ||
    (await requestHash(sceneSlice(current, start, end))) !==
      (await requestHash(sceneSlice(snapshot, start, end)))
  )
    return {
      ok: false,
      code: 'conflict',
      message:
        'This export does not contain the current scene cut. Export and play the current version before recording review.',
    };
  const latest = await reviewContext(userId, sceneId);
  if (latest?.fingerprint !== context.fingerprint)
    return {
      ok: false,
      code: 'conflict',
      message: 'The scene changed during review. Reload the current cut.',
    };
  const review: DirectorSceneReview = {
    version: 1,
    fingerprint: context.fingerprint,
    exportId: exported.id,
    exportOutputKey: exported.outputKey,
    reviewedAt: new Date().toISOString(),
    reviewedBy: userId,
    checks: input.checks,
    status: Object.values(input.checks).every(
      (check) => check.result === 'pass'
    )
      ? 'passed'
      : 'failed',
    sceneStartMs: start,
    targetDurationMs: end - start,
    versions: context.versions,
  };
  const updated = await db().transaction(async (tx: ReturnType<typeof db>) => {
    // First preserve a pre-migration receipt before replacing its current badge.
    const old = DirectorSceneReview.safeParse(context.storedReview);
    if (old.success)
      await tx
        .insert(directorQualityReview)
        .values({
          id: `dqr_scene_${await requestHash({ sceneId, review: old.data })}`,
          userId,
          storyId: context.storyId,
          subjectType: 'scene',
          subjectId: sceneId,
          inputFingerprint: old.data.fingerprint,
          status: old.data.status,
          payload: old.data,
          createdAt: new Date(old.data.reviewedAt),
        })
        .onConflictDoNothing();
    await tx.insert(directorQualityReview).values({
      id: `dqr_scene_${await requestHash({ sceneId, review })}`,
      userId,
      storyId: context.storyId,
      subjectType: 'scene',
      subjectId: sceneId,
      inputFingerprint: review.fingerprint,
      status: review.status,
      payload: review,
    });
    return await tx
      .update(directorScene)
      .set({ productionReview: review })
      .where(
        and(
          eq(directorScene.id, sceneId),
          eq(directorScene.userId, userId),
          eq(directorScene.storyId, context.storyId),
          isNull(directorScene.deletedAt)
        )
      )
      .returning({ id: directorScene.id });
  });
  if (!updated.length)
    return { ok: false, code: 'not_found', message: 'Scene no longer exists.' };
  const state = await getDirectorSceneReview(userId, sceneId);
  return state
    ? { ok: true, state }
    : { ok: false, code: 'not_found', message: 'Scene no longer exists.' };
}

/** No stored receipts means no expensive scene fingerprint rebuild. A historical
 * pass is never surfaced without rechecking the current plan and actual cut. */
export async function getDirectorStoryReviewState(
  userId: string,
  storyId: string
): Promise<DirectorStoryReviewState | null> {
  const [story] = await db()
    .select({ id: directorStory.id })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, storyId),
        eq(directorStory.userId, userId),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1);
  if (!story) return null;
  const rows = await db()
    .select({
      id: directorScene.id,
      storedReview: directorScene.productionReview,
    })
    .from(directorScene)
    .where(
      and(
        eq(directorScene.storyId, storyId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt)
      )
    );
  const scenes: DirectorSceneReviewSummary[] = await Promise.all(
    rows.map(
      async (row: {
        id: string;
        storedReview: unknown;
      }): Promise<DirectorSceneReviewSummary> => {
        if (!row.storedReview) return { sceneId: row.id, status: 'unreviewed' };
        const state = await getDirectorSceneReview(userId, row.id);
        return {
          sceneId: row.id,
          status: state?.status ?? 'unreviewed',
          ...(state?.review ? { reviewedExportId: state.review.exportId } : {}),
          ...(state?.reason ? { reason: state.reason } : {}),
        };
      }
    )
  );
  const status: DirectorStoryReviewState['status'] = scenes.some(
    (scene) => scene.status === 'stale'
  )
    ? 'stale'
    : scenes.some((scene) => scene.status === 'failed')
      ? 'failed'
      : !scenes.length || scenes.some((scene) => scene.status === 'unreviewed')
        ? 'unreviewed'
        : 'passed';
  return { status, scenes };
}
