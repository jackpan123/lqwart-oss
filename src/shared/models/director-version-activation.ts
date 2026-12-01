import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorClip,
  directorScene,
  directorShot,
  directorShotVersion,
  directorStory,
  job,
} from '@/config/db/schema';
import {
  DirectorResultPlacement,
  type DirectorResultPlacement as ResultPlacement,
} from '@/shared/contracts/director-result-placement';

export interface DirectorResultActivationGuard {
  sceneId: string;
  /** Exact stored receipt observed before the transaction, including null. */
  reviewSnapshot: unknown;
  protectedVersionId: string | null;
}

/** Read before opening the landing transaction: review evaluation uses the
 * shared connection pool and must never acquire a second connection inside it. */
export async function prepareDirectorResultActivation(
  userId: string,
  shotId: string
): Promise<DirectorResultActivationGuard | null> {
  const [row] = (await db()
    .select({
      sceneId: directorScene.id,
      activeVersionId: directorShot.activeVersionId,
      reviewSnapshot: directorScene.productionReview,
    })
    .from(directorShot)
    .innerJoin(
      directorScene,
      and(
        eq(directorScene.id, directorShot.sceneId),
        eq(directorScene.userId, directorShot.userId),
        eq(directorScene.storyId, directorShot.storyId)
      )
    )
    .innerJoin(
      directorStory,
      and(
        eq(directorStory.id, directorShot.storyId),
        eq(directorStory.userId, directorShot.userId)
      )
    )
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        isNull(directorShot.deletedAt),
        isNull(directorScene.deletedAt),
        isNull(directorStory.deletedAt)
      )
    )
    .limit(1)) as {
    sceneId: string;
    activeVersionId: string | null;
    reviewSnapshot: unknown;
  }[];
  if (!row) return null;
  let protectedVersionId: string | null = null;
  if (row.reviewSnapshot) {
    // Lazy import avoids making board loading depend on the export builder.
    const { getDirectorSceneReview } = await import('./director-scene-review');
    const state = await getDirectorSceneReview(userId, row.sceneId);
    if (
      state?.status === 'passed' &&
      state.review?.versions.some(
        (version) =>
          version.shotId === shotId && version.versionId === row.activeVersionId
      )
    )
      protectedVersionId = row.activeVersionId;
  }
  return {
    sceneId: row.sceneId,
    reviewSnapshot: row.reviewSnapshot,
    protectedVersionId,
  };
}

/** A late result remains available in history, but cannot replace newer footage
 * or a different source selected while a lip-sync job was running. */
export function canActivateDirectorResult(jobId: string) {
  return sql`(
    EXISTS (
      SELECT 1 FROM job incoming_job
      WHERE incoming_job.id = ${jobId}
        AND incoming_job.input::jsonb->'toolParams'->>'directorProductionRunId' IS NULL
        AND incoming_job.input::jsonb->'toolParams'->>'directorShotSpecRevisionId'
          IS NOT DISTINCT FROM ${directorShot.currentSpecRevisionId}
    )
    AND
    NOT EXISTS (
      SELECT 1 FROM director_shot_version current_version
      LEFT JOIN job current_job ON current_job.id = current_version.job_id
      JOIN job incoming_job ON incoming_job.id = ${jobId}
      WHERE current_version.id = ${directorShot.activeVersionId}
        AND COALESCE(current_job.created_at, current_version.created_at) > incoming_job.created_at
    )
    AND NOT EXISTS (
      SELECT 1 FROM job incoming_job
      WHERE incoming_job.id = ${jobId}
        AND incoming_job.input::jsonb->'toolParams'->>'directorSourceVersionId' IS NOT NULL
        AND incoming_job.input::jsonb->'toolParams'->>'directorSourceVersionId'
          IS DISTINCT FROM ${directorShot.activeVersionId}
    )
  )`;
}

/** Both synchronous collection and reconciliation save every candidate. Only a
 * current playback pass protects automatic selection; editing/selecting another
 * cut makes that receipt stale and releases the protection on the next result. */
