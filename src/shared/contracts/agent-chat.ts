import { z } from 'zod';

/**
 * agent 聊天的**域无关**契约 —— Director 与 Agent Ori 共用这一份。
 *
 * ,聊天流 = 事件日志按 seq 重放;双模式(Check with me first /
 * Run to the end)= auto_mode.gatePolicy。
 *
 * 会话不挂 story、一个用户并存多条,所以域字段(Director 的 storyId、Ori
 *
 * director.ts 对搬走的每个名字都留了 re-export 别名,旧 import 一行不动。
 */

export const AgentGatePolicy = z.object({
  soft: z.enum(['ask', 'auto_approve']).default('ask'),
  credit: z.enum(['ask', 'auto_approve']).default('ask'),
});
export type AgentGatePolicy = z.infer<typeof AgentGatePolicy>;

export const AgentAutoMode = z.object({
  enabled: z.boolean(),
  level: z.string().default('full'),
  gatePolicy: AgentGatePolicy,
});
export type AgentAutoMode = z.infer<typeof AgentAutoMode>;

/**
 * Shared brain whitelist: route validation, menus and token billing all
 * derive from this list. Sonnet stays first — it is the default brain and
 * the fallback for an unknown stored id.
 *
 * - `price`: OpenRouter list price, USD per million tokens
 *   (openrouter.ai/api/v1/models, 2026-10-23). Billing multiplies it.
 * - `benchmark`: Artificial Analysis Intelligence Index and output speed in
 *   tokens/s (artificialanalysis.ai/leaderboards/models, 2026-10-23,
 *   highest-effort variant). The menu's ratings are bucketed from these.
 *
 * Every entry supports tool calling on OpenRouter; the agent needs it.
 */
export const AGENT_BRAIN_MODELS = [
  {
    id: 'anthropic/claude-sonnet-5.5',
    label: 'Sonnet 5.5',
    vendor: 'anthropic',
    price: { input: 2, output: 10 },
    benchmark: { intelligence: 56, speed: 133 },
  },
  {
    id: 'anthropic/claude-opus-5.5',
    label: 'Opus 5.5',
    vendor: 'anthropic',
    price: { input: 4, output: 20 },
    benchmark: { intelligence: 58, speed: 96 },
  },
  {
    id: 'anthropic/claude-fable-5.1',
    label: 'Fable 5.1',
    vendor: 'anthropic',
    price: { input: 10, output: 50 },
    benchmark: { intelligence: 53, speed: 68 },
  },
  {
    id: 'anthropic/claude-haiku-5.5',
    label: 'Haiku 5.5',
    vendor: 'anthropic',
    price: { input: 0.1, output: 0.5 },
    benchmark: { intelligence: 43, speed: 237 },
  },
  {
    id: 'openai/gpt-6-luna',
    label: 'GPT 6 Luna',
    vendor: 'openai',
    price: { input: 0.1, output: 0.5 },
    benchmark: { intelligence: 38, speed: 124 },
  },
  {
    id: 'openai/gpt-6.1-sol',
    label: 'GPT 6.1 Sol',
    vendor: 'openai',
    price: { input: 2, output: 10 },
    benchmark: { intelligence: 52, speed: 55 },
  },
  {
    id: 'google/gemini-4-argon',
    label: 'Gemini 4 Argon',
    vendor: 'google',
    price: { input: 2, output: 10 },
    benchmark: { intelligence: 53, speed: 79 },
  },
  {
    id: 'google/gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    vendor: 'google',
    price: { input: 0.825, output: 4.125 },
    benchmark: { intelligence: 41, speed: 142 },
  },
  {
    id: 'x-ai/grok-4.7',
    label: 'Grok 4.7',
    vendor: 'xai',
    price: { input: 2, output: 6 },
    benchmark: { intelligence: 46, speed: 97 },
  },
  {
    id: 'deepseek/deepseek-v4.1-flash-1017',
    label: 'DeepSeek V4.1 Flash',
    vendor: 'deepseek',
    price: { input: 0.3, output: 1.2 },
    benchmark: { intelligence: 45, speed: 206 },
  },
  {
    id: 'qwen/qwen3.8-max-0902',
    label: 'Qwen3.8 Max',
    vendor: 'qwen',
    price: { input: 2, output: 6 },
    benchmark: { intelligence: 45, speed: 40 },
  },
  {
    id: 'moonshotai/kimi-k3',
    label: 'Kimi K3',
    vendor: 'moonshotai',
    price: { input: 0.239, output: 11.936 },
    benchmark: { intelligence: 44, speed: 37 },
  },
  {
    id: 'z-ai/glm-5.3',
    label: 'GLM 5.3',
    vendor: 'z-ai',
    price: { input: 0.079, output: 1.4 },
    benchmark: { intelligence: 45, speed: 78 },
  },
  {
    id: 'minimax/minimax-m3.1-flash',
    label: 'MiniMax M3.1 Flash',
    vendor: 'minimax',
    price: { input: 0.15, output: 0.6 },
    benchmark: { intelligence: 43, speed: 93 },
  },
] as const;

export type AgentBrainModel = (typeof AGENT_BRAIN_MODELS)[number];

/** 1–5 bars in the menu's detail card; cost bars = more expensive. */
export interface AgentBrainRatings {
  intelligence: number;
  speed: number;
  cost: number;
}

/** A typical agent turn (8k in / 500 out) — what the cost bar compares. */
const TYPICAL_TURN_TOKENS = { input: 8000, output: 500 };

function bucket(value: number, thresholds: readonly number[]): number {
  return 1 + thresholds.filter((t) => value >= t).length;
}

