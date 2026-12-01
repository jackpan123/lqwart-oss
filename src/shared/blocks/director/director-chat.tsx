'use client';

/**
 * 编辑器左栏聊天(P4b → 批③ → GAP-1 P3):事件流渲染。
 *
 * 渲染词表:user_message = 右气泡(带 @ 引用 pill 与附件);token(按
 * messageId 归并)= markdown 正文 + 尾部 👍👎✦ 行;连续的 tool_start /
 * 生成媒体组卡;ui_block = 走**块注册表**分流(提问卡 / 评审卡 / 成片卡 /
 * 扣费确认门卡,见 agent-chat/ui-blocks/ 与 DIRECTOR_UI_BLOCKS);
 * awaiting_user_input 不渲染(只是回合终点
 * 标记,它的 payload 供 Credits Used 浮层取数)。
 * 卡片本身在 agent-chat/message-cards.tsx,与 example 回放共用一份。
 *
 * 多 Agent 规划层(ADR 0010 §7,M6)新增的三种渲染,全部骑在既有事件
 * kind 上(零新 kind):subagent_start/subagent_end 事件对聚成「头像+名称
 * 执行详情卡」(带耗时);status 的 {system:'agent_joined'} payload 渲染成
 * 「@邀请者 邀请 @角色 加入了群聊」系统消息;agent_progress{stage} 驱动
 * 面板顶部的流水线进度条(会话里没有 agent_progress 时整条不渲染)。
 * 三者都是纯事件推导,快照轮询恢复后重放同一批事件即可完整重现。
 *
 * 回合**进行中**另有一层(GAP-1 §4.3):本回合的工序不铺进流里,而是收进
 * 底部那张实时进度卡(计时 + 勾选清单),回合收尾后再由 StepGroup 接管 ——
 *
 * 用户以为「没反应」。旧实现每次内容变化才**当场量**距底 <160px 才滚 ——
 * 「跟随态」:一旦用户主动上滚才脱离,回到底部又重新跟上。见 followRef。
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ArrowDown, FileAudio, FileVideo, Zap } from 'lucide-react';
import { z } from 'zod';

import {
  AgentMarkdown,
  FeedbackRow,
  FoldableUserContent,
  MediaGroupCard,
  StepGroup,
  type AgentCreditLine,
  type MediaGroupKind,
} from '@/shared/blocks/agent-chat/message-cards';
import {
  agentCreditGateBlockEntry,
  agentFinalVideoBlockEntry,
  defineAgentUiBlock,
  matchAgentUiBlock,
  type AgentUiBlockContext,
  type AgentUiBlockEntry,
  type AgentUiBlockMatch,
} from '@/shared/blocks/agent-chat/ui-blocks';
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
/* 回合终态判据走契约层的 helper —— 生产库里 awaiting_user_input 与
   done/stopped/error 两种形态并存,写死一种的地方会在新会话上「回合永远
   不结束」(契约层 AGENT_TURN_STATUS_BY_KIND 的头注)。 */
import {
  AgentJoinedStatusPayload,
  AgentProgressPayload,
  isAgentTurnTerminalKind,
  type AgentChoiceBlock,
  type AgentPipelineStage,
} from '@/shared/contracts/agent-chat';
import {
  DIRECTOR_AGENT_MODELS,
  DirectorChatAttachment,
  DirectorChatReference,
  parseDirectorUiBlock,
  type DirectorAgentEvent,
} from '@/shared/contracts/director';
import { DirectorSkillId } from '@/shared/contracts/director-composer-presets';
import { directorTurnErrorMessage } from '@/shared/lib/director-turn-errors';

import { DirectorAgentPipeline } from './director-agent-pipeline';
import {
  DirectorAgentProgress,
  type DirectorProgressStep,
} from './director-agent-progress';
import {
  DirectorAgentJoinedLine,
  DirectorAgentStepCard,
} from './director-agent-step-card';
import { DirectorAskCard } from './director-ask-card';
import { DirectorAssetReviewCard } from './director-asset-review-card';
import { DirectorResultCard } from './director-result-card';
import { DirectorSpendConfirmCard } from './director-spend-confirm-card';
import {
  DirectorChoiceCard,
  DirectorFilmSettingsCard,
  DirectorRewindButton,
  DirectorStoryboardPlanCard,
} from './director-stage-cards';
import { useDirectorStudioT } from './director-studio-i18n';
import type { DirectorAgentApi } from './use-director-agent';

/**
 * Director 的 `ui_block` 注册表 —— **加一种卡 = 往这张表里多一项**,
 */
/*
 * 一条 payload → 归一化后的某一种块。**归一化在契约层做**
 * (`parseDirectorUiBlock`):老 `ask` → `ask_questions`、老 `cast_review`
 * → `asset_review`,认不出回 null。渲染端因此只面对一种形状。
 *
 * 注册项的键用**新块型**:`matchAgentUiBlock` 先按 `payload.blockType`
 * 直取,老事件(`ask` / `cast_review`)取不到就落到逐个试解析那一支,
 * 照样被这里的 parse 收下 —— 生产库里几万条老事件不会因此变空白。
 */
const askQuestionsBlock = (payload: unknown) => {
  const block = parseDirectorUiBlock(payload);
  return block && block.blockType === 'ask_questions' ? block : null;
};

const assetReviewBlock = (payload: unknown) => {
  const block = parseDirectorUiBlock(payload);
  return block && block.blockType === 'asset_review' ? block : null;
};

const spendConfirmGateBlock = (payload: unknown) => {
  const block = parseDirectorUiBlock(payload);
  return block && block.blockType === 'spend_confirm_gate' ? block : null;
};

const choiceBlock = (payload: unknown) => {
  const block = parseDirectorUiBlock(payload);
  return block && block.blockType === 'choice' ? block : null;
};

const filmSettingsBlock = (payload: unknown) => {
  const block = parseDirectorUiBlock(payload);
  return block && block.blockType === 'film_settings' ? block : null;
};

const storyboardPlanBlock = (payload: unknown) => {
  const block = parseDirectorUiBlock(payload);
  return block && block.blockType === 'storyboard_plan' ? block : null;
};

