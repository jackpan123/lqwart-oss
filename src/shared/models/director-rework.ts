import 'server-only';

import { requestHash } from '@/platform/kernel/ids';
import type { ReviewSettings } from '@/platform/production/review-ledger';
import { ProductionError } from '@/platform/production/runtime';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import * as s from '@/config/db/schema.postgres';
import { isInvalidReviewResponse } from '@/shared/contracts/director-auto-review';
import {
  dialoguePerformanceKey,
  type DialogueLine,
} from '@/shared/contracts/director-dialogue';
import type {
  ProductionRework,
  ProductionStart,
} from '@/shared/contracts/director-production-run';
import { getUuid } from '@/shared/lib/hash';

import {
  compileDialogueGeneration,
  getDirectorDialogue,
} from './director-dialogue';
import {
  compileProductionShot,
  wakeDirectorProduction,
} from './director-production-run';
import { getDirectorShotSpec } from './director-shot-spec';
import { canUserAccessOwner } from './user';

type Step = typeof s.directorProductionStep.$inferSelect;

function validateReportRetry(step: Step, settings: ReviewSettings) {
  const calls = Object.values(settings.reviewCalls ?? {}).filter(
    (call) => call.stepId === step.id
  );
  if (
    !settings.autoReview ||
    !['frame_review', 'video_review'].includes(step.stage) ||
    step.status !== 'failed' ||
    !calls.some(
      (call) => call.status === 'unknown' && isInvalidReviewResponse(call.error)
    ) ||
    calls.some(
      (call) =>
        call.status === 'reserved' ||
        (call.status === 'unknown' && !isInvalidReviewResponse(call.error)) ||
        (call.receipt &&
          Object.values(call.receipt.report.checks).some(
            (check) => check.result !== 'pass'
          ))
    )
  )
    throw new ProductionError(
      'Only an invalid completed review response can be retried without regenerating media. Recover uncertain requests or correct reported media defects first.'
    );
  if (
    Number(
      (step.input as Record<string, unknown>).reportRetryCount ??
        (step.input as Record<string, unknown>).frameReviewRetryCount ??
        0
    ) >= 2
  )
    throw new ProductionError(
      'This media reached its two explicit review-retry limit. Existing evidence and charges remain saved.'
    );
}

/** Explicit graph traversal; presentation changes never imply paid regeneration. */
export function reworkClosure(
  steps: Array<Pick<Step, 'id' | 'stage'>>,
  edges: Array<{ upstreamId: string; downstreamId: string }>,
  rootId: string,
  captionsOnly: boolean
) {
  const affected = new Set([rootId]);
  const byId = new Map(steps.map((step) => [step.id, step]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const edge of edges)
      if (affected.has(edge.upstreamId) && !affected.has(edge.downstreamId)) {
        if (
          captionsOnly &&
          ['lipsync', 'lipsync_review'].includes(
            byId.get(edge.downstreamId)?.stage ?? ''
          )
        )
          continue;
        affected.add(edge.downstreamId);
        changed = true;
      }
  }
  return affected;
}

