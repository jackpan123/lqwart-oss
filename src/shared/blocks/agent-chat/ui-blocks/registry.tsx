/**
 * `ui_block` 事件的**块类型 → 组件**注册表(2026-09-06 编辑器批 G)。
 *
 * (ask / cast_review / final_video / …),分发处是一张表而不是一串
 * `if (A.safeParse) … else if (B.safeParse)`。此前我们把两种卡的解析硬编
 * 在 director-chat.tsx 的 `itemsFromEvents` 里,加第三种就得再改一次分发
 * —— 新块的作者必须去动别人的文件,是提交竞态的温床。
 *
 * 这里把「解析 + 渲染」绑成一条注册项:
 * - 域自己维护一张 `AgentUiBlockEntry[]`(Director 的在 director-chat.tsx),
 *   加卡 = 往数组里多一项,分发处一个字不用改;
 * - `payload` 是 `unknown`(契约层的 AgentEvent.payload 就是 unknown),
 *   解析失败返回 null —— 一条脏事件不该让整条会话渲染不出来。
 *
 * ⚠️ 契约层(contracts/agent-chat.ts)的 `AGENT_EVENT_KINDS` 不需要为新块
 * 加值:块走的是既有的 `ui_block` kind,blockType 是 payload 里的字段。
 */
import type { ReactNode } from 'react';

import type { AgentUiBlockSubmission } from '@/shared/contracts/agent-chat';

/** 渲染一块 ui_block 时,块能从聊天面拿到的东西。 */
export interface AgentUiBlockContext {
  /** 这张卡是否已被后续用户消息认领(提问类块据此置灰)。 */
  answered: boolean;
  /** 回合还在跑:卡只读,但**不**置灰成已答的样子。 */
  busy: boolean;
  /**
   * 回答一张提问卡:普通用户消息 + answersAskId。
   *
   * resumePayload}`):模型读第一份、气泡显示第二份、结构化答案是第三份。
   * 多题提问卡必须发三元组 —— 六个答案压成一段自然语言再让服务端解析回来,
   * 解析必错,而这一步后面每一格都要花钱。传字符串的老卡片一行不用改
   * (`normalizeUiBlockSubmission` 自动包一层)。
   */
  onAnswer: (askId: string, value: string | AgentUiBlockSubmission) => void;
  /** 以用户身份发一句话(成片卡的 Send to Editor 等)。 */
  onSend: (text: string) => void;
  /**
   * 积分门的两颗钮(`agent-contract-08`)——**不是发消息**,走
   * `POST …/resume`:`credit_gate_resume` 复查余额后原地续跑,
   * `transient_gate_dismiss` 只销账(不跑回合、不花钱)。
   *
   * 可选:域没把 `useAgentChat().resumeGate` 接上来时,闸卡自己回落到
   * 「发一条带 `Action: credit_gate_resume` 的普通消息」——**能续上,但是
   * 那条路不复查余额**(服务端仍然会按便签续跑,只是入口闸松一档)。
   * 所以域一旦有这条路由,就该把它接上。
   */
  onResumeGate?: (
    action: 'credit_gate_resume' | 'transient_gate_dismiss',
    gateId: string
  ) => void;
  /**
   * 吃颗后悔药:回到这张(已答)卡重新选择 —— 之后的对话由服务端软隐藏。
   * 域没接上就不显示入口。返回假 = 没回退成(有回合在跑等)。
   */
  onRewind?: (askId: string) => Promise<boolean>;
}

/** 一次成功的解析 —— 渲染时不再解析第二遍。 */
export interface AgentUiBlockMatch {
  blockType: string;
  /** 提问类块的 askId(判「已答」用);没有就是 null。 */
  askId: string | null;
  render: (ctx: AgentUiBlockContext) => ReactNode;
}

export interface AgentUiBlockEntry {
  blockType: string;
  match: (payload: unknown) => AgentUiBlockMatch | null;
}

function askIdOf(block: unknown): string | null {
  if (!block || typeof block !== 'object') return null;
  const value = (block as { askId?: unknown }).askId;
  return typeof value === 'string' && value ? value : null;
}

/**
 * 定义一种块:解析函数 + 组件。对外只暴露 `unknown → ReactNode | null`,
 * 所以注册表能把各种块的类型放进同一个数组而不用 `any`。
 *
 * 第二个参数收的是**函数**而不是 zod schema:zod v4 里 `ZodObject` 声明成
 * `ZodType<any, any, Internals>`,写 `schema: ZodType<T>` 会把 T 静默推成
 * `any`,块组件的 props 就全裸了。传 `(payload) => schema.safeParse(payload)
 * .success ? …data : null`,T 由返回类型精确推出来。
 */
export function defineAgentUiBlock<T>(
  blockType: string,
  parse: (payload: unknown) => T | null,
  render: (block: T, ctx: AgentUiBlockContext) => ReactNode
): AgentUiBlockEntry {
  return {
    blockType,
    match: (payload) => {
      const block = parse(payload);
      if (block === null) return null;
      return {
        blockType,
        askId: askIdOf(block),
        render: (ctx) => render(block, ctx),
      };
    },
  };
}

/**
 * 把一条 `ui_block` payload 落到某一块上。
 *
 * 逐个试解析 —— 早期事件日志里有些块没写 blockType,历史会话不该因此变空白。
 */
export function matchAgentUiBlock(
  registry: readonly AgentUiBlockEntry[],
  payload: unknown
): AgentUiBlockMatch | null {
  const declared =
    payload && typeof payload === 'object'
      ? (payload as { blockType?: unknown }).blockType
      : undefined;
  if (typeof declared === 'string') {
    const entry = registry.find((item) => item.blockType === declared);
    const matched = entry?.match(payload);
    if (matched) return matched;
  }
  for (const entry of registry) {
    const matched = entry.match(payload);
    if (matched) return matched;
  }
  return null;
}
