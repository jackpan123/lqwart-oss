import 'server-only';
import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';

import type { KernelDb } from '@/platform/kernel/accept';
import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';
import { requestHash } from '@/platform/kernel/ids';
import {
  createProductionRun,
  findProductionRequest,
  ProductionError,
  type FrozenGeneration,
  type ProductionAdditionalStepPlan,
  type ProductionShotPlan,
} from '@/platform/production/runtime';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorProductionRun,
  directorProductionStep,
  directorScene,
  directorShot,
  directorShotVersion,
  directorStory,
  job,
  mediaAsset,
  modelProviderRoute,
} from '@/config/db/schema';
import { creationFormId, resolveCreationForm } from '@/config/tools';
import { dialoguePerformanceKey } from '@/shared/contracts/director-dialogue';
import { isNativeMinimaxH3Route } from '@/shared/contracts/minimax-h3';
import { validateProductionLipsyncDialogue } from '@/shared/contracts/director-production-validation';
import {
  PRODUCTION_ACTIVE,
  type ProductionOutput,
  type ProductionStart,
} from '@/shared/contracts/director-production-run';
import { parseDirectorScenePlan } from '@/shared/contracts/director-scene-plan';

import {
  compileDialogueGeneration,
  getDirectorDialogue,
} from './director-dialogue';
import { LIPSYNC_CONSTRAINTS } from './director-lipsync';
import { resolveDirectorLipSyncSource } from './director-lipsync-source';
import { validateDirectorPlannedShot } from './director-scene-plan';
import {
  getDirectorShotSpec,
  prepareDirectorShotGeneration,
  ShotSpecError,
} from './director-shot-spec';
import { fetchLipSyncCatalog, fetchVideoModelCatalog } from './video-catalog';
import { matchResolution } from './video-resolution';

export async function hasActiveDirectorProduction(
  userId: string,
  storyId: string
) {
  const [run] = await db()
    .select({ id: directorProductionRun.id })
    .from(directorProductionRun)
    .where(
      and(
        eq(directorProductionRun.userId, userId),
        eq(directorProductionRun.storyId, storyId),
        inArray(directorProductionRun.status, [...PRODUCTION_ACTIVE])
      )
    )
    .limit(1);
  return !!run;
}

export async function compileProductionShot(
  userId: string,
  storyId: string,
  shotId: string,
  revisionId: string,
  tool: string,
  modelSlug: string,
  input: Record<string, unknown>
): Promise<FrozenGeneration> {
  const form = await resolveCreationForm(creationFormId(tool, modelSlug));
  if (!form)
    throw new ProductionError(`The selected ${tool} model is unavailable.`);
  const prepared = await prepareDirectorShotGeneration({
    userId,
    storyId,
    shotId,
    tool,
    input: { ...input, tool },
    inputSchema: form.inputSchema,
    referenceImages: form.referenceImages,
    shotSpecRevisionId: revisionId,
  }).catch((error) => {
    if (error instanceof ShotSpecError)
      throw new ProductionError(error.message);
    throw error;
  });
  const parsed = form.inputSchema.safeParse(prepared.input);
  if (!parsed.success)
    throw new ProductionError(
      parsed.error.issues.map((issue) => issue.message).join('; ')
    );
  const route = form.resolve(parsed.data as Record<string, unknown>);
  if (
    tool === 'animate-video' &&
    Number((route.input as Record<string, unknown>).duration) !==
      Number(input.duration)
  )
    throw new ProductionError(
      'The video model does not support this shot duration. Choose a compatible model or revise the shot specification.'
    );
  return {
    tool,
    canonicalModelId: route.canonicalModelId,
    capability: route.capability,
    input: route.input as Record<string, unknown>,
    ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
  };
}

