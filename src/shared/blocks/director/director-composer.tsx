'use client';

/**
 * Director 域的 composer 适配器(2026-08-31 抽公共层)。
 *
 * 输入区本体在 agent-chat/composer.tsx(与 Agent Ori 共用);这里只负责把
 * 那六条建议 chips、以及以 board/clips 为数据源的 @ 引用选择器。
 */
import { useMemo, useState } from 'react';

import {
  AgentComposer,
  type AgentMentionPickerRenderArgs,
  type AgentSuggestionChip,
} from '@/shared/blocks/agent-chat/composer';
import type {
  AgentChatApi,
  AgentComposerCopy,
} from '@/shared/blocks/agent-chat/types';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { useDirectorInputPreferences } from '@/shared/blocks/studio/use-director-input-preferences';
import type { AgentChatAttachment } from '@/shared/contracts/agent-chat';
import type { DirectorBoard, DirectorClip } from '@/shared/contracts/director';
import type { DirectorSkillId } from '@/shared/contracts/director-composer-presets';

import { DIRECTOR_COMPOSER_COPY } from './director-composer-copy';
import { DirectorComposerToolbar } from './director-composer-toolbar';
import { DirectorMentionPicker } from './director-mention-picker';
import { useDirectorStudioT } from './director-studio-i18n';

/**
 * **钮面文字与填进输入框的话是两回事**:点 `Change BGM` 填的是
 * `I want to change the music: `(带尾空格,光标就停在冒号后面等用户接着
 */
const SUGGESTION_CHIPS: readonly AgentSuggestionChip[] = [
  { label: 'Change a shot', prompt: 'Please change this shot: ' },
  { label: 'Swap the music', prompt: 'Replace the background music with: ' },
  { label: 'Upscale', prompt: 'Upscale the final video to 1080p, 2K or 4K' },
  { label: 'Add subtitles', prompt: 'Add subtitles to the video' },
  { label: 'Change length', prompt: 'Make the video this long: ' },
  { label: 'Translate', prompt: 'Dub the video into: ' },
];

/**
 * 编辑器控制台里的运行模式文案(落地页用的是 `DIRECTOR_HERO_MODE_COPY`)。
 * 给了 `autoConfirmDescription` 才有切到 Auto 前的二次确认视图:Auto 会无人值守地
 * 一路扣积分,所以这里必须给。
 */
const DIRECTOR_CONSOLE_MODE_COPY: NonNullable<AgentComposerCopy['modes']> = {
  askShortTitle: 'Review',
  askTitle: 'Check with me first',
  askSubtitle: 'The Director stops before each stage',
  autoShortTitle: 'Auto',
  autoTitle: 'Auto: run to the end',
  autoSubtitle: 'Keeps going until the video is done',
  autoConfirmDescription:
    'Credits are charged as each stage runs until the video is finished. You can pause from the chat at any time.',
  /* 自己的品牌标;不给就退化成一枚通用魔杖。 */
  autoConfirmIcon: <BrandMark size={24} className="text-white" />,
  triggerVariant: 'pill',
};

const DIRECTOR_CONSOLE_COPY: AgentComposerCopy = {
  ...DIRECTOR_COMPOSER_COPY,
  modes: DIRECTOR_CONSOLE_MODE_COPY,
};

/** 稳定的空数组 —— 每次渲染新建 `[]` 会让 composer 里那条 effect 空转。 */
const NO_CHIPS: readonly AgentSuggestionChip[] = [];

const draftKey = (storyId: string) => `lqwart:director:draft:${storyId}`;

/** 事件是不是一张成片卡(聊天日志里「已经出片了」的证据)。 */
function isFinalVideoBlock(payload: unknown): boolean {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { blockType?: unknown }).blockType === 'final_video'
  );
}

