import 'server-only';

import { ProductionError } from '@/platform/production/runtime';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import * as s from '@/config/db/schema.postgres';
import type { ProductionOutput } from '@/shared/contracts/director-production-run';
import type {
  DirectorScenePlan,
  DirectorScenePlanInput,
} from '@/shared/contracts/director-scene-plan';

import { checkDirectorScenePlan } from './director-scene-plan';
import { getDirectorShotSpec } from './director-shot-spec';

/** Freeze editing plans only after selected frames and complete measured speech exist. */
export async function buildEpisodeScenePlans(
  run: typeof s.directorProductionRun.$inferSelect,
  windows: Array<{ shotId: string; startMs: number; endMs: number }>
) {
  const [preparation] = await db()
    .select({ id: s.directorEpisodePreparation.id })
    .from(s.directorEpisodePreparation)
    .where(
      and(
        eq(s.directorEpisodePreparation.runId, run.id),
        eq(s.directorEpisodePreparation.userId, run.userId)
      )
    );
  if (!preparation) return [];
  const [shots, steps, clips]: [
    Array<typeof s.directorShot.$inferSelect>,
    Array<typeof s.directorProductionStep.$inferSelect>,
    Array<typeof s.directorClip.$inferSelect>,
  ] = await Promise.all([
    db()
      .select()
      .from(s.directorShot)
      .where(
        and(
          eq(s.directorShot.storyId, run.storyId),
          eq(s.directorShot.userId, run.userId),
          isNull(s.directorShot.deletedAt)
        )
      ),
    db()
      .select()
      .from(s.directorProductionStep)
      .where(
        and(
          eq(s.directorProductionStep.runId, run.id),
          eq(s.directorProductionStep.status, 'succeeded')
        )
      )
      .orderBy(desc(s.directorProductionStep.candidateNo)),
    db()
      .select()
      .from(s.directorClip)
      .where(
        and(
          eq(s.directorClip.storyId, run.storyId),
          eq(s.directorClip.userId, run.userId),
          eq(s.directorClip.trackId, `${run.storyId}:vo`),
          isNull(s.directorClip.deletedAt)
        )
      ),
  ]);
  const scenes = new Map<string, DirectorScenePlanInput>();
  for (const window of windows) {
    const shot = shots.find((shot) => shot.id === window.shotId);
    const revision = await getDirectorShotSpec(
      run.userId,
      run.storyId,
      window.shotId
    );
    if (!shot || !revision)
      throw new ProductionError(
        'The episode shot specification is unavailable.'
      );
    const frame = steps.find(
      (step) =>
        step.shotId === shot.id &&
        step.stage === 'frame_review' &&
        step.shotSpecRevisionId === revision.id
    )?.output as ProductionOutput | undefined;
    if (frame?.type !== 'shot_version')
      throw new ProductionError(
        'Every scene plan requires its reviewed starting frame.'
      );
    let scene = scenes.get(shot.sceneId);
    if (!scene) {
      scene = {
        sceneStartMs: window.startMs,
        targetDurationMs: window.endMs - window.startMs,
        locationAnchorId: revision.spec.location?.entityId ?? '',
        shots: [],
      };
      scenes.set(shot.sceneId, scene);
    }
    if (!scene.locationAnchorId && revision.spec.location)
      scene.locationAnchorId = revision.spec.location.entityId;
    scene.targetDurationMs = window.endMs - scene.sceneStartMs;
    const lineSteps = steps.filter(
      (step) => step.stage === 'dialogue_placement' && step.shotId === shot.id
    );
    const clipIds = lineSteps
      .flatMap((step) => {
        const value = step.output as ProductionOutput | null;
        return value?.type === 'placement' ? [value.clipId] : [];
      })
      .filter((id) => clips.some((clip) => clip.id === id));
    scene.shots.push({
      ...window,
      shotSpecRevisionId: revision.id,
      purpose: lineSteps.length
        ? steps.some(
            (step) => step.shotId === shot.id && step.stage === 'lipsync_review'
          )
          ? 'onscreen_dialogue'
          : 'voiceover'
        : 'reaction',
      dialogueClipIds: clipIds,
      referenceVersionIds: [frame.versionId],
      characters: revision.spec.cast.map((binding) => ({
        anchorId: binding.entityId,
        appearance: `Frozen appearance ${binding.appearanceId}`,
        pose: 'other' as const,
        position: 'Blocking follows the reviewed starting frame.',
        eyeline: 'Eyeline follows the reviewed starting frame.',
      })),
      entryAction: revision.spec.action.slice(0, 600),
      exitAction:
        'Finish the planned action within this measured edit; retain the selected identity and setting.',
    });
  }
  const checked: Array<{ sceneId: string; plan: DirectorScenePlan }> = [];
  for (const [sceneId, input] of scenes) {
    const result = await checkDirectorScenePlan(
      run.userId,
      run.storyId,
      sceneId,
      input
    );
    if (!result.ok)
      throw new ProductionError(
        result.issues.map((issue) => issue.message).join('; ')
      );
    checked.push({ sceneId, plan: result.plan });
  }
  return checked;
}