export function agentBrainRatings(model: AgentBrainModel): AgentBrainRatings {
  const turnUsd =
    (model.price.input * TYPICAL_TURN_TOKENS.input +
      model.price.output * TYPICAL_TURN_TOKENS.output) /
    1_000_000;
  return {
    intelligence: bucket(model.benchmark.intelligence, [40, 45, 52, 57]),
    speed: bucket(model.benchmark.speed, [50, 80, 120, 180]),
    cost: bucket(turnUsd, [0.005, 0.015, 0.03, 0.06]),
  };
}

/**
 * Retired brain ids → the slot that replaced them. Session rows and saved
 * draft prefs still carry the old ids; reads and route input resolve them
 * here so an old session runs (and shows) the current model of its slot.
 */
const LEGACY_AGENT_BRAIN_MODELS: Record<string, string> = {
  'anthropic/claude-sonnet-5': 'anthropic/claude-sonnet-5.5',
  'anthropic/claude-opus-5': 'anthropic/claude-opus-5.5',
  'openai/gpt-5.5': 'openai/gpt-6-luna',
  'openai/gpt-5.6-sol': 'openai/gpt-6.1-sol',
  'minimax/minimax-m2.7': 'minimax/minimax-m3.1-flash',
};

export function resolveAgentBrainModelId(id: string): string {
  return LEGACY_AGENT_BRAIN_MODELS[id] ?? id;
}

export const AgentBrainModelId = z.preprocess(
  (v) => (typeof v === 'string' ? resolveAgentBrainModelId(v) : v),
  z.enum(AGENT_BRAIN_MODELS.map((m) => m.id) as [string, ...string[]])
);
export type AgentBrainModelId = z.infer<typeof AgentBrainModelId>;

/**
 * 自动接力的两个共享常量。
 *
 * 放契约层是因为**两端都要用**:服务端认哨兵、封 hop 上限,客户端发哨兵、
 * 兜同一个上限。agent 回合引擎是 `server-only`,客户端 import 不进来 ——
 * 常量搁在那边等于两边各写一份字面量。
 *
 * `AGENT_CONTINUE_TEXT` 只是**文本约定**,不是授权:服务端还要求消息带
 * `autoContinue: true` 才当接力(用户真打这四个字不该被吞掉)。
 */
export const AGENT_CONTINUE_TEXT = '[continue]';
/** 一条用户消息下最多自动接力几次(防死循环,服务端为准,客户端同兜)。 */
/*
 * 短回合架构(09-01)下每一棒只干 <150s 的活,一部片子要更多棒:
 * 4 镜渲染 ≈ 3 棒轮询 + 铺轨/导出各 1~2 棒。24 = 完整一部片的余量,
 * 死循环仍有服务端 hop 计数与本常量双重兜底。
 */
export const AGENT_MAX_AUTO_HOPS = 24;

/**
 * 聊天 @ 引用(批②):kind + 站内 id + 人类可读标签,随消息落事件日志。
 *
 * ⚠️ kind 是**两域共用的一张枚举**:往里加值等于同时放宽另一域路由接受的
 * 输入。Ori 的角色/世界引用走 'entity'、素材走 'asset',不需要新值。
 */
export const AgentChatReference = z.object({
  kind: z.enum(['scene', 'shot', 'asset', 'entity']),
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
});
export type AgentChatReference = z.infer<typeof AgentChatReference>;

/**
 * 聊天附件(批②):形状契约只管到 https(域白名单要读 R2_DOMAIN 等
 * 服务端 env,契约是 client/server 共用的,读不到)——**host 收口在路由层**
 * (各域 messages 路由的 assertOwnHost),别在这里以为已经拦住了。
 */
export const AgentChatAttachment = z.object({
  url: z
    .string()
    .url()
    .max(2048)
    .refine((value) => value.startsWith('https://'), 'https only'),
  type: z.enum(['image', 'video', 'audio']),
  name: z.string().max(200).optional(),
});
export type AgentChatAttachment = z.infer<typeof AgentChatAttachment>;

/**
 * ⚠️ 加新 kind 必须**先改这张枚举再上线写入方**:DB 列没有 CHECK,但快照
 * 出口是全量 parse(不是逐行容错)—— 写进一个词表外的 kind,整条会话读面
 * 500。
 */
export const AGENT_EVENT_KINDS = [
  'user_message',
  'status',
  'token',
  'tool_start',
  'tool_progress',
  'tool_end',
  'subagent_start',
  'subagent_tool_start',
  'subagent_tool_progress',
  'subagent_tool_end',
  'subagent_text',
  'subagent_end',
  'media',
  'agent_progress',
  'ui_block',
  'awaiting_user_input',
  /*
   * 一种终点 —— 正常跑完、被用户按停、崩了,在事件流里长得一模一样,
   * 前端既分不清也没法只在「真的完成了」时去重拉分镜板(J-3 的一半根因)。
   *   {awaiting_user_input:"awaiting_user", done:"final", stopped:"cancelled", error:"failed"}
   * 回合边界集合 = 这四个 + user_message。
   */
  'done',
  'stopped',
  'error',
] as const;
export const AgentEventKind = z.enum(AGENT_EVENT_KINDS);
export type AgentEventKind = z.infer<typeof AgentEventKind>;

/**
 * **一个回合恰好落其中一条**:
 * - `awaiting_user_input` 停在等用户答一张卡(ask / asset_review);
 * - `done` 这一棒的活干完了(带 `autoContinue` 时表示还要接力下一棒);
 * - `stopped` 用户按了停止(资金意义:后面的生成不会再下单);
 * - `error` 回合崩了(payload 带 code / message)。
 *
 * ⚠️ 消费方**一律走 `isAgentTurnTerminalKind`**,不要再写
 * `kind === 'awaiting_user_input'` —— 生产库里两种形态并存(2026-09-06
 * 之前的会话只有 awaiting_user_input),写死一种的地方会在新会话上
 * 「回合永远不结束」。
 */
