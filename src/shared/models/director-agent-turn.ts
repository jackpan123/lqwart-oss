/**
 * Director agent 回合的共享入口件(2026-10-22 legacy 单 Agent 引擎退役后)。
 *
 * 回合引擎只剩 LangGraph 规划层(`@/platform/planning/runner`,ADR 0010),
 * 只在执行器跑。这里留下 Worker 路由与执行器两侧都要用、又不能拖进图依赖
 * 的三件:OpenRouter 配置读取、路由侧预落 user_message、回合结果类型。
 *
 * ## 自动接力
 *
 * 活没干完时终点事件挂 `autoContinue`,客户端**自动**发一条隐藏的
 * `[continue]` 消息接力下一回合。接力上限由服务端从自己的事件日志推
 * (hop 记在隐藏 user_message 的 payload 里),客户端回传的数字不作数 ——
 * 前端可被篡改,死循环是真金白银。
 */
import 'server-only';

import type { AgentUiBlockSubmission } from '@/shared/contracts/agent-chat';
import {
  DIRECTOR_AGENT_CONTINUE_TEXT,
  type DirectorChatAttachment,
  type DirectorChatReference,
} from '@/shared/contracts/director';
import { getAllConfigs } from '@/shared/models/config';

import {
  appendDirectorAgentEvents,
  listDirectorAgentEvents,
} from './director-agent';

/** OpenRouter 配置(env 或后台 config 表,getAllConfigs 已合并两路)。 */
export async function getDirectorAgentConfig(): Promise<{
  apiKey: string;
  baseUrl?: string;
} | null> {
  const configs = await getAllConfigs();
  const apiKey = configs.openrouter_api_key;
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: configs.openrouter_base_url || undefined,
  };
}

export interface DirectorAgentTurnResult {
  lastSeq: number;
}

/** 推 hop 时回看的事件窗口(与规划层历史窗口同口径)。 */
const HISTORY_EVENTS_MAX = 160;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * 本次用户消息下已经接力过几次:取最近一条 user_message —— 真人发言 hop
 * 归零,接力发言(hidden)hop 递增。
 */
function priorHopFromEvents(
  events: { kind: string; payload: unknown }[]
): number {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.kind !== 'user_message') continue;
    const payload = asRecord(event.payload);
    if (payload.hidden !== true) return 0;
    const hop = payload.hop;
    return typeof hop === 'number' && Number.isFinite(hop) && hop > 0
      ? Math.floor(hop)
      : 1;
  }
  return 0;
}

/**
 * 路由侧预落这条 user_message(接力判据、hidden/hop、答卡标记、结构化答案、
 * 引用与附件):气泡立刻出现、WS 立刻推,不必等 Cloud Tasks 投递 + 执行器
 * 冷启的那几秒。回合拿到 `preAppended.lastSeq` 后不再重复落。
 */
export async function appendDirectorTurnUserMessage(params: {
  userId: string;
  sessionId: string;
  sessionLastSeq: number;
  text: string;
  references?: DirectorChatReference[];
  attachments?: DirectorChatAttachment[];
  answersAskId?: string;
  uiBlock?: AgentUiBlockSubmission;
  autoContinue?: boolean;
}): Promise<{ lastSeq: number } | null> {
  const priorEvents = await listDirectorAgentEvents(
    params.userId,
    params.sessionId,
    Math.max(0, params.sessionLastSeq - HISTORY_EVENTS_MAX)
  );
  const isContinuation =
    params.autoContinue === true &&
    params.text.trim() === DIRECTOR_AGENT_CONTINUE_TEXT;
  const hop = isContinuation ? priorHopFromEvents(priorEvents) + 1 : 0;
  return appendDirectorAgentEvents(params.userId, params.sessionId, [
    {
      kind: 'user_message',
      payload: {
        text: params.uiBlock ? params.uiBlock.displayText : params.text,
        ...(isContinuation ? { hidden: true, hop } : {}),
        ...(params.answersAskId ? { answersAskId: params.answersAskId } : {}),
        ...(params.uiBlock
          ? { resumePayload: params.uiBlock.resumePayload }
          : {}),
        ...(params.references?.length ? { references: params.references } : {}),
        ...(params.attachments?.length
          ? { attachments: params.attachments }
          : {}),
      },
    },
  ]);
}
