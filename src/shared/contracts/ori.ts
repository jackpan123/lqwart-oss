import { z } from 'zod';

import { AgentBrainModelId, AgentEvent, AgentSessionBase } from './agent-chat';

/**
 * Agent Ori(/suite/chat)域契约。
 *
 * 会话可并存多条(所以有切换器)、以及生成提案的归属标。
 */

/** 会话:域无关字段来自 AgentSessionBase,Ori 多的是标题与活跃时间。 */
export const OriSession = AgentSessionBase.extend({
  title: z.string().nullable(),
  /** 'agent' = 自动起的;'user' = 用户改过(改过就不再被自动覆盖)。 */
  titleSource: z.enum(['agent', 'user']),
  lastActivityAt: z.number(),
});
export type OriSession = z.infer<typeof OriSession>;

/** 会话切换器的一行(不带事件,列表不需要)。 */
export const OriSessionListItem = z.object({
  id: z.string(),
  title: z.string().nullable(),
  lastActivityAt: z.number(),
  createdAt: z.number(),
});
export type OriSessionListItem = z.infer<typeof OriSessionListItem>;

/**
 * GET /api/ori/sessions/[id] —— 会话 + 按 seq 重放。
 * configured = OpenRouter key 是否已配(未配时输入框保持禁用带提示,
 * 不装假功能;与 Director 同一语义)。
 */
export const OriSessionSnapshot = z.object({
  session: OriSession,
  events: z.array(AgentEvent),
  configured: z.boolean(),
});
export type OriSessionSnapshot = z.infer<typeof OriSessionSnapshot>;