export const AGENT_TURN_STATUS_BY_KIND = {
  awaiting_user_input: 'awaiting_user',
  done: 'final',
  stopped: 'cancelled',
  error: 'failed',
} as const satisfies Record<string, string>;

export type AgentTurnTerminalKind = keyof typeof AGENT_TURN_STATUS_BY_KIND;
export type AgentTurnStatus =
  (typeof AGENT_TURN_STATUS_BY_KIND)[AgentTurnTerminalKind];

export const AGENT_TURN_TERMINAL_KINDS = Object.keys(
  AGENT_TURN_STATUS_BY_KIND
) as AgentTurnTerminalKind[];

export function isAgentTurnTerminalKind(
  kind: string
): kind is AgentTurnTerminalKind {
  return kind in AGENT_TURN_STATUS_BY_KIND;
}

/** 终态 kind → 状态词;不是终态就是 null。 */
export function agentTurnStatusOf(kind: string): AgentTurnStatus | null {
  return isAgentTurnTerminalKind(kind) ? AGENT_TURN_STATUS_BY_KIND[kind] : null;
}

/**
 * 按 messageId 切段的地方用它,别自己再列一遍。
 */
export function isAgentTurnBoundaryKind(kind: string): boolean {
  return kind === 'user_message' || isAgentTurnTerminalKind(kind);
}

/**
 * 前两个是**资金码**:客户端据此弹充值闸而不是一句「出错了」。
 */
export const AGENT_ERROR_CODES = [
  'INSUFFICIENT_CREDITS',
  'CREDIT_BALANCE_UNAVAILABLE',
  'TURN_FAILED',
] as const;
export const AgentErrorCode = z.enum(AGENT_ERROR_CODES);
export type AgentErrorCode = z.infer<typeof AgentErrorCode>;

