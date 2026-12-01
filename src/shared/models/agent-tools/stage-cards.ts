/**
 * ask_storyboard_plan。三者都只落一张 `ui_block` 卡并结束本回合(与
 * ask_user 同一套 askIds + terminateTurn),不付费、不改业务数据;用户的
 * 回答走既有 answersAskId 续跑通道回到下一回合。
 */
import { z } from 'zod';

import type {
  AgentChoiceBlock,
  AgentFilmSettingsBlock,
  AgentStoryboardPlanBlock,
} from '@/shared/contracts/agent-chat';
import { DIRECTOR_MODEL_POLICY } from '@/shared/contracts/director-model-policy';
import { getUuid } from '@/shared/lib/hash';

import {
  fail,
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

export const FILM_SETTINGS_ASPECT_RATIOS = ['16:9', '9:16', '21:9'] as const;

export const FILM_SETTINGS_LANGUAGES = [
  'zh',
  'en',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'pt',
] as const;

async function raiseCard(
  ctx: DirectorToolContext,
  payload: AgentChoiceBlock | AgentFilmSettingsBlock | AgentStoryboardPlanBlock
) {
  ctx.pushEvent({ kind: 'ui_block', payload, messageId: ctx.messageId });
  await ctx.commit();
  ctx.askIds.push(payload.askId);
  ctx.terminateTurn();
  return { ok: true as const, askId: payload.askId, waiting: 'user' as const };
}

export function createAskChoiceTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    question: z
      .string()
      .min(1)
      .max(300)
      .describe(
        'One short question in the user\'s language, e.g. "场景主图已生成，请确认是否满意？".'
      ),
    options: z
      .array(z.string().min(1).max(60))
      .min(2)
      .max(4)
      .describe(
        'Two to four button labels, first = recommended, e.g. ["满意，请继续", "我要修改"].'
      ),
    hint: z
      .string()
      .max(200)
      .optional()
      .describe(
        'Optional grey line under the buttons, e.g. "您也可以在画布上点击场景主图查看、修改提示词。".'
      ),
    progress: progressSchema,
  });
  return {
    name: 'ask_choice',
    description:
      'Show the user a question with fixed buttons and END the turn. Use it at the end of every step that produced something for the user to judge (the satisfaction gate "满意，请继续 / 我要修改"), and for simple either/or decisions (e.g. "生成道具 / 暂不生成道具，继续分镜设计"). Whatever button the user taps comes back as their next message.',
    parameters,
    execute: async ({ question, options, hint }) =>
      raiseCard(ctx, {
        blockType: 'choice',
        askId: `ask_${getUuid()}`,
        question,
        options,
        ...(hint ? { hint } : {}),
      }),
  };
}

export function createAskFilmSettingsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({ progress: progressSchema });
  return {
    name: 'ask_film_settings',
    description:
      'Show the opening settings card — film ratio (影片比例) and dialogue language (对白语言) with a "确认并继续" button — and END the turn. Use it once at the very start of a new film, before anything else. The answer arrives as aspect_ratio / dialogue_language and is saved to the project automatically.',
    parameters,
    execute: async () => {
      const story = ctx.state0.story;
      const aspect = FILM_SETTINGS_ASPECT_RATIOS.find(
        (ratio) => ratio === story.aspectRatio
      );
      const language = FILM_SETTINGS_LANGUAGES.find(
        (lang) => lang === story.dialogueLanguage
      );
      return raiseCard(ctx, {
        blockType: 'film_settings',
        askId: `ask_${getUuid()}`,
        aspectRatios: [...FILM_SETTINGS_ASPECT_RATIOS],
        languages: [...FILM_SETTINGS_LANGUAGES],
        ...(aspect ? { defaultAspectRatio: aspect } : {}),
        ...(language ? { defaultLanguage: language } : {}),
      });
    },
  };
}

export function createAskStoryboardPlanTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({ progress: progressSchema });
  return {
    name: 'ask_storyboard_plan',
    description:
      'Show the storyboard-plan card — video model, resolution, and the plan (多图参考 = straight to video from the character and scene images, one multi-shot video per storyboard segment, faster and cheaper; the default / 宫格图 = storyboard grid images first, then video) with "确认并继续" — and END the turn. Use it once when the storyboard stage starts, before extracting the shot list. The answer arrives as model / resolution / mode and is saved to the project automatically; use exactly those for every segment or shot.',
    parameters,
    execute: async () => {
      /* 图生视频池在前(分镜按首帧出视频),文生视频池补齐;按 slug 去重。
         多图参考能力只看文生池条目(带参考图走 create-video 的 ref2v 路由);
         宫格图能力只看图生池条目 —— 只在文生池的模型从分镜图出不了视频。 */
      const referenceOf = new Map(
        ctx.pools.t2v.flatMap((entry) =>
          entry.reference && entry.reference.resolutions.length > 0
            ? [[entry.slug, entry.reference] as const]
            : []
        )
      );
      const imageOf = new Map(
        ctx.pools.i2v.flatMap((entry) =>
          entry.resolutions.length > 0
            ? [[entry.slug, entry.resolutions] as const]
            : []
        )
      );
      const seen = new Set<string>();
      const models = [...ctx.pools.i2v, ...ctx.pools.t2v]
        .filter((entry) => {
          if (seen.has(entry.slug) || entry.resolutions.length === 0) {
            return false;
          }
          seen.add(entry.slug);
          return true;
        })
        .slice(0, 30)
        .map((entry) => {
          const reference = referenceOf.get(entry.slug);
          return {
            slug: entry.slug,
            name: entry.name,
            resolutions: entry.resolutions.slice(0, 8),
            ...(reference
              ? { referenceResolutions: reference.resolutions.slice(0, 8) }
              : {}),
            imageResolutions: (imageOf.get(entry.slug) ?? []).slice(0, 8),
          };
        });
      if (models.length === 0) {
        return fail('unavailable', 'no video model is available right now');
      }
      if (
        !models.some(
          (entry) =>
            entry.referenceResolutions || entry.imageResolutions.length > 0
        )
      ) {
        return fail(
          'unavailable',
          'no video model can shoot storyboard videos right now — none takes reference images or a storyboard frame'
        );
      }
      const preferred =
        ctx.production?.videoModelSlug ?? DIRECTOR_MODEL_POLICY.video;
      const defaultModel =
        models.find((entry) => entry.slug === preferred) ?? models[0];
      const preferredResolution =
        ctx.production?.resolution ?? ctx.state0.story.renderTier ?? '720p';
      return raiseCard(ctx, {
        blockType: 'storyboard_plan',
        askId: `ask_${getUuid()}`,
        models,
        defaultModelSlug: defaultModel.slug,
        ...(defaultModel.resolutions.includes(preferredResolution)
          ? { defaultResolution: preferredResolution }
          : {}),
      });
    },
  };
}