/**
 * 剧本确认门的「查看剧本全文」入口。choice 卡本身不带阶段,阶段取卡落下
 * 那一刻最近一条 agent_progress{stage}:编剧段(script)收尾的门才给入口。
 * 走 context 而不是 AgentUiBlockContext —— 后者是各域共享的块渲染契约。
 */
const ScriptReviewContext = createContext<{
  stageOfAsk: ReadonlyMap<string, AgentPipelineStage>;
  onOpenScript?: () => void;
}>({ stageOfAsk: new Map() });

function ChoiceBlockCard({
  block,
  ctx,
}: {
  block: AgentChoiceBlock;
  ctx: AgentUiBlockContext;
}) {
  const { stageOfAsk, onOpenScript } = useContext(ScriptReviewContext);
  return (
    <DirectorChoiceCard
      block={block}
      answered={ctx.answered}
      busy={ctx.busy}
      onAnswer={(submission) => ctx.onAnswer(block.askId, submission)}
      onViewScript={
        stageOfAsk.get(block.askId) === 'script' ? onOpenScript : undefined
      }
    />
  );
}

/** 已答的阶段卡下挂「吃颗后悔药」(域接了 onRewind 才显示)。 */
function rewindFor(askId: string, ctx: AgentUiBlockContext) {
  const onRewind = ctx.onRewind;
  if (!ctx.answered || !onRewind) return null;
  return (
    <DirectorRewindButton
      disabled={ctx.busy}
      onRewind={() => onRewind(askId)}
    />
  );
}

const DIRECTOR_UI_BLOCKS: readonly AgentUiBlockEntry[] = [
  defineAgentUiBlock('ask_questions', askQuestionsBlock, (block, ctx) => (
    <DirectorAskCard
      block={block}
      answered={ctx.answered}
      /* 点下去到卡被标成已答之间不需要本地锁:send() 在同一次点击里同步
           setSending(true),React 批到同一帧,中间没有能连点的空窗。 */
      busy={ctx.busy}

      onAnswer={(submission) => ctx.onAnswer(block.askId, submission)}
    />
  )),
  defineAgentUiBlock('asset_review', assetReviewBlock, (block, ctx) => (
    <DirectorAssetReviewCard
      block={block}
      answered={ctx.answered}
      busy={ctx.busy}
      onAnswer={(text) => ctx.onAnswer(block.askId, text)}
    />
  )),
  /* 扣费确认门(ADR 0010 §7,M6):规划层「确认后立刻执行无法取消」的报价卡。
     注册项缺失时整卡不渲染、回合无缘无故停住 —— 与余额闸卡同一教训。 */
  defineAgentUiBlock(
    'spend_confirm_gate',
    spendConfirmGateBlock,
    (block, ctx) => (
      <DirectorSpendConfirmCard
        block={block}
        answered={ctx.answered}
        busy={ctx.busy}
        onAnswer={(submission) => ctx.onAnswer(block.askId, submission)}
      />
    )
  ),
  defineAgentUiBlock('choice', choiceBlock, (block, ctx) => (
    <>
      <ChoiceBlockCard block={block} ctx={ctx} />
      {rewindFor(block.askId, ctx)}
    </>
  )),
  defineAgentUiBlock('film_settings', filmSettingsBlock, (block, ctx) => (
    <>
      <DirectorFilmSettingsCard
        block={block}
        answered={ctx.answered}
        busy={ctx.busy}
        onAnswer={(submission) => ctx.onAnswer(block.askId, submission)}
      />
      {rewindFor(block.askId, ctx)}
    </>
  )),
  defineAgentUiBlock('storyboard_plan', storyboardPlanBlock, (block, ctx) => (
    <>
      <DirectorStoryboardPlanCard
        block={block}
        answered={ctx.answered}
        busy={ctx.busy}
        onAnswer={(submission) => ctx.onAnswer(block.askId, submission)}
      />
      {rewindFor(block.askId, ctx)}
    </>
  )),
  agentFinalVideoBlockEntry,
  /* 余额闸卡(P0):回合中途被余额挡住时落这一张,用户充完值点 Continue
     从断点续跑。没有它,payload 落进 DIRECTOR_UI_BLOCKS 匹配不到 ——
     卡整张不渲染,用户只看到回合无缘无故停了。 */
  agentCreditGateBlockEntry,
];

/** 距底多少像素之内算「还在底部」(跟随态的开关阈值)。 */
const FOLLOW_THRESHOLD_PX = 160;

type ChatItem = { key: string; seq: number } & (
  | {
      type: 'user';
      text: string;
      references: DirectorChatReference[];
      attachments: DirectorChatAttachment[];
      /** 发这条时 composer 选中的技能(resumePayload.skill)。 */
      skillId: DirectorSkillId | null;
      skillName?: string;
    }
  | {
      type: 'assistant';
      text: string;
      /** 所属回合(服务端一个回合一个 messageId)—— 反馈行按它归一。 */
      messageId: string;
    }
  | { type: 'steps'; titles: string[]; error: boolean }
  | {
      /*
       * 群聊执行详情卡(ADR 0010 §7):subagent_start/subagent_end 事件对
       * 聚合而来 —— start 时先入列(elapsedMs=null,渲染成「执行中」),
       * 配对的 end 到达时回填耗时与 error。快照轮询重放走同一条纯函数
       * 路径,刷新后卡片完整重现。
       */
      type: 'agentStep';
      /** 名册角色 id(subagentName;AGENT_ROLES 查名/头像,查不到回落 id)。 */
      agent: string;
      /** runLabel;空时卡片回落角色职责一句话。 */
      title: string;
      elapsedMs: number | null;
      error: string | null;
    }
  | {
      /* 「邀请入群」系统消息:status 事件的 {system:'agent_joined'}
         payload(契约层 AgentJoinedStatusPayload),不是新 event kind。 */
      type: 'system';
      agent: string;
      /** null = 开场自动在群的 supervisor,没有邀请者。 */
      invitedBy: string | null;
    }
  | {
      type: 'media';
      kind: MediaGroupKind;
      /** R2 键(不是 URL)—— 见 MediaGroupCard 的 keys 注释。 */
      keys: string[];
      model?: string;
    }
  | { type: 'uiBlock'; block: AgentUiBlockMatch }
  | { type: 'failure'; message: string }
);