/** `error` 事件的 payload。 */
export const AgentErrorPayload = z.object({
  code: AgentErrorCode.default('TURN_FAILED'),
  message: z.string().max(500),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type AgentErrorPayload = z.infer<typeof AgentErrorPayload>;

/**
 * `stopped` 事件的 payload:谁按的停 + 停在哪一步。
 * `requestedAt` 是服务端读到停止请求的时刻(不是客户端点的时刻)。
 */
export const AgentStoppedPayload = z.object({
  reason: z.enum(['user', 'timeout']).default('user'),
  requestedAt: z.number().optional(),
});
export type AgentStoppedPayload = z.infer<typeof AgentStoppedPayload>;

/* ------------------------------------------------------------------ */
/* 工具事件的 payload(2026-09-06:补 toolCallId)                       */
/* ------------------------------------------------------------------ */

/**
 * `tool_end` 带 `tool_call_id` + `success`,`tool_progress` 带 `tool_call_id`。
 * 折叠器按 **id** 配对(`e.tool_call_id===t.toolCallId`),不是按出现顺序。
 *
 * 我们此前两端都不带 id,客户端只能按 `progress.title` 先进先出配 ——
 * 同一步并发调两只同名工具(create_anchors 批量、多镜并发渲染)就错位,
 * 事件日志重放后更是配不上。这里补上,**旧字段一个不删**:生产库里已有
 * 几万条不带 id 的事件,渲染端要能同时吃两种(按 id 配得上就按 id,
 * 配不上再退回按标题)。
 *
 * 命名:仓库 wire 一律 camelCase(`blockType` / `askId` / `autoContinue`
 */
export const AgentToolStartPayload = z
  .object({
    tool: z.string(),
    toolCallId: z.string().optional(),
    /** 工具入参原样(给开发面板 / 重放用;可能很大,渲染端别默认展开)。 */
    toolArgs: z.unknown().optional(),
    progress: z.object({ title: z.string() }).passthrough().optional(),
  })
  .passthrough();
export type AgentToolStartPayload = z.infer<typeof AgentToolStartPayload>;

export const AgentToolEndPayload = z
  .object({
    tool: z.string(),
    toolCallId: z.string().optional(),
    title: z.string().optional(),
    success: z.boolean().optional(),
    ok: z.number().optional(),
    failed: z.number().optional(),
    summary: z.string().optional(),
  })
  .passthrough();
export type AgentToolEndPayload = z.infer<typeof AgentToolEndPayload>;

/* ------------------------------------------------------------------ */
/* media 事件的 payload(2026-09-06:补 toolCallId / jobId)             */
/* ------------------------------------------------------------------ */

/**
 * **两种形态都带 `tool_call_id`** ——
 *
 * ```
 * case"media": return {t:"media", media: e.history_id
 *   ? {media_type:e.media_type, eventSeq:n, toolCallId:e.tool_call_id,
 *      history_id:e.history_id, resource_ids:e.resource_ids}
 *   : {media_type:e.media_type, eventSeq:n, toolCallId:e.tool_call_id,
 *      resource_id:e.resource_id, url:e.url}}
 * ```
 *
 * 我们此前只落 `{kind, keys, model}`:产物挂不到是哪一步产出的(渲染端只能
 * 把它平铺在回合底部),也拿不到作业 id 去查真实能力与实际扣费。
 *
 * ⚠️ **旧字段一个不删**:生产库里已有几万条 `{kind, keys, model}` 形状的
 * media 事件,渲染端(`director-chat.tsx` 的 `itemsFromEvents`)读的就是这
 * 三个名字。新字段一律 optional —— 重放老会话时它们只是不在。
 *
 * ⚠️ `keys` 是 **R2 键不是 URL**(与 `final_video` 卡同一口径):卡片自己拼
 * `assetUrl`,喂完整 URL 会双前缀静默破图(本仓栽过的坑)。
 */
export const AgentMediaPayload = z
  .object({
    kind: z.enum(['image', 'video', 'audio']),
    keys: z.array(z.string().min(1).max(512)).min(1).max(24),
    model: z.string().max(120).optional(),
    /**
     * 哪一次工具调用产出的(2026-09-06)。SDK 的 `toolCallId` 只在**外层流
     * 循环**里拿得到,而 media 是在工具 `execute` 体内落的 —— 所以它从
     * `execute(args, { toolCallId })` 的第二个参数透进来,不走闭包快照
     * (闭包在并发调用下会串号)。
     */
    toolCallId: z.string().max(120).optional(),
    /** 产出这批素材的作业 id —— 据它查真实能力与真实扣费。 */
    jobId: z.string().max(64).optional(),
  })
  .passthrough();
export type AgentMediaPayload = z.infer<typeof AgentMediaPayload>;

/* ------------------------------------------------------------------ */
/* subagent_* 六种事件的 payload(2026-09-06:先定形状)                 */
/* ------------------------------------------------------------------ */

/**
 * `subagent_start`(`{subagent_name, run_label, run_id}`)、
 * `subagent_tool_start` / `subagent_tool_progress` / `subagent_tool_end`
 * (都带 `parent_tool_call_id` + `tool_call_id`)、`subagent_text`、
 * `subagent_end`(`{error}`);渲染端按 `parent_tool_call_id` 折进父工具卡的
 * `childToolCalls`。
 *
 * ⚠️ **这六种 kind 目前仍然零写入方**(`AGENT_EVENT_KINDS` 里躺着的那六个)。
 * 这里先把 payload 形状定死,是为了让真正的写入方落地时两端不必各猜一次
 * 字段名;**在有写入方之前,任何渲染件都不该假装它们会来**。
 * 真做子回合的前置条件:`create_anchors` 要能按条回调进度,而进度回调长在
 * `models/director-anchors.ts` 的 `createDirectorAnchors` 上(它现在只有
 * `onSubmitted` / `onFailed` 两个口子,都不带 item 身份)。
 */
export const AgentSubagentStartPayload = z
  .object({
    parentToolCallId: z.string().max(120),
    subagentName: z.string().max(80),
    runLabel: z.string().max(200).optional(),
    runId: z.string().max(64).optional(),
  })
  .passthrough();
export type AgentSubagentStartPayload = z.infer<
  typeof AgentSubagentStartPayload
>;

export const AgentSubagentToolPayload = z
  .object({
    parentToolCallId: z.string().max(120),
    toolCallId: z.string().max(120),
    tool: z.string().max(80).optional(),
    success: z.boolean().optional(),
    progress: z.object({ title: z.string() }).passthrough().optional(),
  })
  .passthrough();
export type AgentSubagentToolPayload = z.infer<typeof AgentSubagentToolPayload>;

export const AgentSubagentTextPayload = z
  .object({
    parentToolCallId: z.string().max(120),
    text: z.string().max(4000),
  })
  .passthrough();
export type AgentSubagentTextPayload = z.infer<typeof AgentSubagentTextPayload>;

export const AgentSubagentEndPayload = z
  .object({
    parentToolCallId: z.string().max(120),
    error: z.string().max(500).optional(),
  })
  .passthrough();
export type AgentSubagentEndPayload = z.infer<typeof AgentSubagentEndPayload>;

/* ------------------------------------------------------------------ */
/* status / agent_progress 事件的 payload(2026-10-17,ADR 0010)        */
/* ------------------------------------------------------------------ */

/**
 * 流水线阶段(多 Agent 规划层,ADR 0010 / 设计稿 §4)。
 *
 * 放这份域无关契约里而不是 director.ts,是因为 `agent_progress` 事件的
 * payload schema 在本文件,而 director.ts 依赖本文件(反向 import 成环)。
 * 总览·剧本·角色·场景·分镜,截图 24/50/57);**顺序即流水线顺序**,UI
 * 成片后**没有剪辑段**(剪辑是画布节点 + 全屏编辑器,不占进度条),音效
 * 也没有独立段(音效总监在分镜段内出场)。
 */
export const AGENT_PIPELINE_STAGES = [
  'overview',
  'script',
  'characters',
  'scenes',
  'storyboard',
] as const;
export const AgentPipelineStage = z.enum(AGENT_PIPELINE_STAGES);
export type AgentPipelineStage = z.infer<typeof AgentPipelineStage>;

/**
 * `status` 事件的 payload —— **扩展不是新 kind**(本文件头注纪律:词表外
 * kind 会让全量 parse 的会话读面 500)。
 *
 * 既有形态(单 Agent 引擎在写):`{title, error?}` 一行工序叙述。
 * 新增形态(ADR 0010 §7,「邀请入群」系统消息):
 * `{system:'agent_joined', agent, invitedBy}` —— 渲染成
 * 「@艺术总监 邀请 @角色设计师 加入了群聊」。`agent` / `invitedBy` 在
 * Director 域取值于 `AGENT_ROLES` 的 id(director.ts);这里只收口 wire
 * 形状(string),域名册不进这份域无关契约。`invitedBy` 可为 null:
 * 回合开场 supervisor 自动在群,没有邀请者。
 *
 * 两形态取并集,均 passthrough:老事件不回填新字段,新事件也不丢未来字段。
 */
export const AGENT_STATUS_SYSTEM_VALUES = ['agent_joined'] as const;

export const AgentStatusTextPayload = z
  .object({
    title: z.string().min(1).max(300),
    error: z.boolean().optional(),
  })
  .passthrough();
export type AgentStatusTextPayload = z.infer<typeof AgentStatusTextPayload>;

export const AgentJoinedStatusPayload = z
  .object({
    system: z.literal('agent_joined'),
    /** 入群的角色 id(Director 域 = `AgentRoleId`)。 */
    agent: z.string().min(1).max(64),
    /** 邀请者的角色 id;开场自动在群(supervisor)为 null。 */
    invitedBy: z.string().min(1).max(64).nullable(),
  })
  .passthrough();
export type AgentJoinedStatusPayload = z.infer<typeof AgentJoinedStatusPayload>;

export const AgentStatusPayload = z.union([
  AgentJoinedStatusPayload,
  AgentStatusTextPayload,
]);
export type AgentStatusPayload = z.infer<typeof AgentStatusPayload>;

/**
 * `agent_progress` 事件的 payload:流水线阶段推进(ADR 0010 §7)。
 *
 * 这个 kind 早就在词表里但**至今零写入方**;第一个写入方是规划层的
 * supervisor/specialist(阶段切换时落一条),消费方是工作台顶的流水线
 * 进度条。passthrough 给后续字段(如阶段内副标题)留位。
 */
export const AgentProgressPayload = z
  .object({
    stage: AgentPipelineStage,
  })
  .passthrough();
export type AgentProgressPayload = z.infer<typeof AgentProgressPayload>;

/**
 * `Custom…` 输入 + `Skip`)。
 *
 * 放在契约层而不是 agent 模型层:落事件的是服务端,渲染卡片的是客户端,
 * 两边必须共用同一份形状 —— 而模型层是 `server-only`,客户端 import 不
 * 进来。
 *
 * **不新增事件 kind**:`ui_block` 早在 AGENT_EVENT_KINDS 里躺着。
 */
export const AgentAskOption = z.object({
  label: z.string().max(200),
  description: z.string().max(300).optional(),
  recommended: z.boolean().optional(),
});
export type AgentAskOption = z.infer<typeof AgentAskOption>;

export const AgentAskBlock = z.object({
  blockType: z.literal('ask'),
  /** 本卡 id:用户回答时随消息回带(answersAskId),据此把卡标成已答。 */
  askId: z.string(),
  question: z.string().max(300),
  options: z.array(AgentAskOption).min(2).max(6),
  allowCustom: z.boolean().default(true),
  allowSkip: z.boolean().default(true),
  answered: z.boolean().optional(),
});
export type AgentAskBlock = z.infer<typeof AgentAskBlock>;

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 * `{key, question, options: string[], allowCustom}`。
 *
 * 一次把这一轮要问的全问完,答案累积到最后一题一次性提交;我们一次只问
 * 一个 = 同样四个设定要停四个回合 = 扣四次对话费。
 *
 * `key` 是答案的稳定键(答案按它归档,和问题文案解耦)。
 */
export const AgentAskQuestion = z.object({
  key: z.string().min(1).max(64),
  question: z.string().min(1).max(300),
  /*     文案里按正则拆出来的,不是单独字段)。 */
  options: z.array(z.string().min(1).max(200)).min(2).max(6),
  allowCustom: z.boolean().default(true),
});
export type AgentAskQuestion = z.infer<typeof AgentAskQuestion>;

export const AgentAskQuestionsBlock = z.object({
  blockType: z.literal('ask_questions'),
  /**
   * 本卡 id;回答时随消息回带(`answersAskId`),据此把卡标成已答。
   * 字段名沿用 `askId` —— 老 `ask` 卡、`cast_review` 卡、user_message 上的
   * `answersAskId`、渲染注册表的 `askIdOf` 全是这一个名字,换名字等于让
   * 每个消费方都各写一次 if/else。
   */
  askId: z.string(),
  questions: z.array(AgentAskQuestion).min(1).max(6),
  allowSkip: z.boolean().default(true),
  answered: z.boolean().optional(),
});
export type AgentAskQuestionsBlock = z.infer<typeof AgentAskQuestionsBlock>;

/**
 * 跳过的那题在内部记 `{skipped:true}` 并在最终提交前被滤掉 ——
 * 所以提交上去的数组里只有真答过的题。
 */
export const AgentAskAnswer = z.object({
  key: z.string().max(64),
  question: z.string().max(300),
  answer: z.string().max(500),
  /** 用户自己打的字(不是从选项里挑的)。 */
  custom: z.boolean().default(false),
});
export type AgentAskAnswer = z.infer<typeof AgentAskAnswer>;

/**
 * 老的一卡一问 → 新的多问轮播。
 *
 * 生产库里躺着几百条 `blockType:'ask'` 的事件(而且 Ori 那一域**仍在写**
 * 这个形状:`ori-agent-turn.ts` 是另一簇的文件)。渲染端只认一种形状才
 * 干净,所以在契约层做归一,而不是让每个渲染件各写一次 if/else。
 *
 * 文案(`标签 — 说明`),信息不丢。
 */
export function askQuestionsFromLegacyAsk(
  block: AgentAskBlock
): AgentAskQuestionsBlock {
  return {
    blockType: 'ask_questions',
    askId: block.askId,
    questions: [
      {
        key: 'answer',
        question: block.question,
        options: block.options.map((option) =>
          option.description
            ? `${option.label} — ${option.description}`
            : option.label
        ),
        allowCustom: block.allowCustom,
      },
    ],
    allowSkip: block.allowSkip,
    ...(block.answered !== undefined ? { answered: block.answered } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 *   `{ modelPromptText, displayText, resumePayload }`
 *
version: 3` 那种);
 * - `displayText` 聊天流里显示给人看的那句(`Approve` / `Looks good!`);
 * - `resumePayload` **结构化**答案(`{action, values, text}` 或 `{answers:[…]}`),
 *   上行走 `{type:"tool_resume", payload, display_text}`。
 *
 * 我们此前只发一句裸文本:哪一题选了哪一项这种结构化信息全丢,模型得从
 * 自然语言里再解析一次(而且会解析错)。构造这三元组的纯函数在
 * `@/shared/blocks/agent-chat/ui-block-submission`。
 */
export const AgentUiBlockSubmission = z.object({
  modelPromptText: z.string().min(1).max(30000),
  /*
   * 上限与发消息路由的 `text`(4000)**同一个数**:气泡里显示的就是这一句,
   * 它同时被当作 user_message 的正文发上去。给小了就会出现「满载的提问卡
   * 一提交就 400」——而卡上什么都不显示,用户只看到"点了没反应"
   * (2026-09-06 自检抓到:6 题 × 300 字问题 + 500 字自定义答案 ≈ 4.8k)。
   */
  displayText: z.string().max(4000),
  resumePayload: z.record(z.string(), z.unknown()),
});
export type AgentUiBlockSubmission = z.infer<typeof AgentUiBlockSubmission>;

/* ------------------------------------------------------------------ */
/* 成片卡(域无关:Director 与 Ori 都会跑完一部片)                      */
/* ------------------------------------------------------------------ */

/**
 * `ui_block` / `blockType:'final_video'` —— 一部片子跑完之后聊天流里那张卡
 * 读到的东西)。
 *
 * 放契约层是因为**写入方在服务端**(director-agent-turn.ts 的 export_video
 * 落地时落这条事件),而卡片件是 `'use client'` 的 tsx —— 服务端 import 它
 * 会把 React / lucide / sonner 一起拖进回合引擎的包里。
 *
 * ⚠️ `videoKey` 是 **R2 键不是 URL**(与 `media` 事件同一口径):卡片自己
 * 拼 `assetUrl`,喂完整 URL 会双前缀静默破图(本仓栽过的坑)。
 */
export const AgentFinalVideoBlock = z.object({
  blockType: z.literal('final_video'),
  title: z.string().min(1).max(200),
  videoKey: z.string().min(1).max(512),
  posterKey: z.string().max(512).optional(),
  models: z.array(z.string().min(1).max(80)).max(6).optional(),
  downloadName: z.string().max(200).optional(),
  /** 已经并进时间线了 —— 卡上不再出现 `Send to Editor`。 */
  inEditor: z.boolean().optional(),
});
export type AgentFinalVideoBlock = z.infer<typeof AgentFinalVideoBlock>;

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 * 「回合跑到一半积分不够」的**可续跑门**。
 *
 * 此前的形态:一步生成被余额闸挡掉 → 工具返回 `insufficient_credits` →
 * 模型自己瞎摸(换便宜引擎 / 干脆收尾),用户充完值只能把整条需求重说一遍,
 * 前面已经花掉的锚点、分镜、旁白全靠模型「记得」才不会重做一遍(重做 =
 * 再花一次真钱)。
 *
 * `agent-contract-08`):落一帧 `transient_user_gate`
 * (`{gate:{type:"credit_topup"|"spend_cap_exceeded", block}}`),渲染成
 * `credit_topup_gate` 卡;充值后按 Continue 走专用上行
 *   - 余额已够 → 继续卡(Continue)
 *   - 余额不够 → 显示预估积分 + 充值入口
 *   - 入场闸   → 余额不足提示
 *
 * 的帧类型(它不在回合重放集合 `r` 里 —— 那条帧是"活的、60s 自清"的),而
 * 一种 `ui_block`(`AgentUiBlock` switch 的 `case"credit_topup_gate"`),
 * 加一个没有写入方的 kind 正是 `agent-contract-09` 骂的那件事。
 *
 * 「是不是还等着续跑」的**权威真相不在这张卡上**,在会话便签的
 * `pendingResume`(见下)—— 历史记录里翻出来的老卡点 Continue,续跑端点会
 * 查便签,查不到就明确回「这件事已经不在等了」,而不是凭卡再跑一棒。
 */
export const AGENT_GATE_RESUME_ACTION = 'credit_gate_resume';
export const AGENT_GATE_DISMISS_ACTION = 'transient_gate_dismiss';
/**
 * 只是**前台**的自清:便签里的 pendingResume 不受它影响,用户过一天回来
 * 点 Continue 照样接得上。
 */
export const AGENT_GATE_AUTO_DISMISS_MS = 60_000;

export const AgentCreditGateBlock = z.object({
  blockType: z.literal('credit_topup_gate'),
  /**
   * 本闸 id。字段名沿用 `askId` —— 注册表的 `askIdOf`、user_message 上的
   * `answersAskId`、卡的「已答」判定全是这一个名字,换名字等于让每个消费方
   * 各写一次 if/else(与 `ask_questions` / `asset_review` 同款纪律)。
   */
  askId: z.string().min(1).max(64),
  gateType: z
    .enum(['credit_topup', 'spend_cap_exceeded'])
    .default('credit_topup'),
  primary: z.object({
    action: z.string().min(1).max(64),
    label: z.string().min(1).max(40),
  }),
  requiredCredits: z.number().int().min(0).optional(),
  /**
   * **可用额到多少才点得动 Continue** —— 由服务端在落门那一刻算好写进来。
   *
   * 它不等于 `requiredCredits`:真正的余额闸是
   * 「可用额 − 这一步的报价 ≥ 回合自留额(AGENT_TURN_MIN_CREDITS,agent 这
   * **判定按这一个** —— 两边差着那笔自留额的话,卡会说「够了,点吧」,
   * 服务端转头回 402,用户点一次、白等一次。
   *
   * 为什么不让卡自己加那笔自留额:那个常量在 `agent-turn-billing.ts` 里,
   * 是 `server-only` 的;在客户端另写一份 200 = 改价那天必漂。
   */
  resumeAtCredits: z.number().int().min(0).optional(),
  /** 挡下来那一刻的可用额(诊断 + 卡面「你有 X,这步要 Y」)。 */
  availableCredits: z.number().int().min(0).optional(),
  /**
   * 被打断的是**哪一步**,人话一行(「Shooting shot 3 on Seedance 2.5」)。
   * 卡上第二行显示它,续跑时也原样喂回模型 —— 没有这一句,续跑就退化成
   * 一句空泛的「接着干」,模型只能靠猜。
   */
  note: z.string().max(300).optional(),
});
export type AgentCreditGateBlock = z.infer<typeof AgentCreditGateBlock>;

/**
 * 会话便签(`director_agent_session.scratchpad`)里的「还欠一件事」记录。
 *
 * **零迁移**:scratchpad 是既有 jsonb 列,回合锁(`turnStartedAt`)与停止
 * 请求(`stopRequestedAt`)本来就住在同一格里。
 *
 * 它是续跑的**唯一授权源**:`POST …/resume` 先读它,读不到就不跑
 * (历史卡片点不动、别人的卡片点不动 —— 属主校验在 SQL 的 where 里)。
 */
export const AgentPendingResume = z.object({
  gateId: z.string().min(1).max(64),
  kind: z.enum(['credit_topup', 'spend_cap_exceeded']).default('credit_topup'),
  /** 这一步本身要多少分(报价口径,给人看)。 */
  requiredCredits: z.number().int().min(0).optional(),
  /** 可用额到多少才放行续跑(= 报价 + 回合自留额;见闸卡上的同名字段)。 */
  resumeAtCredits: z.number().int().min(0).optional(),
  /** 被打断那一步的人话描述,续跑时喂回模型。 */
  note: z.string().min(1).max(300),
  /** 断点所在的那条用户消息(诊断用)。 */
  messageId: z.string().max(64).optional(),
  createdAt: z.number(),
});
export type AgentPendingResume = z.infer<typeof AgentPendingResume>;

export const AgentGateAction = z.enum([
  AGENT_GATE_RESUME_ACTION,
  AGENT_GATE_DISMISS_ACTION,
]);
export type AgentGateAction = z.infer<typeof AgentGateAction>;

/* ------------------------------------------------------------------ */
/* 扣费确认门卡(spend_confirm_gate;2026-10-17,ADR 0010 §5/§7)         */
/* ------------------------------------------------------------------ */

/**
 * 报价卡上的一项:一次将要发生的付费动作。
 *
 * 数字在报价快照落库那一刻**冻结**(`director_spend_quote` 业务行,设计稿
 * 14,evidence.md 盒饭流水)—— 受理按 acceptJob 实计,实扣可以**低于**
 * 报价;只有实扣将**高于**报价时,门接线层才在受理前报错作废,绝不静默改价。
 *
 * - `tool`:提议这次付费的工具名(`generate_video` / `createProductionRun`…);
 * - `canonicalModelId`:计价用的规范模型 id;非模型类条目(导出等)可缺省;
 * - `units`:数量口径(条数 / 秒数 / 镜头数),人话在 `label` 里;
 * - `credits`:该项冻结报价上限(积分,整数)。
 */
export const AgentSpendConfirmItem = z.object({
  label: z.string().min(1).max(200),
  tool: z.string().min(1).max(80),
  canonicalModelId: z.string().min(1).max(120).optional(),
  units: z.number().min(0),
  credits: z.number().int().min(0),
});
export type AgentSpendConfirmItem = z.infer<typeof AgentSpendConfirmItem>;

/**
 * 形态,evidence.md §8)。
 *
 * 与 `credit_topup_gate` 同款纪律:**不新增事件 kind**,骑在既有
 * `ui_block` 上靠 `blockType` 分流;字段名沿用 `askId` —— 注册表的
 * `askIdOf`、user_message 上的 `answersAskId`、卡的「已答」判定全是这一
 * 个名字。回答走现有 `answersAskId` 续跑通道;规划层(M3)在同一处
 * `interrupt()`,图状态里只存 `askId` + `quoteId` 两个指针。
 *
 * `kind` 区分两类门:
 * - `spend`:specialist 提议的一批生成(`request_spend_confirmation`);
 * - `production_run`:supervisor 的制作计划确认卡,确认后命令层调
 *   `createProductionRun`(runtime.ts:279),图不直连 `acceptJob`。
 *
 * ⚠️ 这张卡只**提议**;确认前不得有任何 acceptJob / 扣费发生(资金纪律
 * 测试口径:确认前计数恒为 0)。
 */
export const AgentSpendConfirmGateBlock = z.object({
  blockType: z.literal('spend_confirm_gate'),
  askId: z.string().min(1).max(64),
  kind: z.enum(['spend', 'production_run']),
  items: z.array(AgentSpendConfirmItem).min(1).max(60),
  /**
   * 全项合计上限(= items[].credits 之和,快照时冻结,卡面「预计消耗」)。
   * 上限语义:实扣可以低于它(受理按 acceptJob 实计),不得高于它。
   */
  totalCredits: z.number().int().min(0),
  /**
   * 环节出了这张无报价数字的确认卡,evidence.md §7/截图 51)。
   * `false` = 报价方给不出可信上限:卡面不显示合计金额,改显示无法预估
   * 说明;缺省/`true` = 常规预估卡。items/totalCredits 仍随行(服务端内部
   * 口径),渲染端按本字段切换形态。
   */
  estimable: z.boolean().optional(),
  /**
   * 报价快照业务行 id(`director_spend_quote`)。确认/稍等时服务端据它
   * 核销快照并核对冻结价;图状态的 pendingGate 存的也是同一个 id。
   */
  quoteId: z.string().min(1).max(64).optional(),
  /** 这批动作的人话一行(「角色定妆 × 3 + 首镜渲染 × 2」)。 */
  note: z.string().max(300).optional(),
  /**
   * 媒体类型落「图片/视频/音频」。
   */
  task: z.string().max(40).optional(),
  /**
   * 本批涉及的媒体类型(image/video/audio/…):决定「本工作区后续的
   * {类型}生成任务,不要再提醒我」勾选后打开哪几个免确认开关。
   */
  mediaTypes: z.array(z.string().max(20)).max(8).optional(),
  /**
   * 16:9 为您生成…」,2026-10-24 截图 39):多图参考分镜段按分镜方案钉死的
   * 模型 / 清晰度 / 画幅写在卡头,用户确认前就知道买的是哪一档。缺省 = 旧卡形态。
   */
  videoSpec: z
    .object({
      model: z.string().min(1).max(80),
      resolution: z.string().min(1).max(10),
      aspectRatio: z.string().min(1).max(10).optional(),
    })
    .optional(),
  answered: z.boolean().optional(),
});
export type AgentSpendConfirmGateBlock = z.infer<
  typeof AgentSpendConfirmGateBlock
>;

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 * 「生成道具 / 暂不生成道具，继续分镜设计」、视频提示词门「满意，请先生成
 * 1个分镜视频 / 满意，请继续生成全部分镜视频 / 我要修改」)。一问 + 2~4 个
 * 整宽按钮 + 可选提示行(「您也可以在画布上点击…修改提示词。」);点哪个
 */
export const AgentChoiceBlock = z.object({
  blockType: z.literal('choice'),
  askId: z.string().min(1).max(64),
  question: z.string().min(1).max(300),
  options: z.array(z.string().min(1).max(60)).min(2).max(4),
  hint: z.string().max(200).optional(),
  answered: z.boolean().optional(),
});
export type AgentChoiceBlock = z.infer<typeof AgentChoiceBlock>;

/**
 * 中文/英文/日文/更多 →「确认并继续」,提交后聊天里显示「信息已确认」)。
 * 选项列表由服务端按我方能力给出(画幅只列我方能出的)。
 */
export const AgentFilmSettingsBlock = z.object({
  blockType: z.literal('film_settings'),
  askId: z.string().min(1).max(64),
  aspectRatios: z.array(z.string().min(1).max(10)).min(1).max(6),
  languages: z.array(z.string().min(1).max(20)).min(1).max(12),
  defaultAspectRatio: z.string().max(10).optional(),
  defaultLanguage: z.string().max(20).optional(),
  answered: z.boolean().optional(),
});
export type AgentFilmSettingsBlock = z.infer<typeof AgentFilmSettingsBlock>;

/**
 * 方案」:模型下拉 + 随模型联动的分辨率 + 分镜方案二选一「多图参考 / 宫格图」
 * →「确认并继续」)。模型与分辨率由服务端从可执行视频池给出。
 */
export const AgentStoryboardPlanModel = z.object({
  slug: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  resolutions: z.array(z.string().min(1).max(10)).min(1).max(8),
  /**
   * 多图参考下可选的清晰度档(LQW-326)。有这一位 = 这台模型能按参考图直接出段
   * 视频;「多图参考」只列这些模型。
   */
  referenceResolutions: z
    .array(z.string().min(1).max(10))
    .min(1)
    .max(8)
    .optional(),
  /**
   * 宫格图下可选的清晰度档:宫格图每镜从分镜图(首帧)出视频,「宫格图」只列
   * 图生视频池里的模型。新卡每台模型都带这一位,空数组 = 不能从首帧出视频;
   * 整位缺省的是此前落库的旧卡,「宫格图」照旧列全部。
   */
  imageResolutions: z.array(z.string().min(1).max(10)).max(8).optional(),
});
export const AgentStoryboardPlanBlock = z.object({
  blockType: z.literal('storyboard_plan'),
  askId: z.string().min(1).max(64),
  models: z.array(AgentStoryboardPlanModel).min(1).max(30),
  defaultModelSlug: z.string().max(100).optional(),
  defaultResolution: z.string().max(10).optional(),
  answered: z.boolean().optional(),
});
export type AgentStoryboardPlanBlock = z.infer<typeof AgentStoryboardPlanBlock>;

/**
 * 分镜方案二选一:多图参考 / 宫格图(文案在 pages.director-studio.storyboardPlan)。
 */
export const STORYBOARD_PLAN_MODES = ['multi_ref', 'grid'] as const;

/**
 * 会话的**域无关字段**。Director 在这上面 extend 出 storyId,Ori extend 出
 * title 等 —— 别把域字段加回这里。
 */
export const AgentSessionBase = z.object({
  id: z.string(),
  status: z.enum(['active', 'ended']),
  agentModel: z.string(),
  autoMode: AgentAutoMode.nullable(),
  lastSeq: z.number(),
  /**
   * 服务端此刻**是否真有一个回合在跑**(会话锁没过期)。
   *
   * 客户端此前只能靠计时器猜「回合是不是死了」:90 秒没有新事件就报
   * 「Lost the live connection」并把刚发的消息退回输入框 —— 而一个正常的
   * 回合完全可以 90 秒不写事件(等一单视频渲染就够了)。用户看到的是
   * 「没发出去」,于是重发,潜在重复扣费(2026-09-05 生产实测 J-1)。
   * 有了这一位,客户端不再猜:服务端说还在跑就接着等。
   *
   * 可选 —— Ori 的会话读面还没投影它,拿不到时客户端回落到计时器。
   */
  turnRunning: z.boolean().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type AgentSessionBase = z.infer<typeof AgentSessionBase>;

export const AgentEvent = z.object({
  id: z.string(),
  seq: z.number(),
  messageId: z.string().nullable(),
  kind: AgentEventKind,
  payload: z.unknown().nullable(),
  rendered: z.boolean(),
  createdAt: z.number(),
});
export type AgentEvent = z.infer<typeof AgentEvent>;
