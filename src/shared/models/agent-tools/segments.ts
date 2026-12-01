/**
 * 分镜段工具(LQW-326,ADR 0011):set_storyboard_segments。
 *
 * 只在分镜方案选了「多图参考」时可用:分镜师一次写好一场的分段、段内镜头和
 * (可选)段视频提示词。不出首帧、不付费;出片由 generate_video 按段进行。
 */
import { z } from 'zod';

import { SegmentContinuity } from '@/shared/contracts/director-continuity';
import { DirectorSegmentCut } from '@/shared/contracts/director-scene-plan';

import { setDirectorStoryboardSegments } from '../director-storyboard-segments';
import {
  fail,
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

const segmentSchema = z.object({
  continuity: SegmentContinuity.optional().describe(
    'Named opening and closing states for characters and props. Preserve preceding ending states; explain explicit transitions with breakReason. Never claim visual verification.'
  ),
  durationSec: z
    .number()
    .int()
    .min(1)
    .max(60)
    .describe(
      'Video length of this segment in seconds — aim for 12–15s; a scene’s last segment may be shorter. Must be a length the chosen model shoots with reference images.'
    ),
  characterAnchorIds: z
    .array(z.string().min(1).max(120))
    .max(12)
    .describe(
      'Character anchor ids (from list_anchors) on screen in this segment, in the order each first appears — the reference images follow this order.'
    ),
  cuts: z
    .array(DirectorSegmentCut)
    .min(1)
    .max(12)
    .describe(
      'The cuts inside this segment (usually 2–7): framing (景别), camera position and ONE movement (运镜), what happens and where everyone stands (画面与站位), the spoken line verbatim with its speaker if any, and sound effects.'
    ),
  stateChange: z
    .string()
    .trim()
    .min(1)
    .max(600)
    .optional()
    .describe('One sentence: how the situation changes over this segment.'),
  spaceAndLight: z
    .string()
    .trim()
    .min(1)
    .max(600)
    .optional()
    .describe('Where things are in the set and how it is lit.'),
  localConstraints: z
    .string()
    .trim()
    .min(1)
    .max(800)
    .optional()
    .describe(
      'Hard rules for this segment (blocking continuity, dialogue language, no subtitles/watermark/music). Never describe face, hairstyle or wardrobe: approved character reference images define them.'
    ),
  videoPrompt: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .optional()
    .describe(
      'The full video prompt for this segment, written in the second pass after the user approved the segments. Do NOT write the reference mapping ("@图1 …") yourself — the system prepends it from the scene and character images.'
    ),
});

export function createSetStoryboardSegmentsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    sceneId: z.string().min(1).max(120),
    locationAnchorId: z
      .string()
      .min(1)
      .max(120)
      .describe(
        'The scene anchor id (from list_anchors) this scene is set in.'
      ),
    segments: z.array(segmentSchema).min(1).max(40),
    progress: progressSchema,
  });
  return {
    name: 'set_storyboard_segments',
    description:
      'Multi-reference storyboard (多图参考) only: save one scene’s storyboard segments onto the board. Each segment becomes one board row titled "分镜 N" and later one multi-shot video generated straight from the scene and character main images — no starting frames. Call it once per scene with every segment and its cuts; call it again for the same scene with the same segments plus videoPrompt when writing the video prompts. Returns the segment → shotId mapping (use these shotIds for generate_video). Free; never generates media.',
    parameters,
    execute: async ({ sceneId, locationAnchorId, segments }) => {
      const plan = ctx.state0.story.storyboardPlan;
      if (plan?.mode !== 'multi_ref')
        return fail(
          'invalid_input',
          'Segments are only for the 多图参考 storyboard plan. Show the storyboard-plan card first; with 宫格图 keep the per-shot workflow.'
        );
      const entry = ctx.pools.t2v.find(
        (item) => item.slug === plan.videoModelSlug
      );
      if (!entry?.reference)
        return fail(
          'unavailable',
          `${entry?.name ?? plan.videoModelSlug} cannot generate video from reference images right now. Ask the user to choose another model in the storyboard plan.`
        );
      return setDirectorStoryboardSegments(
        ctx.userId,
        ctx.storyId,
        sceneId,
        { locationAnchorId, segments },
        {
          name: entry.name,
          maxImages: entry.reference.maxImages,
          durations: entry.reference.durations,
        }
      );
    },
  };
}
