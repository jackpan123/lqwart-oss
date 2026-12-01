import 'server-only';

import {
  ProductionError,
  type FrozenGeneration,
} from '@/platform/production/runtime';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import * as s from '@/config/db/schema.postgres';
import { creationFormId, resolveCreationForm } from '@/config/tools';
import { DirectorClipCreateInput } from '@/shared/contracts/director';
import type { DialogueLine } from '@/shared/contracts/director-dialogue';
import { scheduleEpisodeShots } from '@/shared/contracts/director-episode-schedule';
import type {
  ProductionOutput,
  ProductionStart,
} from '@/shared/contracts/director-production-run';
import { parseDirectorScenePlan } from '@/shared/contracts/director-scene-plan';
import { dispatchDirectorExport } from '@/shared/lib/platform-client';

import {
  AUTOMATIC_REVIEW_STAGES,
  executeAutomaticReview,
} from './director-auto-review';
import { createDirectorClip } from './director-clip';
import { measuredDialogueWindow } from './director-dialogue';
import {
  computeLipsyncDuration,
  LIPSYNC_CONSTRAINTS,
  prepareDirectorLipSyncAudio,
  prepareDirectorLipSyncVideo,
} from './director-lipsync';
import { resolveDirectorLipSyncSource } from './director-lipsync-source';
import { validateDirectorPlannedShot } from './director-scene-plan';
import { prepareDirectorShotGeneration } from './director-shot-spec';

type Run = typeof s.directorProductionRun.$inferSelect;
type Step = typeof s.directorProductionStep.$inferSelect;
const output = (step: Step) => step.output as ProductionOutput | null;

export async function compileProductionMedia(
  run: Run,
  step: Step,
  parents: Step[]
): Promise<FrozenGeneration | null> {
  const input = step.input as {
    modelSlug: string;
    offsetMs: number;
    lineId: string;
    audioRevisionId: string;
  };
  const video = parents
    .map(output)
    .find((value) => value?.type === 'shot_version');
  const audioParent = parents.find(
    (parent) => output(parent)?.type === 'audio'
  );
  const audio = audioParent && output(audioParent);
  if (
    step.stage !== 'lipsync' ||
    !step.shotId ||
    !step.shotSpecRevisionId ||
    video?.type !== 'shot_version' ||
    audio?.type !== 'audio' ||
    audioParent?.subjectId !== input.lineId ||
    audioParent?.subjectRevision !== input.audioRevisionId
  )
    throw new ProductionError(
      'Lip sync requires a selected video and a complete measured dialogue line.'
    );
  if (LIPSYNC_CONSTRAINTS[input.modelSlug]?.lane !== 'video+audio')
    throw new ProductionError(
      'Choose an available lip-sync model that consumes video and audio for this production.'
    );
  const source = await resolveDirectorLipSyncSource({
    userId: run.userId,
    versionId: video.versionId,
  });
  if (!source.ok) throw new ProductionError(source.message);
  const [owned] = await db()
    .select()
    .from(s.directorShotVersion)
    .where(
      and(
        eq(s.directorShotVersion.id, source.source.id),
        eq(s.directorShotVersion.userId, run.userId),
        eq(s.directorShotVersion.storyId, run.storyId),
        eq(s.directorShotVersion.shotId, step.shotId),
        eq(s.directorShotVersion.shotSpecRevisionId, step.shotSpecRevisionId),
        isNull(s.directorShotVersion.deletedAt)
      )
    );
  const videoSeconds = Number(
    (owned?.resourceMetadata as { duration?: number })?.duration
  );
  if (
    !owned ||
    owned.type !== 'video' ||
    !(videoSeconds > 0) ||
    !(audio.durationMs && audio.durationMs > 0)
  )
    throw new ProductionError(
      'The source video or dialogue has no verified duration. No lip-sync job was submitted.'
    );
  measuredDialogueWindow(input.offsetMs, audio.durationMs, videoSeconds * 1000);
  const planned = await validateDirectorPlannedShot(
    run.userId,
    run.storyId,
    step.shotId,
    { operation: 'lipsync', requirePlan: false, audioUrl: audio.url }
  );
  if (!planned.ok) throw new ProductionError(planned.message);
  const signal = AbortSignal.timeout(12000);
  const preparedAudio = await prepareDirectorLipSyncAudio({
    userId: run.userId,
    versionId: owned.id,
    audioUrl: audio.url,
    modelSlug: input.modelSlug,
    videoSeconds,
    offsetMs: input.offsetMs,
    maxWaitMs: 0,
    signal,
  });
  if (!preparedAudio.ok) {
    if (/preparation is still running/i.test(preparedAudio.message))
      return null;
    throw new ProductionError(preparedAudio.message);
  }
  const preparedVideo = await prepareDirectorLipSyncVideo({
    userId: run.userId,
    versionId: owned.id,
    modelSlug: input.modelSlug,
    maxWaitMs: 0,
    signal,
  });
  if (!preparedVideo.ok) {
    if (/preparation is still running/i.test(preparedVideo.message))
      return null;
    throw new ProductionError(preparedVideo.message);
  }
  const duration = computeLipsyncDuration({
    slug: input.modelSlug,
    audioSeconds: preparedAudio.durationSeconds,
    videoSeconds,
  });
  if (!duration.ok) throw new ProductionError(duration.message);
  const form = await resolveCreationForm(
    creationFormId('lip-sync', input.modelSlug)
  );
  if (!form)
    throw new ProductionError(
      'The selected lip-sync model is unavailable; choose a replacement explicitly.'
    );
  const prepared = await prepareDirectorShotGeneration({
    userId: run.userId,
    storyId: run.storyId,
    shotId: step.shotId,
    shotSpecRevisionId: step.shotSpecRevisionId,
    tool: 'lip-sync',
    inputSchema: form.inputSchema,
    referenceImages: form.referenceImages,
    input: {
      tool: 'lip-sync',
      videoUrl: preparedVideo.url,
      audioUrl: preparedAudio.url,
      duration: duration.durationSec,
      toolParams: {
        directorSourceVersionId: owned.id,
        dialogueAudioTrack: 'vo',
        directorDialogueAudioAssetId: audio.assetId,
        directorDialogueLineId: input.lineId,
        directorDialogueAudioRevisionId: input.audioRevisionId,
      },
    },
  });
  const parsed = form.inputSchema.safeParse(prepared.input);
  if (!parsed.success)
    throw new ProductionError(
      parsed.error.issues.map((issue) => issue.message).join('; ')
    );
  const route = form.resolve(parsed.data as Record<string, unknown>);
  return {
    tool: 'lip-sync',
    capability: route.capability,
    canonicalModelId: route.canonicalModelId,
    input: route.input as Record<string, unknown>,
    ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
  };
}

