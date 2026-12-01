/**
 * ScenePlan 域工具(M2 从 director-agent-turn.ts 原样抽取):set_scene_plan。
 */
import { z } from 'zod';

import { DirectorScenePlanInput } from '@/shared/contracts/director-scene-plan';

import { saveDirectorScenePlan } from '../director-scene-plan';
import {
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

export function createSetScenePlanTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    sceneId: z.string(),
    plan: DirectorScenePlanInput,
    progress: progressSchema,
  });
  return {
    name: 'set_scene_plan',
    description:
      'Save a complete scene plan before paid video/lip-sync: existing measured dialogue clips, selected reference versions (referenceVersionIds are shot frame versions: the media.versionId of every shot in get_project_state, including shots generated in earlier turns), character appearance/pose/position/eyeline and entry/exit actions. Each on-screen speaking shot takes one complete dialogue audio clip; combine dialogue first or split the shot. Does not generate media or certify playback quality. Reuse existing assets and edit the rough cut first. Re-save after changing dialogue timing or selected references.',
    parameters,
    execute: async ({ sceneId, plan }) =>
      saveDirectorScenePlan(ctx.userId, ctx.storyId, sceneId, plan),
  };
}
