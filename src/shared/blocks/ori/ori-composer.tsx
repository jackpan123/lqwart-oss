'use client';

/**
 * Agent Ori 的 composer 适配器(批③b)。
 *
 * 输入区本体在 agent-chat/composer.tsx(与 Director 共用),这里只把 Ori 的
 * 域数据喂进去:草稿键按会话隔离 + 三态文案。两处**故意留空**:
 *
 *   empty-state 段:建议列表落在吉祥物与 "More ideas" 之间,composer 里
 *   一颗都没有)。共用件传空数组即整行不渲染。
 * - 不传 `renderMentionPicker`:Ori 没有 scene/shot 这类站内对象可引用 ——
 *   共用件按 `Boolean(renderMentionPicker)` 把 [@] 钮与输入 `@` 的触发一并
 *   关掉,传一个空实现反而留下一颗点开是空面板的钮。
 */
import { AgentComposer } from '@/shared/blocks/agent-chat/composer';
import type {
  AgentChatApi,
  AgentComposerCopy,
} from '@/shared/blocks/agent-chat/types';

import { ORI_MODE_COPY } from './ori-mode-copy';

/**
 * 草稿键。`new` 是「还没建会话」那一格自己的槽:第一条消息发出去后键会跟着
 * 换成真 id,而这一格由共用件在发送成功时清掉。
 */
export const oriDraftKey = (sessionId: string | null) =>
  `lqwart:ori:draft:${sessionId ?? 'new'}`;

const COPY: AgentComposerCopy = {
  loadFailed: 'This chat failed to load — refresh to retry.',
  ready: 'What do you want to create?',
  pending: 'Agent Ori is still being set up — check back soon.',
  ariaLabel: 'Message Agent Ori',
  /* 运行模式那套在 ./ori-mode-copy.tsx(首页 hero 共用同一份)。 */
  modes: ORI_MODE_COPY,
};

export function OriComposer({
  agent,
  sessionId,
  allowWithoutSession,
  draftPrefs,
  seed,
}: {
  agent: AgentChatApi;
  /** 当前会话;null = 还没建(草稿走 `new` 那一格)。 */
  sessionId: string | null;
  /** 空态要能打第一个字 —— 见共用件那个 prop 的头注。 */
  allowWithoutSession?: boolean;
  /** 会话建出来之前,模式/模型菜单读写的本地偏好。 */
  draftPrefs?: { agentModel: string; autoModeEnabled: boolean };
  /** 空态建议卡的受控填词(nonce 变了就灌)。 */
  seed?: { text: string; nonce: number };
}) {
  return (
    <AgentComposer
      agent={agent}
      draftKey={oriDraftKey(sessionId)}
      copy={COPY}
      suggestionChips={[]}
      showModelPicker={false}
      sendTone="light"
      surface="ori"
      allowWithoutSession={allowWithoutSession}
      draftPrefs={draftPrefs}
      seed={seed}
    />
  );
}