/** Internal only: locks protect every free side effect, not just its result. */
class ProductionAdmissionExpired extends Error {}
async function lockCurrentRun(tx: any, run: Run, step: Step): Promise<boolean> {
  await tx
    .select({ id: s.directorStory.id })
    .from(s.directorStory)
    .where(
      and(
        eq(s.directorStory.id, run.storyId),
        eq(s.directorStory.userId, run.userId),
        isNull(s.directorStory.deletedAt)
      )
    )
    .for('update');
  const [current] = await tx
    .select()
    .from(s.directorProductionRun)
    .where(eq(s.directorProductionRun.id, run.id))
    .for('update');
  const [currentStep] = await tx
    .select()
    .from(s.directorProductionStep)
    .where(eq(s.directorProductionStep.id, step.id))
    .for('update');
  return (
    !!current &&
    current.generation === run.generation &&
    current.status === 'running' &&
    !current.cancelRequestedAt &&
    !!current.leaseUntil &&
    current.leaseUntil.getTime() > Date.now() &&
    currentStep?.status === 'ready'
  );
}
async function editCurrentRun<T>(
  run: Run,
  step: Step,
  edit: (tx: any) => Promise<T>
): Promise<T | null> {
  return db().transaction(async (tx: any) =>
    (await lockCurrentRun(tx, run, step)) ? edit(tx) : null
  );
}

async function addClip(
  tx: any,
  userId: string,
  storyId: string,
  id: string,
  input: unknown
) {
  const [existing] = await tx
    .select({ id: s.directorClip.id })
    .from(s.directorClip)
    .where(
      and(
        eq(s.directorClip.id, id),
        eq(s.directorClip.userId, userId),
        eq(s.directorClip.storyId, storyId)
      )
    );
  if (existing) return existing.id as string;
  const parsed = DirectorClipCreateInput.safeParse(input);
  if (!parsed.success)
    throw new ProductionError(
      'The measured media cannot be placed on this timeline.'
    );
  const clipId = await createDirectorClip(userId, storyId, parsed.data, {
    database: tx,
    clipId: id,
  });
  if (!clipId)
    throw new ProductionError(
      'The timeline could not accept this measured media.'
    );
  return clipId;
}

