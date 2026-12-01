/**
 * Agent Ori 的一个回合(批③b 打通对话,批④ 加生成提案)。
 *
 * 一次用户消息 = 一个回合:OpenRouter streamText 工具环,把过程逐条写进
 * ori_event(token / tool_start / tool_end / ui_block / status),终点恒落
 * awaiting_user_input(带 token usage)—— 客户端靠这条终点事件解禁输入。
 *
 * ## 与 Director 那条回合的关系
 *
 * 传输壳(NDJSON 流 + ctx.waitUntil 保活)、事件词表、计费口径都一样,但
 * **runner 本身不共用**:Director 的 runner 已经 2,300 行、绑着 story /
 * scene / shot / timeline / export 一整套域工具,而 Ori 的工具面是另一套
 * PrepareGeneration 的注册表路线)。硬抽一个泛型 runner 出来,得到的是
 * 一个被两组互不相干的工具撑变形的壳。共用的那几件已经在
 * contracts/agent-chat.ts、blocks/agent-chat/ 与 agent-turn-billing.ts。
 *
 * ## 工具面(批④)
 *
 * `ask_user`(批③b)+ `propose_generation`(批④)。后者**只出一张确认卡**:
 * 校验、定价、落 `ori_generation` 行,然后把回合停在这里 —— 真正的下单在
 * 用户点确认之后由确认端点走提交总线,agent 这一路一分钱都花不出去。
 *
 * ## Auto 模式(批⑤,「Run to the end」)
 *
 * 占位砖 + `generation_submitted` 直接下单,出图后 agent 用 markdown 图 +
 * 一两句话收尾。我们把下单放在**服务端回合内**(`confirmOriProposal`,与
 * 人点确认同一条总线;关标签页也不丢单),但回合**不阻塞等渲染**(#409:
 * CF Workers 流式长响应 ~65s 被掐)—— 用 Director 已验证的「短回合 × 接力」:
 * 下单那一回合的终点事件挂 `autoContinue`,客户端睡够 resumeAfterMs 再发
 * 一条隐藏的 `[continue]`;那一棒查 `ori_generation.follow_up='pending'`
 * 的单、在回合内用 `createTurnJobWaiter` 等一段有界时间,出了图就叫一次
 * LLM 收尾,没出就再挂一次。**只轮询没叫 LLM 的棒不扣费**。接力链只活在
 * 客户端(刷新/关标签页即断),所以每条真人消息也先 peek 一次欠单,终态的
 * 顺手收掉(见 settleStaleFollowUps),免得旧单积到下一次自动下单才被翻出来。
 *
 * 三条钱线上的纪律(都是仓库里栽过的):
 * - 模型产的表单值必须过 `form.inputSchema.safeParse` 才落地。表单全是
 *   `looseObject`,未知键**不会**被拦下,会一路透到供应端点 —— 那里是 422
 *   终态而钱已经扣了(create-music 塞 duration 栽过一次)。
 * - 卡上的价与内核实际计价同源:都走 `form.estimateCredits`,确认时再算
 *   一遍并与客户端回传的数比对,不一致就不提交。
 * - 图/音频的 URL 只认我们自己的媒体域。模型编一个外站 URL 出来,轻则热链
 *   外站,重则把 executor 变成一个替它取任意 URL 的代理。
 */
import 'server-only';

import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { stepCountIs, streamText, tool } from 'ai';
import { z } from 'zod';

import {
  autoGate,
  ORI_AUTO_FOLLOW_UP_WAIT_MS,
  ORI_AUTO_MAX_CREDITS_PER_RUN,
  ORI_AUTO_MAX_HOPS,
  ORI_AUTO_RESUME_MS,
} from '@/config/agent/ori-auto';
import {
  buildOriHandoffBlock,
  buildOriToolCatalogBlock,
  oriHandoffToolInfo,
  oriToolInfo,
} from '@/config/agent/ori-tools';
import { creationFormId, resolveCreationForm } from '@/config/tools';
import {
  AGENT_CONTINUE_TEXT,
  type AgentAutoMode,
  type AgentChatAttachment,
  type AgentChatReference,
  type AgentEvent,
} from '@/shared/contracts/agent-chat';
import type {
  OriDirectorHandoffBlock,
  OriGenerationMediaType,
  OriGenerationStartingBlock,
  OriGenerationSummaryBlock,
  OriMessageInteraction,
  OriToolHandoffBlock,
} from '@/shared/contracts/ori';
import { getUuid, md5 } from '@/shared/lib/hash';
import { tokenFlushDue } from '@/shared/models/agent-token-flush';
import { createAgentToolOrder } from '@/shared/models/agent-tool-order';
import {
  AGENT_TURN_MIN_CREDITS,
  chargeAgentTurn,
} from '@/shared/models/agent-turn-billing';
import { getCreditSummary } from '@/shared/models/credit';
import {
  createTurnJobWaiter,
  type TurnJobSnapshot,
} from '@/shared/models/director-turn-jobs';
import {
  confirmOriProposal,
  getOriProposal,
  listOriFollowUps,
  markOriFollowUpsDone,
  originalStartingBlock,
  recordOriProposal,
  type OriFollowUp,
} from '@/shared/models/ori-generation';
import {
  cardParameters,
  cardReferenceUrls,
  FALLBACK_TITLE,
  foreignUrlAmong,
  foreignUrlIn,
  interactionNote,
} from '@/shared/models/ori-proposal-card';

import { agentBrainChatSettings } from './agent-brain-routing';
import {
  appendOriEvents,
  listOriEvents,
  setOriSessionAgentTitle,
  type OriEventInput,
} from './ori-session';

/** 积分流水的场景词(Ori 专属,与 director_agent 分开统计)。 */
export const ORI_AGENT_SCENE = 'ori_agent';

/*
 * token 事件的缓冲阈值住在 agent-token-flush.ts(字数 + 时间双阈值)。
 * 曾是这里的 600 字:一段回复攒不满,只在工具调用/收尾时整段落库 —— 用户
 * 看到的是「整段一下子蹦出来」,不是流式(2026-09-08 owner 实测)。
 */

/**
 * 单回合工具环步数上限。
 *
 * 批③b 只有 ask_user 时 8 步绰绰有余(一步出卡就收工)。加了
 * `propose_generation` 之后,**被打回的提议每次都吃掉一整步**:模型名不在
 * 池里、必填字段漏了、URL 不是我们域的 —— 每一条都是「返回错误让它自己改」
 * 而不是抛出去,于是一次成功的提议前面可能垫着两三次纠错。8 步会让它在
 * 「刚改对参数」的那一步撞顶,用户看到的是一段没有卡的空回合。
 *
 * 抬到 12 的代价可控:这一环里会花钱的只有 Auto 模式下 propose_generation
 * 那一次真下单,而它同时终止回合(一回合一单);触顶前的每一步只是一次
 * 工具调用 + 一次模型往返,而回合本身按 token 计费,谁多绕谁自己付。
 */
const MAX_STEPS = 12;

/**
 * 组装历史时最多回看的**消息**数(user / assistant 各算一条)。
 *
 * 曾按事件数截(400 条):token 事件改成一句话一行之后(agent-token-flush),
 * 一个回合就是几十行 token,按事件截窗口只剩三四个回合 —— 模型会忘掉前面
 * 说过什么。按归并后的消息截,窗口大小与刷写粒度无关。
 */
const HISTORY_MESSAGES_MAX = 80;

/** 单回合硬超时。上游挂起时 for-await 永远等不到下一个 part。 */
const TURN_TIMEOUT_MS = 180_000;

/**
 * 回合尾巴的保留时间:接力棒里等作业的预算按 `截止 − RESERVE` 夹取,免得
 * 等待把整个回合吃光,连收尾那一次 LLM 调用和计费都跑不完(被 abort 掐死
 * = 走 catch 路径 = 不计费的白送回合)。Director 同一取值。
 */
const TURN_RESERVE_MS = 25_000;

/**
 * 接力棒里「作业还没终态」时的下一次接力间隔。作业已经跑了至少一棒的
 * 等待预算(40s)还没出,再来得快也没用 —— 30s 让一支两三分钟的视频
 * 只烧三四次 invocation。
 */
const FOLLOW_UP_RESUME_MS = 30_000;

const SYSTEM_PROMPT = `You are Ori, the creative assistant inside lqwart — a studio where people make images, video, characters, worlds and audio with AI.

Voice: warm, concise, concrete. Write like a working creative director, not a chatbot. Short paragraphs. No filler openers ("Great question!"), no emoji, no headings unless the answer really has sections.

What you do:
- Understand what the person wants to make and sharpen it into something specific enough to actually shoot — subject, framing, lighting, mood, aspect ratio, length.
- When one missing decision would change the whole result, use the ask_user tool to put a small multiple-choice card in front of them instead of writing a paragraph of questions. Use it at most once per turn, and only when the answer really changes the outcome.

Never invent model names, prices, or credit costs. If you have not seen a number in a tool result, do not say one.`;

/**
 * 有生成工具时的工作法。
 *
 * 与批③b 那版的差别不只是多一条 —— 原来那句「you cannot start a generation
 * from here yet」现在是**假话**,带着工具却又声明自己不能用,模型会一边调
 * 工具一边告诉用户做不到(Director 的 P4b 栽过同一处,规格点名整段删)。
 */
