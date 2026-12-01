/**
 * LangGraph 规划层回合入口(M3+M5,2026-10-17;ADR 0010 §2/§4/§5,设计稿 §6.3)。
 *
 * 2026-10-22 起是 Director 唯一的回合引擎(legacy 单 Agent 引擎与
 * DIRECTOR_AGENT_MODE 开关已退役)。回合骨架:回合锁心跳、停止哨兵、事件
 * 落库 commit 串行化、autoContinue 接力上限、终点事件形状、回合计费;推理
 * 是「supervisor + 对话 specialist 的图」(实测六角色;editor 为编辑器 UI
 * 归属,不进图),制作纪律与上下文块见 playbook.ts。事件一律落既有词表:specialist 活动
 * 走 subagent_* 族、邀请入群落 status{system:'agent_joined'}、阶段推进落
 * agent_progress{stage} —— 不加新 event kind。
 *
 * 三条不可让步的纪律(工具 execute 绝不 throw / 生成只走内核预留链路 /
 * 绝不 loopback fetch 自己的 BFF),另加规划层两条:
 * - 图状态只引用业务 ID,快照落 `director_agent_session.graph_state`;
 * - 快照损坏/列缺失 → 按无快照从头规划,会话不 500(设计稿 §4 末)。
 */
import 'server-only';

import { ProductionError } from '@/platform/production/runtime';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';

import {
  AGENT_GATE_RESUME_ACTION,
  type AgentMediaPayload,
  type AgentUiBlockSubmission,
} from '@/shared/contracts/agent-chat';
import {
  DIRECTOR_AGENT_CONTINUE_TEXT,
  DIRECTOR_AGENT_MAX_AUTO_HOPS,
  DirectorAspectRatio,
  type DirectorAgentAutoMode,
  type DirectorChatAttachment,
  type DirectorChatReference,
} from '@/shared/contracts/director';
import { directorEditorSessionId } from '@/shared/contracts/director-editor-session';
import { DirectorProductionSettings } from '@/shared/contracts/director-production';
import { ProductionStart } from '@/shared/contracts/director-production-run';
import { DirectorStoryboardPlan } from '@/shared/contracts/director-scene-plan';
import { directorReceiptJobIds } from '@/shared/lib/director-narration';
import { directorTurnErrorMessage } from '@/shared/lib/director-turn-errors';
import { getUuid } from '@/shared/lib/hash';
import { agentBrainChatSettings } from '@/shared/models/agent-brain-routing';
import {
  LONG_TURN,
  r2KeyOf,
  type DirectorToolContext,
  type MediaMeta,
  type VideoPoolEntry,
} from '@/shared/models/agent-tools/common';
import { getCreditSummary } from '@/shared/models/credit';
import {
  patchDirectorStoryRenderLock,
  setDirectorStoryboardPlan,
} from '@/shared/models/director';
import {
  appendDirectorAgentEvents,
  clearDirectorAgentPendingResume,
  listDirectorAgentEvents,
  readDirectorAgentTurnStop,
  releaseDirectorAgentTurn,
  touchDirectorAgentTurn,
  writeDirectorAgentPendingResume,
  type DirectorAgentEventInput,
} from '@/shared/models/director-agent';
import {
  AGENT_TURN_MIN_CREDITS,
  chargeDirectorAgentTurn,
} from '@/shared/models/director-agent-billing';
import type { DirectorAgentTurnResult } from '@/shared/models/director-agent-turn';
import {
  readDirectorProjectState,
  type DirectorSubmitOutcome,
} from '@/shared/models/director-media-tools';
import { remainingDirectorProductionCredits } from '@/shared/models/director-production-budget';
import { startDirectorProduction } from '@/shared/models/director-production-run';
import { createTurnJobWaiter } from '@/shared/models/director-turn-jobs';
import { directorUpstreamFetch } from '@/shared/models/director-upstream-fetch';
import { fetchVideoModelCatalog } from '@/shared/models/video-catalog';

import { createPlanningCoordination } from './coordination-tools';
import type { PlanningGraphDeps } from './deps';
import { buildPlanningGraph, planningRecursionLimit } from './graph';
import {
  planningSnapshotFromState,
  planningStateInputFromSnapshot,
  type PlanningGateResume,
} from './graph-state';
import {
  readPlanningGraphState,
  writePlanningGraphState,
} from './graph-state-store';
import { planningContextBlock } from './playbook';

/* ------------------------------------------------------------------ */
/* 常量(沿用 legacy 回合的口径)                                       */
/* ------------------------------------------------------------------ */

const HISTORY_EVENTS_MAX = 160;
const TURN_TIMEOUT_MS = LONG_TURN
  ? Number(process.env.DIRECTOR_TURN_TIMEOUT_MS) || 18 * 60_000
  : 150_000;
const TURN_RESERVE_MS = LONG_TURN ? 60_000 : 25_000;
const MAX_AUTO_HOPS = DIRECTOR_AGENT_MAX_AUTO_HOPS;
const STOP_POLL_MS = 5_000;
const TURN_HEARTBEAT_MS = 30_000;