/** 事件 payload 取一个字符串字段(payload 是 unknown,逐个收口)。 */
function payloadOf(event: DirectorAgentEvent): Record<string, unknown> {
  const payload = event.payload;
  return payload && typeof payload === 'object'
    ? (payload as Record<string, unknown>)
    : {};
}

function textOf(event: DirectorAgentEvent): string {
  const text = payloadOf(event).text;
  return typeof text === 'string' ? text : '';
}

/** tool_start / status 事件的标题(工序组与实时进度卡共用同一条规则)。 */
function stepTitleOf(event: DirectorAgentEvent): {
  title: string;
  error: boolean;
} {
  const payload = payloadOf(event);
  if (event.kind === 'tool_start') {
    const progress = payload.progress;
    const title =
      progress && typeof progress === 'object'
        ? (progress as { title?: unknown }).title
        : undefined;
    return {
      title:
        typeof title === 'string' && title ? title : 'Working on the board…',
      error: false,
    };
  }
  return {
    title: typeof payload.title === 'string' ? payload.title : '',
    error: payload.error === true,
  };
}

/** 这些工具本身就落卡片,聊天里不再重复一行工序。 */
const SILENT_SUBAGENT_TOOLS = new Set([
  'request_spend_confirmation',
  'ask_choice',
  'ask_user',
  'ask_film_settings',
  'ask_storyboard_plan',
  'present_cast_review',
]);

function skillOf(payload: Record<string, unknown>): DirectorSkillId | null {
  const resume = payload.resumePayload as { skill?: unknown } | undefined;
  const parsed = DirectorSkillId.safeParse(resume?.skill);
  return parsed.success ? parsed.data : null;
}