export async function executeProductionFree(
  run: Run,
  step: Step,
  parents: Step[]
): Promise<{
  status: 'ready' | 'succeeded' | 'waiting_review' | 'failed';
  output?: ProductionOutput;
  error?: string;
}> {
  if (
    (run.settings as ProductionStart).autoReview &&
    AUTOMATIC_REVIEW_STAGES.includes(step.stage)
  ) {
    return executeAutomaticReview(run, step, parents, async () => {
      const selected = await editCurrentRun(run, step, async (tx) => {
        if (step.stage === 'dialogue_review') return true;
        const candidate = parents
          .map(output)
          .find((o) => o?.type === 'shot_version');
        if (
          candidate?.type !== 'shot_version' ||
          !step.shotId ||
          !step.shotSpecRevisionId
        )
          throw new ProductionError('The reviewed visual candidate is missing');
        const [owned] = await tx
          .select({ id: s.directorShotVersion.id })
          .from(s.directorShotVersion)
          .where(
            and(
              eq(s.directorShotVersion.id, candidate.versionId),
              eq(s.directorShotVersion.userId, run.userId),
              eq(s.directorShotVersion.storyId, run.storyId),
              eq(s.directorShotVersion.shotId, step.shotId),
              eq(
                s.directorShotVersion.shotSpecRevisionId,
                step.shotSpecRevisionId
              ),
              isNull(s.directorShotVersion.deletedAt)
            )
          );
        if (!owned)
          throw new ProductionError(
            'The reviewed version no longer belongs to this shot'
          );
        const rows = await tx
          .update(s.directorShot)
          .set({ activeVersionId: candidate.versionId })
          .where(
            and(
              eq(s.directorShot.id, step.shotId),
              eq(s.directorShot.userId, run.userId),
              eq(s.directorShot.currentSpecRevisionId, step.shotSpecRevisionId),
              isNull(s.directorShot.deletedAt)
            )
          )
          .returning({ id: s.directorShot.id });
        if (!rows.length)
          throw new ProductionError('The shot changed during review');
        return true;
      });
      return selected === true;
    });
  }
  if (step.stage === 'schedule') {
    const { shots } = step.input as {
      shots: Array<{
        shotId: string;
        sourceDurationMs: number;
        editDurationMs: number;
      }>;
    };
    const measured = parents
      .filter((parent) => parent.stage === 'dialogue')
      .map((parent) => {
        const audio = output(parent);
        if (audio?.type !== 'audio' || !audio.durationMs)
          throw new ProductionError(
            'Every scheduled line needs measured audio.'
          );
        const line = (parent.input as { line: DialogueLine }).line;
        return {
          shotId: line.shotId,
          offsetMs: line.offsetMs,
          durationMs: audio.durationMs,
        };
      });
    try {
      return {
        status: 'succeeded',
        output: {
          type: 'schedule',
          shots: scheduleEpisodeShots(shots, measured),
        },
      };
    } catch (error) {
      throw new ProductionError(
        error instanceof Error
          ? error.message
          : 'Unable to schedule complete dialogue.'
      );
    }
  }
  if (step.stage === 'dialogue_placement') {
    const {
      line,
      window: frozenWindow,
      subtitles,
    } = step.input as {
      line: DialogueLine;
      window: { startMs: number; endMs: number };
      subtitles: boolean;
    };
    const schedule = parents
      .map(output)
      .find((value) => value?.type === 'schedule');
    const window =
      schedule?.type === 'schedule'
        ? schedule.shots.find((value) => value.shotId === line.shotId)
        : frozenWindow;
    if (!window)
      throw new ProductionError('The dialogue has no measured shot schedule.');
    const audioParent = parents.find(
      (parent) => output(parent)?.type === 'audio'
    );
    const audio = audioParent && output(audioParent);
    if (audio?.type !== 'audio')
      throw new ProductionError('The complete dialogue recording is missing.');
    const timing = measuredDialogueWindow(
      window.startMs + line.offsetMs,
      audio.durationMs,
      window.endMs
    );
    const placed = await editCurrentRun(run, step, async (tx) => {
      const [document] = await tx
        .select()
        .from(s.directorDialogueDocument)
        .where(eq(s.directorDialogueDocument.storyId, run.storyId));
      if (
        !(document?.lines as DialogueLine[] | undefined)?.some(
          (current) =>
            current.id === line.id && current.revisionId === line.revisionId
        )
      )
        throw new ProductionError(
          'The dialogue changed before placement. Rework its current revision.'
        );
      // Line identity survives rework and cancelled/new runs. Replace only this
      // line's prior placements; other lines and legacy clips remain untouched.
      const priorRows = await tx
        .select({ output: s.directorProductionStep.output })
        .from(s.directorProductionStep)
        .innerJoin(
          s.directorProductionRun,
          eq(s.directorProductionRun.id, s.directorProductionStep.runId)
        )
        .where(
          and(
            eq(s.directorProductionRun.userId, run.userId),
            eq(s.directorProductionRun.storyId, run.storyId),
            eq(s.directorProductionStep.stage, 'dialogue_placement'),
            eq(s.directorProductionStep.subjectType, 'dialogue_line'),
            eq(s.directorProductionStep.subjectId, line.id)
          )
        );
      const priorPlacements = priorRows
        .map(
          (row: { output: unknown }) => row.output as ProductionOutput | null
        )
        .filter(
          (
            value: ProductionOutput | null
          ): value is Extract<ProductionOutput, { type: 'placement' }> =>
            value?.type === 'placement'
        );
      const oldAudioIds = new Set<string>(
        priorPlacements.map(
          (value: Extract<ProductionOutput, { type: 'placement' }>) =>
            value.clipId
        )
      );
      const oldClipIds = new Set<string>(
        priorPlacements.flatMap(
          (value: Extract<ProductionOutput, { type: 'placement' }>) => [
            value.clipId,
            ...(value.captionClipId ? [value.captionClipId] : []),
          ]
        )
      );
      const clipId = await addClip(
        tx,
        run.userId,
        run.storyId,
        `dcl_${step.id}_vo`,
        {
          track: 'vo',
          kind: 'resource',
          resourceType: 'audio',
          resourceUrl: audio.url,
          timelineStartMs: timing.startMs,
          sourceInMs: 0,
          sourceOutMs: audio.durationMs,
          durationMs: audio.durationMs,
        }
      );
      const captionClipId = subtitles
        ? await addClip(tx, run.userId, run.storyId, `dcl_${step.id}_caption`, {
            track: 'captions',
            kind: 'text',
            text: line.captionText ?? line.text,
            timelineStartMs: timing.startMs,
            durationMs: audio.durationMs,
          })
        : null;
      // Existing scene plans retain their blocking and immutable references. Only
      // this explicitly replaced dialogue window changes, using measured audio.
      const [scene] = await tx
        .select({ scene: s.directorScene })
        .from(s.directorShot)
        .innerJoin(
          s.directorScene,
          eq(s.directorScene.id, s.directorShot.sceneId)
        )
        .where(
          and(
            eq(s.directorShot.id, line.shotId),
            eq(s.directorShot.userId, run.userId),
            eq(s.directorShot.storyId, run.storyId)
          )
        );
      const plan = parseDirectorScenePlan(scene?.scene.productionPlan);
      if (plan) {
        const planned = plan.shots.find((shot) => shot.shotId === line.shotId);
        if (
          !planned ||
          planned.startMs !== window.startMs ||
          planned.endMs !== window.endMs
        )
          throw new ProductionError(
            'The scene timing changed. Rework dialogue against the current shot window.'
          );
        await tx
          .update(s.directorScene)
          .set({
            productionPlan: {
              ...plan,
              savedAt: new Date().toISOString(),
              shots: plan.shots.map((shot) =>
                shot.shotId === line.shotId
                  ? {
                      ...shot,
                      dialogueClipIds: [
                        ...shot.dialogueClipIds.filter(
                          (id) => !oldAudioIds.has(id) && id !== clipId
                        ),
                        clipId,
                      ],
                    }
                  : shot
              ),
              audio: [
                ...plan.audio.filter(
                  (item) =>
                    !oldAudioIds.has(item.clipId) && item.clipId !== clipId
                ),
                {
                  clipId,
                  url: audio.url,
                  startMs: timing.startMs,
                  durationMs: audio.durationMs!,
                  sourceInMs: 0,
                  sourceOutMs: audio.durationMs!,
                  speed: 1,
                },
              ],
            },
          })
          .where(eq(s.directorScene.id, scene!.scene.id));
      }
      for (const id of oldClipIds) {
        if (id === clipId || id === captionClipId) continue;
        await tx
          .update(s.directorClip)
          .set({ deletedAt: new Date() })
          .where(
            and(
              eq(s.directorClip.id, id),
              eq(s.directorClip.userId, run.userId),
              eq(s.directorClip.storyId, run.storyId)
            )
          );
      }
      return {
        type: 'placement' as const,
        clipId,
        captionClipId,
        startMs: timing.startMs,
        endMs: timing.endMs,
      };
    });
    return placed
      ? { status: 'succeeded', output: placed }
      : { status: 'ready' };
  }
  if (step.stage === 'composition') {
    const { shots: frozenShots, endCard } = step.input as {
      shots: Array<{ shotId: string; startMs: number; endMs: number }>;
      endCard?: { text: string; durationMs: number };
    };
    const schedule = parents
      .map(output)
      .find((value) => value?.type === 'schedule');
    const shots = schedule?.type === 'schedule' ? schedule.shots : frozenShots;
    const composed = await editCurrentRun(run, step, async (tx) => {
      const clipIds: string[] = [];
      for (const window of shots) {
        const expectedParent = parents
          .filter(
            (parent) =>
              parent.shotId === window.shotId &&
              ['video_review', 'lipsync_review'].includes(parent.stage)
          )
          .sort(
            (a, b) =>
              (b.stage === 'lipsync_review' ? 1 : 0) -
              (a.stage === 'lipsync_review' ? 1 : 0)
          )[0];
        const expected = expectedParent && output(expectedParent);
        const reviewedWindow = (
          expectedParent?.input as { reviewWindowMs?: number } | undefined
        )?.reviewWindowMs;
        if (
          reviewedWindow !== undefined &&
          reviewedWindow !== window.endMs - window.startMs
        )
          throw new ProductionError(
            'The planned cut changed after video review. Review its complete new window before assembly.'
          );
        const [selected] = await tx
          .select({ shot: s.directorShot, version: s.directorShotVersion })
          .from(s.directorShot)
          .innerJoin(
            s.directorShotVersion,
            eq(s.directorShot.activeVersionId, s.directorShotVersion.id)
          )
          .where(
            and(
              eq(s.directorShot.id, window.shotId),
              eq(s.directorShot.userId, run.userId),
              eq(s.directorShot.storyId, run.storyId),
              eq(s.directorShotVersion.userId, run.userId),
              isNull(s.directorShotVersion.deletedAt)
            )
          );
        if (
          !selected ||
          selected.version.type !== 'video' ||
          expected?.type !== 'shot_version' ||
          selected.version.id !== expected.versionId ||
          selected.version.shotSpecRevisionId !==
            selected.shot.currentSpecRevisionId ||
          Number(
            (selected.version.resourceMetadata as { duration?: number })
              ?.duration
          ) *
            1000 <
            window.endMs - window.startMs - 100
        )
          throw new ProductionError(
            'Every final shot needs selected video with sufficient measured duration.'
          );
        const existingClips = await tx
          .select()
          .from(s.directorClip)
          .where(
            and(
              eq(s.directorClip.userId, run.userId),
              eq(s.directorClip.storyId, run.storyId),
              eq(s.directorClip.shotId, window.shotId),
              eq(s.directorClip.trackId, `${run.storyId}:video`),
              isNull(s.directorClip.deletedAt)
            )
          );
        if (existingClips.length > 1)
          throw new ProductionError(
            'This shot has multiple timeline edits. Keep one explicit shot clip before production assembly.'
          );
        const existing = existingClips[0];
        if (existing) {
          await tx
            .update(s.directorClip)
            .set({
              timelineStartMs: window.startMs,
              durationMs: window.endMs - window.startMs,
              sourceInMs: 0,
              sourceOutMs: window.endMs - window.startMs,
              speed: 1,
              volume: 0,
              seedPlaceholder: false,
            })
            .where(eq(s.directorClip.id, existing.id));
          clipIds.push(existing.id);
        } else
          clipIds.push(
            await addClip(
              tx,
              run.userId,
              run.storyId,
              `dcl_${step.id}_${window.shotId}`,
              {
                track: 'video',
                kind: 'shot',
                shotId: window.shotId,
                timelineStartMs: window.startMs,
                durationMs: window.endMs - window.startMs,
                sourceInMs: 0,
                sourceOutMs: window.endMs - window.startMs,
                volume: 0,
              }
            )
          );
      }
      if (endCard) {
        const cardId = await addClip(
          tx,
          run.userId,
          run.storyId,
          `dcl_${run.id}_endcard`,
          {
            track: 'captions',
            kind: 'text',
            text: endCard.text,
            timelineStartMs: Math.max(...shots.map((shot) => shot.endMs)),
            durationMs: endCard.durationMs,
          }
        );
        await tx
          .update(s.directorClip)
          .set({
            timelineStartMs: Math.max(...shots.map((shot) => shot.endMs)),
            durationMs: endCard.durationMs,
            text: endCard.text,
          })
          .where(
            and(
              eq(s.directorClip.id, cardId),
              eq(s.directorClip.userId, run.userId)
            )
          );
        clipIds.push(cardId);
      }
      return { type: 'composition' as const, clipIds };
    });
    if (!composed) return { status: 'ready' };
    const { buildEpisodeScenePlans } = await import(
      './director-episode-scene-plan'
    );
    const scenePlans = await buildEpisodeScenePlans(run, shots);
    const saved = await editCurrentRun(run, step, async (tx) => {
      for (const { sceneId, plan } of scenePlans) {
        await tx
          .update(s.directorScene)
          .set({ productionPlan: plan })
          .where(
            and(
              eq(s.directorScene.id, sceneId),
              eq(s.directorScene.userId, run.userId),
              eq(s.directorScene.storyId, run.storyId),
              isNull(s.directorScene.deletedAt)
            )
          );
      }
      return true;
    });
    return saved
      ? { status: 'succeeded', output: composed }
      : { status: 'ready' };
  }
  const { executeProductionExport, checkProductionQuality } = await import(
    './director-quality-production'
  );
  if (step.stage === 'preview' || step.stage === 'final_export') {
    const purpose = step.stage === 'preview' ? 'preview' : 'final';
    const [existing] = await db()
      .select({
        status: s.directorExport.status,
        error: s.directorExport.error,
      })
      .from(s.directorExport)
      .where(
        and(
          eq(s.directorExport.userId, run.userId),
          eq(s.directorExport.storyId, run.storyId),
          eq(s.directorExport.requestKey, `production:${step.id}`)
        )
      );
    if (existing?.status === 'failed')
      return {
        status: 'failed',
        error: `Rendering failed: ${existing.error ?? 'unknown render failure'}. Retry this export explicitly; existing media and review remain saved.`,
      };
    const result = await executeProductionExport({
      userId: run.userId,
      storyId: run.storyId,
      requestKey: `production:${step.id}`,
      purpose,
      // Neither callback is part of the HTTP contract. Creation and dispatch
      // each linearize under the same locks as cancellation and rework.
      admission: {
        beforeInsert: async (tx) => {
          if (!(await lockCurrentRun(tx, run, step)))
            throw new ProductionAdmissionExpired();
        },
        dispatch: async (exportId) => {
          const dispatched = await editCurrentRun(run, step, async () =>
            dispatchDirectorExport(exportId)
          );
          if (dispatched === null) throw new ProductionAdmissionExpired();
          return dispatched;
        },
      },
    }).catch((error) => {
      if (error instanceof ProductionAdmissionExpired) return null;
      if (
        error instanceof Error &&
        error.name === 'DirectorQualityRequiredError'
      )
        throw new ProductionError(error.message);
      throw error;
    });
    if (!result) return { status: 'ready' };
    return {
      status: result.status === 'done' ? 'succeeded' : 'ready',
      output: {
        type: 'export',
        exportId: result.exportId,
        purpose,
        fingerprint: result.fingerprint,
      },
    };
  }
  if (step.stage === 'quality_review') {
    const preview = parents
      .map(output)
      .find((value) => value?.type === 'export');
    if (preview?.type !== 'export')
      throw new ProductionError(
        'A completed preview is required for quality review.'
      );
    const review = await checkProductionQuality({
      userId: run.userId,
      storyId: run.storyId,
      previewExportId: preview.exportId,
    });
    return {
      status: review.passed ? 'succeeded' : 'waiting_review',
      output: {
        type: 'quality',
        fingerprint: review.fingerprint,
        reviewIds: review.reviewIds,
      },
    };
  }
  throw new ProductionError('Unknown production stage.');
}