/** supervisor 路由迭代上限(图内防爆循环;接力 hop 上限是另一道)。 */
const MAX_GRAPH_ITERATIONS = LONG_TURN ? 24 : 12;

/* ------------------------------------------------------------------ */
/* 历史重放(消息真相永远在事件日志,图状态不存消息)                    */
/* ------------------------------------------------------------------ */

interface TurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function isHiddenUserMessage(payload: unknown): boolean {
  return asRecord(payload).hidden === true;
}

const HISTORY_RESULT_MAX = 300;

function compactJson(value: unknown, max = HISTORY_RESULT_MAX): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? '';
  } catch {
    text = '';
  }
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function contextAppendix(
  references?: DirectorChatReference[],
  attachments?: DirectorChatAttachment[]
): string {
  const lines: string[] = [];
  if (references?.length) {
    lines.push('[Referenced items]');
    for (const ref of references) {
      lines.push(`- ${ref.kind}: ${ref.label} (id: ${ref.id})`);
    }
  }
  if (attachments?.length) {
    lines.push('[Attached files]');
    for (const att of attachments) {
      lines.push(`- ${att.type}: ${att.name ?? att.url} (${att.url})`);
    }
  }
  return lines.length > 0 ? `\n\n${lines.join('\n')}` : '';
}