function itemsFromEvents(events: DirectorAgentEvent[]): ChatItem[] {
  const items: ChatItem[] = [];
  let assistantKey: string | null = null;
  /** 哪些回合真吐过字 —— 决定要不要给终点事件补一个空文本块(见下)。 */
  const spokeTurns = new Set<string>();
  /* 隐藏消息不出现在流里,但它仍然是**回合边界** —— 不断开工序组的话,
     跨回合的步骤会并进上一组,那一组的 seq 就早于本回合起点,底部实时
     进度卡与流里的工序组会同时显示同一批步骤。 */
  let breakSteps = false;
  /*
   * 还在跑的 subagent 执行详情卡(ADR 0010 §7):subagent_start 入列时记下
   * 它在 items 里的下标,配对的 subagent_end 到达时回填耗时与 error。
   * 配对键优先 runId,退回 parentToolCallId(规划层的 specialist 事件
   * 按节点派发,两类标识都可能有);两头都缺时按先入先出配最早一条。
   */
  const openSubagentRuns: {
    runId: string | null;
    parentToolCallId: string | null;
    startedAt: number;
    index: number;
  }[] = [];

  for (const event of events) {
    if (event.kind === 'user_message') {
      assistantKey = null;
      const payload = payloadOf(event);
      /*
       * UI 上是无缝的,看不到「继续」这种消息。
       */
      if (payload.hidden === true) {
        breakSteps = true;
        continue;
      }
      const references = z
        .array(DirectorChatReference)
        .catch([])
        .parse(payload.references ?? []);
      const attachments = z
        .array(DirectorChatAttachment)
        .catch([])
        .parse(payload.attachments ?? []);
      items.push({
        type: 'user',
        key: `u${event.seq}`,
        seq: event.seq,
        text: textOf(event),
        references,
        attachments,
        skillId: skillOf(payload),
        skillName:
          typeof (payload.resumePayload as { skillName?: unknown } | undefined)
            ?.skillName === 'string'
            ? (payload.resumePayload as { skillName: string }).skillName
            : undefined,
      });
    } else if (event.kind === 'token') {
      const groupKey = event.messageId ?? `m${event.seq}`;
      spokeTurns.add(groupKey);
      const last = items[items.length - 1];
      if (assistantKey === groupKey && last?.type === 'assistant') {
        last.text += textOf(event);
      } else {
        assistantKey = groupKey;
        items.push({
          type: 'assistant',
          key: `a${event.seq}`,
          seq: event.seq,
          text: textOf(event),
          messageId: groupKey,
        });
      }
    } else if (event.kind === 'subagent_text') {

      const text = textOf(event);
      if (!text.trim()) continue;
      items.push({
        type: 'assistant',
        key: `st${event.seq}`,
        seq: event.seq,
        text,
        messageId: event.messageId ?? `m${event.seq}`,
      });
      if (event.messageId) spokeTurns.add(event.messageId);
      assistantKey = null;
    } else if (event.kind === 'subagent_tool_start') {
      /* specialist 的人话工具行(progress.title,如「为 2 个场景生成主图」)。
         卡片类工具(确认卡 / 选项门 / 开场卡 / 分镜方案)不出行:卡片本身
         就是那一步。 */
      const payload = payloadOf(event);
      if (
        typeof payload.tool === 'string' &&
        SILENT_SUBAGENT_TOOLS.has(payload.tool)
      ) {
        continue;
      }
      const progress = payload.progress;
      const title =
        progress && typeof progress === 'object'
          ? (progress as { title?: unknown }).title
          : undefined;
      if (typeof title !== 'string' || !title) continue;
      assistantKey = null;
      const last = items[items.length - 1];
      if (!breakSteps && last?.type === 'steps' && !last.error) {
        last.titles.push(title);
      } else {
        breakSteps = false;
        items.push({
          type: 'steps',
          key: `sts${event.seq}`,
          seq: event.seq,
          titles: [title],
          error: false,
        });
      }
    } else if (event.kind === 'subagent_start') {
      /*
       * 群聊执行详情卡(M6):start 先入列(elapsedMs=null → 「执行中」),
       * 配对的 end 回填耗时。事件日志是纯历史,所以快照轮询/刷新重放走
       * 同一条路径,卡片完整重现。
       */
      assistantKey = null;
      const payload = payloadOf(event);
      const agentName =
        typeof payload.subagentName === 'string' ? payload.subagentName : '';
      if (!agentName) continue;
      items.push({
        type: 'agentStep',
        key: `sa${event.seq}`,
        seq: event.seq,
        agent: agentName,
        title: typeof payload.runLabel === 'string' ? payload.runLabel : '',
        elapsedMs: null,
        error: null,
      });
      openSubagentRuns.push({
        runId:
          typeof payload.runId === 'string' && payload.runId
            ? payload.runId
            : null,
        parentToolCallId:
          typeof payload.parentToolCallId === 'string' &&
          payload.parentToolCallId
            ? payload.parentToolCallId
            : null,
        startedAt: event.createdAt,
        index: items.length - 1,
      });
    } else if (event.kind === 'subagent_end') {
      assistantKey = null;
      const payload = payloadOf(event);
      const runId =
        typeof payload.runId === 'string' && payload.runId
          ? payload.runId
          : null;
      const parentToolCallId =
        typeof payload.parentToolCallId === 'string' && payload.parentToolCallId
          ? payload.parentToolCallId
          : null;
      const error =
        typeof payload.error === 'string' && payload.error
          ? payload.error
          : null;
      const openIndex = openSubagentRuns.findIndex((run) =>
        runId
          ? run.runId === runId
          : parentToolCallId
            ? run.parentToolCallId === parentToolCallId
            : true
      );
      if (openIndex === -1) {
        /* start 没收到(脏流/分页边界):不落孤儿卡 —— 除非它带着 error,
           一个没人认领的报错还是要让人看见。 */
        if (error) {
          items.push({
            type: 'agentStep',
            key: `sa${event.seq}`,
            seq: event.seq,
            agent:
              typeof payload.subagentName === 'string'
                ? payload.subagentName
                : 'agent',
            title: '',
            elapsedMs: null,
            error,
          });
        }
        continue;
      }
      const [run] = openSubagentRuns.splice(openIndex, 1);
      const target = items[run.index];
      if (target?.type === 'agentStep') {
        target.elapsedMs = Math.max(0, event.createdAt - run.startedAt);
        target.error = error;
      }
    } else if (event.kind === 'tool_start' || event.kind === 'status') {
      /*
       * 「邀请入群」系统消息(ADR 0010 §7):status 的
       * {system:'agent_joined'} payload —— 是既有 kind 的 payload 扩展,
       * 不是新 kind。它不进工序组(stepTitleOf 对它没有 title,会被跳过)。
       */
      if (event.kind === 'status') {
        const joined = AgentJoinedStatusPayload.safeParse(event.payload);
        if (joined.success) {
          assistantKey = null;
          items.push({
            type: 'system',
            key: `sys${event.seq}`,
            seq: event.seq,
            agent: joined.data.agent,
            invitedBy: joined.data.invitedBy,
          });
          continue;
        }
      }
      /*
       * 灰字铺满聊天流。错误状态自成一块(不折进正常工序里藏起来)。
       */
      const { title, error: isError } = stepTitleOf(event);
      if (!title) continue;
      assistantKey = null;
      const last = items[items.length - 1];
      if (!breakSteps && last?.type === 'steps' && last.error === isError) {
        last.titles.push(title);
      } else {
        breakSteps = false;
        items.push({
          type: 'steps',
          key: `s${event.seq}`,
          seq: event.seq,
          titles: [title],
          error: isError,
        });
      }
    } else if (event.kind === 'media') {
      /* 生成媒体组卡(GAP-1 起由 agent 的生成工具真产出)。 */
      assistantKey = null;
      const payload = payloadOf(event);
      const kind: MediaGroupKind =
        payload.kind === 'video' || payload.kind === 'audio'
          ? payload.kind
          : 'image';
      const keys = Array.isArray(payload.keys)
        ? payload.keys.filter((u): u is string => typeof u === 'string')
        : [];
      if (keys.length > 0) {
        items.push({
          type: 'media',
          key: `md${event.seq}`,
          seq: event.seq,
          kind,
          keys,
          model: typeof payload.model === 'string' ? payload.model : undefined,
        });
      }
    } else if (event.kind === 'ui_block') {
      /*
       * 块注册表分流(ask / cast_review / final_video / …)。形状不合任何
       * 一条注册项就整条跳过 —— 事件日志是历史,一条脏 payload 不该让整条
       * 会话渲染不出来(kind 枚举那次教训的同族)。
       */
      const block = matchAgentUiBlock(DIRECTOR_UI_BLOCKS, event.payload);
      if (!block) continue;
      assistantKey = null;
      items.push({
        type: 'uiBlock',
        key: `b${event.seq}`,
        seq: event.seq,
        block,
      });
    } else if (isAgentTurnTerminalKind(event.kind)) {
      if (event.kind === 'error') {
        /* 回合崩了:服务端把人话写在 payload.message 上(契约
           AgentErrorPayload)。此前这条 kind 根本不存在,失败回合在流里
           什么都不留,用户只看到进度卡消失。 */
        const message = payloadOf(event).message;
        if (typeof message === 'string' && message) {
          assistantKey = null;
          items.push({
            type: 'failure',
            key: `e${event.seq}`,
            seq: event.seq,
            message: directorTurnErrorMessage(message),
          });
        }
      }
      /*
       * 回合终点本身不渲染 —— 但**账单挂在它身上**,而 Credits Used 那颗
       * 图标只长在 assistant 文本块底下的反馈行上。一个只调工具、一个字都
       * 没吐的回合(自动接力里很常见:干完手上的活直接 continue_working)
       * 于是会花掉几千积分却连个能点开的入口都没有(保真审查实锤)。
       * 这种回合补一条**空文本**的 assistant(AgentMarkdown 对空文本返回
       * null,只留反馈行),让既有的 lastAssistantKeyOfTurn / billingOfTurn
       * 查得到落点。没花过钱也没说过话的回合照旧什么都不补。
       */
      const messageId = event.messageId;
      if (!messageId || spokeTurns.has(messageId)) continue;
      const payload = payloadOf(event);
      const billed =
        (Array.isArray(payload.breakdown) && payload.breakdown.length > 0) ||
        (payload.charged === true &&
          typeof payload.credits === 'number' &&
          payload.credits > 0);
      if (!billed) continue;
      assistantKey = null;
      items.push({
        type: 'assistant',
        key: `a${event.seq}`,
        seq: event.seq,
        text: '',
        messageId,
      });
    }
  }
  return items;
}

