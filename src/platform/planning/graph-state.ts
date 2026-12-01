/**
 * LangGraph 规划层的图状态(ADR 0010 §2/§4,设计稿 §4;M3,2026-10-17)。
 *
 * 纪律(checkpoint 只引用业务 ID):
 * - channel 里只放**业务 ID 引用 + 有界摘要 + stage + pendingGate**,
 *   不复制业务状态 —— 步骤状态权威仍是 director_production_run/step,
 *   资金权威仍是 kernel accept + credit reservation;
 * - 消息历史**不进**图状态:完整历史永远从事件日志重建
 *   (director-agent-turn.ts 的 historyFromEvents 同款口径),图状态里只有
 *   本回合增量的滚动摘要(turnSummary ≤4000 字);
 * - 持久化不走 LangGraph PostgresSaver(那会成为第二份消息真相)——
 *   interrupt 与回合终点由 runner 把本文件的快照形状序列化进
 *   `director_agent_session.graph_state`(加性 jsonb 列,迁移 0140)。
 *
 * Annotation.Root 写法按实装的 @langchain/langgraph 1.5.1 校准:
 * 每个 channel 显式 reducer + default;更新语义见各 reducer 注释。
 */
import { Annotation } from '@langchain/langgraph';
import { z } from 'zod';

import { AgentPipelineStage } from '@/shared/contracts/agent-chat';
import { AGENT_ROLE_IDS, AgentRoleId } from '@/shared/contracts/director';

/* ------------------------------------------------------------------ */
/* 有界常量(影子状态防爆:设计稿 §12 风险 3)                            */
/* ------------------------------------------------------------------ */

/** turnSummary 滚动摘要上限(字符)。 */
export const PLANNING_TURN_SUMMARY_MAX = 4000;
/** 单个 specialist 的产物摘要上限(字符)。 */
export const PLANNING_SPECIALIST_NOTE_MAX = 2000;
/** 名册 8 个 id(supervisor + 六对话 specialist + editor 保留项),invitedAgents 不超此数。 */
export const PLANNING_INVITED_MAX = AGENT_ROLE_IDS.length;
/** refs.planRevisionIds 上限(只放指针,仍要防爆)。 */
export const PLANNING_REFS_MAX = 40;

/** 待答闸门:只存两个指针,闸门业务真相在 director_spend_quote 行里。 */
export const PlanningPendingGate = z.object({
  askId: z.string().min(1).max(64),
  quoteId: z.string().min(1).max(64),
  kind: z.enum(['spend', 'production_run']),
});
export type PlanningPendingGate = z.infer<typeof PlanningPendingGate>;

/** 业务 ID 引用集(全部是指针)。 */
export const PlanningRefs = z.object({
  storyId: z.string().min(1),
  sessionId: z.string().min(1),
  /** ShotSpec/ScenePlan/anchor version 等业务 revision id(追加去重,有界)。 */
  planRevisionIds: z.array(z.string().min(1).max(64)).max(PLANNING_REFS_MAX),
  productionRunId: z.string().min(1).max(64).nullable(),
});
export type PlanningRefs = z.infer<typeof PlanningRefs>;

/* ------------------------------------------------------------------ */
/* 持久化快照(zod 收口;损坏 → runner 从头规划,不 500)               */
/* ------------------------------------------------------------------ */

export const PLANNING_GRAPH_STATE_VERSION = 1;

/**
 * 落列的就是这个形状。**不含**消息历史、不含 gateResume(瞬态续跑值)、
 * 不含 iterations(回合内簿记)。
 */
export const PlanningGraphSnapshot = z.object({
  version: z.literal(PLANNING_GRAPH_STATE_VERSION),
  stage: AgentPipelineStage,
  currentAgent: AgentRoleId.nullable(),
  invitedAgents: z.array(AgentRoleId).max(PLANNING_INVITED_MAX),
  pendingGate: PlanningPendingGate.nullable(),
  refs: PlanningRefs,
  specialistNotes: z.record(
    z.string(),
    z.string().max(PLANNING_SPECIALIST_NOTE_MAX)
  ),
  turnSummary: z.string().max(PLANNING_TURN_SUMMARY_MAX),
});
export type PlanningGraphSnapshot = z.infer<typeof PlanningGraphSnapshot>;

/* ------------------------------------------------------------------ */
/* channel reducer                                                     */
/* ------------------------------------------------------------------ */

const lastWins = <T>(fallback: T) =>
  Annotation<T>({ reducer: (_prev, next) => next, default: () => fallback });

/** specialist 交棒建议(handoff 工具写入,supervisor 读;supervisor 仍做最终决定)。 */
export interface PlanningHandoff {
  from: AgentRoleId;
  to: AgentRoleId | null;
  reason: string;
  summary: string;
}

