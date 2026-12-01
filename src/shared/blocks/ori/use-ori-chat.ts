'use client';

/**
 * Agent Ori 的数据环适配器(批③b)。
 *
 * 数据环本体在 agent-chat/use-agent-chat.ts(与 Director 共用);这里只把
 * Ori 的三条端点和五句错误文案接上去 —— 传输、轮询直播、终点侦测、接力
 * 刹车那一套没有域概念,一行都不该在这儿重写。
 *
 * ## sessionId 可以是 null
 *
 * 条消息地址才变成 /suite/chat/{id}。所以空态下 `sessionId` 就是 null,
 * 这时**不去打快照**(没有东西可重放,打了只会拿一串 404 把 loadFailed
 * 点亮、输入框挂上「装载失败」的假警报)。会话是在发第一条消息时由
 * POST /api/ori/sessions/new/messages 顺手建出来的,新 id 从 NDJSON 的
 * `accepted` 帧回来。
 */
import { useMemo } from 'react';

import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';
import {
  useAgentChat,
  type AgentChatEndpoints,
  type AgentChatErrorCopy,
} from '@/shared/blocks/agent-chat/use-agent-chat';
import type { AgentSessionBase } from '@/shared/contracts/agent-chat';
import type { OriSession } from '@/shared/contracts/ori';

/** 还没有会话时,发消息路由的懒创建入口(路由端认这个字面量)。 */
const LAZY_SESSION_ID = 'new';

const ERROR_COPY: AgentChatErrorCopy = {
  turnFailed:
    'Ori ran into a problem — see the conversation for what it got to.',
  conflict: 'Ori is still working — give it a moment.',
  insufficientCredits:
    'Not enough credits left to run this. Top up to keep going.',
  unreachable: 'Could not reach Ori — try sending that again.',
  connectionLost:
    'Lost the live connection. Ori may still be working — reload the chat, or send “continue” to pick it back up.',
};

/**
 * @param sessionId 当前会话;null = 空态(还没发第一条消息)。
 * @param enabled   页面是否该装载这条会话(未登录 / 未挂载时传 false)。
 */
export function useOriChat(
  sessionId: string | null,
  enabled: boolean
): AgentChatApi {
  const endpoints = useMemo<AgentChatEndpoints>(() => {
    /* 空态下 snapshot 不会被调到(enabled 恒 false),但 endpoints 是一组
       函数、不能给 null —— 退到懒创建那个字面量即可,真被调到也只会拿一个
       干净的 validation,不会误伤别人的会话。 */
    const routeId = sessionId ?? LAZY_SESSION_ID;
    return {
      snapshot: (after) =>
        `/api/ori/sessions/${routeId}${after > 0 ? `?after=${after}` : ''}`,
      messages: (sid) => `/api/ori/sessions/${sid}/messages`,
      session: (sid) => `/api/ori/sessions/${sid}`,
      /* 批⑨:实时推送中枢按 `ori:{sessionId}` 命名;没有中枢的部署面自动
         回落到轮询,这里不用感知。 */
      wsKind: 'ori',
    };
  }, [sessionId]);

  return useAgentChat({
    /* 换会话 = 换 resetKey:清空事件并重取快照。懒创建后 null → 真 id 也
       走这条路 —— 第一轮的事件由服务端重放一遍,与本地已合并的那份按 seq
       去重,不会重行。 */
    resetKey: sessionId ?? LAZY_SESSION_ID,
    endpoints,
    errorCopy: ERROR_COPY,
    /* 没有会话就没有快照可拉 —— 由 hook 自己收口,不指望每个调用点都记得。 */
    enabled: enabled && sessionId !== null,
  });
}

/**
 * 把域无关的会话收窄回 `OriSession`。
 *
 * 共用数据环的 state 类型是基类 `AgentSessionBase`(Director 与 Ori 共用
 * 一份 hook),而 Ori 的 header 要读 `title` / `titleSource` —— 快照返回体
 * 里这两个字段本来就在,缺的只是类型。收窄集中在这一处,免得每个消费方
 * 各写各的 `as`。
 */
export function oriSessionOf(
  session: AgentSessionBase | null
): OriSession | null {
  return session as OriSession | null;
}

export type OriChatApi = AgentChatApi;