/**
 * 尺寸**全用 em**(`h-[1.54em]` / `rounded-[0.3em]` / `text-[1em]`):px 硬
 * 是必须的 —— 没有它,换行处这颗 pill 会断成两个方块。
 * 外层 inline-flex + 内层 truncate:ellipsis 对 flex 容器不生效。
 */
function MentionPill({ label }: { label: string }) {
  return (
    <span className="mx-1 inline-flex h-[1.54em] max-w-[16em] items-center overflow-hidden rounded-[0.3em] bg-white/[0.1] [box-decoration-break:clone] px-[0.4em] align-middle text-[1em] leading-[1.54em] font-normal text-[#d5d7da] [-webkit-box-decoration-break:clone]">
      <span className="truncate">@{label}</span>
    </span>
  );
}

/**
 * 正文里的 `@label` 就地渲染成 pill。
 *
 * 发送的 text 来自 `editor.getText()`,而 mention 节点的 renderText 返回
 * `@label` —— 正文**已经**带着引用文本。此前额外在气泡前排一行 pill,
 * 于是每个引用显示两遍(对抗审查实锤)。这里改成就地替换:不重复,
 * 也不丢(文本里没出现的引用在末尾补齐)。
 */
function renderWithMentions(
  text: string,
  references: DirectorChatReference[]
): ReactNode {
  if (references.length === 0) return text;
  const labels = Array.from(new Set(references.map((r) => r.label))).sort(
    (a, b) => b.length - a.length
  );
  const pattern = labels
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const matcher = new RegExp(`@(?:${pattern})`, 'g');
  const parts: ReactNode[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = matcher.exec(text)) !== null) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    const label = match[0].slice(1);
    seen.add(label);
    parts.push(<MentionPill key={`m${key++}`} label={label} />);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  const missing = labels.filter((label) => !seen.has(label));
  if (missing.length > 0) {
    parts.push(
      <span key="missing" className="ml-1 inline-flex flex-wrap gap-1">
        {missing.map((label) => (
          <MentionPill key={label} label={label} />
        ))}
      </span>
    );
  }
  return parts;
}

/**
 * `agent-msg flex w-full flex-col items-end gap-2` 里两块 ——
 * **附件在气泡外、气泡上方**的 90px 方砖网格,文本气泡 `max-w-[80%]`
 * `rounded-xl` 带 1px 描边与一道顶部 inset 高光,正文 14/22。
 *
 * 此前:附件塞在气泡**内部**当文字链条、气泡 85% 宽 r14 无描边、正文
 */