export async function reworkDirectorProduction(
  userId: string,
  storyId: string,
  request: ProductionRework,
  automatic = false
) {
  if (
    request.frameCrop &&
    (request.scope !== 'frame' ||
      request.imageModelSlug ||
      request.frameRepairVersionId)
  )
    throw new ProductionError(
      'Choose either an image model or a saved-frame crop for frame rework.'
    );
  if (request.frameRepairVersionId && request.scope !== 'frame')
    throw new ProductionError(
      'Repair a saved frame only for starting-frame rework.'
    );
  if (request.imageModelSlug && request.scope !== 'frame')
    throw new ProductionError(
      'Choose an image model only for starting-frame rework.'
    );
  const hash = await requestHash(request);
  const [hint] = await db()
    .select()
    .from(s.directorProductionRun)
    .where(
      and(
        eq(s.directorProductionRun.id, request.runId),
        eq(s.directorProductionRun.userId, userId),
        eq(s.directorProductionRun.storyId, storyId)
      )
    );
  if (!hint) throw new ProductionError('Production not found.');
  if (
    !(await canUserAccessOwner(userId, {
      ownerType:
        hint.billingOwnerType === 'organization' ? 'organization' : 'user',
      ownerId: hint.billingOwnerId,
    }))
  )
    throw new ProductionError(
      'You no longer have access to this production billing workspace.'
    );
  const settings = hint.settings as ProductionStart & {
    reworks?: Record<string, { hash: string }>;
  };
  if (settings.reworks?.[request.requestKey]) {
    if (settings.reworks[request.requestKey].hash !== hash)
      throw new ProductionError(
        'This rework key already identifies another request.'
      );
    return hint;
  }
  const steps: Step[] = await db()
    .select()
    .from(s.directorProductionStep)
    .where(and(eq(s.directorProductionStep.runId, hint.id)));
  const current = steps.filter((step) => step.status !== 'superseded');
  const clicked = current.find((step) => step.id === request.stepId);
  if (!clicked)
    throw new ProductionError(
      'This candidate was already replaced. Reload the production.'
    );
  const lineId =
    clicked.subjectType === 'dialogue_line'
      ? clicked.subjectId
      : (clicked.input as { lineId?: string }).lineId;
  if (
    request.scope === 'export' &&
    !['preview', 'final_export'].includes(clicked.stage)
  )
    throw new ProductionError(
      'Choose a preview or final export step to retry rendering.'
    );
  const targetStage =
    request.scope === 'captions'
      ? 'dialogue_placement'
      : request.scope === 'export'
        ? clicked.stage
        : request.scope === 'video_review_retry'
          ? 'video_review'
          : request.scope;
  const target = current.find(
    (step) =>
      step.stage === targetStage &&
      (targetStage === 'dialogue' || targetStage === 'dialogue_placement'
        ? step.subjectId === lineId
        : step.shotId === clicked.shotId)
  );
  if (!target)
    throw new ProductionError(
      'No matching step can be reworked from this candidate.'
    );
  if (['frame_review', 'video_review_retry'].includes(request.scope))
    validateReportRetry(target, hint.settings as ReviewSettings);
  let plannedReviewDurationMs: number | undefined;
  if (request.scope === 'video_review') {
    const schedule = current.find(
      (step) => step.stage === 'schedule' && step.status === 'succeeded'
    );
    const scheduled = (
      schedule?.output as {
        type?: string;
        shots?: Array<{ shotId: string; startMs: number; endMs: number }>;
      } | null
    )?.shots?.find((shot) => shot.shotId === target.shotId);
    const video = current.find(
      (step) => step.stage === 'video' && step.shotId === target.shotId
    );
    if (
      target.status !== 'failed' ||
      (target.input as any).reviewWindowMs ||
      !scheduled ||
      !video?.resultVersionId ||
      video.status !== 'succeeded' ||
      current.some(
        (step) => step.shotId === target.shotId && step.stage === 'lipsync'
      )
    )
      throw new ProductionError(
        'A planned-cut review requires a failed source-video review, a completed schedule, and a shot without lip sync.'
      );
    plannedReviewDurationMs = scheduled.endMs - scheduled.startMs;
    const [version] = await db()
      .select()
      .from(s.directorShotVersion)
      .where(
        and(
          eq(s.directorShotVersion.id, video.resultVersionId),
          eq(s.directorShotVersion.userId, userId),
          eq(s.directorShotVersion.storyId, storyId),
          eq(s.directorShotVersion.shotId, target.shotId!),
          eq(s.directorShotVersion.type, 'video'),
          isNull(s.directorShotVersion.deletedAt)
        )
      );
    if (
      !version ||
      !Number.isInteger(plannedReviewDurationMs) ||
      plannedReviewDurationMs < 500 ||
      !(
        plannedReviewDurationMs <
        Number((version.resourceMetadata as any)?.duration) * 1000 - 100
      )
    )
      throw new ProductionError(
        'The saved planned cut must be shorter than the measured owned source video.'
      );
  }
  if (
    request.scope === 'video' &&
    !current.some(
      (step) =>
        step.shotId === target.shotId &&
        step.stage === 'frame_review' &&
        step.resultVersionId
    )
  )
    throw new ProductionError(
      'The selected video has no saved starting-frame lineage. Rework its frame first.'
    );
  const dialogue = await getDirectorDialogue(userId, storyId);
  const line = dialogue.lines.find(
    (line) =>
      line.id ===
      (target.subjectType === 'dialogue_line'
        ? target.subjectId
        : (target.input as { lineId?: string }).lineId)
  );
  const oldLine = (target.input as { line?: DialogueLine }).line;
  if ((request.scope === 'captions' || request.scope === 'dialogue') && !line)
    throw new ProductionError(
      'Restore or save this dialogue line before reworking it.'
    );
  if (
    request.scope === 'captions' &&
    line?.audioRevisionId !== oldLine?.audioRevisionId
  )
    throw new ProductionError(
      'The voice or spoken text changed. Choose dialogue rework so audio and captions stay aligned.'
    );
  // Rework keeps the existing dependency graph. A changed shot or lip-sync
  // topology needs a revised plan, rather than silently targeting old media.
  const frozenPlacement = current.find(
    (step) => step.stage === 'dialogue_placement' && step.subjectId === line?.id
  );
  const frozenLine = (
    frozenPlacement?.input as { line?: DialogueLine } | undefined
  )?.line;
  if (
    line &&
    frozenLine &&
    (line.shotId !== frozenLine.shotId || line.lipsync !== frozenLine.lipsync)
  )
    throw new ProductionError(
      'The dialogue shot or lip-sync requirement changed. Start a revised production and reuse selected media.'
    );
  if (
    request.scope === 'lipsync' &&
    line &&
    frozenLine &&
    dialoguePerformanceKey(line) !== dialoguePerformanceKey(frozenLine)
  )
    throw new ProductionError(
      'The spoken recording or timing changed. Rework dialogue or placement before retrying lip sync.'
    );
  const captionsOnly =
    request.scope === 'captions' &&
    line?.offsetMs === oldLine?.offsetMs &&
    line?.shotId === oldLine?.shotId &&
    line?.lipsync === oldLine?.lipsync;
  const edges: Array<typeof s.directorProductionDependency.$inferSelect> =
    await db()
      .select()
      .from(s.directorProductionDependency)
      .where(
        inArray(
          s.directorProductionDependency.downstreamId,
          current.map((step) => step.id)
        )
      );
  const affected = reworkClosure(current, edges, target.id, captionsOnly);
  const newInputs = new Map<
    string,
    {
      input: Record<string, unknown>;
      revision: string;
      shotRevision: string | null;
    }
  >();
  for (const step of current.filter((step) => affected.has(step.id))) {
    let input = { ...(step.input as Record<string, unknown>) };
    let revision = step.subjectRevision,
      shotRevision = step.shotSpecRevisionId;
    if (
      step.stage === 'video_review' &&
      ['video', 'frame'].includes(request.scope)
    ) {
      delete input.reviewWindowMs;
      delete input.reportRetryCount;
    }
    if (step.id === target.id && plannedReviewDurationMs !== undefined)
      input.reviewWindowMs = plannedReviewDurationMs;
    if (step.id === target.id && request.scope === 'frame_review')
      input.frameReviewRetryCount =
        Number(input.frameReviewRetryCount ?? 0) + 1;
    else if (step.id === target.id && request.scope === 'video_review_retry')
      input.reportRetryCount = Number(input.reportRetryCount ?? 0) + 1;
    else if (step.stage === 'frame_review' && request.scope === 'frame')
      delete input.frameReviewRetryCount;
    if (
      [
        'frame',
        'frame_review',
        'video',
        'video_review',
        'lipsync',
        'lipsync_review',
      ].includes(step.stage)
    ) {
      const spec = await getDirectorShotSpec(userId, storyId, step.shotId!);
      if (!spec)
        throw new ProductionError('Save the revised shot specification first.');
      if (request.scope !== 'frame' && spec.id !== step.shotSpecRevisionId)
        throw new ProductionError(
          'The shot specification changed. Rework its starting frame to preserve input lineage.'
        );
      revision = shotRevision = spec.id;
      if (step.stage === 'frame' && step.id === target.id && request.frameCrop)
        input = { frameCrop: request.frameCrop };
      else if (step.stage === 'frame')
        input = {
          ...(await compileProductionShot(
            userId,
            storyId,
            step.shotId!,
            spec.id,
            'create-image',
            step.id === target.id && request.imageModelSlug
              ? request.imageModelSlug
              : settings.imageModelSlug,
            {
              prompt:
                request.scope === step.stage
                  ? `${spec.spec.initialState ?? spec.spec.action}\nRework observations (preserve the frozen shot requirements): ${request.reason}`
                  : (spec.spec.initialState ?? spec.spec.action),
              aspectRatio: spec.spec.aspectRatio,
              imageCount: 1,
              ...(step.id === target.id && request.frameRepairVersionId
                ? {
                    toolParams: {
                      directorFrameRepairVersionId:
                        request.frameRepairVersionId,
                    },
                  }
                : {}),
            }
          )),
        };
      if (step.stage === 'video')
        input = {
          modelSlug: settings.videoModelSlug,
          resolution: settings.resolution,
          duration: spec.spec.targetDurationMs / 1000,
          prompt:
            request.scope === step.stage
              ? `${spec.spec.action}\nRework observations (preserve the frozen shot requirements): ${request.reason}`
              : spec.spec.action,
          aspectRatio: spec.spec.aspectRatio,
          generateAudio: false,
        };
      if (['lipsync', 'lipsync_review'].includes(step.stage)) {
        const matching = dialogue.lines.find(
          (item) => item.id === input.lineId
        );
        if (!matching)
          throw new ProductionError('The shot dialogue line is unavailable.');
        input = {
          ...input,
          lineRevisionId: dialoguePerformanceKey(matching),
          audioRevisionId: matching.audioRevisionId,
          offsetMs: matching.offsetMs,
        };
      }
    }
    if (step.subjectType === 'dialogue_line') {
      const matching = dialogue.lines.find(
        (item) => item.id === step.subjectId
      );
      if (!matching)
        throw new ProductionError(
          'The dialogue line was removed. Start a revised production plan.'
        );
      revision = ['dialogue', 'dialogue_review'].includes(step.stage)
        ? matching.audioRevisionId
        : matching.revisionId;
      input =
        step.stage === 'dialogue'
          ? { ...(await compileDialogueGeneration(matching)), line: matching }
          : { ...input, line: matching };
    }
    newInputs.set(step.id, { input, revision, shotRevision });
  }
  const updated = await db().transaction(async (tx: any) => {
    await tx
      .select({ id: s.directorStory.id })
      .from(s.directorStory)
      .where(
        and(
          eq(s.directorStory.id, storyId),
          eq(s.directorStory.userId, userId),
          isNull(s.directorStory.deletedAt)
        )
      )
      .for('update');
    const [run] = await tx
      .select()
      .from(s.directorProductionRun)
      .where(eq(s.directorProductionRun.id, hint.id))
      .for('update');
    const liveSettings = run.settings as typeof settings;
    if (liveSettings.reworks?.[request.requestKey]) {
      if (liveSettings.reworks[request.requestKey].hash !== hash)
        throw new ProductionError(
          'This rework key already identifies another request.'
        );
      return run;
    }
    if (run.status === 'cancelled')
      throw new ProductionError(
        'A cancelled run stays historical. Start a new run and reuse selected media.'
      );
    const [other] = await tx
      .select({ id: s.directorProductionRun.id })
      .from(s.directorProductionRun)
      .where(
        and(
          eq(s.directorProductionRun.storyId, storyId),
          inArray(s.directorProductionRun.status, [
            'running',
            'paused',
            'waiting_review',
          ])
        )
      );
    if (other && other.id !== run.id)
      throw new ProductionError('Another production is active for this story.');
    const locked: Step[] = await tx
      .select()
      .from(s.directorProductionStep)
      .where(inArray(s.directorProductionStep.id, [...affected]))
      .for('update');
    if (
      locked.some(
        (step) =>
          step.status === 'waiting_external' || step.status === 'superseded'
      )
    )
      throw new ProductionError(
        'A result is still in flight or this branch changed. Recover its outcome before requesting another paid candidate.'
      );
    if (request.scope === 'video_review') {
      const review = locked.find((step) => step.id === target.id)!;
      const calls = Object.values(
        (run.settings as ReviewSettings).reviewCalls ?? {}
      ).filter((call) => call.stepId === review.id);
      const [schedule] = await tx
        .select()
        .from(s.directorProductionStep)
        .where(
          and(
            eq(s.directorProductionStep.runId, run.id),
            eq(s.directorProductionStep.stage, 'schedule'),
            eq(s.directorProductionStep.status, 'succeeded')
          )
        );
      const window = (schedule?.output as any)?.shots?.find(
        (shot: any) => shot.shotId === target.shotId
      );
      if (
        review.status !== 'failed' ||
        (review.input as any).reviewWindowMs ||
        !window ||
        window.endMs - window.startMs !== plannedReviewDurationMs ||
        !calls.some(
          (call) =>
            call.status === 'complete' &&
            Object.values(call.receipt?.report.checks ?? {}).some(
              (check) => check.result === 'fail'
            )
        ) ||
        calls.some(
          (call) => call.status === 'reserved' || call.status === 'unknown'
        ) ||
        locked.some(
          (step) =>
            step.id !== target.id && (step.jobId || step.status === 'succeeded')
        )
      )
        throw new ProductionError(
          'Review the unchanged planned cut only after the source review has a known defect and before dependent work is executed.'
        );
    }
    if (['frame_review', 'video_review_retry'].includes(request.scope)) {
      validateReportRetry(
        locked.find((step) => step.id === target.id)!,
        run.settings as ReviewSettings
      );
      if (
        locked.some(
          (step) =>
            step.id !== target.id && (step.jobId || step.status === 'succeeded')
        )
      )
        throw new ProductionError(
          'Review-only retry cannot replace already executed downstream work.'
        );
    }
    if (
      (run.settings as { budgetLimit?: number }).budgetLimit != null &&
      (request.budgetLimit ?? run.budgetLimit) < run.committedCredits
    )
      throw new ProductionError(
        'The budget must cover credits already committed by this run.'
      );
    if (request.frameRepairVersionId) {
      const lockedTarget = locked.find((step) => step.id === target.id)!;
      const [source] = await tx
        .select()
        .from(s.directorShotVersion)
        .where(
          and(
            eq(s.directorShotVersion.id, request.frameRepairVersionId),
            eq(s.directorShotVersion.userId, userId),
            eq(s.directorShotVersion.storyId, storyId),
            eq(s.directorShotVersion.shotId, target.shotId!),
            eq(s.directorShotVersion.type, 'image'),
            isNull(s.directorShotVersion.deletedAt)
          )
        );
      const [shot] = await tx
        .select()
        .from(s.directorShot)
        .where(eq(s.directorShot.id, target.shotId!));
      const revision = newInputs.get(target.id)!.shotRevision;
      const review = locked.find(
        (step) => step.shotId === target.shotId && step.stage === 'frame_review'
      );
      const hasDefect = Object.values(
        (run.settings as ReviewSettings).reviewCalls ?? {}
      ).some(
        (call) =>
          call.stepId === review?.id &&
          call.status === 'complete' &&
          Object.values(call.receipt?.report.checks ?? {}).some(
            (check) => check.result === 'fail'
          )
      );
      if (
        !source ||
        lockedTarget.resultVersionId !== source.id ||
        source.shotSpecRevisionId !== revision ||
        shot.currentSpecRevisionId !== revision ||
        review?.status !== 'failed' ||
        !hasDefect
      )
        throw new ProductionError(
          'Repair requires the current owned frame, unchanged specification and a completed review reporting a media defect.'
        );
    }
    let croppedVersion: typeof s.directorShotVersion.$inferSelect | undefined;
    if (request.frameCrop) {
      const crop = request.frameCrop;
      const lockedTarget = locked.find((step) => step.id === target.id)!;
      const [source] = await tx
        .select()
        .from(s.directorShotVersion)
        .where(
          and(
            eq(s.directorShotVersion.id, crop.sourceVersionId),
            eq(s.directorShotVersion.userId, userId),
            eq(s.directorShotVersion.storyId, storyId),
            eq(s.directorShotVersion.shotId, target.shotId!),
            eq(s.directorShotVersion.type, 'image'),
            isNull(s.directorShotVersion.deletedAt)
          )
        );
      const [upload] = await tx
        .select({ asset: s.mediaAsset })
        .from(s.mediaAsset)
        .innerJoin(
          s.mediaAssetMeta,
          eq(s.mediaAssetMeta.assetId, s.mediaAsset.id)
        )
        .where(
          and(
            eq(s.mediaAsset.id, crop.assetId),
            eq(s.mediaAsset.ownerType, run.billingOwnerType),
            eq(s.mediaAsset.ownerId, run.billingOwnerId),
            eq(s.mediaAsset.state, 'STORED'),
            eq(s.mediaAssetMeta.source, 'upload'),
            isNull(s.mediaAsset.jobId)
          )
        );
      const asset = upload?.asset;
      const metadata = source?.resourceMetadata as
        | { width?: number; height?: number }
        | undefined;
      const revision = newInputs.get(target.id)!.shotRevision;
      const [shot] = await tx
        .select()
        .from(s.directorShot)
        .where(eq(s.directorShot.id, target.shotId!));
      if (
        !source ||
        lockedTarget.resultVersionId !== source.id ||
        source.shotSpecRevisionId !== revision ||
        shot.currentSpecRevisionId !== revision ||
        !asset ||
        asset.contentType !== 'image/png' ||
        !['library/', 'uploads/library/'].some((prefix) =>
          asset.r2Key.startsWith(`${prefix}${userId}/`)
        ) ||
        !metadata?.width ||
        !metadata.height ||
        !asset.width ||
        !asset.height ||
        asset.width !== Math.round(metadata.width * crop.scale) ||
        asset.height !== Math.round(metadata.height * crop.scale) ||
        Math.min(asset.width, asset.height) < 256
      )
        throw new ProductionError(
          'The cropped upload must belong to this billing workspace and match the current saved frame, unchanged specification and crop dimensions.'
        );
      const base = (
        process.env.NEXT_PUBLIC_MEDIA_BASE_URL || ''
      ).replace(/\/$/, '');
      [croppedVersion] = await tx
        .insert(s.directorShotVersion)
        .values({
          id: `pv_${getUuid()}`,
          userId,
          storyId,
          shotId: target.shotId!,
          shotSpecRevisionId: revision,
          type: 'image',
          source: 'uploaded',
          resourceUrl: `${base}/${asset.r2Key}`,
          resourceMetadata: {
            width: asset.width,
            height: asset.height,
            directorFrameCrop: { ...crop, method: 'browser-canvas' },
            directorSourceVersionId: source.id,
            directorProductionRunId: run.id,
            directorShotSpecRevisionId: revision,
          },
        })
        .returning();
    }
    const ids = new Map(locked.map((step) => [step.id, `ps_${getUuid()}`]));
    for (const step of locked) {
      const isCrop = step.id === target.id && !!croppedVersion;
      const isPaid =
        !isCrop &&
        ['frame', 'video', 'dialogue', 'lipsync'].includes(step.stage);
      const paidCandidates = steps.filter(
        (candidate) =>
          candidate.stage === step.stage &&
          candidate.subjectType === step.subjectType &&
          candidate.subjectId === step.subjectId &&
          candidate.jobId
      ).length;
      if (
        automatic &&
        isPaid &&
        (!liveSettings.autoReview ||
          paidCandidates >= liveSettings.autoReview.maxReworksPerStage + 1)
      )
        throw new ProductionError(
          'Automatic paid rework is paused or has reached its current limit. Use an explicit scoped correction.'
        );
      const candidateLimit = liveSettings.maxCandidates ?? 3;
      const explicitExtra = request.allowAdditionalCandidate === true;
      if (
        isPaid &&
        paidCandidates >= candidateLimit &&
        !(
          explicitExtra &&
          paidCandidates <
            (step.id === target.id && request.frameRepairVersionId ? 8 : 5)
        )
      )
        throw new ProductionError(
          'This step reached its candidate limit. Existing candidates and charges remain in history.'
        );
      const compiled = newInputs.get(step.id)!;
      // Preparation occurred outside this lock; recheck the frozen line pointer.
      if (step.subjectType === 'dialogue_line') {
        const [document] = await tx
          .select()
          .from(s.directorDialogueDocument)
          .where(eq(s.directorDialogueDocument.storyId, storyId));
        const latest = (document?.lines as DialogueLine[] | undefined)?.find(
          (item) => item.id === step.subjectId
        );
        if (
          (['dialogue', 'dialogue_review'].includes(step.stage)
            ? latest?.audioRevisionId
            : latest?.revisionId) !== compiled.revision
        )
          throw new ProductionError(
            'Dialogue changed during rework preparation. Reload.'
          );
      }
      await tx
        .update(s.directorProductionStep)
        .set({ status: 'superseded' })
        .where(eq(s.directorProductionStep.id, step.id));
      const dependencies = edges.filter(
        (edge) => edge.downstreamId === step.id
      );
      const ready = dependencies.every(
        (edge) =>
          !affected.has(edge.upstreamId) &&
          current.find((parent) => parent.id === edge.upstreamId)?.status ===
            'succeeded'
      );
      const reviewSource =
        ready &&
        ['frame_review', 'video_review', 'lipsync_review'].includes(step.stage)
          ? dependencies
              .map((edge) =>
                current.find((parent) => parent.id === edge.upstreamId)
              )
              .find((parent) => parent?.resultVersionId)
          : undefined;
      await tx.insert(s.directorProductionStep).values({
        id: ids.get(step.id)!,
        runId: run.id,
        shotId: step.shotId,
        shotSpecRevisionId: compiled.shotRevision,
        subjectType: step.subjectType,
        subjectId: step.subjectId,
        subjectRevision: compiled.revision,
        stage: step.stage,
        candidateNo: step.candidateNo + 1,
        status: isCrop ? 'succeeded' : ready ? 'ready' : 'pending',
        ...(isCrop
          ? {
              resultVersionId: croppedVersion!.id,
              output: {
                type: 'shot_version',
                versionId: croppedVersion!.id,
                url: croppedVersion!.resourceUrl,
              },
            }
          : reviewSource
            ? {
                resultVersionId: reviewSource.resultVersionId,
                output: reviewSource.output,
              }
            : {}),
        input: compiled.input,
        inputHash: await requestHash(compiled.input),
        supersedesStepId: step.id,
      });
    }
    for (const edge of edges.filter((edge) => affected.has(edge.downstreamId)))
      await tx.insert(s.directorProductionDependency).values({
        ...edge,
        upstreamId: ids.get(edge.upstreamId) ?? edge.upstreamId,
        downstreamId: ids.get(edge.downstreamId)!,
      });
    // A presentation-only edit can replace a prerequisite of an unstarted
    // lip-sync step without replacing the paid step itself. Keep its dependency
    // live; accepted/completed candidates retain their historical input edges.
    for (const edge of edges.filter(
      (edge) =>
        affected.has(edge.upstreamId) && !affected.has(edge.downstreamId)
    )) {
      const [dependent] = await tx
        .select({ status: s.directorProductionStep.status })
        .from(s.directorProductionStep)
        .where(eq(s.directorProductionStep.id, edge.downstreamId))
        .for('update');
      if (!dependent || !['pending', 'ready'].includes(dependent.status))
        continue;
      await tx
        .update(s.directorProductionDependency)
        .set({ upstreamId: ids.get(edge.upstreamId)! })
        .where(
          and(
            eq(s.directorProductionDependency.upstreamId, edge.upstreamId),
            eq(s.directorProductionDependency.downstreamId, edge.downstreamId)
          )
        );
    }
    // A prepared episode rebuilds its scene plans from the new measured cut.
    // Remove old frame/audio references before any replacement paid generation.
    if ((run.settings as ProductionStart).media?.shotEditDurationsMs) {
      await tx
        .update(s.directorScene)
        .set({ productionPlan: null, productionReview: null })
        .where(
          and(
            eq(s.directorScene.storyId, storyId),
            eq(s.directorScene.userId, userId),
            isNull(s.directorScene.deletedAt)
          )
        );
    }
    const [next] = await tx
      .update(s.directorProductionRun)
      .set({
        status: 'running',
        error: null,
        budgetLimit: request.budgetLimit ?? run.budgetLimit,
        generation: run.generation + 1,
        leaseUntil: null,
        nextWakeAt: new Date(),
        settings: {
          ...liveSettings,
          ...(run.status === 'paused'
            ? {
                reviewDispatchEpoch:
                  ((liveSettings as ReviewSettings).reviewDispatchEpoch ?? 0) +
                  1,
              }
            : {}),
          reworks: {
            ...liveSettings.reworks,
            [request.requestKey]: { hash, stepIds: [...ids.values()] },
          },
        },
        lastSeq: run.lastSeq + 1,
      })
      .where(eq(s.directorProductionRun.id, run.id))
      .returning();
    await tx.insert(s.directorProductionEvent).values({
      runId: run.id,
      seq: next.lastSeq,
      kind: 'rework_requested',
      payload: {
        scope: request.scope,
        reason: request.reason,
        ...(request.frameCrop
          ? { frameCrop: request.frameCrop, mediaGenerationCredits: 0 }
          : {}),
        allowAdditionalCandidate: request.allowAdditionalCandidate === true,
        ...(request.imageModelSlug
          ? { imageModelSlug: request.imageModelSlug }
          : {}),
        replacedStepIds: [...affected],
        newStepIds: [...ids.values()],
      },
    });
    return next;
  });
  if (updated.status === 'running')
    await wakeDirectorProduction(updated.id, updated.generation);
  return updated;
}