export function DirectorComposer({
  agent,
  board,
  clips,
  storyId,
  seed,
  styleId = null,
  onStyleChange,
  conversationKey,
}: {
  agent: AgentChatApi;
  conversationKey?: string;
  board: DirectorBoard | null;
  clips: DirectorClip[];
  storyId: string;
  /**
   * 受控填词(AgentComposer 的 seed 透传):首轮 kickoff 三次都发不出去时,
   * 壳把 brief 灌回输入框,用户点一下发送即可,不必重打一遍(2026-09-06
   * 生产实锤:`Failed to get session` 瞬时失败让首轮 brief 整条丢失)。
   */
  seed?: {
    text: string;
    nonce: number;
    attachments?: AgentChatAttachment[];
    references?: import('@/shared/contracts/agent-chat').AgentChatReference[];
  };
  /** 本片风格(`story.styleId`);工具行「风格」钮显示与改写它。 */
  styleId?: string | null;
  /** 不给就不渲染工具行(示例回放等只读壳)。 */
  onStyleChange?: (styleId: string | null) => void;
}) {
  const t = useDirectorStudioT();
  const [skill, setSkill] = useState<{
    storyId: string;
    id: DirectorSkillId;
  } | null>(null);
  const skillId = skill?.storyId === storyId ? skill.id : null;

  /*
   * && !isAgentBusy && !creditBlocked`)。此前我们**无条件**渲染这一行:
   * 刚建的空故事上就摆着「Upscale video」,六条 chip 全是对着一条已有片子
   * 说的话(换 BGM / 加字幕 / 改时长 / 超分)。
   *
   * 判据取两条真数据的并集:聊天日志里落过成片卡,或者时间线视频轨上已经
   * 有片段 —— 后者是我们**现在真实存在**的信号(成片卡的服务端写入方还没
   * 落地,见 ui-blocks/final-video-block.tsx 头注)。
   *
   * 与 Download 钮都在,`Edit video` 却是 **0 次** —— 因为那条成片之后还有
   * 新的用户消息,`fresh` 是「日志里最新的东西」而不只是「存在过」。我们
   * 行在服务端写入方落地前彻底消失,反而更像功能没了。
   */
  /*
   * (`hasFreshFinalVideoInLog`)且 agent 空闲。此前的并集(视频轨上有片段就
   * 给)在 #445 给空项目种了一条 5s 占位 clip 之后,让刚建的空故事也顶着
   * 已在 #445 落地,原先放宽的理由不复存在。
   */
  const showChips = useMemo(() => {
    if (agent.sending) return false;
    for (let i = agent.events.length - 1; i >= 0; i -= 1) {
      const event = agent.events[i];
      if (isFinalVideoBlock(event.payload)) return true;
      if (event.kind === 'user_message') return false;
    }
    return false;
  }, [agent.events, agent.sending]);

  const inputPreferences = useDirectorInputPreferences();
  return (
    <AgentComposer
      inputPreferences={inputPreferences}
      agent={agent}
      draftKey={draftKey(conversationKey ?? storyId)}
      seed={seed}
      copy={DIRECTOR_CONSOLE_COPY}
      suggestionChips={showChips ? SUGGESTION_CHIPS : NO_CHIPS}

      sendTone="accent"
      compactToolbar
      showModelPicker={false}
      skillId={skillId}
      placeholder={
        skillId && !skillId.startsWith('dps_')
          ? t(`composer.skills.${skillId}.placeholder`)
          : t('chat.placeholder')
      }
      renderToolbar={
        onStyleChange
          ? (api) => (
              <DirectorComposerToolbar
                api={api}
                storyId={storyId}
                skillId={skillId}
                onSkillChange={(id) => setSkill(id ? { storyId, id } : null)}
                styleId={styleId}
                onStyleChange={onStyleChange}
              />
            )
          : undefined
      }
      renderMentionPicker={({
        triggerRef,
        query,
        pickerRef,
        onPick,
        onClose,
        initialTab,
      }: AgentMentionPickerRenderArgs) => (
        <DirectorMentionPicker
          board={board}
          clips={clips}
          triggerRef={triggerRef}
          query={query}
          handleRef={pickerRef}
          onPick={onPick}
          onClose={onClose}
          initialTab={initialTab}
        />
      )}
    />
  );
}