function UserMessage({
  text,
  references,
  attachments,
  skillId = null,
  skillName,
}: {
  text: string;
  references: DirectorChatReference[];
  attachments: DirectorChatAttachment[];
  skillId?: DirectorSkillId | null;
  skillName?: string;
}) {
  const t = useDirectorStudioT();
  return (
    <div className="flex w-full flex-col items-end gap-2">
      {skillId ? (
        <span className="flex items-center gap-1 text-[12px] leading-4 text-[#b5f84a]">
          <Zap size={12} />
          {t('composer.skillTag', {
            name: skillId.startsWith('dps_')
              ? (skillName ?? t('composer.personal.skill'))
              : t(`composer.skills.${skillId}.name`),
          })}
        </span>
      ) : null}
      {attachments.length > 0 ? (
        <div className="flex max-w-[80%] flex-wrap justify-end gap-1.5">
          {attachments.map((attachment) => (
            <a
              key={attachment.url}
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              title={attachment.name ?? attachment.type}
              className="relative flex size-[90px] items-center justify-center overflow-hidden rounded-[8px] border border-white/[0.08] bg-[#141517] text-[#8a9095] transition-colors hover:border-white/[0.2]"
            >
              {attachment.type === 'audio' ? (
                <FileAudio size={20} />
              ) : (
                /* 视频砖走 CF 边缘取帧 —— 列表里绝不摆 <video> 当封面
                   (asset-url.ts / shot-media.ts 的既有纪律)。 */
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    attachment.type === 'video'
                      ? videoFrameUrl(attachment.url, 256)
                      : attachment.url
                  }
                  alt={attachment.name ?? ''}
                  className="size-full object-cover"
                />
              )}
              {attachment.type === 'video' ? (
                <span className="absolute right-1 bottom-1 flex size-5 items-center justify-center rounded-full bg-black/60 text-white">
                  <FileVideo size={12} />
                </span>
              ) : null}
            </a>
          ))}
        </div>
      ) : null}
      {text ? (
        <div className="max-w-[80%] min-w-0">
          <div className="min-w-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#141517] px-4 py-3 shadow-[inset_0_1px_0_0_rgba(216,244,246,0.04)]">
            <FoldableUserContent>
              <p className="text-[14px] leading-[22px] [overflow-wrap:anywhere] whitespace-pre-wrap text-[#edeef0]">
                {renderWithMentions(text, references)}
              </p>
            </FoldableUserContent>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DirectorChatMessages({
  brief,
  agent,
  onOpenScript,
}: {
  brief: string;
  agent: DirectorAgentApi;
  /** 打开剧本全文弹窗(编辑器壳持有);不给则剧本确认门不出入口。 */
  onOpenScript?: () => void;
}) {
  const items = useMemo(() => itemsFromEvents(agent.events), [agent.events]);
  /*
   * 流水线进度条(ADR 0010 §7,M6):消费 agent_progress{stage} 事件的最新值。
   * 纯事件推导 —— 快照轮询恢复后重放同一批事件,进度条回到同样的阶段。
   * 一条 agent_progress 都没有(legacy 单 Agent 引擎)时不渲染,布局零变化。
   */
  const pipelineStage = useMemo(() => {
    let stage: AgentPipelineStage | null = null;
    for (const event of agent.events) {
      if (event.kind !== 'agent_progress') continue;
      const parsed = AgentProgressPayload.safeParse(event.payload);
      if (parsed.success) stage = parsed.data.stage;
    }
    return stage;
  }, [agent.events]);
  /* 每张卡落下时所处的流水线阶段(剧本确认门据此给「查看剧本全文」)。 */
  const scriptReview = useMemo(() => {
    const stageOfAsk = new Map<string, AgentPipelineStage>();
    let stage: AgentPipelineStage | null = null;
    for (const event of agent.events) {
      if (event.kind === 'agent_progress') {
        const parsed = AgentProgressPayload.safeParse(event.payload);
        if (parsed.success) stage = parsed.data.stage;
      } else if (event.kind === 'ui_block' && stage) {
        const askId = payloadOf(event).askId;
        if (typeof askId === 'string') stageOfAsk.set(askId, stage);
      }
    }
    return { stageOfAsk, onOpenScript };
  }, [agent.events, onOpenScript]);
  const bottomRef = useRef<HTMLDivElement>(null);
  /*
   * 建故事后自动起首轮(编辑器壳的 kickoff)是把 brief 原样作为第一条用户
   * 消息发出去的 —— 那时静态那颗 brief 气泡就不再画,否则同一段话上下两遍。
   * 只比第一条用户消息:之后用户再把 brief 粘一遍发,那是他的消息,照画。
   */
  const briefEchoed = useMemo(() => {
    const first = items.find((item) => item.type === 'user');
    return (
      first !== undefined &&
      first.type === 'user' &&
      first.text.trim() === brief.trim()
    );
  }, [items, brief]);

  /* 每个回合(messageId)最后一个文本块的 key —— 反馈行只挂在它下面。 */
  const lastAssistantKeyOfTurn = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {

      if (item.type === 'assistant' && !item.key.startsWith('st')) {
        map.set(item.messageId, item.key);
      }
    }
    return map;
  }, [items]);

  /*
   * 每个回合的账单:服务端在回合终点事件(done / awaiting_user_input / …)上带
   * 浮层,逐条列出本回合的每一笔—— 没花过钱的回合不显示,
   * 不编造 0。
   */
  const billingOfTurn = useMemo(() => {
    const map = new Map<
      string,
      { credits?: number; breakdown: AgentCreditLine[] }
    >();
    for (const event of agent.events) {
      if (!isAgentTurnTerminalKind(event.kind) || !event.messageId) continue;
      const payload = payloadOf(event);
      const breakdown = Array.isArray(payload.breakdown)
        ? (payload.breakdown as unknown[]).flatMap((row) => {
            if (!row || typeof row !== 'object') return [];
            const line = row as { label?: unknown; credits?: unknown };
            if (typeof line.label !== 'string') return [];
            if (typeof line.credits !== 'number') return [];
            return [{ label: line.label, credits: line.credits }];
          })
        : [];
      map.set(event.messageId, {
        credits:
          payload.charged === true && typeof payload.credits === 'number'
            ? payload.credits
            : undefined,
        breakdown,
      });
    }
    return map;
  }, [agent.events]);

  /** agent 模型显示名 —— Credits Used 浮层里 token 那一行的 label。 */
  const agentLabel = useMemo(
    () =>
      DIRECTOR_AGENT_MODELS.find((m) => m.id === agent.session?.agentModel)
        ?.label ?? 'Director agent',
    [agent.session?.agentModel]
  );

  /**
   * 已答的提问卡。
   *
   * 两条判据:消息 payload 上的 `answersAskId`(精确);以及「这张卡之后
   * 又出现过用户消息」—— 提问卡终止回合,之后的任何一条用户消息都意味着
   * 这张卡已经过去了,再点它只会把一个陈旧问题重新问一遍。
   */
  const answeredAskIds = useMemo(() => {
    const answered = new Set<string>();
    let open: string[] = [];
    for (const event of agent.events) {
      if (event.kind === 'ui_block') {
        const askId = payloadOf(event).askId;
        if (typeof askId === 'string') open.push(askId);
      } else if (event.kind === 'user_message') {
        const marked = payloadOf(event).answersAskId;
        if (typeof marked === 'string') answered.add(marked);
        for (const askId of open) answered.add(askId);
        open = [];
      }
    }
    return answered;
  }, [agent.events]);

  /*
   * 正在流式的回合 = sending 期间事件流尾部那条 assistant 的 messageId。
   * 用它替代「是不是最后一条 item」:后者在 sending 翻 true 到新事件到达
   * 的 ~1.2s 空窗里会把上一回合的反馈行误判成流式态(审查实锤)。
   */
  const streamingMessageId = useMemo(() => {
    if (!agent.sending) return null;
    /*
     * 已经落过终点事件的回合**不算在流**。自动接力期间 sending 全程为真,
     * 而接力那条隐藏消息不进 items —— 只往回找「最后一条 assistant」的话,
     * 上一棒收尾的那条会在整条接力链里一直被画成流式(反馈行永久置灰)。
     */
    const finished = new Set(
      agent.events
        .filter((e) => isAgentTurnTerminalKind(e.kind) && e.messageId)
        .map((e) => e.messageId as string)
    );
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item.type === 'user') return null; // 新回合已开始,还没吐字
      if (item.type === 'assistant') {
        return finished.has(item.messageId) ? null : item.messageId;
      }
    }
    return null;
  }, [agent.sending, agent.events, items]);

  /**
   * 本回合(= 最后一条 user_message 之后)的实时进度:计时起点 + 步骤清单。
   *
   * tool_start / tool_end 优先按 **toolCallId** 配对(2026-09-06 起两端
   * 都带这个字段)。生产库里躺着几万条**不带 id** 的老事件,所以退路仍在:
   * 按标题先进先出(tool_end 的 title 就是 tool_start 那个 progress.title
   * 的原值)。同名并发调用在只有标题时会配错 —— 这正是 toolCallId 要解决
   * 的;配不上的那条留在「进行中」直到回合结束,宁可多转一会儿圈,也不要
   * 把没结束的步骤画成已完成。
   */
  const live = useMemo(() => {
    if (!agent.sending) return null;
    const empty = {
      startedAt: null as number | null,
      steps: [] as DirectorProgressStep[],
      fromSeq: Number.POSITIVE_INFINITY,
    };
    /*
     * 点了发送到本回合第一条事件落到轮询里,中间有 ~1.2s 空窗。这段时间
     * 「最后一条 user_message」还是**上一回合**的 —— 不挡住的话上一回合
     * 的工序会被当成本回合的实时步骤搬到底部(streamingMessageId 那条注释
     * 记的是同一个空窗)。判据:流的最后一条是终点事件 = 上一回合已收尾,
     * 新回合一条事件都还没到。
     */
    const tail = agent.events[agent.events.length - 1];
    if (!tail || isAgentTurnTerminalKind(tail.kind)) return empty;
    let start = -1;
    for (let i = agent.events.length - 1; i >= 0; i--) {
      if (agent.events[i].kind === 'user_message') {
        start = i;
        break;
      }
    }
    if (start === -1) return empty;
    const startedAt = agent.events[start].createdAt;
    const steps: DirectorProgressStep[] = [];
    /** toolCallId → 步骤下标(新事件走这条,一对一,并发也不会配错)。 */
    const byCallId = new Map<string, number>();
    /** 标题 → 步骤下标队列(老事件的退路,先进先出)。 */
    const pending = new Map<string, number[]>();
    const callIdOf = (payload: Record<string, unknown>): string | null =>
      typeof payload.toolCallId === 'string' && payload.toolCallId
        ? payload.toolCallId
        : null;
    for (let i = start + 1; i < agent.events.length; i++) {
      const event = agent.events[i];
      if (event.kind === 'tool_start') {
        const { title } = stepTitleOf(event);
        const callId = callIdOf(payloadOf(event));
        if (callId) byCallId.set(callId, steps.length);
        else {
          const queue = pending.get(title) ?? [];
          queue.push(steps.length);
          pending.set(title, queue);
        }
        steps.push({ key: `t${event.seq}`, title, done: false });
      } else if (event.kind === 'tool_end') {
        const payload = payloadOf(event);
        const title = typeof payload.title === 'string' ? payload.title : '';
        const callId = callIdOf(payload);
        /* 有 id 就按 id 配;配不上再退回标题(一头带 id 一头不带的混合流)。 */
        const index =
          (callId !== null ? byCallId.get(callId) : undefined) ??
          pending.get(title)?.shift();
        if (index === undefined) continue;
        if (callId !== null) byCallId.delete(callId);
        steps[index].done = true;
        /* 服务端现在直接给 success 布尔;老事件只有 ok/failed 两个计数。 */
        steps[index].failed =
          payload.success === false ||
          (typeof payload.failed === 'number' &&
            payload.failed > 0 &&
            payload.ok === 0);
      } else if (event.kind === 'status') {
        const { title, error } = stepTitleOf(event);
        if (!title) continue;
        steps.push({ key: `st${event.seq}`, title, done: true, failed: error });
      }
    }
    return { startedAt, steps, fromSeq: agent.events[start].seq };
  }, [agent.events, agent.sending]);

  /** 本回合的工序不铺进流里 —— 它们归底部那张实时进度卡。 */
  const visible = useMemo(() => {
    const fromSeq = live?.fromSeq ?? Number.POSITIVE_INFINITY;
    return items.filter(
      (item) => !(item.type === 'steps' && item.seq > fromSeq)
    );
  }, [items, live]);

  const executionDetails = useMemo(() => {
    const hidden = new Set<string>();
    const details = new Map<string, ReactNode>();
    for (let i = 0; i < visible.length; i++) {
      const item = visible[i];
      if (item.type !== 'agentStep') continue;
      let end = i + 1;
      while (
        end < visible.length &&
        !['agentStep', 'user', 'system'].includes(visible[end].type)
      )
        end++;
      const group = visible.slice(i + 1, end);
      const hasCard = group.some((child) => child.type === 'uiBlock');
      const lastText = group
        .filter((child) => child.type === 'assistant')
        .at(-1);
      const internal = group.filter(
        (child) =>
          (child.type === 'steps' && !child.error) ||
          (child.type === 'assistant' && (hasCard || child !== lastText))
      );
      for (const child of internal) hidden.add(child.key);
      details.set(
        item.key,
        internal.map((child) =>
          child.type === 'assistant' ? (
            <AgentMarkdown key={child.key} text={child.text} />
          ) : child.type === 'steps' ? (
            <div key={child.key}>
              {child.titles.map((title, j) => (
                <p key={j}>{title}</p>
              ))}
            </div>
          ) : null
        )
      );
    }
    return { hidden, details };
  }, [visible]);

  /*
   * - 触发键 = 内容总字数(流式文本在同一段落里增长时 items.length 不变);
   * - 只滚**最近的可滚祖先**,不用 scrollIntoView —— 它会连页面一起拽
   *   (#172 系浮层教训同族);
   * - 「要不要贴底」是一个**跟随态**,不是每次内容变化时当场量的距离。
   *   旧写法 `distance < 160 才滚` 在一条消息一次性铺进来(媒体组卡 90px
   *   一排、工序组展开)时距底立刻 >160,于是**此后再也不贴底** —— 这就是
   */
  const totalChars = useMemo(
    () =>
      visible.reduce(
        (sum, item) =>
          sum +
          ('text' in item
            ? item.text.length
            : item.type === 'steps'
              ? item.titles.length * 24
              : 24),
        0
      ) +
      (live?.steps.length ?? 0) * 24,
    [visible, live]
  );

  /** 跟随态:true = 新内容到了就贴底。用户主动上滚 >160px 才关掉。 */
  const followRef = useRef(true);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const [detached, setDetached] = useState(false);

  useEffect(() => {
    const anchor = bottomRef.current;
    /* 找滚动容器按 **overflow 计算值**,不按「当前 scrollHeight 有没有溢出」:
       空会话时真正的滚动容器还没溢出,按高度找会一路找到 body。 */
    let node: HTMLElement | null = anchor?.parentElement ?? null;
    while (node) {
      const overflowY = window.getComputedStyle(node).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') break;
      node = node.parentElement;
    }
    if (!node) return;
    const scroller = node;
    scrollerRef.current = scroller;

    const distanceToBottom = () =>
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;

    /* 只有**滚动事件**能改跟随态:内容长高不触发 scroll,所以不会被
       「新内容把距底撑大」误判成脱离。 */
    const onScroll = () => {
      const away = distanceToBottom() > FOLLOW_THRESHOLD_PX;
      followRef.current = !away;
      setDetached(away);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });

    /* 流式 token 只改文本节点,不一定引起本组件重渲染的 effect 时序对齐 ——
       DOM 变化直接监听最稳(媒体卡的图片落位、工序组展开也都会经过这里)。 */
    const observer = new MutationObserver(() => {
      if (followRef.current) scroller.scrollTop = scroller.scrollHeight;
      else setDetached(distanceToBottom() > FOLLOW_THRESHOLD_PX);
    });
    observer.observe(scroller, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    scroller.scrollTop = scroller.scrollHeight;
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !followRef.current) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [totalChars, agent.sending]);

  const backToBottom = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    followRef.current = true;
    setDetached(false);
    /* 直接落底,不用 behavior:'smooth' —— 平滑滚动过程中每一帧都会发 scroll
       事件,而那时距底仍 >阈值,onScroll 会当场把刚打开的跟随态又关掉。 */
    scroller.scrollTop = scroller.scrollHeight;
  };

  return (
    <ScriptReviewContext.Provider value={scriptReview}>
      {/*
        流水线进度条(工作台聊天面板顶部):sticky 钉在消息滚动区顶,
        不碰 director-console-frame 的布局骨架;底色与框架一致(#08090A),
        滚过的消息从它下面过。
      */}
      {pipelineStage && !visible.some((item) => item.type === 'agentStep') ? (
        <div className="sticky top-0 z-10 -mt-2 bg-[#08090A] py-2">
          <DirectorAgentPipeline stage={pipelineStage} />
        </div>
      ) : null}
      {brief && !briefEchoed ? (
        <UserMessage text={brief} references={[]} attachments={[]} />
      ) : null}
      {visible
        .filter((item) => !executionDetails.hidden.has(item.key))
        .map((item) =>
          item.type === 'user' ? (
            <UserMessage
              key={item.key}
              text={item.text}
              references={item.references}
              attachments={item.attachments}
              skillId={item.skillId}
              skillName={item.skillName}
            />
          ) : item.type === 'assistant' ? (
            <div key={item.key} className="max-w-[92%]">
              <AgentMarkdown
                text={item.text}
                streaming={streamingMessageId === item.messageId}
              />
              {/*
               * 一行反馈对应**一个回合**,不是一个文本块:工具调用会把同一条
               * 回复切成多块,逐块挂就成了一回复四行 👍👎(审查实锤)。
               * 组件恒挂载、流式期间只置灰 —— 卸载会把已投的票连状态一起丢,
               * 回来还能重复投(同一实锤的第二半)。
               */}
              {!visible.some((entry) => entry.type === 'agentStep') &&
              lastAssistantKeyOfTurn.get(item.messageId) === item.key ? (
                <div className="mt-1.5">
                  <FeedbackRow
                    messageKey={item.messageId}
                    locked={streamingMessageId === item.messageId}
                    creditsUsed={billingOfTurn.get(item.messageId)?.credits}
                    breakdown={billingOfTurn.get(item.messageId)?.breakdown}
                    agentLabel={agentLabel}
                  />
                </div>
              ) : null}
            </div>
          ) : item.type === 'media' ? (
            <div key={item.key} className="max-w-[92%]">
              <DirectorResultCard
                kind={item.kind}
                model={item.model}
                keys={item.keys}
              />
            </div>
          ) : item.type === 'uiBlock' ? (
            /* 块注册表分流:加一种卡不用改这里(DIRECTOR_UI_BLOCKS 加一项即可)。 */
            <div key={item.key}>
              {item.block.render({
                answered: item.block.askId
                  ? answeredAskIds.has(item.block.askId)
                  : false,
                busy: agent.sending,
                onAnswer: (askId, text) => void agent.answer(askId, text),
                onSend: (text) => void agent.send(text),
                /* 余额闸的 Continue / 不用了 走专用端点(续跑或只销账),
                 不发普通消息 —— 发一条就是一棒,要扣对话费。hook 没提供
                 时块自己回落到消息路径(见 credit-gate-block 头注)。 */
                onResumeGate: (action, gateId) =>
                  void agent.resumeGate?.(action, gateId),
                onRewind: agent.rewind,
              })}
            </div>
          ) : item.type === 'agentStep' ? (
            <DirectorAgentStepCard
              key={item.key}
              agent={item.agent}
              elapsedMs={item.elapsedMs}
              error={item.error}
              details={executionDetails.details.get(item.key)}
            />
          ) : item.type === 'system' ? (
            /* 「@邀请者 邀请 @角色 加入了群聊」系统消息。 */
            <DirectorAgentJoinedLine
              key={item.key}
              agent={item.agent}
              invitedBy={item.invitedBy}
            />
          ) : item.type === 'failure' ? (
            <p key={item.key} className="text-[12px] text-[#ff7a8a]">
              {item.message}
            </p>
          ) : item.error ? (
            <div
              key={item.key}
              className="space-y-1 text-[12px] text-[#ff7a8a]"
            >
              {item.titles.map((title, i) => (
                <p key={`${item.key}:${i}`}>{title}</p>
              ))}
            </div>
          ) : (
            <StepGroup key={item.key} titles={item.titles} />
          )
        )}
      {live ? (
        <DirectorAgentProgress startedAt={live.startedAt} steps={live.steps} />
      ) : null}
      <div ref={bottomRef} />
      {/*
        bottom-4 z-10 flex justify-center` 里一颗 32×32 实心圆钮)。
        我们的滚动容器住在 director-console-frame.tsx(另一簇的文件),
        所以这里用 **sticky** 达到同样的效果:高度 0 的粘性行不占版面,
        钮自身向上溢出显示 —— 不需要在容器上加 relative,也不改任何别人
        的文件。只在用户上滚脱离跟随时出现。
      */}
      {detached ? (
        <div className="pointer-events-none sticky bottom-4 z-10 flex h-0 justify-center">
          <button
            type="button"
            aria-label="Back to bottom"
            onClick={backToBottom}
            className="pointer-events-auto flex size-8 -translate-y-full cursor-pointer items-center justify-center rounded-full border border-white/[0.2] bg-[#1c1d1f] text-white shadow-[0_4px_16px_rgba(0,0,0,0.45)] transition-colors hover:bg-[#26282b]"
          >
            <ArrowDown size={16} />
          </button>
        </div>
      ) : null}
    </ScriptReviewContext.Provider>
  );
}