/** 续跑瞬态:resume 回合由 runner 注入,spend_gate 节点一次性消费,不落快照。 */
export interface PlanningGateResume {
  askId: string;
  /** 用户的回答原文(确认/稍等语义由 M4 门接线解释)。 */
  answer: string;
}

export const PlanningState = Annotation.Root({
  /** 有界滚动摘要:specialist 每棒把产物摘要接上,超长截尾保留最近内容。 */
  turnSummary: Annotation<string>({
    reducer: (prev, next) => {
      const merged =
        next.startsWith(prev) || prev.length === 0 ? next : `${prev}\n${next}`;
      return merged.length > PLANNING_TURN_SUMMARY_MAX
        ? merged.slice(merged.length - PLANNING_TURN_SUMMARY_MAX)
        : merged;
    },
    default: () => '',
  }),
  stage: lastWins<z.infer<typeof AgentPipelineStage>>('overview'),
  currentAgent: lastWins<z.infer<typeof AgentRoleId> | null>(null),
  /** 已「入群」名单(驱动 status{system:'agent_joined'} 系统消息):并集、有界。 */
  invitedAgents: Annotation<z.infer<typeof AgentRoleId>[]>({
    reducer: (prev, next) => {
      const merged = [...prev];
      for (const role of next) {
        if (!merged.includes(role) && merged.length < PLANNING_INVITED_MAX) {
          merged.push(role);
        }
      }
      return merged;
    },
    default: () => [],
  }),
  pendingGate: lastWins<PlanningPendingGate | null>(null),
  refs: Annotation<PlanningRefs>({
    reducer: (prev, next) => {
      const ids = [...prev.planRevisionIds];
      for (const id of next.planRevisionIds ?? []) {
        if (!ids.includes(id) && ids.length < PLANNING_REFS_MAX) ids.push(id);
      }
      return {
        storyId: next.storyId ?? prev.storyId,
        sessionId: next.sessionId ?? prev.sessionId,
        planRevisionIds: ids,
        productionRunId: next.productionRunId ?? prev.productionRunId,
      };
    },
    default: () => ({
      storyId: '',
      sessionId: '',
      planRevisionIds: [],
      productionRunId: null,
    }),
  }),
  /** 各角色产物摘要(有界,合并写)。 */
  specialistNotes: Annotation<Record<string, string>>({
    reducer: (prev, next) => {
      const merged = { ...prev };
      for (const [role, note] of Object.entries(next)) {
        merged[role] =
          note.length > PLANNING_SPECIALIST_NOTE_MAX
            ? note.slice(note.length - PLANNING_SPECIALIST_NOTE_MAX)
            : note;
      }
      return merged;
    },
    default: () => ({}),
  }),
  /* ---------------- 以下为回合内瞬态 channel,不落快照 ---------------- */
  /** 本回合的用户指令(resume/接力已翻译成指令文本)。 */
  userInput: lastWins(''),
  /** 本回合 supervisor 派给当前 specialist 的任务一句话。 */
  currentTask: lastWins(''),
  /** supervisor 路由计数(回合内图循环上限簿记,reducer 累加)。 */
  iterations: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  handoffRequest: lastWins<PlanningHandoff | null>(null),
  gateResume: lastWins<PlanningGateResume | null>(null),
});

export type PlanningStateType = typeof PlanningState.State;
export type PlanningStateUpdate = typeof PlanningState.Update;

/** 从invoke 输出里挑出快照 channel(瞬态 channel 不落)。 */
export function planningSnapshotFromState(
  state: PlanningStateType
): PlanningGraphSnapshot {
  return {
    version: PLANNING_GRAPH_STATE_VERSION,
    stage: state.stage,
    currentAgent: state.currentAgent,
    invitedAgents: state.invitedAgents,
    pendingGate: state.pendingGate,
    refs: state.refs,
    specialistNotes: state.specialistNotes,
    turnSummary: state.turnSummary,
  };
}

/** 快照 → 续跑回合的 invoke 初始更新(叠加 userInput / gateResume 由 runner 补)。 */
export function planningStateInputFromSnapshot(
  snapshot: PlanningGraphSnapshot
): PlanningStateUpdate {
  return {
    stage: snapshot.stage,
    currentAgent: snapshot.currentAgent,
    invitedAgents: snapshot.invitedAgents,
    pendingGate: snapshot.pendingGate,
    refs: snapshot.refs,
    specialistNotes: snapshot.specialistNotes,
    turnSummary: snapshot.turnSummary,
    iterations: 0,
  };
}
