import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorScene } from '@/config/db/schema';
import type {
  SceneContinuity,
  SegmentContinuity,
} from '@/shared/contracts/director-continuity';
import { segmentContinuityContext } from '@/shared/lib/director-continuity';

import { getDirectorBoard } from './director-board';

export async function saveDirectorContinuity(
  userId: string,
  sceneId: string,
  input: {
    storyId: string;
    expectedSavedAt: string;
    continuity: SceneContinuity;
    shotId: string;
    segmentContinuity: SegmentContinuity;
    videoPrompt?: string;
  }
) {
  const board = await getDirectorBoard(userId, input.storyId);
  const scene = board?.scenes.find((scene) => scene.id === sceneId);
  const plan = scene?.productionPlan;
  if (
    !plan ||
    plan.mode !== 'multi_ref' ||
    !scene.shots.some((shot) => shot.id === input.shotId)
  )
    return {
      ok: false as const,
      code: 'not_found' as const,
      message: 'Storyboard scene not found.',
    };
  if (plan.savedAt !== input.expectedSavedAt)
    return {
      ok: false as const,
      code: 'conflict' as const,
      message: 'The storyboard changed. Reload it before saving.',
    };
  const allowedViews = new Set(
    plan.shots.flatMap(
      (shot) =>
        shot.segment?.referenceImages
          ?.filter((image) => image.role === 'scene_view')
          .map((image) => image.url) ?? []
    )
  );
  if (input.continuity.reviewedViewUrls.some((url) => !allowedViews.has(url)))
    return {
      ok: false as const,
      code: 'validation' as const,
      message: 'Review only the scene images attached to this plan.',
    };
  const target = plan.shots.find((shot) => shot.shotId === input.shotId);
  if (!target?.segment)
    return {
      ok: false as const,
      code: 'not_found' as const,
      message: 'Segment not found.',
    };
  const updatedPlan = {
    ...plan,
    continuity: input.continuity,
    savedAt: new Date(
      Math.max(Date.now(), Date.parse(plan.savedAt) + 1)
    ).toISOString(),
    shots: plan.shots.map((shot) =>
      shot.shotId === input.shotId
        ? {
            ...shot,
            segment: {
              ...shot.segment!,
              continuity: input.segmentContinuity,
              ...(input.videoPrompt !== undefined
                ? { videoPrompt: input.videoPrompt }
                : {}),
            },
          }
        : shot
    ),
  };
  const rows = await db()
    .update(directorScene)
    .set({ productionPlan: updatedPlan })
    .where(
      and(
        eq(directorScene.id, sceneId),
        eq(directorScene.storyId, input.storyId),
        eq(directorScene.userId, userId),
        isNull(directorScene.deletedAt),
        sql`${directorScene.productionPlan}->>'savedAt' = ${input.expectedSavedAt}`
      )
    )
    .returning({ id: directorScene.id });
  if (!rows.length)
    return {
      ok: false as const,
      code: 'conflict' as const,
      message: 'The storyboard changed. Reload it before saving.',
    };
  return {
    ok: true as const,
    plan: updatedPlan,
    checks: segmentContinuityContext(updatedPlan, input.shotId),
  };
}