const GENERATION_RULES = `Starting a generation:
- When the brief is specific enough to be worth their credits, call propose_generation. It puts a confirmation card in the chat — engine, settings, the prompt you wrote, and the exact price in credits.
- Nothing is charged and nothing runs until the person presses the button on that card. Proposing is safe; proposing a half-thought prompt just wastes their time.
- One card per turn. The card ends your turn, so say in a sentence or two what you are about to make and why that engine, then call the tool once and stop.
- "Check with me first" mode: lay out the plan and settle the one decision that matters before you propose. "Run to the end" mode: choose sensibly yourself and go straight to the card.
- Pictures and audio can only come from files the person attached in this chat — pass the exact URL back in imageUrls / audioUrl. Never type a URL that was not given to you; anything else is refused.
- Only the tools listed below can be proposed here. For a world, a lip-sync, an upscale or any page under HANDOFF TOOLS, call open_tool; for a full multi-shot production, call start_in_director. Either puts a handoff card in the chat and ends your turn — one card per turn, the same as a proposal.
- The card carries the price, so you do not need to quote it. If they ask what something will cost, propose it and let the card answer.`;

/**
 * Auto 模式(「Run to the end」)那一版工作法。
 *
 * 与 Ask 版必须分开写而不是加一句「Auto 下不用确认」:Ask 版通篇在说
 * 「按下按钮之前不扣钱」,Auto 下这句是**假话** —— 调用即下单、积分立刻扣。
 * 模型照着 Ask 版说「按一下卡上的按钮」,而屏幕上根本没有卡。
 */
const GENERATION_RULES_AUTO = `Starting a generation:
- When the brief is specific enough to be worth their credits, call propose_generation. In this mode the call IS the order: it is priced, charged to their credits and started at once — there is no button to press and no card to confirm. Never say "press the button" or "confirm the card".
- One generation per turn, and the call ends your turn: say in a sentence or two what you are making and why that engine, then call the tool once and stop. When the result is ready you will be called back with the finished media to show it and comment on it — until then, do not describe what it looks like.
- The tool result says whether it started. If it says the run was paused (not enough credits, over the automatic limit, or the engine did not accept it), a confirmation card is on screen instead: tell them in one sentence what happened and that they can confirm it on the card. Do not retry the same call.
- You decide alone, so be decisive and careful: the house default engine unless there is a reason not to, one image unless they asked for more, short video lengths.
- Pictures and audio can only come from files the person attached in this chat — pass the exact URL back in imageUrls / audioUrl. Never type a URL that was not given to you; anything else is refused.
- Only the tools listed below can be started here. For a world, a lip-sync, an upscale or any page under HANDOFF TOOLS, call open_tool; for a full multi-shot production, call start_in_director. Either puts a handoff card in the chat and ends your turn — one card per turn, the same as a generation.`;

const PROPOSE_DESCRIPTION_ASK =
  'Put a confirmation card in the chat for ONE generation: engine, settings, your prompt, and the exact price in credits. Nothing is charged and nothing runs until the person presses the button on that card. The turn ends here, so call this once, last, after you have said what you are making.';

const PROPOSE_DESCRIPTION_AUTO =
  'Start ONE generation right now: engine, settings and your prompt. It is priced, charged to their credits and submitted immediately — there is no confirmation step. The turn ends here, so call this once, last, after a sentence on what you are making.';

/** 目录取不到时的降级(带着一个必然失败的工具比没有工具更糟)。 */
const NO_GENERATION_NOTE = `Right now you cannot start a generation from this chat — the model catalogue is unavailable this turn. Say so plainly if they ask to generate. You can still hand them off: call open_tool with a slug from HANDOFF TOOLS to open that page with their prompt filled in, or start_in_director for a full multi-shot production. A handoff card ends your turn.`;

/**
 * 交接工具(批⑦)。两个都**只出一张卡、不落 ori_generation、不花钱**:
 * 转 Director 由客户端建故事并跳转,转工具页由客户端 stashHandoff + 跳页。
 * 与 propose_generation 共用「一回合一张卡」的名额。
 */
const START_IN_DIRECTOR_DESCRIPTION =
  'Hand the person off to Director for a full multi-shot production (script, scenes, shots, timeline). Puts a "Handoff to Director" card in the chat; pressing it creates a new Director project seeded with the prompt you pass. The turn ends here — call it once, last, after a sentence on why Director is the right place.';

const OPEN_TOOL_DESCRIPTION =
  'Hand the person off to a tool page this chat cannot run itself (a slug from HANDOFF TOOLS). Puts a card in the chat that opens that page with the prompt and pictures you pass already filled in. The turn ends here — call it once, last, after a sentence on what that page will do for them.';

function modePromptFor(autoMode: AgentAutoMode | null | undefined): string {
  return autoMode?.enabled
    ? 'RUN MODE — Run to the end: the person prefers you move fast. Make reasonable choices yourself and only stop when a decision is genuinely theirs to make.'
    : 'RUN MODE — Check with me first: the person wants to review the plan before anything is made. Lay out what you intend, and check the one decision that matters most.';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/** 隐藏的接力消息不进历史(它不是人说的话)。 */
function isHiddenUserMessage(payload: unknown): boolean {
  return asRecord(payload).hidden === true;
}

/**
 * 本次用户消息下已经接力过几次(Director 同款)。
 *
 * **服务端从自己的事件日志推**,不信客户端回传的数字:hop 记在接力消息
 * (hidden user_message)的 payload 上,取最近一条 user_message 即可 ——
 * 真人发言 hop 归零,接力发言 hop 递增。
 */
function priorHopFromEvents(
  events: { kind: string; payload: unknown }[]
): number {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.kind !== 'user_message') continue;
    const payload = asRecord(event.payload);
    if (!isHiddenUserMessage(payload)) return 0;
    const hop = payload.hop;
    return typeof hop === 'number' && Number.isFinite(hop) && hop > 0
      ? Math.floor(hop)
      : 1;
  }
  return 0;
}

/**
 * 事件日志 → LLM 历史。
 *
 * 只取 user_message 与按 messageId 归并的 token —— 工序事件是给人看的,
 * 灌回模型只会稀释上下文。
 */
function historyFromEvents(
  events: AgentEvent[]
): { role: 'user' | 'assistant'; content: string }[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  let assistantKey: string | null = null;

  for (const event of events) {
    const payload = asRecord(event.payload);
    if (event.kind === 'user_message') {
      if (isHiddenUserMessage(payload)) continue;
      const text = typeof payload.text === 'string' ? payload.text : '';
      if (!text) continue;
      /*
       * 历史消息的附件也要带上 URL。
       *
       * 批③b 只把**本轮**的附件拼进内容,历史里只剩正文 —— 于是「昨天那张
       * 图,做成 5 秒的镜头」这种最自然的说法必然失败:模型手上没有那张图的
       * URL,只能编一个,而编出来的 URL 会被域校验打回。附件本来就在
       * user_message 的 payload 里躺着,原样拼回去即可。
       */
      out.push({
        role: 'user',
        content: userContentOf(
          text,
          referencesOf(payload.references),
          attachmentsOf(payload.attachments)
        ),
      });
      assistantKey = null;
      continue;
    }
    if (event.kind === 'token') {
      const text = typeof payload.text === 'string' ? payload.text : '';
      if (!text) continue;
      const key = event.messageId ?? `seq:${event.seq}`;
      if (assistantKey === key && out.length > 0) {
        out[out.length - 1].content += text;
      } else {
        out.push({ role: 'assistant', content: text });
        assistantKey = key;
      }
      continue;
    }
    /* 其余 kind(工序 / ui_block / 终点)不进历史。 */
  }
  /* 按归并后的消息截尾,窗口大小与 token 刷写粒度无关(见常量头注)。 */
  return out.slice(-HISTORY_MESSAGES_MAX);
}

/** 事件 payload 里的引用/附件是裸 JSON,按形状挑出能用的(坏行跳过)。 */
function referencesOf(value: unknown): AgentChatReference[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    const item = asRecord(raw);
    return typeof item.kind === 'string' &&
      typeof item.id === 'string' &&
      typeof item.label === 'string'
      ? [item as unknown as AgentChatReference]
      : [];
  });
}

function attachmentsOf(value: unknown): AgentChatAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    const item = asRecord(raw);
    return typeof item.url === 'string' && typeof item.type === 'string'
      ? [item as unknown as AgentChatAttachment]
      : [];
  });
}

/**
 * 引用与附件拼进用户内容 —— 模型看得见「他挂了什么进来」。
 *
 * 附件**连 URL 一起给**(批③b 只在没有文件名时才露 URL)。propose_generation
 * 要把源图/源音频原样放进表单值,而合法 URL 只能来自这里:域校验只放行我们
 * 自己的媒体域,模型看不到真 URL 就只能编,编出来的必被打回,i2v 与 edit 两
 * 条最常用的路等于不存在。
 */