/** PATCH /api/ori/sessions/[id] —— 只许动这三样。 */
export const OriSessionPatchInput = z
  .object({
    /** 空串 = 清回自动起名;非空即用户改名(titleSource 翻 'user')。 */
    title: z.string().max(200).optional(),
    agentModel: AgentBrainModelId.optional(),
    autoMode: z.object({ enabled: z.boolean() }).optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.agentModel !== undefined ||
      v.autoMode !== undefined,
    { message: 'nothing to patch' }
  );
export type OriSessionPatchInput = z.infer<typeof OriSessionPatchInput>;

/** 生成提案的状态机(ori_generation.state)。 */
export const ORI_GENERATION_STATES = [
  'proposed',
  'submitted',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export const OriGenerationState = z.enum(ORI_GENERATION_STATES);
export type OriGenerationState = z.infer<typeof OriGenerationState>;

/* ------------------------------------------------------------------ */
/* 生成提案卡(批④)—— `ui_block` 事件的两种 payload。                 */

/* `ui_block.blocks[0]`,type='generation_summary',载荷里带              */
/* `formId: "create-image:reference:gpt-image-2"` —— 与我们既有的       */
/* 用户点确认后走的是我们现成的生成链路。                               */

/* **不新增事件 kind**:`ui_block` 早在 AGENT_EVENT_KINDS 里躺着,        */
/* 靠 `blockType` 分流(与 ask 卡同一手法)。写一个词表外的 kind 会让     */
/* 整条会话快照 500。                                                   */
/* ------------------------------------------------------------------ */

export const OriGenerationParam = z.object({
  label: z.string().max(40),
  value: z.string().max(80),
});
export type OriGenerationParam = z.infer<typeof OriGenerationParam>;

export const ORI_GENERATION_MEDIA_TYPES = [
  'image',
  'video',
  'audio',
  'world',
] as const;
export const OriGenerationMediaType = z.enum(ORI_GENERATION_MEDIA_TYPES);
export type OriGenerationMediaType = z.infer<typeof OriGenerationMediaType>;

/**
 * 确认卡。
 *
 * 会落事件日志、会回显给客户端,而 formValues 里可能有参考图的内部 URL 与
 * 供给侧细节。确认时客户端只回 `proposalId` + 它看到的 `credits`,真正的
 * 表单值由服务端从 `ori_generation` 行里取 —— 客户端改不动要提交什么。
 */
export const OriGenerationSummaryBlock = z.object({
  blockType: z.literal('generation_summary'),
  /** LLM 的 tool_call_id;`ori_generation.proposal_id` 上有唯一索引。 */
  proposalId: z.string().max(120),
  /** 展示用(卡上那行芯片的第一格就是模型名)。 */
  tool: z.string().max(60),
  model: z.string().max(80),
  mediaType: OriGenerationMediaType,
  title: z.string().max(120),
  prompt: z.string().max(4000),
  parameters: z.array(OriGenerationParam).max(12).default([]),
  /** References used by this generation, including the ninth Seedance image. */
  referenceUrls: z.array(z.string().url()).max(16).default([]),
  /** 出卡那一刻的报价。确认时服务端会重算,不一致要重发卡。 */
  credits: z.number().int().nonnegative(),
  /** 主钮文案要用它:「Create 4 images」。 */
  outputCount: z.number().int().min(1).max(8).default(1),
  /**
   * Auto 模式(「Run to the end」)下**没能**自动下单的原因(批⑤)。
   *
   * 前多两道钱闸,被拦下时退回这张普通确认卡、把原因写在卡下 —— 而不是
   * 让 agent 假装「已经在做了」。不带这个字段 = Ask 模式的普通确认卡。
   * - insufficient_credits:可用额付不起这一单 + 本回合自己的 token 钱;
   * - over_limit:这一单超过单次自动下单上限(`limit`);
   * - upstream:提交总线没受理(`message` 是给人看的原因)。
   */
  autoPaused: z
    .object({
      reason: z.enum(['insufficient_credits', 'over_limit', 'upstream']),
      limit: z.number().int().nonnegative().optional(),
      message: z.string().max(300).optional(),
    })
    .optional(),
});
export type OriGenerationSummaryBlock = z.infer<
  typeof OriGenerationSummaryBlock
>;

/**
 * Auto 模式的占位砖(批⑤)。
 *
 * `ui_block` 里落的是一块 `generation_starting`,紧跟一条 `generation_submitted`;
 * 聊天里对应一枚 96×96 的缩略图砖,先是占位,出图后变成结果缩略图。这一块
 * 先于提交事件落地,所以砖在下单那一刻就出现,提交失败时也能退回确认卡。
 */
export const OriGenerationStartingBlock = z.object({
  blockType: z.literal('generation_starting'),
  proposalId: z.string().max(120),
  mediaType: OriGenerationMediaType,
  title: z.string().max(120),
  expectedCount: z.number().int().min(1).max(8).default(1),
});
export type OriGenerationStartingBlock = z.infer<
  typeof OriGenerationStartingBlock
>;

/**
 * 已提交卡(确认之后把确认卡换成它)。
 *
 * 只带 jobId —— 追单格自己去订既有的 `/api/jobs/[id]/events`,进度、产物、
 * 失败与退款文案都在那条链路上,这里不复述。
 */
export const OriGenerationSubmittedBlock = z.object({
  blockType: z.literal('generation_submitted'),
  proposalId: z.string().max(120),
  jobId: z.string().max(120),
  mediaType: OriGenerationMediaType,
  title: z.string().max(120),
  /** 实际下单时重算过的价(可能与出卡时不同)。 */
  credits: z.number().int().nonnegative(),
  outputCount: z.number().int().min(1).max(8).default(1),
  /**
   * true = Auto 模式由服务端自动下的单(批⑤)。消息列据此把它画成
   * `generation_starting` 那枚缩略图砖的追单,而不是 Ask 模式那张追单卡。
   */
  auto: z.boolean().optional(),
});
export type OriGenerationSubmittedBlock = z.infer<
  typeof OriGenerationSubmittedBlock
>;

/**
 * POST /api/ori/sessions/[id]/proposals/[proposalId]/confirm 的入参。
 *
 * `quotedCredits` 是**用户屏幕上看到的那个数**。服务端重算后不一致就不提交,
 * 而是回 `price_changed` 带新价 —— 「卡上写 A、账上扣 B」是资金级 bug。
 */
export const OriConfirmInput = z.object({
  quotedCredits: z.number().int().nonnegative(),
});
export type OriConfirmInput = z.infer<typeof OriConfirmInput>;

/* ------------------------------------------------------------------ */
/* 批⑦:改设置 + 两种交接                                              */
/* ------------------------------------------------------------------ */

/**
 * GET /api/ori/sessions/[id]/proposals/[proposalId] 的响应 —— 「Change settings」
 * 要拿提案的表单值去预填工具表单。只读给卡主本人;批④「表单值不给客户端」
 * 的纪律针对的是**提交路径**(客户端不能决定提交什么),读回来预填、改完再经
 * PATCH 重算重定价,资金闸一道不少。
 */
export const OriProposalDetail = z.object({
  proposalId: z.string().max(120),
  formId: z.string().max(120),
  tool: z.string().max(60),
  model: z.string().max(80),
  mediaType: OriGenerationMediaType,
  input: z.record(z.string(), z.unknown()),
  credits: z.number().int().nonnegative(),
  state: OriGenerationState,
});
export type OriProposalDetail = z.infer<typeof OriProposalDetail>;

/**
 * PATCH /api/ori/sessions/[id]/proposals/[proposalId] 的入参:用户在表单面板里
 * 改过的值。服务端按 formId 的表单重新 safeParse + estimateCredits,条件更新
 * `state='proposed'` 的行并**重发一张确认卡**(同 proposalId 的新 generation_summary,
 * 消息列只画最新那张)。formId 可换模型但必须同一个 tool 前缀。
 */
export const OriProposalPatchInput = z.object({
  formId: z.string().max(120).optional(),
  input: z.record(z.string(), z.unknown()),
});
export type OriProposalPatchInput = z.infer<typeof OriProposalPatchInput>;

/**
 * 「Create image」/「Create with changes」,agent 接着回一句)。落进 user_message
 * 的 payload,客户端照常画气泡;服务端据此给模型一段「这单已经下了」的上下文,
 * 而不是让模型把这三个字当成一句新需求再提一张卡。
 */
export const OriMessageInteraction = z.object({
  action: z.enum(['create', 'edit_submitted']),
  proposalId: z.string().max(120),
});
export type OriMessageInteraction = z.infer<typeof OriMessageInteraction>;

/**
 * 「Handoff to Director / Your progress here will carry over. A new Director
 * project will be created automatically / Start in Director」。点钮由客户端
 * POST /api/director/stories 建故事并跳转;卡本身不花钱,不进 ori_generation。
 */
export const OriDirectorHandoffBlock = z.object({
  blockType: z.literal('director_handoff'),
  handoffId: z.string().max(120),
  initialPrompt: z.string().min(1).max(4000),
  referenceUrls: z.array(z.string().url()).max(8).default([]),
});
export type OriDirectorHandoffBlock = z.infer<typeof OriDirectorHandoffBlock>;

/**
 * 面(lip-sync / upscale / world / vfx …)出一张卡 —— 48px 海报 + 工具名 + 一句
 * 描述 + 箭头;点开走 `stashHandoff` + 跳该工具页预填。
 */
export const OriToolHandoffBlock = z.object({
  blockType: z.literal('tool_handoff'),
  handoffId: z.string().max(120),
  /** 目标工具 slug(TOOL_CATALOG 的 href 尾段 = SuiteHandoff.tool)。 */
  tool: z.string().max(60),
  title: z.string().max(120),
  description: z.string().max(300).optional(),
  mediaType: OriGenerationMediaType,
  prompt: z.string().max(4000).optional(),
  referenceUrls: z.array(z.string().url()).max(8).default([]),
});
export type OriToolHandoffBlock = z.infer<typeof OriToolHandoffBlock>;