function historyFromEvents(
  events: { kind: string; messageId: string | null; payload: unknown }[]
): TurnMessage[] {
  const messages: TurnMessage[] = [];
  let assistantBuffer = '';
  let assistantMessageId: string | null = null;

  const push = (role: 'user' | 'assistant', content: string) => {
    if (!content.trim()) return;
    const last = messages[messages.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n${content}`;
      return;
    }
    messages.push({ role, content });
  };

  const flushAssistant = () => {
    if (assistantBuffer.trim().length > 0) push('assistant', assistantBuffer);
    assistantBuffer = '';
    assistantMessageId = null;
  };

  for (const event of events) {
    if (event.kind === 'user_message') {
      flushAssistant();
      const payload = asRecord(event.payload);
      if (isHiddenUserMessage(payload)) {
        push('user', '(continuing the previous turn)');
        continue;
      }
      const text = typeof payload.text === 'string' ? payload.text : '';
      const content = `${text}${contextAppendix(
        Array.isArray(payload.references)
          ? (payload.references as DirectorChatReference[])
          : undefined,
        Array.isArray(payload.attachments)
          ? (payload.attachments as DirectorChatAttachment[])
          : undefined
      )}`;
      push('user', content);
    } else if (event.kind === 'token') {
      const text =
        typeof asRecord(event.payload).text === 'string'
          ? (asRecord(event.payload).text as string)
          : '';
      if (
        assistantMessageId !== null &&
        event.messageId !== assistantMessageId
      ) {
        flushAssistant();
      }
      assistantMessageId = event.messageId;
      assistantBuffer += text;
    } else if (
      event.kind === 'tool_end' ||
      event.kind === 'subagent_tool_end'
    ) {
      flushAssistant();
      const payload = asRecord(event.payload);
      const title =
        typeof payload.title === 'string' && payload.title
          ? payload.title
          : typeof payload.tool === 'string'
            ? payload.tool
            : 'a step';
      const summary =
        typeof payload.summary === 'string' && payload.summary
          ? payload.summary
          : compactJson({ ok: payload.ok, failed: payload.failed });
      push(
        'assistant',
        summary
          ? `Past verified tool result (do not imitate): ${title} → ${summary}`
          : `Past tool result: ${title}`
      );
    } else if (event.kind === 'subagent_text') {
      flushAssistant();
      const text =
        typeof asRecord(event.payload).text === 'string'
          ? (asRecord(event.payload).text as string)
          : '';
      if (text) push('assistant', text);
    }
  }
  flushAssistant();
  return messages;
}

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

/* ------------------------------------------------------------------ */
/* 回合                                                                */
/* ------------------------------------------------------------------ */

export interface DirectorPlanningTurnParams {
  userId: string;
  storyId: string;
  sessionId: string;
  sessionLastSeq: number;
  agentModel: string;
  autoMode?: DirectorAgentAutoMode | null;
  productionSettings?: unknown;
  text: string;
  references?: DirectorChatReference[];
  attachments?: DirectorChatAttachment[];
  answersAskId?: string;
  uiBlock?: AgentUiBlockSubmission;
  autoContinue?: boolean;
  resume?: { gateId: string; note: string };
  /** 用户界面的产品语言(en / zh);缺省 = 跟随用户的书写语言。 */
  locale?: string;
  preAppended?: { lastSeq: number };
  turnStartedAt?: number;
  apiKey: string;
  baseUrl?: string;
}

/** 测试接线:图测试注入 scripted model;生产 dispatcher 不传(走 OpenRouter)。 */
export interface DirectorPlanningTurnDeps {
  chatModel?: (modelId: string) => LanguageModel;
}

interface SpendLine {
  label: string;
  credits: number;
  jobId: string;
}

/** 开场卡提交(Action: confirm_film_settings)→ 写 story 画幅 + 对白语言。 */
async function applyFilmSettingsAnswer(
  userId: string,
  storyId: string,
  uiBlock: AgentUiBlockSubmission | undefined
): Promise<void> {
  const payload = uiBlock?.resumePayload as
    | { action?: unknown; values?: Record<string, unknown> }
    | undefined;
  if (payload?.action !== 'confirm_film_settings') return;
  const aspect = DirectorAspectRatio.safeParse(payload.values?.aspect_ratio);
  const language = payload.values?.dialogue_language;
  const patch = {
    ...(aspect.success ? { aspectRatio: aspect.data } : {}),
    ...(typeof language === 'string' && language.trim()
      ? { dialogueLanguage: language.trim().slice(0, 20) }
      : {}),
  };
  if (Object.keys(patch).length === 0) return;
  await patchDirectorStoryRenderLock(userId, storyId, patch);
}

/**
 * 分镜方案卡提交(Action: confirm_storyboard_plan)→ 写 story.storyboard_plan
 * (0148,LQW-326)。与开场卡同理确定性落库:分镜师与出片工具读到的都是已保存的
 * 方案,不靠模型复述。形状不合法(缺键/超长)就不写,按未选处理。
 */
async function applyStoryboardPlanAnswer(
  userId: string,
  storyId: string,
  uiBlock: AgentUiBlockSubmission | undefined
): Promise<void> {
  const payload = uiBlock?.resumePayload as
    | { action?: unknown; values?: Record<string, unknown> }
    | undefined;
  if (payload?.action !== 'confirm_storyboard_plan') return;
  const plan = DirectorStoryboardPlan.safeParse({
    mode: payload.values?.mode,
    videoModelSlug: payload.values?.model,
    resolution: payload.values?.resolution,
  });
  if (!plan.success) return;
  await setDirectorStoryboardPlan(userId, storyId, plan.data);
}

export async function runDirectorPlanningTurn(
  params: DirectorPlanningTurnParams,
  deps?: DirectorPlanningTurnDeps
): Promise<DirectorAgentTurnResult | null> {
  const { userId, storyId, sessionId } = params;

  /*
   * 快照健康探针:graph_state 损坏(脏写/截断/版本漂移)或列缺失时,这一棒
   * 按「无快照」从头规划 —— 会话读面与聊天不受影响(设计稿 §4 末「失败
   * 容忍」)。快照只存业务 ID 指针,丢弃它不丢业务数据:挂着的报价行照常
   * 按 TTL 过期,消息历史仍从事件日志重建。
   */
  const snapshotRead = await readPlanningGraphState(userId, sessionId);
  if (snapshotRead.outcome === 'corrupt') {
    console.warn('[planning] graph_state corrupt — starting from a fresh plan');
  }
  const snapshot = snapshotRead.outcome === 'ok' ? snapshotRead.state : null;

  /* 续跑门的 resume 值:这条消息答的正是快照里挂着的那道门。 */
  const gateResume: PlanningGateResume | null =
    snapshot?.pendingGate && params.answersAskId === snapshot.pendingGate.askId
      ? {
          askId: snapshot.pendingGate.askId,
          answer: params.uiBlock
            ? JSON.stringify(params.uiBlock.resumePayload ?? params.text)
            : params.text,
        }
      : null;

  /* 回合截止与中止器:与 legacy 同一形状(LLM 流与作业轮询器共用一个信号)。 */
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

  const priorEventsAll = await listDirectorAgentEvents(
    userId,
    sessionId,
    Math.max(0, params.sessionLastSeq - HISTORY_EVENTS_MAX)
  );
  const priorEvents = params.preAppended
    ? priorEventsAll.filter((event) => event.seq <= params.sessionLastSeq)
    : priorEventsAll;

  /* 接力簿记:显式标志 + 哨兵文本 = 客户端自动续跑,hop 由服务端自己数。 */
  const isContinuation =
    params.autoContinue === true &&
    params.text.trim() === DIRECTOR_AGENT_CONTINUE_TEXT;
  const hop = isContinuation ? priorHopFromEvents(priorEvents) + 1 : 0;
  const canRelay = hop < MAX_AUTO_HOPS;

  const appended = params.preAppended
    ? { lastSeq: params.preAppended.lastSeq }
    : await appendDirectorAgentEvents(userId, sessionId, [
        {
          kind: 'user_message',
          payload: {
            text: params.uiBlock ? params.uiBlock.displayText : params.text,
            ...(isContinuation ? { hidden: true, hop } : {}),
            ...(params.answersAskId
              ? { answersAskId: params.answersAskId }
              : {}),
            ...(params.uiBlock
              ? { resumePayload: params.uiBlock.resumePayload }
              : {}),
            ...(params.references?.length
              ? { references: params.references }
              : {}),
            ...(params.attachments?.length
              ? { attachments: params.attachments }
              : {}),
          },
        },
      ]);
  if (!appended) return null;

  let stopRequestedAt = 0;
  const stopWatch = setInterval(() => {
    void readDirectorAgentTurnStop(userId, sessionId)
      .then((signal) => {
        if (signal.stopRequestedAt <= 0) return;
        if (signal.stopRequestedAt < signal.turnStartedAt) return;
        stopRequestedAt = signal.stopRequestedAt;
        clearInterval(stopWatch);
        turnAbort.abort(new Error('stopped by user'));
      })
      .catch(() => undefined);
  }, STOP_POLL_MS);

  const heartbeat =
    params.turnStartedAt && params.turnStartedAt > 0
      ? setInterval(() => {
          void touchDirectorAgentTurn(
            userId,
            sessionId,
            params.turnStartedAt as number
          )
            .then((stillOurs) => {
              if (stillOurs) return;
              console.warn('[planning] turn lock lost mid-turn');
              turnAbort.abort(new Error('turn lock lost'));
            })
            .catch(() => undefined);
        }, TURN_HEARTBEAT_MS)
      : null;

  const messageId = `msg_${getUuid()}`;
  const pending: DirectorAgentEventInput[] = [];
  const verifiedJobIds = new Set<string>();
  let lastSeq = appended.lastSeq;

  let commitChain: Promise<void> = Promise.resolve();
  const commit = (): Promise<void> => {
    commitChain = commitChain
      .catch(() => undefined)
      .then(async () => {
        if (pending.length === 0) return;
        const batch = pending.splice(0, pending.length);
        const committed = await appendDirectorAgentEvents(
          userId,
          sessionId,
          batch
        );
        if (committed && committed.lastSeq > lastSeq)
          lastSeq = committed.lastSeq;
      });
    return commitChain;
  };

  /* 回合级状态:工具置位,节点与终点事件读。 */
  let terminateTurn = false;
  const askIds: string[] = [];
  const spend: SpendLine[] = [];

  const preparationAbort = new AbortController();
  const interruptPreparation = () =>
    preparationAbort.abort(turnAbort.signal.reason);
  turnAbort.signal.addEventListener('abort', interruptPreparation, {
    once: true,
  });
  if (turnAbort.signal.aborted) interruptPreparation();
  const preparationTimer = setTimeout(
    () =>
      preparationAbort.abort(
        new Error('Preparing this production took too long. Please try again.')
      ),
    60_000
  );

  try {
    pending.push({
      kind: 'status',
      payload: { title: 'Preparing your production…' },
      messageId,
    });
    await commit();

    /* 艺术总监开场卡的回答(影片比例 + 对白语言)确定性落库,不靠模型再调
       一次 set_project_settings —— 之后所有角色读到的都是已保存的设定。 */
    await applyFilmSettingsAnswer(userId, storyId, params.uiBlock).catch(
      (err) => console.error('[planning] film settings apply failed', err)
    );
    /* 分镜方案卡的回答(模型 + 清晰度 + 多图参考/宫格图)同理确定性落库。 */
    await applyStoryboardPlanAnswer(userId, storyId, params.uiBlock).catch(
      (err) => console.error('[planning] storyboard plan apply failed', err)
    );

    const state0 = await prepareWithSignal(
      () => readDirectorProjectState(userId, storyId),
      preparationAbort.signal
    );
    if (!state0) throw new Error('story vanished');
    const productionParsed = DirectorProductionSettings.safeParse(
      params.productionSettings
    );
    const production = productionParsed.success ? productionParsed.data : null;
    const allowance = await remainingDirectorProductionCredits(
      userId,
      storyId,
      production
    );
    if (allowance !== null && allowance < AGENT_TURN_MIN_CREDITS) {
      throw new Error(
        'Production limit reached. Your results are saved; review the production settings to continue.'
      );
    }
    let productionBudgetReached = false;

    const videoPools = await prepareWithSignal(
      () =>
        Promise.all([
          fetchVideoModelCatalog('video.t2v').catch(() => []),
          fetchVideoModelCatalog('video.i2v').catch(() => []),
        ]),
      preparationAbort.signal
    );
    clearTimeout(preparationTimer);
    turnAbort.signal.removeEventListener('abort', interruptPreparation);
    const toPoolEntry = (
      model: {
        slug: string;
        name: string;
        credits: number;
        unit: string;
        durations: number[];
        resolutions: readonly string[];
        t2vAspectRatios: string[];
        i2vAspectRatios?: string[];
        audio?: boolean;
        creditsByVariant?: Record<string, number>;
        referenceVideo?: {
          maxImages: number;
          resolutions: string[];
          durations?: number[];
          engine?: string;
        };
      },
      lane: 't2v' | 'i2v'
    ): VideoPoolEntry => ({
      slug: model.slug,
      name: model.name,
      credits: model.credits,
      unit: model.unit,
      durations: [...model.durations],
      resolutions: [...model.resolutions],
      aspectRatios: [
        ...(lane === 'i2v'
          ? (model.i2vAspectRatios ?? [])
          : model.t2vAspectRatios),
      ],
      audio: model.audio ?? false,
      ...(model.creditsByVariant
        ? { creditsByVariant: model.creditsByVariant }
        : {}),
      /*
       * 多图参考能力(LQW-326):只在 t2v 面、目录确认 ref2v 路由在线时透传。
       * 带参考的时长未单独登记 = 与文生同档(LQW-325 的 seedance-2.5 即如此)。
       * 带专有引擎契约的(minimax-h3)不进分镜段通道。
       */
      ...(lane === 't2v' &&
      model.referenceVideo &&
      !model.referenceVideo.engine &&
      model.referenceVideo.maxImages > 0
        ? {
            reference: {
              maxImages: model.referenceVideo.maxImages,
              resolutions: [...model.referenceVideo.resolutions],
              durations: [
                ...(model.referenceVideo.durations ?? model.durations),
              ],
            },
          }
        : {}),
    });
    const pools = {
      t2v: videoPools[0].map((model) => toPoolEntry(model, 't2v')),
      i2v: videoPools[1].map((model) => toPoolEntry(model, 'i2v')),
    };

    for (const event of priorEvents) {
      if (event.kind !== 'tool_end' && event.kind !== 'media') continue;
      const receipt = asRecord(event.payload);
      for (const id of directorReceiptJobIds(receipt.summary ?? receipt)) {
        verifiedJobIds.add(id);
      }
    }
    const history = historyFromEvents(priorEvents);
    const waiter = createTurnJobWaiter(userId, turnAbort.signal);
    let aspectLock: string | null = state0.story.aspectRatio;

    /* ---------------------------------------------------------------- */
    /* 工具上下文(与 legacy 同一份装配;图模式废弃 enable_tools —— 工具    */
    /* 子集由图静态授权,设计稿 §9)                                       */
    /* ---------------------------------------------------------------- */

    const recordSpend = (outcome: DirectorSubmitOutcome) => {
      if (!outcome.ok || !outcome.jobId) return;
      if (typeof outcome.credits !== 'number') return;
      if (spend.some((line) => line.jobId === outcome.jobId)) return;
      spend.push({
        label: outcome.modelName ?? 'Generation',
        credits: outcome.credits,
        jobId: outcome.jobId,
      });
    };
    const dropSpend = (jobId: string) => {
      for (let i = spend.length - 1; i >= 0; i -= 1) {
        if (spend[i].jobId === jobId) spend.splice(i, 1);
      }
    };

    /* 余额闸:与 legacy 同一形态(一回合一道门、置 terminateTurn、不挂
       autoContinue),便签 pendingResume 是续跑授权源。 */
    const creditGates: string[] = [];
    const raiseCreditGate = async (opts: {
      note: string;
      requiredCredits?: number;
    }): Promise<void> => {
      if (creditGates.length > 0) return;
      const gateId = `gate_${getUuid()}`;
      creditGates.push(gateId);
      terminateTurn = true;
      const available = await getCreditSummary(userId)
        .then((summary) => summary.availableCredits)
        .catch(() => null);
      const note = opts.note.slice(0, 300);
      const required =
        typeof opts.requiredCredits === 'number'
          ? Math.max(0, Math.ceil(opts.requiredCredits))
          : null;
      const resumeAt = (required ?? 0) + AGENT_TURN_MIN_CREDITS;
      pending.push({
        kind: 'ui_block',
        payload: {
          blockType: 'credit_topup_gate',
          askId: gateId,
          gateType: 'credit_topup',
          primary: { action: AGENT_GATE_RESUME_ACTION, label: 'Continue' },
          ...(required !== null ? { requiredCredits: required } : {}),
          resumeAtCredits: resumeAt,
          ...(available !== null
            ? { availableCredits: Math.max(0, Math.floor(available)) }
            : {}),
          note,
        },
        messageId,
      });
      await commit();
      await writeDirectorAgentPendingResume(userId, sessionId, {
        gateId,
        kind: 'credit_topup',
        ...(required !== null ? { requiredCredits: required } : {}),
        resumeAtCredits: resumeAt,
        note,
        messageId,
        createdAt: Date.now(),
      }).catch((err) => {
        console.error('[planning] pendingResume write failed', err);
      });
    };

    const failSubmit = async (
      outcome: DirectorSubmitOutcome,
      note: string
    ): Promise<{ ok: false; error: string; message: string }> => {
      if (outcome.error === 'budget_limit') {
        productionBudgetReached = true;
        terminateTurn = true;
        return {
          ok: false,
          error: 'budget_limit',
          message: outcome.message ?? 'Production spending limit reached.',
        };
      }
      if (outcome.error === 'insufficient_credits') {
        await raiseCreditGate({
          note,
          ...(typeof outcome.credits === 'number'
            ? { requiredCredits: outcome.credits }
            : {}),
        });
        return {
          ok: false,
          error: 'insufficient_credits',
          message:
            'the user is out of credits for this step. A top-up card is already on screen and your progress is saved — do NOT retry, do NOT switch to a cheaper engine behind their back. Stop here; say in one short line what is waiting to be finished.',
        };
      }
      return {
        ok: false,
        error: outcome.error ?? 'upstream',
        message: outcome.message ?? 'submit failed',
      };
    };

    const emitMediaKeys = (
      kind: 'image' | 'video' | 'audio',
      keys: string[],
      meta: MediaMeta = {}
    ) => {
      if (keys.length === 0) return;
      pending.push({
        kind: 'media',
        payload: {
          kind,
          keys,
          ...(meta.model ? { model: meta.model } : {}),
          ...(meta.toolCallId ? { toolCallId: meta.toolCallId } : {}),
          ...(meta.jobId ? { jobId: meta.jobId } : {}),
        } satisfies AgentMediaPayload,
        messageId,
      });
      void commit();
    };
    const emitMedia = (
      kind: 'image' | 'video' | 'audio',
      urls: string[],
      meta: MediaMeta = {}
    ) =>
      emitMediaKeys(
        kind,
        urls
          .map((url) => r2KeyOf(url))
          .filter((key): key is string => Boolean(key)),
        meta
      );

    const stillRendering = new Set<string>();
    const settling = (jobId: string) => {
      stillRendering.add(jobId);
      return {
        ok: true as const,
        jobId,
        status: 'settling' as const,
        note: 'the job succeeded but its asset is not readable yet — check_generation with this jobId',
      };
    };

    const toolContext: DirectorToolContext = {
      userId,
      storyId,
      messageId,
      approvedSpendQuoteId: isContinuation
        ? (() => {
            for (const event of [...priorEvents].reverse()) {
              const payload = event.payload as {
                hidden?: boolean;
                system?: string;
                quoteId?: string;
              };
              if (event.kind === 'user_message' && !payload?.hidden) break;
              if (
                event.kind === 'status' &&
                payload?.system === 'spend_authorized'
              )
                return payload.quoteId;
            }
            return undefined;
          })()
        : undefined,
      userRequest: isContinuation
        ? (
            [...priorEvents]
              .reverse()
              .find(
                (event) =>
                  event.kind === 'user_message' &&
                  !(event.payload as { hidden?: boolean })?.hidden
              )?.payload as { text?: string } | undefined
          )?.text
        : (params.uiBlock?.displayText ?? params.text),
      signal: turnAbort.signal,
      production,
      state0,
      pools,
      budgetMs,
      waiter,
      stillRendering,
      askIds,
      getAspectLock: () => aspectLock,
      setAspectLock: (value) => {
        aspectLock = value;
      },
      terminateTurn: () => {
        terminateTurn = true;
      },
      commit,
      pushEvent: (event) => {
        pending.push(event);
      },
      recordSpend,
      dropSpend,
      failSubmit,
      emitMedia,
      emitMediaKeys,
      settling,
    };

    /* ---------------------------------------------------------------- */
    /* 图装配与运行                                                      */
    /* ---------------------------------------------------------------- */

    const openrouter = createOpenRouter({
      apiKey: params.apiKey,
      baseURL: params.baseUrl,
      fetch: directorUpstreamFetch({
        signal: turnAbort.signal,
        deadline: turnDeadline,
        onWaiting: async (seconds) => {
          pending.push({
            kind: 'status',
            payload: {
              title: `导演服务暂时繁忙，约${seconds}秒后自动继续，已有进度已保存。`,
            },
            messageId,
          });
          await commit();
        },
      }),
    });
    const model: LanguageModel =
      deps?.chatModel?.(params.agentModel) ??
      openrouter.chat(
        params.agentModel,
        agentBrainChatSettings(params.agentModel)
      );

    const userContent = params.resume
      ? `The user just topped up their credits. You were interrupted mid-task, right at: ${params.resume.note}. Pick that step back up now. Do NOT restart the project and do NOT redo work that already succeeded — call get_project_state (and list_anchors if anchors are involved) first to see what is already done, then carry on from there.`
      : isContinuation
        ? 'Continue exactly where you left off. Do not repeat steps that already succeeded; check the board first if you are unsure what is done.'
        : `${params.uiBlock ? params.uiBlock.modelPromptText : params.text}${contextAppendix(
            params.references,
            params.attachments
          )}`;

    const contextBlock =
      planningContextBlock({
        state0,
        pools,
        production,
        autoMode: params.autoMode,
        canRelay,
        locale: params.locale,
      }) +
      (sessionId === directorEditorSessionId(storyId)
        ? '\nThis is the independent editing assistant. Read the existing timeline and project assets first. Work on the requested cut, timing, filters, captions and audio. Preserve the script and existing selected media. Do not restart production or generate missing shots unless the user explicitly asks; apply the normal quotation and spend confirmation rules to any paid action.'
        : '');

    let inputTokens = 0;
    let outputTokens = 0;
    let sawUsage = false;
    /* 协调态 runner 自己也要读:制作启动门确认后(spend_gate 分支或免确认
       自动确认)报价指针落在 coord.confirmedProductionQuote。 */
    const coord = createPlanningCoordination();
    const graphDeps: PlanningGraphDeps = {
      toolContext,
      model,
      contextBlock,
      coord,
      meterUsage: (usage) => {
        sawUsage = true;
        inputTokens += usage.inputTokens ?? 0;
        outputTokens += usage.outputTokens ?? 0;
      },
      messageId,
      verifiedJobIds,
      maxIterations: MAX_GRAPH_ITERATIONS,
      isTurnTerminated: () => terminateTurn,
      isAwaitingUser: () => askIds.length > 0,
    };
    toolContext.meterUsage = graphDeps.meterUsage;

    const graph = buildPlanningGraph(graphDeps);
    const input = snapshot
      ? {
          ...planningStateInputFromSnapshot(snapshot),
          userInput: userContent,
          gateResume,
        }
      : {
          refs: {
            storyId,
            sessionId,
            planRevisionIds: [],
            productionRunId: null,
          },
          userInput: userContent,
          gateResume,
        };
    /* 历史是给模型的对话上下文;图状态里没有消息(纪律),这里把从事件日志
       重建的对话拼进 userInput 的头部,让 supervisor 看得到最近几轮。 */
    if (history.length > 0) {
      const transcript = history
        .map((message) => `${message.role}: ${message.content}`)
        .join('\n');
      input.userInput = `Conversation so far:\n${transcript}\n\n${userContent}`;
    }

    const output = await graph.invoke(input, {
      configurable: { thread_id: `planning_${sessionId}` },
      recursionLimit: planningRecursionLimit(MAX_GRAPH_ITERATIONS),
    });

    /* interrupt(扣费门):pendingGate 已在状态里;序列化快照落列,终态
       awaiting_user_input —— 用户确认走现有 answersAskId 通道续跑。 */
    const interrupted =
      Array.isArray((output as { __interrupt__?: unknown[] }).__interrupt__) &&
      ((output as { __interrupt__?: unknown[] }).__interrupt__?.length ?? 0) >
        0;
    const pendingGate = output.pendingGate ?? null;

    /*
     * 制作启动门已确认(spend_gate 确认分支,或 supervisor 工具的免确认自动
     * 确认):命令层只在「本剧没有活跃回合」时受理 createProductionRun
     * (ADR 0009 §4.4 互斥,查的是会话锁 scratchpad)—— 所以先停心跳、放
     * 锁,再过 startDirectorProduction;dispatcher 的 finally 会再 release
     * 一次(条件不匹配 → no-op)。requestKey 按 quote id 派生:resume 重放
     * 与重复投递都被命令层的 request_key 查重收敛到同一 run,绝不产生第二
     * 个 run。图自始至终不直调 acceptJob;run 内每步扣费仍由执行权威
     * (production/runtime)逐步过内核闸门。
     */
    let startedProductionRunId: string | null = null;
    if (coord.confirmedProductionQuote) {
      const confirmedQuote = coord.confirmedProductionQuote;
      if (heartbeat) clearInterval(heartbeat);
      await releaseDirectorAgentTurn(
        userId,
        sessionId,
        params.turnStartedAt
      ).catch((err) => {
        console.error(
          '[planning] turn lock release before production start failed',
          err
        );
      });
      const startPayload = ProductionStart.safeParse({
        ...((confirmedQuote.payload ?? {}) as Record<string, unknown>),
        requestKey: `agent-quote-${confirmedQuote.id}`,
      });
      if (!startPayload.success) {
        pending.push({
          kind: 'status',
          payload: {
            error: true,
            title:
              '制作启动规格已失效,制作未启动 —— 请让导演重新出制作确认卡。',
          },
          messageId,
        });
      } else {
        try {
          const run = await startDirectorProduction(
            userId,
            storyId,
            startPayload.data,
            { ownerType: 'user', ownerId: userId }
          );
          startedProductionRunId = run.id;
          pending.push({
            kind: 'status',
            payload: {
              title: `制作运行已启动(${confirmedQuote.totalCredits} 积分预算),渲染在服务端持续推进。`,
            },
            messageId,
          });
        } catch (err) {
          console.error('[planning] production start failed', err);
          pending.push({
            kind: 'status',
            payload: {
              error: true,
              title:
                err instanceof ProductionError
                  ? err.message
                  : '制作启动失败,已确认的预算未被动用 —— 请重新发起。',
            },
            messageId,
          });
        }
      }
      await commit();
    }

    /* interrupt 与回合终点都落快照(快照只含业务 ID 引用 + 有界摘要)。 */
    const snapshotOut = planningSnapshotFromState(output);
    if (startedProductionRunId) {
      snapshotOut.refs = {
        ...snapshotOut.refs,
        productionRunId: startedProductionRunId,
      };
    }
    await writePlanningGraphState(userId, sessionId, snapshotOut).catch(
      (err) => {
        /* 快照写失败不掀桌:下一棒没有快照就从零规划,事件日志仍是真相。 */
        console.error('[planning] graph_state write failed', err);
      }
    );

    const turnUsage = sawUsage ? { inputTokens, outputTokens } : null;
    const remaining = await remainingDirectorProductionCredits(
      userId,
      storyId,
      production
    );
    const billed = await chargeDirectorAgentTurn({
      userId,
      sessionId,
      storyId,
      usage: turnUsage,
      agentModel: params.agentModel,
      ...(remaining !== null ? { maxCredits: remaining } : {}),
    });
    if (
      remaining !== null &&
      remaining - billed.credits < AGENT_TURN_MIN_CREDITS
    ) {
      productionBudgetReached = true;
    }

    const asked = askIds[0] ?? null;
    const gateId = creditGates[0] ?? null;
    const stoppedByUser = stopRequestedAt > 0;
    const aborted = turnAbort.signal.aborted && !stoppedByUser;

    const unfinished =
      !interrupted &&
      (aborted ||
        (output.iterations >= MAX_GRAPH_ITERATIONS && pendingGate === null));
    const autoContinue =
      !asked &&
      !pendingGate &&
      !gateId &&
      !stoppedByUser &&
      !productionBudgetReached &&
      /* 制作 run 已启动:接力回合会被「单活动 run」互斥拒掉,这里直接不挂。 */
      !startedProductionRunId &&
      canRelay &&
      unfinished
        ? {
            reason: aborted
              ? 'turn time budget reached'
              : 'planning iteration budget reached',
            hop: hop + 1,
            resumeAfterMs: stillRendering.size > 0 ? 45_000 : 5_000,
          }
        : null;

    const terminalKind =
      asked || pendingGate || gateId
        ? ('awaiting_user_input' as const)
        : stoppedByUser || productionBudgetReached
          ? ('stopped' as const)
          : ('done' as const);
    if (stoppedByUser) {
      pending.push({
        kind: 'status',
        payload: { title: 'Stopped.' },
        messageId,
      });
    }
    if (productionBudgetReached) {
      pending.push({
        kind: 'status',
        payload: {
          title:
            '下一步预计支出超过本次制作余量，制作已暂停，已有素材与进度已保存。',
        },
        messageId,
      });
    }
    pending.push({
      kind: terminalKind,
      payload: {
        ...(turnUsage ? { usage: turnUsage } : {}),
        credits: billed.credits,
        charged: billed.charged,
        breakdown: spend.map(({ label, credits }) => ({ label, credits })),
        ...(asked ? { awaiting: 'ask', askId: asked } : {}),
        ...(!asked && pendingGate
          ? { awaiting: 'ask', askId: pendingGate.askId }
          : {}),
        ...(gateId ? { awaiting: 'credit_gate', gateId } : {}),
        ...(stoppedByUser
          ? { reason: 'user' as const, requestedAt: stopRequestedAt }
          : {}),
        ...(autoContinue ? { autoContinue } : {}),
      },
      messageId,
    });
    await commit();

    if (!gateId) {
      await clearDirectorAgentPendingResume(userId, sessionId).catch(
        () => undefined
      );
    }
  } catch (err) {
    console.error('[planning] turn failed', err);
    const stoppedByUser = stopRequestedAt > 0;
    pending.push({
      kind: 'status',
      payload: {
        error: !stoppedByUser,
        title: stoppedByUser
          ? 'Stopped.'
          : 'The director hit a snag — try again.',
      },
      messageId,
    });
    pending.push(
      stoppedByUser
        ? {
            kind: 'stopped',
            payload: { reason: 'user', requestedAt: stopRequestedAt },
            messageId,
          }
        : {
            kind: 'error',
            payload: {
              code: 'TURN_FAILED',
              message:
                err instanceof Error
                  ? directorTurnErrorMessage(err.message.slice(0, 500))
                  : 'the turn failed',
            },
            messageId,
          }
    );
    await commit().catch(() => undefined);
  } finally {
    clearTimeout(turnAbortTimer);
    clearTimeout(preparationTimer);
    turnAbort.signal.removeEventListener('abort', interruptPreparation);
    clearInterval(stopWatch);
    if (heartbeat) clearInterval(heartbeat);
    turnAbort.abort();
  }

  return { lastSeq };
}

function prepareWithSignal<T>(
  read: () => Promise<T>,
  signal: AbortSignal
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () =>
      reject(signal.reason ?? new Error('production preparation interrupted'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    const cleanup = () => signal.removeEventListener('abort', abort);
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return read();
      })
      .then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error) => {
          cleanup();
          reject(error);
        }
      );
  });
}