export async function activateDirectorResult(
  tx: any,
  userId: string,
  shotId: string,
  versionId: string,
  jobId: string,
  guard: DirectorResultActivationGuard | null
): Promise<ResultPlacement & { mutedClips: number }> {
  // Serialize against playback receipt writes. The following statement sees a
  // newly committed review even when it arrived after the preflight read.
  if (guard) {
    await tx
      .select({ id: directorScene.id })
      .from(directorScene)
      .where(
        and(
          eq(directorScene.id, guard.sceneId),
          eq(directorScene.userId, userId)
        )
      )
      .for('update');
  }
  const [sourceJob] = await tx
    .select({ input: job.input })
    .from(job)
    .innerJoin(
      directorShot,
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        isNull(directorShot.deletedAt)
      )
    )
    .where(and(eq(job.id, jobId), eq(job.createdByUserId, userId)))
    .limit(1);
  let audioTrack: unknown;
  let productionTags: Record<string, unknown> = {};
  try {
    productionTags = JSON.parse(sourceJob?.input ?? '{}').toolParams ?? {};
    audioTrack = productionTags.directorAudioTrack;
  } catch {
    /* Historical malformed input has no audio policy. */
  }
  if (typeof productionTags.directorShotSpecRevisionId === 'string') {
    await tx
      .update(directorShotVersion)
      .set({
        shotSpecRevisionId: productionTags.directorShotSpecRevisionId,
        resourceMetadata: sql`coalesce(${directorShotVersion.resourceMetadata}, '{}'::jsonb) || ${JSON.stringify(
          {
            directorShotSpecRevisionId:
              productionTags.directorShotSpecRevisionId,
            directorReferenceManifest:
              productionTags.directorReferenceManifest ?? [],
          }
        )}::jsonb`,
      })
      .where(
        and(
          eq(directorShotVersion.id, versionId),
          eq(directorShotVersion.userId, userId)
        )
      );
  }
  if (audioTrack === 'vo' || audioTrack === 'video') {
    await tx
      .update(directorShotVersion)
      .set({
        resourceMetadata: sql`jsonb_set(coalesce(${directorShotVersion.resourceMetadata}, '{}'::jsonb), '{dialogueAudioTrack}', ${JSON.stringify(audioTrack)}::jsonb)`,
      })
      .where(
        and(
          eq(directorShotVersion.id, versionId),
          eq(directorShotVersion.userId, userId)
        )
      );
  }
  const sameReview = guard
    ? sql`EXISTS (
        SELECT 1 FROM director_scene activation_scene
        WHERE activation_scene.id = ${guard.sceneId}
          AND activation_scene.id = ${directorShot.sceneId}
          AND activation_scene.user_id = ${userId}
          AND activation_scene.deleted_at IS NULL
          AND activation_scene.production_review IS NOT DISTINCT FROM ${guard.reviewSnapshot == null ? null : JSON.stringify(guard.reviewSnapshot)}::jsonb
      )`
    : sql`false`;
  const activated = await tx
    .update(directorShot)
    .set({ activeVersionId: versionId })
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        isNull(directorShot.deletedAt),
        sameReview,
        guard?.protectedVersionId
          ? sql`${directorShot.activeVersionId} IS DISTINCT FROM ${guard.protectedVersionId}`
          : sql`true`,
        canActivateDirectorResult(jobId)
      )
    )
    .returning({ id: directorShot.id });
  let activationReason: ResultPlacement['activationReason'] = 'activated';
  if (!activated.length) {
    const [current] = await tx
      .select({
        activeVersionId: directorShot.activeVersionId,
        sameReview,
      })
      .from(directorShot)
      .where(and(eq(directorShot.id, shotId), eq(directorShot.userId, userId)))
      .limit(1);
    activationReason = !current?.sameReview
      ? 'review_changed'
      : guard?.protectedVersionId &&
          guard.protectedVersionId === current.activeVersionId
        ? 'playback_review_protected'
        : 'source_changed_or_newer_result';
  }
  await tx
    .update(directorShotVersion)
    .set({
      resourceMetadata: sql`jsonb_set(coalesce(${directorShotVersion.resourceMetadata}, '{}'::jsonb), '{resultActivationReason}', ${JSON.stringify(activationReason)}::jsonb)`,
    })
    .where(
      and(
        eq(directorShotVersion.id, versionId),
        eq(directorShotVersion.userId, userId)
      )
    );
  let mutedClips = 0;
  if (activated.length && audioTrack === 'vo') {
    const muted = await tx
      .update(directorClip)
      .set({ volume: 0 })
      .where(
        and(
          eq(directorClip.userId, userId),
          eq(directorClip.shotId, shotId),
          eq(directorClip.kind, 'shot'),
          isNull(directorClip.deletedAt)
        )
      )
      .returning({ id: directorClip.id });
    mutedClips = muted.length;
  }
  return {
    active: activated.length > 0,
    placement: activated.length ? 'active' : 'candidate',
    activationReason,
    mutedClips,
  };
}

/** Idempotent collection reports the current pointer, never the old activation
 * receipt as proof that a version is still selected. */
export async function readDirectorResultPlacement(
  userId: string,
  shotId: string,
  versionId: string
): Promise<ResultPlacement | null> {
  const [row] = (await db()
    .select({
      activeVersionId: directorShot.activeVersionId,
      metadata: directorShotVersion.resourceMetadata,
    })
    .from(directorShotVersion)
    .innerJoin(
      directorShot,
      and(
        eq(directorShot.id, directorShotVersion.shotId),
        eq(directorShot.userId, directorShotVersion.userId)
      )
    )
    .where(
      and(
        eq(directorShotVersion.id, versionId),
        eq(directorShotVersion.userId, userId),
        eq(directorShotVersion.shotId, shotId),
        isNull(directorShot.deletedAt)
      )
    )
    .limit(1)) as {
    activeVersionId: string | null;
    metadata: Record<string, unknown> | null;
  }[];
  if (!row) return null;
  const active = row.activeVersionId === versionId;
  const storedReason = row.metadata?.resultActivationReason;
  const parsed = DirectorResultPlacement.safeParse({
    active,
    placement: active ? 'active' : 'candidate',
    activationReason: active
      ? 'activated'
      : storedReason === 'activated'
        ? 'not_selected'
        : (storedReason ?? 'not_selected'),
  });
  return parsed.success
    ? parsed.data
    : {
        active,
        placement: active ? 'active' : 'candidate',
        activationReason: active ? 'activated' : 'not_selected',
      };
}
