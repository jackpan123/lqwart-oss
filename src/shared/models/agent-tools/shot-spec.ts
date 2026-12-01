/**
 * ShotSpec 域工具(M2 从 director-agent-turn.ts 原样抽取):
 * get_shot_spec / set_shot_spec。
 */
import { z } from 'zod';

import { DirectorShotSpecInput } from '@/shared/contracts/director-shot-spec';

import {
  getDirectorShotSpec,
  saveDirectorShotSpec,
} from '../director-shot-spec';
import {
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

export function createGetShotSpecTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({ shotId: z.string(), progress: progressSchema });
  return {
    name: 'get_shot_spec',
    description:
      'Read the current immutable shot specification before editing. A null result means this legacy shot has not adopted versioned production yet.',
    parameters,
    execute: async ({ shotId }) => ({
      ok: true,
      current: await getDirectorShotSpec(ctx.userId, ctx.storyId, shotId),
    }),
  };
}

export function createSetShotSpecTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = DirectorShotSpecInput.extend({
    shotId: z.string(),
    progress: progressSchema,
  });
  return {
    name: 'set_shot_spec',
    description:
      'Save the visual specification BEFORE generating its first frame: exact character/asset version, appearance and view IDs from list_anchors; camera, action, duration, aspect ratio and explicit continuity. Use get_shot_spec for baseRevisionId. For the location binding, select its multi-view reference view together with the main plate whenever that version has one. referenceViewIds are the referenceViews[].id values listed under that version in list_anchors (e.g. "convenience-store-multiview-ref"), never an angle such as "other" or "front" — it is what keeps the set consistent across camera angles. This creates a new immutable revision without generating or charging. After changing it, generate a matching frame and re-save the scene plan with shotSpecRevisionId.',
    parameters,
    execute: async ({ shotId, spec, baseRevisionId }) => {
      await getDirectorShotSpec(ctx.userId, ctx.storyId, shotId);
      return {
        ok: true,
        revision: await saveDirectorShotSpec(ctx.userId, shotId, {
          spec,
          baseRevisionId,
        }),
      };
    },
  };
}