export async function startDirectorProduction(
  userId: string,
  storyId: string,
  input: ProductionStart,
  owner: { ownerType: 'user' | 'organization'; ownerId: string },
  preparationId?: string
) {
  const existing = await findProductionRequest(
    db() as KernelDb,
    userId,
    storyId,
    input,
    owner
  );
  if (existing) {
    if (existing.status === 'running')
      await wakeDirectorProduction(existing.id, existing.generation);
    return existing;
  }
  const { getEpisodePreparation } = await import(
    './director-episode-preparation'
  );
  const preparation = await getEpisodePreparation(userId, storyId);
  if (
    preparation &&
    ['preparing', 'failed'].includes(preparation.state) &&
    preparation.id !== preparationId
  )
    throw new ProductionError(
      'The complete episode is still preparing its saved references and shot specifications.'
    );
  const videoModel = (await fetchVideoModelCatalog('video.i2v')).find(
    (model) => model.slug === input.videoModelSlug
  );
  const selectedResolution = videoModel
    ? matchResolution(videoModel.resolutions, input.resolution)
    : undefined;
  if (!videoModel || !selectedResolution)
    throw new ProductionError(
      'Choose an available video model and one of its supported resolutions.'
    );
  if (videoModel.slug === 'minimax-h3') {
    /*
     * Native H3 must be the direct MiniMax route. A missing/ambiguous route or
     * a fal/H3-Max fallback is a configuration error, and must stop here
     * before a run row, a reservation or a provider call exists.
     */
    const routes = await db()
      .select({
        id: modelProviderRoute.id,
        providerSlug: modelProviderRoute.providerSlug,
        providerModelId: modelProviderRoute.providerModelId,
        constraints: modelProviderRoute.constraints,
        priority: modelProviderRoute.priority,
      })
      .from(modelProviderRoute)
      .where(
        and(
          eq(modelProviderRoute.canonicalModelId, videoModel.slug),
          eq(modelProviderRoute.enabled, true),
          inArray(modelProviderRoute.providerSlug, [...PRODUCT_PROVIDER_SLUGS])
        )
      )
      .orderBy(asc(modelProviderRoute.priority));
    const resolved = resolveCapabilityRoute(routes, 'video.i2v');
    const route =
      resolved.outcome === 'selected'
        ? (resolved.route as unknown as {
            providerSlug: string;
            providerModelId: string;
          })
        : null;
    if (!route || !isNativeMinimaxH3Route(route))
      throw new ProductionError(
        'MiniMax-H3 is not configured on its native direct route. Production was not started and no credits were reserved. Ask an operator to complete the route configuration.'
      );
  }
  const plans: ProductionShotPlan[] = [];
  const specByShot = new Map<
    string,
    NonNullable<Awaited<ReturnType<typeof getDirectorShotSpec>>>
  >();
  const ordered: Array<{
    shot: typeof directorShot.$inferSelect;
    scene: typeof directorScene.$inferSelect;
  }> = await db()
    .select({ shot: directorShot, scene: directorScene })
    .from(directorShot)
    .innerJoin(directorScene, eq(directorScene.id, directorShot.sceneId))
    .where(
      and(
        eq(directorShot.userId, userId),
        eq(directorShot.storyId, storyId),
        isNull(directorShot.deletedAt),
        isNull(directorScene.deletedAt)
      )
    )
    .orderBy(asc(directorScene.sortOrder), asc(directorShot.sortOrder));
  const windows = new Map<string, { startMs: number; endMs: number }>();
  let cursor = 0;
  for (const { shot, scene } of ordered) {
    if (!input.media) continue;
    const spec = await getDirectorShotSpec(userId, storyId, shot.id);
    const planned = parseDirectorScenePlan(scene.productionPlan)?.shots.find(
      (entry) => entry.shotId === shot.id
    );
    const duration = spec?.spec.targetDurationMs ?? 0;
    windows.set(
      shot.id,
      planned
        ? { startMs: planned.startMs, endMs: planned.endMs }
        : { startMs: cursor, endMs: cursor + duration }
    );
    cursor = planned?.endMs ?? cursor + duration;
  }
  for (const shotId of ordered
    .filter(({ shot }) => input.shotIds.includes(shot.id))
    .map(({ shot }) => shot.id)) {
    const revision = await getDirectorShotSpec(userId, storyId, shotId);
    if (!revision)
      throw new ProductionError(
        'Save a shot specification for every selected shot first.'
      );
    specByShot.set(shotId, revision);
    if (!videoModel.durations.includes(revision.spec.targetDurationMs / 1000))
      throw new ProductionError(
        `The selected video model supports ${videoModel.durations.join(', ')} seconds. Update the selected shot duration or choose a compatible model before starting.`
      );
    let reuse: ProductionShotPlan['reuse'];
    let reuseFrame: ProductionShotPlan['reuseFrame'];
    if (input.reuseSelected) {
      const [selected] = await db()
        .select({ version: directorShotVersion })
        .from(directorShot)
        .innerJoin(
          directorShotVersion,
          eq(directorShot.activeVersionId, directorShotVersion.id)
        )
        .where(
          and(
            eq(directorShot.id, shotId),
            eq(directorShot.userId, userId),
            eq(directorShotVersion.userId, userId),
            eq(directorShotVersion.storyId, storyId),
            eq(directorShotVersion.shotId, shotId),
            eq(directorShotVersion.shotSpecRevisionId, revision.id),
            isNull(directorShotVersion.deletedAt)
          )
        );
      if (selected && ['image', 'video'].includes(selected.version.type))
        reuse = {
          versionId: selected.version.id,
          url: selected.version.resourceUrl,
          type: selected.version.type as 'image' | 'video',
        };
      if (reuse?.type === 'video') {
        const source = await resolveDirectorLipSyncSource({
          userId,
          versionId: reuse.versionId,
        });
        if (source.ok && source.source.jobId) {
          const [sourceJob] = await db()
            .select({ input: job.input })
            .from(job)
            .where(
              and(
                eq(job.id, source.source.jobId),
                eq(job.createdByUserId, userId)
              )
            );
          const sourceInput = sourceJob
            ? (JSON.parse(sourceJob.input) as {
                toolParams?: { directorSourceVersionId?: string };
              })
            : null;
          const frameId = sourceInput?.toolParams?.directorSourceVersionId;
          if (frameId) {
            const [startingFrame] = await db()
              .select()
              .from(directorShotVersion)
              .where(
                and(
                  eq(directorShotVersion.id, frameId),
                  eq(directorShotVersion.userId, userId),
                  eq(directorShotVersion.storyId, storyId),
                  eq(directorShotVersion.shotId, shotId),
                  eq(directorShotVersion.shotSpecRevisionId, revision.id),
                  eq(directorShotVersion.type, 'image'),
                  isNull(directorShotVersion.deletedAt)
                )
              );
            if (startingFrame)
              reuseFrame = {
                versionId: startingFrame.id,
                url: startingFrame.resourceUrl,
              };
          }
        }
      }
    }
    // Reusing an owned, revision-matched frame does not generate a new set.
    // Keep a deferred recipe so any later frame rework runs the full current
    // reference/location validation before accepting a paid job.
    const frameInput = {
      prompt: revision.spec.initialState ?? revision.spec.action,
      aspectRatio: revision.spec.aspectRatio,
      imageCount: 1,
    };
    const frame: ProductionShotPlan['frame'] =
      reuse?.type === 'image' || reuseFrame
        ? {
            deferredFrame: {
              modelSlug: input.imageModelSlug,
              input: frameInput,
            },
          }
        : await compileProductionShot(
            userId,
            storyId,
            shotId,
            revision.id,
            'create-image',
            input.imageModelSlug,
            frameInput
          );
    plans.push({
      shotId,
      revisionId: revision.id,
      frame,
      reuse,
      reuseFrame,
      video: {
        modelSlug: input.videoModelSlug,
        resolution: selectedResolution,
        duration: revision.spec.targetDurationMs / 1000,
        prompt: revision.spec.action,
        aspectRatio: revision.spec.aspectRatio,
        generateAudio: false,
      },
    });
  }
  const additional: ProductionAdditionalStepPlan[] = [];
  const useSchedule = Boolean(input.media?.shotEditDurationsMs);
  if (input.media) {
    const dialogue = await getDirectorDialogue(userId, storyId);
    if (dialogue.revision !== input.media.dialogueRevision)
      throw new ProductionError(
        'The dialogue changed. Reload before starting production.'
      );
    const lines = dialogue.lines.filter((line) =>
      input.shotIds.includes(line.shotId)
    );
    const dialogueIssues = validateProductionLipsyncDialogue({
      specByShot,
      lines,
    });
    if (dialogueIssues.length > 0)
      throw new ProductionError(dialogueIssues[0].message);
    if (lines.some((line) => line.lipsync)) {
      const model = (await fetchLipSyncCatalog()).find(
        (model) => model.slug === input.media!.lipsyncModelSlug
      );
      const constraint = model && LIPSYNC_CONSTRAINTS[model.slug];
      if (!constraint || constraint.lane !== 'video+audio')
        throw new ProductionError(
          'Choose an available lip-sync model that consumes video and audio before starting.'
        );
      for (const line of lines.filter((line) => line.lipsync)) {
        const window = windows.get(line.shotId)!;
        const seconds = plans.find((plan) => plan.shotId === line.shotId)!.video
          .duration as number;
        if (
          constraint.videoRange &&
          (seconds < constraint.videoRange.min ||
            seconds > constraint.videoRange.max)
        )
          throw new ProductionError(
            `The selected lip-sync model requires source video between ${constraint.videoRange.min} and ${constraint.videoRange.max} seconds. Revise this shot duration or choose a compatible model before starting.`
          );
      }
    }
    const ends = [
      ...(useSchedule ? ['schedule'] : []),
      ...plans.map((plan) => `${plan.shotId}:video_review`),
    ];
    for (const line of lines) {
      const shot = plans.find((plan) => plan.shotId === line.shotId)!;
      const window = windows.get(line.shotId)!;
      if (line.offsetMs >= window.endMs - window.startMs)
        throw new ProductionError(
          'A dialogue onset falls outside its shot. Move the line or extend the shot.'
        );
      const frozen = await compileDialogueGeneration(line);
      let reuseAudio: Extract<ProductionOutput, { type: 'audio' }> | undefined;
      if (input.reuseSelected) {
        const sources = await db()
          .select({ output: directorProductionStep.output })
          .from(directorProductionStep)
          .innerJoin(
            directorProductionRun,
            eq(directorProductionRun.id, directorProductionStep.runId)
          )
          .where(
            and(
              eq(directorProductionRun.userId, userId),
              eq(directorProductionRun.storyId, storyId),
              eq(directorProductionRun.billingOwnerId, owner.ownerId),
              eq(directorProductionRun.billingOwnerType, owner.ownerType),
              eq(directorProductionStep.stage, 'dialogue'),
              eq(directorProductionStep.subjectId, line.id),
              eq(directorProductionStep.subjectRevision, line.audioRevisionId),
              eq(directorProductionStep.status, 'succeeded')
            )
          )
          .orderBy(desc(directorProductionStep.createdAt))
          .limit(1);
        const source = sources[0]?.output as ProductionOutput | undefined;
        if (
          source?.type === 'audio' &&
          source.durationMs &&
          source.durationMs > 0
        )
          reuseAudio = source;
      }
      additional.push({
        key: `${line.id}:dialogue`,
        stage: 'dialogue',
        subject: {
          type: 'dialogue_line',
          id: line.id,
          revision: line.audioRevisionId,
        },
        shotId: line.shotId,
        shotSpecRevisionId: null,
        input: { ...frozen, line },
        ...(reuseAudio ? { reuseAudio } : {}),
        dependencies: [],
      });
      if (input.autoReview)
        additional.push({
          key: `${line.id}:dialogue_review`,
          stage: 'dialogue_review',
          subject: {
            type: 'dialogue_line',
            id: line.id,
            revision: line.audioRevisionId,
          },
          shotId: line.shotId,
          shotSpecRevisionId: null,
          input: { line },
          dependencies: [`${line.id}:dialogue`],
        });
      additional.push({
        key: `${line.id}:placement`,
        stage: 'dialogue_placement',
        subject: {
          type: 'dialogue_line',
          id: line.id,
          revision: line.revisionId,
        },
        shotId: line.shotId,
        shotSpecRevisionId: null,
        input: { line, window, subtitles: input.media.subtitles },
        dependencies: [
          `${line.id}:dialogue`,
          ...(input.autoReview ? [`${line.id}:dialogue_review`] : []),
          ...(useSchedule ? ['schedule'] : []),
        ],
      });
      ends.push(`${line.id}:placement`);
      let reuseLipsync = false;
      if (line.lipsync && reuseAudio && shot.reuse?.type === 'video') {
        const [selected] = await db()
          .select({ metadata: directorShotVersion.resourceMetadata })
          .from(directorShotVersion)
          .where(
            and(
              eq(directorShotVersion.id, shot.reuse.versionId),
              eq(directorShotVersion.userId, userId),
              eq(directorShotVersion.storyId, storyId),
              eq(directorShotVersion.shotId, line.shotId),
              eq(directorShotVersion.shotSpecRevisionId, shot.revisionId),
              isNull(directorShotVersion.deletedAt)
            )
          );
        const meta = selected?.metadata as Record<string, unknown> | undefined;
        reuseLipsync =
          meta?.directorDialogueLineId === line.id &&
          meta?.directorDialoguePerformanceKey ===
            dialoguePerformanceKey(line) &&
          meta?.directorDialogueAudioAssetId === reuseAudio.assetId;
      }
      if (line.lipsync && !reuseLipsync) {
        additional.push({
          key: `${line.shotId}:lipsync`,
          stage: 'lipsync',
          subject: { type: 'shot', id: line.shotId, revision: shot.revisionId },
          shotId: line.shotId,
          shotSpecRevisionId: shot.revisionId,
          input: {
            lineId: line.id,
            lineRevisionId: dialoguePerformanceKey(line),
            audioRevisionId: line.audioRevisionId,
            modelSlug: input.media.lipsyncModelSlug,
            offsetMs: line.offsetMs,
          },
          dependencies: [
            `${line.shotId}:video_review`,
            ...(!useSchedule ? [`${line.id}:placement`] : []),
            `${line.id}:dialogue`,
            ...(input.autoReview ? [`${line.id}:dialogue_review`] : []),
          ],
        });
        additional.push({
          key: `${line.shotId}:lipsync_review`,
          stage: 'lipsync_review',
          subject: { type: 'shot', id: line.shotId, revision: shot.revisionId },
          shotId: line.shotId,
          shotSpecRevisionId: shot.revisionId,
          input: {
            lineId: line.id,
            lineRevisionId: dialoguePerformanceKey(line),
            audioRevisionId: line.audioRevisionId,
          },
          dependencies: [`${line.shotId}:lipsync`],
        });
        ends.push(`${line.shotId}:lipsync_review`);
      }
    }
    const subject = {
      type: 'story' as const,
      id: storyId,
      revision: await requestHash({
        shots: plans.map((plan) => ({
          id: plan.shotId,
          revision: plan.revisionId,
        })),
        dialogue: dialogue.revision,
      }),
    };
    if (useSchedule)
      additional.push({
        key: 'schedule',
        stage: 'schedule',
        subject,
        shotId: null,
        shotSpecRevisionId: null,
        input: {
          shots: plans.map((plan) => ({
            shotId: plan.shotId,
            sourceDurationMs: Number(plan.video.duration) * 1000,
            editDurationMs:
              input.media!.shotEditDurationsMs?.[plan.shotId] ??
              windows.get(plan.shotId)!.endMs -
                windows.get(plan.shotId)!.startMs,
          })),
        },
        dependencies: lines.flatMap((line) => [
          `${line.id}:dialogue`,
          ...(input.autoReview ? [`${line.id}:dialogue_review`] : []),
        ]),
      });
    const composition = plans.map((plan) => ({
      shotId: plan.shotId,
      ...windows.get(plan.shotId)!,
    }));
    for (const [stage, dependencies] of [
      ['composition', ends],
      ['preview', ['composition']],
      ['quality_review', ['preview']],
      ['final_export', ['quality_review']],
    ] as const)
      additional.push({
        key: stage,
        stage,
        subject,
        shotId: null,
        shotSpecRevisionId: null,
        input:
          stage === 'composition'
            ? { shots: composition, endCard: input.media.endCard }
            : {},
        dependencies: [...dependencies],
      });
  }
  const run = await createProductionRun(
    db() as KernelDb,
    userId,
    storyId,
    input,
    plans,
    owner,
    additional
  );
  await wakeDirectorProduction(run.id, run.generation);
  return run;
}

