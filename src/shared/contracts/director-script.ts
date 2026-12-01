/**
 * 长剧本导入(micro-drama 整部剧,0108/S3)的契约。
 *
 * 为什么不走聊天管:聊天消息路由硬闸 4000 字
 * (agent/sessions/[id]/messages),而剧本可以到 50000 —— 且 agent 历史
 * 重放是**每回合全文重放**用户消息,剧本进聊天 = 每回合都替它付一遍
 * token。所以剧本全文落 director_series_doc(一部剧一份),agent 按需用
 * read_series_script 取;这里只定义「解析」与「建剧载荷」的 wire 形状。
 */
import { z } from 'zod';

import { DIRECTOR_BRIEF_MAX, DirectorStoryCreateInput } from './director';
import { DirectorEpisodeSeconds } from './director-episode-duration';
import { DIRECTOR_SERIES_EPISODES_MAX } from './director-series-limits';

export { DIRECTOR_SERIES_EPISODES_MAX } from './director-series-limits';

/** 剧本原文下限:再短就不是"剧本",直接写在总大纲 textarea 里即可。 */
export const DIRECTOR_SCRIPT_TEXT_MIN = 100;
/** 剧本原文上限:解析路由与 series 载荷共用同一闸。 */
export const DIRECTOR_SCRIPT_TEXT_MAX = 50_000;
export const DIRECTOR_SERIES_SCRIPT_TEXT_MAX = 100_000;

/** 一部剧最多几集(短剧连载的合理上限;解析按这个数拆集)。 */

/** POST /api/director/scripts/parse 的入参。 */
export const ScriptParseInput = z.object({
  text: z
    .string()
    .trim()
    .min(DIRECTOR_SCRIPT_TEXT_MIN)
    .max(DIRECTOR_SCRIPT_TEXT_MAX),
  /** 期望拆成几集(缺省 5 集)。 */
  targetEpisodes: z
    .number()
    .int()
    .min(1)
    .max(DIRECTOR_SERIES_EPISODES_MAX)
    .optional(),
  /** 单集时长预算(秒),拆集时的体量参考。 */
  episodeSeconds: DirectorEpisodeSeconds.optional(),
  /** 剧本语言(如 `zh` / `en`);缺省 = 跟随剧本原文。 */
  language: z.string().trim().min(1).max(40).optional(),
});
export type ScriptParseInput = z.infer<typeof ScriptParseInput>;

/** 解析产物里的一个角色(同名/别名已合并,由模型层纪律保证)。 */
export const ScriptParsedCharacter = z.object({
  name: z.string().trim().min(1).max(100),
  personality: z.string().trim().max(500).default(''),
  appearance: z.string().trim().max(500).default(''),
  /** 配音参考(如 `young female, bright Mandarin`);剧本没体现就缺省。 */
  suggestedVoiceHint: z.string().trim().max(200).optional(),
});
export type ScriptParsedCharacter = z.infer<typeof ScriptParsedCharacter>;

export const ScriptParsedLocation = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
});
export type ScriptParsedLocation = z.infer<typeof ScriptParsedLocation>;

/** 一集的分集大纲:标题 + 梗概 + 按顺序的场景节拍。 */
export const ScriptParsedEpisode = z.object({
  /** 1 起的集号。 */
  index: z.number().int().min(1),
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().trim().max(1000).default(''),
  sceneBeats: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  /** Adaptation provenance: chapter boundaries are not episode boundaries. */
  sourceChapters: z.array(z.number().int().positive()).max(500).optional(),
  cliffhanger: z.string().trim().max(500).optional(),
  adaptationNote: z.string().trim().max(1000).optional(),
});
export type ScriptParsedEpisode = z.infer<typeof ScriptParsedEpisode>;

/** 剧本解析的结构化产物(同时是 series doc 的 parsed_json 形状)。 */
export const ScriptParseOutput = z.object({
  title: z.string().trim().min(1).max(120),
  logline: z.string().trim().max(500).default(''),
  characters: z.array(ScriptParsedCharacter).max(40).default([]),
  locations: z.array(ScriptParsedLocation).max(40).default([]),
  episodes: z
    .array(ScriptParsedEpisode)
    .min(1)
    .max(DIRECTOR_SERIES_EPISODES_MAX),
});
export type ScriptParseOutput = z.infer<typeof ScriptParseOutput>;

/**
 * stories POST 的 series 载荷:带它 = 建一部剧(EP1 + series doc),
 * 不是一条单体 story。outline 是整部剧的总大纲(Quick Start 的 story
 * textarea,口径与 brief 上限一致);scriptText 是导入的剧本全文。
 */
export const DirectorSeriesPayload = z
  .object({
    name: z.string().trim().min(1).max(120),
    episodeCount: z.number().int().min(1).max(DIRECTOR_SERIES_EPISODES_MAX),
    episodeSeconds: DirectorEpisodeSeconds,
    outline: z.string().trim().min(1).max(DIRECTOR_BRIEF_MAX),
    scriptText: z.string().max(DIRECTOR_SERIES_SCRIPT_TEXT_MAX).optional(),
    parsed: ScriptParseOutput.optional(),
    /** 建剧时的设定圣经(改编出海把改编要求写这里,每集规划都会读到)。 */
    bible: z.string().trim().max(4000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.parsed && value.parsed.episodes.length !== value.episodeCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['parsed', 'episodes'],
        message: 'parsed episode count must match the series plan',
      });
    }
  });
export type DirectorSeriesPayload = z.infer<typeof DirectorSeriesPayload>;

/*
 * safeExtend 而不是 extend:DirectorStoryCreateInput 带 superRefine
 * (brief/empty 闸),zod v4 对带 refinement 的对象禁 extend,安全扩展会
 * 保留既有全部校验(实测:空 brief 无 empty:true 仍被拒)。
 */
export const DirectorStoryCreateWithSeries =
  DirectorStoryCreateInput.safeExtend({
    series: DirectorSeriesPayload.optional(),
  });
export type DirectorStoryCreateWithSeries = z.infer<
  typeof DirectorStoryCreateWithSeries
>;