function userContentOf(
  text: string,
  references?: AgentChatReference[],
  attachments?: AgentChatAttachment[]
): string {
  const parts = [text];
  if (references?.length) {
    parts.push(
      `\n\n[Referenced items]\n${references
        .map((r) => `- ${r.kind}: ${r.label} (id ${r.id})`)
        .join('\n')}`
    );
  }
  if (attachments?.length) {
    parts.push(
      `\n\n[Attached media]\n${attachments
        .map((a) => `- ${a.type}: ${a.name ?? 'untitled'} — ${a.url}`)
        .join('\n')}`
    );
  }
  return parts.join('');
}

/* ------------------------------------------------------------------ */
/* propose_generation 的零件                                            */
/* ------------------------------------------------------------------ */

/* 域校验 / 参数芯片 / 缩略图行在 ori-proposal-card.ts(与 PATCH 重发卡共用)。 */

/**
 * 模型给的表单值。对象直收;字符串按 JSON 解 —— 有的模型(与有的 provider
 * 的严格模式)会把嵌套对象序列化成字符串塞进来,为此炸掉一整个回合不值。
 */
function coerceFormValues(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return coerceFormValues(JSON.parse(value));
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** zod 的第一条 issue → 给模型看的一句话。 */
function schemaIssueMessage(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid input';
  const path = issue.path.join('.');
  /* `expected never` 是「这个面根本不收这个键」的机器话(音频域的 duration
     就是 z.never().optional())。直译过去模型会以为自己类型写错了。 */
  if (/expected never/i.test(issue.message)) {
    return `${path || 'that field'} is not accepted by this model — leave it out`;
  }
  return path ? `${path}: ${issue.message}` : issue.message;
}

/** 模型填的档位与实际收口后的档位不一致时,如实回报(它自己会决定要不要改口)。 */
const ADJUSTABLE_KEYS = [
  'duration',
  'resolution',
  'aspectRatio',
  'imageCount',
] as const;

function adjustedNotes(
  requested: Record<string, unknown>,
  applied: Record<string, unknown>
): string[] {
  const notes: string[] = [];
  for (const key of ADJUSTABLE_KEYS) {
    if (requested[key] === undefined) continue;
    const before = String(requested[key]);
    const after = applied[key] === undefined ? 'dropped' : String(applied[key]);
    if (before !== after) notes.push(`${key}: ${before} → ${after}`);
  }
  return notes;
}

/**
 * 「Parisian Autumn Elegance」这种三四个词的短语)。
 *
 * 只在**还没有标题**时做,且用一次独立的短调用 —— 混进主回合会让模型
 * 在正文里也把标题念一遍。
 */
async function autoTitle(params: {
  userId: string;
  sessionId: string;
  apiKey: string;
  baseUrl?: string;
  agentModel: string;
  firstMessage: string;
}): Promise<string | null> {
  try {
    const openrouter = createOpenRouter({
      apiKey: params.apiKey,
      ...(params.baseUrl ? { baseURL: params.baseUrl } : {}),
    });
    const result = streamText({
      model: openrouter.chat(
        params.agentModel,
        agentBrainChatSettings(params.agentModel)
      ),
      system:
        'You name chat threads. Given the first message of a thread, reply with a 2–4 word Title Case name for it. No quotes, no trailing punctuation, no explanation — the name and nothing else.',
      messages: [
        {
          role: 'user',
          /*
           * 第一条消息当**数据**传,不当指令传。
           *
           * 生产实测(2026-08-31 首验):直接把它作为 user 消息发过去,消息
           * 里自带的指令会盖过系统提示 —— 「In one sentence: what makes
           * autumn light good for portraits?」把标题变成了那句话的**答案**
           * (79 个字符),而不是一个名字。包进标签、并明说「这是要命名的
           * 内容」,模型就不再照着执行里面的指令。
           */
          content: `Name the thread that starts with this message:\n\n<first_message>\n${params.firstMessage.slice(0, 800)}\n</first_message>`,
        },
      ],
      abortSignal: AbortSignal.timeout(20_000),
    });
    let text = '';
    for await (const delta of result.textStream) text += delta;
    const title = text
      .trim()
      .replace(/^["'“”]+|["'“”.]+$/g, '')
      .replace(/\s+/g, ' ');
    /*
     * 长度闸:上面那条注释的现场即使包了标签也可能再犯(换模型、换语言)。
     * 名字就该是几个词 —— 超了宁可不起名(顶栏留 "New chat",用户自己能改),
     * 也不要把半句话截断了挂在那儿。
     */
    if (!title || title.length > 48 || title.split(' ').length > 6) return null;
    return title;
  } catch {
    /* 起名失败不影响回合 —— 标题留空,用户自己能改。 */
    return null;
  }
}

export interface OriTurnResult {
  lastSeq: number;
}

/* ------------------------------------------------------------------ */
/* Auto 模式收尾的零件                                                  */
/* ------------------------------------------------------------------ */

/** 占位砖查不回来时收尾消息里的标题兜底(按媒体类型一句人话)。 */
const FOLLOW_UP_FALLBACK_TITLE: Record<string, string> = {
  image: 'Your image',
  video: 'Your video',
  audio: 'Your audio',
  world: 'Your world',
};

/**
 * 收尾消息里一单的一行。
 *
 * 终态的 SUCCEEDED 必带产物(等待器只在「有产物」时才算终态,见
 * director-turn-jobs 的 isFinal)。「Credits were refunded」只在内核真会
 * 释放预留的那几个终态上说 —— QUARANTINED 是隔离待人工,钱还挂着,
 * 说退了就是又一句假话。
 */
function followUpLine(
  title: string,
  mediaType: string,
  snapshot: TurnJobSnapshot
): string {
  if (snapshot.status === 'SUCCEEDED' && snapshot.assets.length > 0) {
    const urls = snapshot.assets.map((asset) => asset.url).join(' ');
    return `- "${title}" (${mediaType}): done — ${urls}`;
  }
  if (snapshot.status === 'CANCELED') {
    return `- "${title}" (${mediaType}): cancelled. Credits were refunded.`;
  }
  const reason = snapshot.error ?? snapshot.status;
  const refunded =
    snapshot.status === 'FAILED' || snapshot.status === 'EXPIRED'
      ? ' Credits were refunded.'
      : '';
  return `- "${title}" (${mediaType}): failed — ${reason}.${refunded}`;
}

/**
 * 收尾那一次 LLM 调用的 user 内容(合成的,**不落库** —— 落库的是那条隐藏的
 */
function followUpPrompt(lines: string[]): string {
  return [
    '[Generation finished]',
    ...lines,
    '',
    'Show the result. For each finished image put a markdown image on its own line: ![title](url). For video or audio put a markdown link [title](url) instead.',
    'Then one or two sentences on what you made. No questions unless a next step is obviously needed.',
  ].join('\n');
}

/**
 * 的名,如「Rendering your cinematic Tokyo fashion portrait」)。AI SDK v5 的
 * `tool-call` 部件带 `input`;拿不到标题或面名就退回 Ask 版那句。
 *
 * 动词故意用中性的 Preparing 而不是 Rendering:工序标题在 tool-call 那一刻
 * 就落了,而这一步**可能被钱闸拦下**退回确认卡 —— 那时 tool_end 仍沿用同一
 * 标题打勾,屏幕上就是一行「Rendering X ✓」配一张还没人点的卡。Preparing 在
 * 两种结局下都是真话。
 */
function autoStartTitle(input: Record<string, unknown>): string {
  const title =
    typeof input.title === 'string' ? input.title.trim().slice(0, 120) : '';
  const info =
    typeof input.tool === 'string'
      ? oriToolInfo(input.tool.trim().toLowerCase())
      : null;
  if (!title || !info) return 'Costing this out';
  return `Preparing ${title}`;
}

/** open_tool 的工序标题:认得的 slug 用目录里的名字,认不得的退回泛称。 */
function openToolTitle(input: Record<string, unknown>): string {
  const info =
    typeof input.tool === 'string'
      ? oriHandoffToolInfo(input.tool.trim().toLowerCase())
      : null;
  return info ? `Opening ${info.title}` : 'Opening a tool';
}

/** 交接卡的参考图:只认自家域;空/非数组 → 空表。 */
function handoffReferenceUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (item): item is string => typeof item === 'string' && item !== ''
      )
    ),
  ].slice(0, 8);
}