export async function compileProductionFrame(
  run: { userId: string; storyId: string },
  step: {
    shotId: string | null;
    shotSpecRevisionId: string | null;
    input: unknown;
  }
) {
  if (!step.shotId || !step.shotSpecRevisionId)
    throw new ProductionError('The visual step has no shot specification.');
  const recipe = (
    step.input as {
      deferredFrame: { modelSlug: string; input: Record<string, unknown> };
    }
  ).deferredFrame;
  return compileProductionShot(
    run.userId,
    run.storyId,
    step.shotId,
    step.shotSpecRevisionId,
    'create-image',
    recipe.modelSlug,
    recipe.input
  );
}

export async function compileProductionVideo(
  run: { userId: string; storyId: string },
  step: {
    shotId: string | null;
    shotSpecRevisionId: string | null;
    input: unknown;
  },
  source: { id: string; url: string }
) {
  if (!step.shotId || !step.shotSpecRevisionId)
    throw new ProductionError('The visual step has no shot specification.');
  const input = step.input as Record<string, unknown>;
  const planned = await validateDirectorPlannedShot(
    run.userId,
    run.storyId,
    step.shotId,
    { operation: 'video', requirePlan: false, imageUrl: source.url }
  );
  if (!planned.ok) throw new ProductionError(planned.message);
  if (
    planned.planned &&
    planned.shot.endMs - planned.shot.startMs > Number(input.duration) * 1000
  )
    throw new ProductionError(
      'The shot duration differs from the saved scene timing. Update the shot specification before producing.'
    );
  return compileProductionShot(
    run.userId,
    run.storyId,
    step.shotId,
    step.shotSpecRevisionId,
    'animate-video',
    String(input.modelSlug),
    {
      ...input,
      imageUrl: source.url,
      imageUrls: [source.url],
      toolParams: { directorSourceVersionId: source.id },
    }
  );
}

