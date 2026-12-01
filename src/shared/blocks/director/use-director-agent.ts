'use client';

/**
 * Director 域的 agent 数据环适配器(2026-08-31 抽公共层)。
 *
 * 数据环本体在 agent-chat/use-agent-chat.ts(与 Agent Ori 共用);这里只
 * 把 Director 的三条端点、五句错误文案和「回合收尾 reload 分镜板」接上去。
 */
import { useCallback, useMemo, useState } from 'react';
import { useLocale } from 'next-intl';

import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';
import {
  useAgentChat,
  type AgentChatEndpoints,
  type AgentChatErrorCopy,
} from '@/shared/blocks/agent-chat/use-agent-chat';

import type { DirectorBoardApi } from './use-director-board';
import { useDirectorConversations } from './use-director-conversations';

const ERROR_COPY: AgentChatErrorCopy = {
  turnFailed: 'The director hit an error — check the conversation.',
  conflict: 'The director is still working — give it a moment.',
  insufficientCredits: 'Not enough credits — top up to chat with the director.',
  unreachable: 'The director is unreachable — try again.',
  connectionLost:
    'Lost the live connection. The director may still be working — reload, or send “continue” to pick it back up.',
};

export function useDirectorAgent(
  storyId: string,
  board: DirectorBoardApi,
  enabled: boolean,
  scope: 'project' | 'editor' = 'project'
) {
  const conversations = useDirectorConversations(storyId, enabled, scope);
  const selectedId = conversations.selectedId;
  const endpoints = useMemo<AgentChatEndpoints>(
    () => ({
      snapshot: (after) =>
        `/api/director/stories/${storyId}/agent?sessionId=${encodeURIComponent(selectedId ?? '')}&after=${after}`,
      messages: (sessionId) =>
        `/api/director/agent/sessions/${sessionId}/messages`,
      session: (sessionId) => `/api/director/agent/sessions/${sessionId}`,
      /* 批⑨:实时推送中枢按 `director:{sessionId}` 命名(sessionId 是 agent
         会话 id,快照装上后才知道,不是 storyId)。 */
      wsKind: 'director',
    }),
    [storyId, selectedId]
  );

  /* 吃颗后悔药:服务端软隐藏卡后的事件,前端换装载代号整段重拉快照。 */
  const [rewindNonce, setRewindNonce] = useState(0);
  /* 界面语言随每一棒上报:agent 写到画布上给用户看的描述按它写。 */
  const locale = useLocale();
  const chat = useAgentChat({
    resetKey: `${storyId}:${selectedId}:${rewindNonce}`,
    endpoints,
    errorCopy: ERROR_COPY,
    enabled: conversations.ready,
    // board.reload 是稳定 useCallback。
    onTurnSettled: board.reload,
    turnContext: { locale },
  });
  const rewind = useCallback(
    async (askId: string): Promise<boolean> => {
      const res = await fetch(`/api/director/stories/${storyId}/agent/rewind`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ askId, sessionId: selectedId }),
      }).catch(() => null);
      if (!res?.ok) return false;
      setRewindNonce((n) => n + 1);
      board.reload();
      return true;
    },
    [storyId, selectedId, board.reload]
  );
  return { ...chat, rewind, conversations };
}

export type DirectorAgentApi = AgentChatApi & {
  rewind?: (askId: string) => Promise<boolean>;
};
