/**
 * 图节点的回合依赖(M3,2026-10-17)。节点闭包经 buildPlanningGraph(deps)
 * 拿到这一份 —— 与 legacy 引擎的回合闭包同一批东西(事件落库口、工具
 * 上下文、usage 计量),只是显式成参数。
 */
import type { LanguageModel } from 'ai';

import type { DirectorToolContext } from '@/shared/models/agent-tools/common';

import type { PlanningCoordination } from './coordination-tools';

export interface PlanningGraphDeps {
  /** 业务工具的事件/spend  plumbing(与 legacy 回合同一份装配)。 */
  toolContext: DirectorToolContext;
  /** supervisor 与 specialist 共用的聊天模型(测试注入 scripted model)。 */
  model: LanguageModel;
  /** 项目 brief/overview/目录块(进双方系统提示)。 */
  contextBlock: string;
  /** 协调工具与图节点共用的协调态(handoff/门/路由决策)。 */
  coord: PlanningCoordination;
  /** 逐步累加 usage,回合末由 runner 一次性计费(与 legacy 同口径)。 */
  meterUsage(usage: { inputTokens?: number; outputTokens?: number }): void;
  /** 本回合助手消息 id(subagent_* 与 token 事件的归属)。 */
  messageId: string;
  /** 已核实 jobId 集(narration 校验,与 legacy 同一集合)。 */
  verifiedJobIds: Set<string>;
  /** 回合内 supervisor 路由次数上限(图防爆循环,独立于接力 hop 上限)。 */
  maxIterations: number;
  /** 工具置位了回合终止(ask_user / present_cast_review / 余额门)。 */
  isTurnTerminated(): boolean;
  /** 本回合落下了提问/审片/报价卡(终态 = awaiting_user_input)。 */
  isAwaitingUser(): boolean;
}

/** specialist 节点内工具环的步数上限(一棒一活,别烧整回合)。 */
export const SPECIALIST_MAX_STEPS = 8;
/** specialist 单步输出上限(大工具入参,如整场 set_scene_plan,要装得下)。 */
export const SPECIALIST_MAX_OUTPUT_TOKENS = 16_384;
/** supervisor 单次调用的步数上限(一次路由决策不该超过两步)。 */
export const SUPERVISOR_MAX_STEPS = 4;