/** A human review only wakes the checker; it cannot mark quality passed. */
export async function wakeDirectorProductionQuality(
  userId: string,
  storyId: string
) {
  const run = await db().transaction(async (tx: any) => {
    await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.id, storyId),
          eq(directorStory.userId, userId),
          isNull(directorStory.deletedAt)
        )
      )
      .for('update');
    const [current] = await tx
      .select()
      .from(directorProductionRun)
      .where(
        and(
          eq(directorProductionRun.userId, userId),
          eq(directorProductionRun.storyId, storyId),
          eq(directorProductionRun.status, 'waiting_review')
        )
      )
      .for('update');
    if (!current) return null;
    const updated = await tx
      .update(directorProductionStep)
      .set({ status: 'ready' })
      .where(
        and(
          eq(directorProductionStep.runId, current.id),
          eq(directorProductionStep.stage, 'quality_review'),
          eq(directorProductionStep.status, 'waiting_review')
        )
      )
      .returning();
    if (!updated.length) return null;
    const [run] = await tx
      .update(directorProductionRun)
      .set({
        status: 'running',
        generation: current.generation + 1,
        leaseUntil: null,
        nextWakeAt: new Date(),
      })
      .where(eq(directorProductionRun.id, current.id))
      .returning();
    return run;
  });
  if (run) await wakeDirectorProduction(run.id, run.generation);
}

/** Best-effort low-latency wake. The persisted due row is the recovery source. */
export async function wakeDirectorProduction(
  runId: string,
  generation: number
) {
  const base = process.env.PLATFORM_API_URL || process.env.PLATFORM_PUBLIC_URL;
  const secret = process.env.PLATFORM_RPC_SECRET;
  if (!base || !secret) return false;
  try {
    const response = await fetch(
      `${base.replace(/\/+$/, '')}/rpc/production.wake`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-platform-secret': secret,
        },
        body: JSON.stringify({ runId, generation }),
        signal: AbortSignal.timeout(10000),
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}