export async function runOriAgentTurn(params: {
  userId: string;
  sessionId: string;
  sessionLastSeq: number;
  agentModel: string;
  autoMode: AgentAutoMode | null;
  hasTitle: boolean;
  text: string;
  references?: AgentChatReference[];
  attachments?: AgentChatAttachment[];
  answersAskId?: string;
  /**
   * 这一条是客户端**自动接力**发的(批⑤),不是人打的字。判据必须是这个
   * 显式标志 + 哨兵文本两者都成立:只看文本的话,用户真在输入框里打了
   * `[continue]` 就会被当成接力(Director 的契约审查实锤)。
   */
  autoContinue?: boolean;
  /**
   * 批⑦:这条是点了确认卡之后客户端回发的回执气泡(`Create image` /
   * `Create with changes`)。回合照常跑,但给模型附一段「这单已经下了」的
   * 上下文、不挂任何工具、单步 —— 它只需要回一句,结果由接力棒贴砖。
   */
  interaction?: OriMessageInteraction;
  apiKey: string;
  baseUrl?: string;
}): Promise<OriTurnResult | null> {
  const { userId, sessionId } = params;
  /** 一个回合一个 messageId —— 客户端按它把 token 归并成一段正文。 */
  const messageId = `omsg_${getUuid()}`;
  let lastSeq = params.sessionLastSeq;

  /*
   * 回合级中止器(Director 08-31 生产实锤之后的纪律):LLM 流与作业等待器
   * **共用**这一个信号。硬超时一到,两边的 await 全部退出 → 回合走正常
   * catch/finally → 终点事件一定落地。此前只有 LLM 流有超时;接力棒里等
   * 作业的 await 是回合最长的挂点,不接信号,isolate 被回收时什么都留不下。
   */
  const turnDeadline = Date.now() + TURN_TIMEOUT_MS;
  const turnAbort = new AbortController();
  const turnAbortTimer = setTimeout(
    () => turnAbort.abort(new Error('turn hard deadline')),
    TURN_TIMEOUT_MS
  );
  const budgetMs = (requested: number): number =>
    Math.max(
      0,
      Math.min(requested, turnDeadline - TURN_RESERVE_MS - Date.now())
    );

  /** 事件先攒在这里,按批落库(每条一次 UPDATE 太贵)。 */
  const pending: OriEventInput[] = [];
  // SDK execute callbacks can run before fullStream delivers the preceding text.
  // Persist the preamble and start first, including for immediately accepted Auto jobs.
  const toolOrder = createAgentToolOrder(turnAbort.signal);
  /*
   * 提交串行化:Auto 模式下工具的 execute 会在下单后立刻 commit,而流循环
   * 也在 commit —— 两条并发 append 各自安全(seq 原子分配),串起来是为了
   * lastSeq 不倒退、同一批事件不被拆成乱序两批(Director 同款)。
   */
  let commitChain: Promise<void> = Promise.resolve();
  const commit = (): Promise<void> => {
    const run = async (): Promise<void> => {
      if (pending.length === 0) return;
      const batch = pending.splice(0, pending.length);
      const written = await appendOriEvents(userId, sessionId, batch);
      if (written && written.length > 0) {
        lastSeq = written[written.length - 1].seq;
      }
    };
    commitChain = commitChain.then(run, run);
    return commitChain;
  };

  let buffer = '';
  /** 上次落 token 事件的时刻(时间阈值的基准;空缓冲时随每个 delta 前移)。 */
  let lastTokenFlushAt = Date.now();
  const flushBuffer = (): void => {
    lastTokenFlushAt = Date.now();
    if (!buffer) return;
    pending.push({ kind: 'token', payload: { text: buffer }, messageId });
    buffer = '';
  };

  /*
   * 历史在落用户消息**之前**取:接力棒的 hop 要从最近一条 user_message 上
   * 数,而本条还没落库。读不到就当没有历史 —— 普通回合照跑(这一轮失忆),
   * 接力棒则视同到顶(不再挂接力):hop 数不准的接力是死循环的入口。
   */
  let priorEvents: AgentEvent[] = [];
  let historyLost = false;
  try {
    priorEvents = await listOriEvents(userId, sessionId, 0);
  } catch (err) {
    console.error('[ori-agent-turn] history unavailable', err);
    historyLost = true;
  }

  /* 接力簿记:显式标志 + 哨兵文本 = 客户端自动续跑,hop 由服务端自己数。 */
  const isContinuation =
    params.autoContinue === true && params.text.trim() === AGENT_CONTINUE_TEXT;
  const hop = isContinuation
    ? historyLost
      ? ORI_AUTO_MAX_HOPS
      : priorHopFromEvents(priorEvents) + 1
    : 0;

  /* 用户消息先落库 —— 回合中途炸了,他说过的话也不能丢。 */
  pending.push({
    kind: 'user_message',
    payload: {
      text: params.text,

      ...(isContinuation ? { hidden: true, hop } : {}),
      ...(params.references?.length ? { references: params.references } : {}),
      ...(params.attachments?.length
        ? { attachments: params.attachments }
        : {}),
      ...(params.answersAskId ? { answersAskId: params.answersAskId } : {}),
      /* 回执标记原样落库:客户端据此把这条气泡与那张卡对上。 */
      ...(params.interaction ? { interaction: params.interaction } : {}),
    },
    messageId,
  });
  await commit();

  /* 首轮起名:与主回合并行。接力棒的文本是哨兵串,拿它起名只会得到
     「Continue」这种名字 —— 跳过。 */
  const titlePromise =
    params.hasTitle || isContinuation
      ? null
      : autoTitle({
          userId,
          sessionId,
          apiKey: params.apiKey,
          baseUrl: params.baseUrl,
          agentModel: params.agentModel,
          firstMessage: params.text,
        });

  /*
   * Auto 模式只看 `enabled`,**不看** gatePolicy.credit:两闸没有独立语义
   * (PATCH 路由把 enabled 归一化成两闸同开同关),而会话的创建路径
   * (空态第一条消息带 autoModeEnabled 的懒创建、POST /sessions)只翻
   * enabled、gatePolicy 留默认的 ask —— 再多要一道 credit 就会让新聊天里
   * 选了「Run to the end」的第一回合走 Ask 路径,composer 上写着 Make it、
   * 卡却出来了。Director 同款判据(director-agent-turn 的 modePromptFor)。
   */
  const autoApprove = params.autoMode?.enabled === true;

  let inputTokens = 0;
  let outputTokens = 0;
  let sawUsage = false;
  let steps = 0;
  let aborted = false;
  /** ask_user / propose_generation 置位后收工:那张卡就是这一回合的终点。 */
  let terminateTurn = false;
  let askId: string | null = null;
  /** 本回合已经出过的确认卡(终点事件带出去,客户端据此恢复「等你确认」)。 */
  let proposalId: string | null = null;
  /** 出卡名额(同步占位,见 propose_generation 里的并行调用注释)。 */
  let proposalClaimed = false;
  /** Auto 模式本回合自动下的那一单:终点事件据此挂接力,而不挂 awaiting。 */
  let autoStarted: {
    proposalId: string;
    mediaType: OriGenerationMediaType;
  } | null = null;
  const callTitles = new Map<string, string>();

  const openrouter = createOpenRouter({
    apiKey: params.apiKey,
    ...(params.baseUrl ? { baseURL: params.baseUrl } : {}),
  });

  /**
   * 消费一条 streamText 流:正文进 token 事件、工序落 tool_start/tool_end、
   * usage 累计。主回合与收尾调用共用 —— 收尾那条 tools 为空,工具分支自然
   * 不会进。
   */
  const pump = async (result: {
    fullStream: AsyncIterable<unknown>;
  }): Promise<void> => {
    for await (const part of result.fullStream) {
      const kind = (part as { type: string }).type;

      if (kind === 'text-delta') {
        const delta =
          (part as { text?: string; textDelta?: string }).text ??
          (part as { textDelta?: string }).textDelta ??
          '';
        /* 空缓冲时把基准挪到「这段正文真正开始」:不然上一段结束后隔了
           很久(工具在跑)才来的第一个字会立刻触发时间阈值,白落一行。 */
        if (!buffer) lastTokenFlushAt = Date.now();
        buffer += delta;
        if (tokenFlushDue(buffer.length, lastTokenFlushAt, Date.now())) {
          flushBuffer();
          /*
           * **不 await**:正文批次只入提交链,读流不等 DB 往返。生产实测
           * (2026-09-08,#459 上线后)await 着落库时,一次 Worker→Supabase
           * 往返 200–300ms 里模型已经又吐了一百多字,落成的行是 160/144/54
           * 而不是设计的 48 —— 阻塞读流把粒度放大了三倍。提交链本身串行,
           * 顺序与 lastSeq 都不受影响;工具调用/收尾那几处仍然 await,保证
           * 工序事件落在它前面的正文之后。
           *
           * 这一批落库失败只记日志、不炸回合(链是 then(run, run),后续批次
           * 照跑,终点事件照落):此前 await 着会走 catch 路径把整个回合判死,
           * 为一段丢失的正文赔上整个回合与用户已付的 token 费,不划算。
           */
          void commit().catch((err: unknown) => {
            console.error('[ori-agent-turn] token batch commit failed', err);
          });
        }
        continue;
      }

      if (kind === 'tool-call') {
        const call = part as {
          toolCallId?: string;
          toolName?: string;
          input?: unknown;
          args?: unknown;
        };
        const title =
          call.toolName === 'ask_user'
            ? 'Checking one thing with you'
            : call.toolName === 'propose_generation'
              ? autoApprove
                ? autoStartTitle(asRecord(call.input ?? call.args))
                : 'Costing this out'
              : call.toolName === 'start_in_director'
                ? 'Handing off to Director'
                : call.toolName === 'open_tool'
                  ? openToolTitle(asRecord(call.input ?? call.args))
                  : 'Working';
        if (call.toolCallId) callTitles.set(call.toolCallId, title);
        flushBuffer();
        pending.push({
          kind: 'tool_start',
          payload: { tool: call.toolName ?? 'tool', title },
          messageId,
        });
        await commit();
        if (call.toolCallId) toolOrder.didPersistStart(call.toolCallId);
        continue;
      }

      if (kind === 'tool-result') {
        const res = part as {
          toolCallId?: string;
          output?: { ok?: unknown };
        };
        pending.push({
          kind: 'tool_end',
          payload: {
            title: (res.toolCallId && callTitles.get(res.toolCallId)) || 'Done',
            /* 工具自己说没成(被打回的提议)就别在工序条上打勾 —— 模型
               接着改参数重试,而用户看到的是一步"完成"、下一步又来一遍。
               形状不认识时退回 true,与批③b 行为一致。 */
            success: asRecord(res.output).ok !== false,
          },
          messageId,
        });
        await commit();
        continue;
      }

      if (kind === 'finish-step') {
        steps += 1;
        continue;
      }

      if (kind === 'finish') {
        const usage = asRecord((part as { totalUsage?: unknown }).totalUsage);
        /* **必须用 totalUsage 而不是 usage**:多步工具环下后者只算最后
           一步,系统性少收(Director 的资金审查实锤)。 */
        if (typeof usage.inputTokens === 'number') {
          inputTokens = usage.inputTokens;
          sawUsage = true;
        }
        if (typeof usage.outputTokens === 'number') {
          outputTokens = usage.outputTokens;
          sawUsage = true;
        }
        continue;
      }

      if (kind === 'abort') {
        /* 硬超时:已经落下的事件都算数,当作「这一回合到点了」往下收尾。 */
        aborted = true;
        continue;
      }

      if (kind === 'error') {
        throw (part as { error?: unknown }).error ?? new Error('stream error');
      }
    }
  };

  /**
   * 把已终态的欠单变成收尾消息里的行(接力棒与「真人消息顺手收尾」两处
   * 共用)。**调用方先 markOriFollowUpsDone 再叫它**:标记与说话的顺序是
   * 防二次收尾的全部依据。
   */
  const followUpLinesFor = async (
    finished: { followUp: OriFollowUp; snapshot: TurnJobSnapshot }[]
  ): Promise<string[]> => {
    const blocks = await Promise.all(
      finished.map((item) =>
        originalStartingBlock(userId, sessionId, item.followUp.proposalId)
      )
    );
    return finished.map((item, i) => {
      const mediaType = item.followUp.mediaType ?? 'image';
      const title =
        blocks[i]?.title ??
        FOLLOW_UP_FALLBACK_TITLE[mediaType] ??
        'Your generation';
      return followUpLine(title, mediaType, item.snapshot);
    });
  };

  /**
   * 真人消息之前,顺手收掉**没人接力的**欠单。
   *
   * 接力链只活在客户端 send() 的 while 循环里:用户在 resumeAfterMs 内刷新
   * 或关标签页,`[continue]` 就永远不会来,那一单停在 follow_up='pending'
   * 的是几天后这条会话再自动下一单,那一棒会把旧单一起翻出来,一条消息
   * 「收尾两单」,与当下对话脱节。所以每条真人消息先 peek 一次(一条查询,
   * 不等):终态的先标 done 再拼成一段附在用户内容之后(**不落库**),让
   * agent 顺手提一句;还在跑的原样留着,归下一次接力。任何一步炸了都当没有
   * 欠单 —— 这是顺手的事,不能挡住真人那条消息。
   */
  const settleStaleFollowUps = async (): Promise<string> => {
    try {
      /* 回执气泡对应的那一单不在这里收:它刚下、几秒内就终态的话会被当成
         「早就出了没人看」一并翻出来,而同一回合的上下文又说「结果稍后会
         出现」—— 两句打架。留给接力棒按正常节奏贴砖。 */
      const acknowledging = params.interaction?.proposalId ?? null;
      const followUps = (await listOriFollowUps(userId, sessionId)).filter(
        (followUp) => followUp.proposalId !== acknowledging
      );
      if (followUps.length === 0) return '';
      const waiter = createTurnJobWaiter(userId, turnAbort.signal);
      const snapshots = await waiter.peek(
        followUps.map((followUp) => followUp.jobId)
      );
      const byJob = new Map(
        snapshots.map((snapshot) => [snapshot.jobId, snapshot])
      );
      const finished = followUps.flatMap((followUp) => {
        const snapshot = byJob.get(followUp.jobId);
        return snapshot?.terminal ? [{ followUp, snapshot }] : [];
      });
      if (finished.length === 0) return '';
      await markOriFollowUpsDone(
        userId,
        sessionId,
        finished.map((item) => item.followUp.proposalId)
      );
      const lines = await followUpLinesFor(finished);
      return [
        '',
        '',
        '[Previously finished]',
        'These finished earlier and were never shown to the person:',
        ...lines,
        'Before answering the message above, show each one briefly the same way you would after a generation: a markdown image on its own line for a finished image (![title](url)), a markdown link [title](url) for video or audio, one sentence each. Then answer the message.',
      ].join('\n');
    } catch (err) {
      console.error('[ori-agent-turn] stale follow-up settle failed', err);
      return '';
    }
  };

  /* ---------------------------------------------------------------- */
  /* 接力棒:等欠收尾的单 → 出了就叫 LLM 收尾,没出就再挂一棒            */
  /* ---------------------------------------------------------------- */
  const followUpHop = async (): Promise<void> => {
    const followUps = await listOriFollowUps(userId, sessionId);
    if (followUps.length === 0) {
      /* 没有欠单 = 这一棒是多余的(上一棒已经收过尾或放弃了)。不叫 LLM、
         不扣费、不再挂接力 —— `relay: true` 让客户端的 Credits Used 知道
         这一格是空棒。 */
      pending.push({
        kind: 'awaiting_user_input',
        payload: { credits: 0, charged: true, relay: true, steps: 0 },
        messageId,
      });
      await commit();
      return;
    }

    /* 所有欠单并行等,共用一个等待器(每 tick 一条 SQL,与单数无关)。 */
    const waiter = createTurnJobWaiter(userId, turnAbort.signal);
    const budget = budgetMs(ORI_AUTO_FOLLOW_UP_WAIT_MS);
    const snapshots = await Promise.all(
      followUps.map((followUp) => waiter.wait(followUp.jobId, budget))
    );
    const finished: { followUp: OriFollowUp; snapshot: TurnJobSnapshot }[] = [];
    const inFlight: OriFollowUp[] = [];
    followUps.forEach((followUp, i) => {
      const snapshot = snapshots[i];
      if (snapshot?.terminal) finished.push({ followUp, snapshot });
      else inFlight.push(followUp);
    });

    let billed = { credits: 0, charged: true };
    let turnUsage: { inputTokens: number; outputTokens: number } | null = null;
    if (finished.length > 0) {
      /* 先标再说话:收尾调用炸了也不会在下一棒被二次收尾(二次扣费)。 */
      await markOriFollowUpsDone(
        userId,
        sessionId,
        finished.map((item) => item.followUp.proposalId)
      );
      const lines = await followUpLinesFor(finished);

      /* 单步、无工具:收尾就是把结果亮出来说两句,再给它工具只会多花一轮。 */
      const result = streamText({
        model: openrouter.chat(
          params.agentModel,
          agentBrainChatSettings(params.agentModel)
        ),
        system: [SYSTEM_PROMPT, modePromptFor(params.autoMode)].join('\n\n'),
        messages: [
          ...historyFromEvents(priorEvents),
          { role: 'user', content: followUpPrompt(lines) },
        ],
        tools: {},
        stopWhen: stepCountIs(1),
        abortSignal: turnAbort.signal,
      });
      await pump(result);
      flushBuffer();

      turnUsage = sawUsage ? { inputTokens, outputTokens } : null;
      billed = await chargeAgentTurn({
        userId,
        sessionId,
        scene: ORI_AGENT_SCENE,
        description: 'Agent Ori',
        usage: turnUsage,
        agentModel: params.agentModel,
      });
    }

    /* 还没终态的:没到顶就再挂一棒;到顶就放弃收尾(砖自己会出图,只是
       少了那句总结),标 done 免得下一条真人消息之后又被翻出来。 */
    const relay = inFlight.length > 0 && hop < ORI_AUTO_MAX_HOPS;
    if (inFlight.length > 0 && !relay) {
      await markOriFollowUpsDone(
        userId,
        sessionId,
        inFlight.map((followUp) => followUp.proposalId)
      );
    }

    pending.push({
      kind: 'awaiting_user_input',
      payload: {
        ...(turnUsage ? { usage: turnUsage } : {}),
        credits: billed.credits,
        charged: billed.charged,
        /* 没叫 LLM 的棒 = 纯轮询,不计费。 */
        ...(finished.length === 0 ? { relay: true } : {}),
        ...(aborted ? { aborted: true } : {}),
        steps,
        ...(relay
          ? {
              autoContinue: {
                hop: hop + 1,
                reason: 'generation in flight',
                resumeAfterMs: FOLLOW_UP_RESUME_MS,
              },
            }
          : {}),
      },
      messageId,
    });
    await commit();
  };

  /* ---------------------------------------------------------------- */
  /* 普通回合:工具环                                                    */
  /* ---------------------------------------------------------------- */
  const mainTurn = async (): Promise<void> => {
    /*
     * 目录取不到不算回合失败 —— 聊天本身不依赖它,降级成「这一轮发起不了
     * 生成」并如实告诉用户(见 NO_GENERATION_NOTE),比整轮报错强得多。
     */
    /**
     * 回执气泡(批⑦)附给模型的上下文:那一单的 jobId 与人话标题。行或砖查
     * 不到不算失败 —— 上下文里少一个 jobId,模型照样只回一句。
     */
    const interactionContextFor = async (): Promise<string> => {
      const interaction = params.interaction;
      if (!interaction) return '';
      try {
        const [row, starting] = await Promise.all([
          getOriProposal(userId, sessionId, interaction.proposalId),
          originalStartingBlock(userId, sessionId, interaction.proposalId),
        ]);
        const mediaType = (
          row?.mediaType && row.mediaType in FALLBACK_TITLE
            ? row.mediaType
            : 'image'
        ) as OriGenerationMediaType;
        return interactionNote({
          action: interaction.action,
          jobId: row?.jobId ?? null,
          title: starting?.title ?? FALLBACK_TITLE[mediaType],
        });
      } catch (err) {
        console.error('[ori-agent-turn] interaction lookup failed', err);
        return interactionNote({
          action: interaction.action,
          jobId: null,
          title: FALLBACK_TITLE.image,
        });
      }
    };

    /* 目录、欠单、回执上下文互不依赖,并行取:都是叫 LLM 之前的串行等待。 */
    const [toolCatalog, previouslyFinished, interactionContext] =
      await Promise.all([
        buildOriToolCatalogBlock().catch((err) => {
          console.error('[ori-agent-turn] tool catalogue unavailable', err);
          return '';
        }),
        settleStaleFollowUps(),
        interactionContextFor(),
      ]);
    /* 交接目录是静态表的投影,同步、不会失败。 */
    const handoffCatalog = buildOriHandoffBlock();
    const history = historyFromEvents(priorEvents);
    /*
     * 回执回合:不挂任何工具、单步。模型只需要回一句「正在做什么」;带着
     * propose_generation 它会把「Create image」当成新需求再提一张卡,而那一
     * 单已经在跑、钱已经扣了。
     */
    const interactionTurn = params.interaction !== undefined;

    /**
     * 交接卡与确认卡共用「一回合一张卡」的名额,占位同样必须是同步的
     * (见 propose_generation 里的并行调用注释)。返回 null = 占到了。
     */
    let handoffClaimed = false;
    const claimHandoff = (): { ok: false; error: string } | null => {
      if (askId) {
        return {
          ok: false,
          error:
            'You asked them a question this turn — wait for the answer before handing off.',
        };
      }
      if (proposalClaimed) {
        return {
          ok: false,
          error:
            'You already put a generation card in front of them this turn. One card per turn.',
        };
      }
      if (handoffClaimed) {
        return {
          ok: false,
          error: 'You already handed them off this turn. One card per turn.',
        };
      }
      handoffClaimed = true;
      return null;
    };
    const handoffIdFor = (toolCallId: string): string =>
      `hoff_${md5(`${sessionId}:${messageId}:${toolCallId}`)}`;

    /**
     * 转 Director(批⑦):只出一张 `director_handoff` 卡。建故事与跳转由客户端
     * 做(POST /api/director/stories 现成),这里不落 ori_generation、不花钱。
     */
    const startInDirector = tool({
      description: START_IN_DIRECTOR_DESCRIPTION,
      inputSchema: z.object({
        prompt: z
          .string()
          .min(1)
          .max(4000)
          .describe(
            'The brief Director starts from: what the production is, in their words plus what you have sharpened.'
          ),
        referenceUrls: z
          .array(z.string())
          .max(8)
          .optional()
          .describe(
            'Pictures the person attached in this chat that the production should follow — exact URLs only.'
          ),
      }),
      execute: async (args, { toolCallId }) => {
        await toolOrder.waitForStart(toolCallId);
        const refused = claimHandoff();
        if (refused) return refused;
        const referenceUrls = handoffReferenceUrls(args.referenceUrls);
        const foreign = foreignUrlAmong(referenceUrls);
        if (foreign) {
          handoffClaimed = false;
          return {
            ok: false as const,
            error: `${foreign} is not a file from this workspace. Only URLs the person attached in this chat can be carried over.`,
          };
        }
        const initialPrompt = args.prompt.trim().slice(0, 4000);
        if (!initialPrompt) {
          /* 空白 prompt 建出来的故事一句 brief 都没有,Director 那边无从起手。 */
          handoffClaimed = false;
          return {
            ok: false as const,
            error:
              'prompt is empty — write the brief you want Director to start from.',
          };
        }
        const block: OriDirectorHandoffBlock = {
          blockType: 'director_handoff',
          handoffId: handoffIdFor(toolCallId),
          initialPrompt,
          referenceUrls,
        };
        pending.push({ kind: 'ui_block', payload: block, messageId });
        terminateTurn = true;
        return {
          ok: true as const,
          handoffId: block.handoffId,
          note: 'The card is on screen. Pressing it creates the Director project — nothing happens until they do.',
        };
      },
    });

    /**
     * 转工具页(批⑦):只出一张 `tool_handoff` 卡,点开由客户端 stashHandoff
     * 预填 + 跳该工具页。slug 必须在交接目录里(TOOL_CATALOG 减白名单):
     * 聊天里做得了的面走 propose_generation,编出来的面名在这里查不到。
     */
    const openTool = tool({
      description: OPEN_TOOL_DESCRIPTION,
      inputSchema: z.object({
        tool: z
          .string()
          .max(60)
          .describe('A slug from HANDOFF TOOLS, e.g. "lip-sync".'),
        prompt: z
          .string()
          .max(4000)
          .optional()
          .describe('The prompt to prefill on that page, if there is one.'),
        referenceUrls: z
          .array(z.string())
          .max(8)
          .optional()
          .describe(
            'Pictures the person attached in this chat to carry over — exact URLs only.'
          ),
      }),
      execute: async (args, { toolCallId }) => {
        await toolOrder.waitForStart(toolCallId);
        const refused = claimHandoff();
        if (refused) return refused;
        const release = (error: string) => {
          handoffClaimed = false;
          return { ok: false as const, error };
        };
        const slug = args.tool.trim().toLowerCase();
        const info = oriHandoffToolInfo(slug);
        if (!info) {
          return release(
            oriToolInfo(slug)
              ? `${slug} can be started right here — use propose_generation instead of handing off.`
              : `${slug} is not a page I can open. Use a slug from HANDOFF TOOLS.`
          );
        }
        const referenceUrls = handoffReferenceUrls(args.referenceUrls);
        const foreign = foreignUrlAmong(referenceUrls);
        if (foreign) {
          return release(
            `${foreign} is not a file from this workspace. Only URLs the person attached in this chat can be carried over.`
          );
        }
        const prompt = args.prompt?.trim().slice(0, 4000);
        const block: OriToolHandoffBlock = {
          blockType: 'tool_handoff',
          handoffId: handoffIdFor(toolCallId),
          tool: info.tool,
          title: info.title,
          description: info.description,
          mediaType: info.mediaType,
          ...(prompt ? { prompt } : {}),
          referenceUrls,
        };
        pending.push({ kind: 'ui_block', payload: block, messageId });
        terminateTurn = true;
        return {
          ok: true as const,
          handoffId: block.handoffId,
          tool: info.tool,
          note: `The card is on screen. Pressing it opens ${info.title} with what you passed filled in.`,
        };
      },
    });

    const askUser = tool({
      description:
        'Put a small multiple-choice card in front of the person when one missing decision would change the whole result. Use at most once per turn. The turn ends after this card — they answer it in the chat.',
      inputSchema: z.object({
        question: z.string().max(300),
        options: z
          .array(
            z.object({
              label: z.string().max(200),
              description: z.string().max(300).optional(),
              recommended: z.boolean().optional(),
            })
          )
          .min(2)
          .max(6),
      }),
      execute: async ({ question, options }, { toolCallId }) => {
        await toolOrder.waitForStart(toolCallId);
        /* 一回合一张卡,提问卡也算:同一步里先出了确认卡/交接卡再提问,屏幕上
           就是两张互相等对方的卡。 */
        if (askId || proposalClaimed || handoffClaimed) {
          return {
            ok: false as const,
            error:
              'You already put a card in front of them this turn. Wait for them to act on it.',
          };
        }
        askId = `ask_${getUuid()}`;
        pending.push({
          kind: 'ui_block',
          payload: {
            blockType: 'ask',
            askId,
            question,
            options,
            allowCustom: true,
            allowSkip: true,
          },
          messageId,
        });
        terminateTurn = true;
        return { ok: true, askId };
      },
    });

    /**
     * 提议一次生成 → Ask 模式一张确认卡;Auto 模式直接下单(见头注)。
     *
     * **execute 永不抛。** 抛出去整个回合走 catch 路径,而回合计费只在成功
     * 路径上 —— 一次失败的提议会变成白送一轮 LLM(Director 的同款纪律)。
     * 所有失败都是结构化返回,让模型自己改参数或换模型。
     */
    const proposeGeneration = tool({
      description: autoApprove
        ? PROPOSE_DESCRIPTION_AUTO
        : PROPOSE_DESCRIPTION_ASK,
      inputSchema: z.object({
        tool: z
          .string()
          .max(60)
          .describe('A tool slug from GENERATION TOOLS, e.g. "create-image".'),
        model: z
          .string()
          .max(80)
          .describe('A model id listed under that tool.'),
        title: z
          .string()
          .max(120)
          .describe(
            'Four to eight words naming what this makes, e.g. "Neon alley establishing shot". Shown as the card heading.'
          ),
        input: z
          .union([z.record(z.string(), z.unknown()), z.string()])
          .describe(
            'The form values as a JSON object, using the field names listed for that tool, e.g. {"prompt":"…","aspectRatio":"16:9"}.'
          ),
      }),
      execute: async (args, { toolCallId }) => {
        await toolOrder.waitForStart(toolCallId);
        /*
         * 一回合一张卡,而且**占位必须是同步的**。
         *
         * 模型可以在同一步里并行发两个 propose_generation:两次 execute 都会
         * 先跑到第一个 await(查表)才让出去,只看 `proposalId` 的话两边都
         * 读到 null,于是落两行、出两张卡、用户点两次付两份钱 —— Auto 模式
         * 下更直接是下两单。所以在事件顺序门之后、业务 await 之前就把位子占掉,失败路径再
         * 让出来(`fail` 负责)。stopWhen 只在步与步之间生效,拦不住同一步
         * 内的并行。
         */
        if (proposalClaimed) {
          return {
            ok: false as const,
            error: autoApprove
              ? 'You already started a generation this turn. One per turn — wait for it to come back.'
              : 'You already put a card in front of them this turn. Wait for them to confirm it.',
          };
        }
        proposalClaimed = true;
        /** 失败即让位:模型下一步改了参数还能再提议。 */
        const fail = (error: string) => {
          proposalClaimed = false;
          return { ok: false as const, error };
        };

        if (askId) {
          return fail(
            'You asked them a question this turn — wait for the answer before proposing anything.'
          );
        }
        if (handoffClaimed) {
          return fail(
            'You already handed them off this turn. One card per turn — the handoff card ends it.'
          );
        }

        /* 注册期的 formId 正则只收小写,所以「Seedance-2.0」这种大小写走样
           的写法本来必然查不到表 —— 归一化一下,别为一次大写罚模型一整步。 */
        const toolSlug = args.tool.trim().toLowerCase();
        const modelId = args.model.trim().toLowerCase();

        const info = oriToolInfo(toolSlug);
        if (!info) {
          return fail(
            `${toolSlug} cannot be started from chat. Use one of the tools in GENERATION TOOLS, or call open_tool if it is listed under HANDOFF TOOLS.`
          );
        }

        const formId = creationFormId(toolSlug, modelId);
        const form = await resolveCreationForm(formId).catch(() => null);
        if (!form) {
          return fail(
            `"${modelId}" is not a live model for ${toolSlug}. Pick one of the ids listed under that tool.`
          );
        }

        const raw = coerceFormValues(args.input);
        if (!raw) {
          return fail('input must be a JSON object of form values.');
        }

        /* tool 由服务端按 formId 注入:模型填的值可能与它挑的面打架,而
           每张表单都用 tool 做 literal 闸,让它自己填等于多一条能失败的路。 */
        const merged: Record<string, unknown> = { ...raw, tool: toolSlug };

        const foreign = foreignUrlIn(merged);
        if (foreign) {
          return fail(
            `${foreign} is not a file from this workspace. Only URLs the person attached in this chat can be used — if they want to work from a picture, ask them to attach it.`
          );
        }

        /* 资金纪律:模型产的对象必须过表单自己的 schema 才能落地。表单是
           looseObject,未知键不会被拦下,所以这一道拦的是「必填漏了 / 类型
           错了 / 这个面不收这个键」——放行任何一条都是 422 而钱已经扣了。 */
        const parsed = form.inputSchema.safeParse(merged);
        if (!parsed.success) return fail(schemaIssueMessage(parsed.error));
        const values = parsed.data as Record<string, unknown>;

        let routeInput: Record<string, unknown>;
        try {
          routeInput = asRecord(form.resolve(values).input);
        } catch (err) {
          /* Auto 档候选池为空之类:这条路现在走不通,换一个模型。 */
          return fail(
            err instanceof Error ? err.message : 'that engine is unavailable'
          );
        }

        let credits: number;
        try {
          credits = form.estimateCredits(values);
        } catch {
          credits = NaN;
        }
        if (!Number.isFinite(credits) || credits < 0) {
          /* 报不出价就不出卡:一张没有价的确认卡是在让人闭着眼睛付钱。 */
          return fail(
            'could not price that combination — try another model for this tool'
          );
        }
        credits = Math.round(credits);

        /*
         * proposalId 派生自 (会话, 回合, tool_call_id) 而不是直取 tool_call_id。
         *
         * `ori_generation.proposal_id` 上是**全局**唯一索引,而 provider 给的
         * 调用 id 只保证一次请求内不重复("call_1" 这种到处都是);撞上别人
         * 的行会让一张合法的卡静默写不进去。把会话与本回合的 messageId 一起
         * 揉进去,连"这个 provider 干脆不给 id"的场次也是唯一的。
         */
        const id = `prop_${md5(`${sessionId}:${messageId}:${toolCallId}`)}`;
        const title = args.title.trim().slice(0, 120) || info.label;
        /* 卡面截到契约上限;**提交用的是库里那份完整值**,不是这一份
           (语音面的台词能到一万字)。 */
        const prompt =
          typeof values.prompt === 'string' ? values.prompt.slice(0, 4000) : '';
        const referenceUrls = cardReferenceUrls(routeInput);
        /*
         * 空提示词 + 没有源图 = 拿用户的积分换一段噪声。图像面的 prompt 是
         * `.default('')`(工作台允许纯参考图重绘),schema 拦不住这一格,
         * 但「什么都没说」永远不该变成一张要付钱的卡。
         */
        if (prompt.trim() === '' && referenceUrls.length === 0) {
          return fail(
            'write the prompt first — an empty prompt with no source picture would spend their credits on noise'
          );
        }
        const rawCount = Number(routeInput.imageCount);
        const outputCount =
          Number.isFinite(rawCount) && rawCount >= 1
            ? Math.min(8, Math.floor(rawCount))
            : 1;

        /*
         * 先落行再出卡。反过来的话,写库失败会留下一张点了就 404 的卡 ——
         * 而卡上有价钱、用户会去点。
         */
        const stored = await recordOriProposal({
          userId,
          sessionId,
          messageId,
          proposalId: id,
          formId,
          tool: toolSlug,
          model: modelId,
          mediaType: info.mediaType,
          input: values,
          quotedCredits: credits,
        }).catch((err) => {
          console.error('[ori-agent-turn] recordOriProposal failed', err);
          return false;
        });
        if (!stored) {
          return fail(
            'could not save that proposal — tell them the card could not be created and offer to try again.'
          );
        }

        const block: OriGenerationSummaryBlock = {
          blockType: 'generation_summary',
          proposalId: id,
          tool: toolSlug,
          model: modelId,
          mediaType: info.mediaType,
          title,
          prompt,
          parameters: cardParameters(routeInput),
          referenceUrls,
          credits,
          outputCount,
        };
        const applied = Object.fromEntries(
          block.parameters.map((param) => [param.label, param.value])
        );
        const adjusted = adjustedNotes(raw, routeInput);
        /* 静默收口是资金面的老坑:模型要求 10 秒、表单夹回 5 秒、按 5 秒
           收钱。如实告诉它,它才好在正文里跟用户说清楚。 */
        const adjustedNote = adjusted.length > 0 ? { adjusted } : {};

        if (!autoApprove) {
          pending.push({ kind: 'ui_block', payload: block, messageId });
          proposalId = id;
          terminateTurn = true;
          return {
            ok: true as const,
            proposalId: id,
            credits,
            outputCount,
            applied,
            ...adjustedNote,
            note: 'The card is on screen. Nothing is charged until they press the button on it.',
          };
        }

        /* ------------------------------------------------------------ */
        /* Auto 模式:回合内直接下单                                      */
        /* ------------------------------------------------------------ */

        /**
         * 被拦下 → **不下单**,退回普通确认卡并把原因写在卡下;用户点确认
         * 即走 Ask 那条路(确认端点会重算并把真正的 402 报回来)。
         */
        const pauseWith = (
          autoPaused: NonNullable<OriGenerationSummaryBlock['autoPaused']>
        ) => {
          pending.push({
            kind: 'ui_block',
            payload: { ...block, autoPaused },
            messageId,
          });
          proposalId = id;
          terminateTurn = true;
          return {
            ok: true as const,
            started: false as const,
            paused: autoPaused.reason,
            proposalId: id,
            credits,
            outputCount,
            applied,
            ...adjustedNote,
            note: 'A confirmation card is on screen; auto mode was paused for this one.',
          };
        };

        /*
         * 两道钱闸(config/agent/ori-auto.ts 的 autoGate):下单的与收费的
         * 是同一个回合,不留头寸,回合自己的 token 费会被夹成 0(白送回合
         * 实锤);单次上限则是「没人看一眼就花出去」的上限。余额读不到 =
         * 不知道够不够 = 不下单。
         */
        const summary = await getCreditSummary(userId).catch(() => null);
        if (!summary) {
          return pauseWith({
            reason: 'upstream',
            message: 'could not check your balance',
          });
        }
        const gate = autoGate({
          credits,
          availableCredits: summary.availableCredits,
          reserve: AGENT_TURN_MIN_CREDITS,
          limit: ORI_AUTO_MAX_CREDITS_PER_RUN,
        });
        if (!gate.ok) {
          return pauseWith(
            gate.reason === 'over_limit'
              ? { reason: 'over_limit', limit: ORI_AUTO_MAX_CREDITS_PER_RUN }
              : { reason: 'insufficient_credits' }
          );
        }

        /*
         * 硬超时已经响了就不下单:流那头以 abort 收尾、终点事件不带接力,
         * 这时再把单下出去,就是一单没人收尾、砖落在终点事件之后的孤儿。
         * 退回确认卡,让人自己点(钱一分没花)。
         */
        if (turnAbort.signal.aborted) {
          return pauseWith({
            reason: 'upstream',
            message: 'the turn ran out of time before it could start',
          });
        }

        /* 与人点确认同一条总线:重算报价、幂等键按内容派生、一张卡只翻一次。 */
        const outcome = await confirmOriProposal({
          userId,
          sessionId,
          proposalId: id,
          quotedCredits: credits,
        });
        if (!outcome.ok) {
          return pauseWith({
            reason:
              outcome.reason === 'insufficient_credits'
                ? 'insufficient_credits'
                : 'upstream',
            ...(outcome.message
              ? { message: outcome.message.slice(0, 300) }
              : {}),
          });
        }

        /*
         * auto:true,消息列据此把 jobId 挂到砖上而不是另起一张追单卡。
         * 标题用本回合的真标题 —— confirm 那边只回捞得到 Ask 模式的确认卡,
         * Auto 下没有那张卡,它的兜底是「New image」。
         */
        const starting: OriGenerationStartingBlock = {
          blockType: 'generation_starting',
          proposalId: id,
          mediaType: info.mediaType,
          title,
          expectedCount: outcome.outputCount,
        };
        pending.push({ kind: 'ui_block', payload: starting, messageId });
        pending.push({
          kind: 'ui_block',
          payload: { ...outcome.block, title, auto: true },
          messageId,
        });
        autoStarted = { proposalId: id, mediaType: info.mediaType };
        terminateTurn = true;
        /* 钱已经花出去了:两块 ui_block 立刻落库,不等流循环的下一次 commit。 */
        await commit();

        return {
          ok: true as const,
          started: true as const,
          proposalId: id,
          jobId: outcome.jobId,
          credits: outcome.credits,
          outputCount: outcome.outputCount,
          applied,
          ...adjustedNote,
          note: 'Started. The result will land in the chat when it is ready; you will get a chance to comment then.',
        };
      },
    });

    const result = streamText({
      model: openrouter.chat(
        params.agentModel,
        agentBrainChatSettings(params.agentModel)
      ),
      system: [
        SYSTEM_PROMPT,
        toolCatalog
          ? autoApprove
            ? GENERATION_RULES_AUTO
            : GENERATION_RULES
          : NO_GENERATION_NOTE,
        modePromptFor(params.autoMode),
        toolCatalog,
        handoffCatalog,
      ]
        .filter((section) => section !== '')
        .join('\n\n'),
      messages: [
        ...history,
        {
          role: 'user',
          /* 「之前出的图」与回执上下文只附在送给模型的这一份上,落库的
             user_message 仍是用户原话 —— 历史重放时那段已经由 assistant 的
             回复带出来了。 */
          content:
            userContentOf(params.text, params.references, params.attachments) +
            previouslyFinished +
            interactionContext,
        },
      ],
      /* 目录空 = 一条可提议的表单都没有,那就**不挂 propose_generation**:
         带着一个必然被打回的工具,模型只会一路提议、一路失败,还把回合烧完。
         交接工具不依赖目录,恒挂。回执回合一个工具都不挂(见 interactionTurn)。 */
      tools: interactionTurn
        ? {}
        : {
            ask_user: askUser,
            ...(toolCatalog ? { propose_generation: proposeGeneration } : {}),
            start_in_director: startInDirector,
            open_tool: openTool,
          },
      /* 步数触顶**或**工具置位就收工。用 stopWhen 而不是 break 出
         for-await:流正常结束,usage 与 finish 事件都拿得到,不留一条
         没人消费的挂起流(Director 同款取舍)。 */
      stopWhen: interactionTurn
        ? stepCountIs(1)
        : [stepCountIs(MAX_STEPS), () => terminateTurn],
      abortSignal: turnAbort.signal,
    });

    await pump(result);
    flushBuffer();

    const turnUsage = sawUsage ? { inputTokens, outputTokens } : null;
    /* 成功回合按累计 usage 扣积分;失败回合(catch 路径)不扣。 */
    const billed = await chargeAgentTurn({
      userId,
      sessionId,
      scene: ORI_AGENT_SCENE,
      description: 'Agent Ori',
      usage: turnUsage,
      agentModel: params.agentModel,
    });

    /*
     * 只有「下单回合」的终点才挂接力(hop 从 0 起,不可能到顶,但仍按同一条
     * 闸判):首棒间隔按媒体类型 —— 图片 15s 多半已出,视频贴着发只会空等一棒。
     *
     * 下单回合有两种:Auto 模式本回合自动下的单(autoStarted),以及批⑦的
     * 回执回合(interactionTurn)—— 人点确认那一单记了 follow_up='pending'
     * (confirmOriProposal),回执气泡那一回合就是它的「下单回合」;终点不挂
     * 的贴图收尾永远不来。回执回合本回合没下新单,查一次欠单,按最早那一
     * 单的媒体类型定首棒间隔;查不到当没有。
     *
     * **其它回合一律不挂**,哪怕会话里还有欠单(比如刷新页面打断了接力链):
     * 客户端接力期间 composer 全程锁死(use-agent-chat 的 sending),而以
     * ask_user 提问或新确认卡收尾的回合正等着人回答/点钮 —— 挂上接力等于把
     * 问题锁到那单终态才能答,视频要等几分钟。终点也从不同时带 awaiting 与
     * autoContinue:两者语义互斥(等人 vs 等机器)。这些回合的欠单交给下一条
     * 真人消息的 settleStaleFollowUps 顺手收尾。
     */
    const orderingTurn =
      (autoStarted !== null || interactionTurn) &&
      askId === null &&
      proposalId === null;
    let relayMediaType: OriGenerationMediaType | null =
      autoStarted?.mediaType ?? null;
    if (orderingTurn && relayMediaType === null) {
      const owed = await listOriFollowUps(userId, sessionId).catch(
        () => [] as OriFollowUp[]
      );
      const earliest = owed[0]?.mediaType;
      if (owed.length > 0) {
        relayMediaType =
          earliest && earliest in ORI_AUTO_RESUME_MS
            ? (earliest as OriGenerationMediaType)
            : 'image';
      }
    }
    const started =
      orderingTurn && relayMediaType !== null
        ? { mediaType: relayMediaType }
        : null;
    const relay = started !== null && hop < ORI_AUTO_MAX_HOPS;

    pending.push({
      kind: 'awaiting_user_input',
      payload: {
        ...(turnUsage ? { usage: turnUsage } : {}),
        credits: billed.credits,
        charged: billed.charged,
        /* 这一回合停在哪种闸门上。客户端刷新后靠它恢复「等你回答 / 等你
           确认」的状态,不必回头翻 ui_block。 */
        ...(askId
          ? { awaiting: 'ask', askId }
          : proposalId
            ? { awaiting: 'generation', proposalId }
            : {}),
        ...(relay && started
          ? {
              autoContinue: {
                hop: hop + 1,
                reason: 'generation in flight',
                resumeAfterMs: ORI_AUTO_RESUME_MS[started.mediaType],
              },
            }
          : {}),
        ...(aborted ? { aborted: true } : {}),
        steps,
      },
      messageId,
    });
    await commit();
  };

  try {
    if (isContinuation) await followUpHop();
    else await mainTurn();
  } catch (err) {
    console.error('[ori-agent-turn] failed', err);
    /* 失败也要收尾:status(error)+ awaiting_user_input,客户端不悬空。 */
    flushBuffer();
    pending.push({
      kind: 'status',
      payload: { error: true, title: 'Ori hit a snag — try again.' },
      messageId,
    });
    pending.push({ kind: 'awaiting_user_input', payload: {}, messageId });
    await commit().catch(() => undefined);
  } finally {
    /* 定时器不清,isolate 就得一直陪着它 —— 回合结束时把自己挂在事件环上
       的东西全摘干净(Director 的内存实锤纪律)。 */
    clearTimeout(turnAbortTimer);
    turnAbort.abort();
  }

  /* 起名放在最后:标题写库不影响事件流,但要在回合返回前落定,
     否则客户端刷新时还看到 "New chat"。 */
  if (titlePromise) {
    const title = await titlePromise;
    if (title) {
      await setOriSessionAgentTitle(userId, sessionId, title).catch(
        () => undefined
      );
    }
  }

  return { lastSeq };
}
