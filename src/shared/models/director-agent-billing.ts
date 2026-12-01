/**
 * Director agent 对话计费的域适配器(2026-08-31 抽公共层)。
 *
 * 费率、软闸、兜底价与核销口径全在 agent-turn-billing.ts(与 Agent Ori
 * 共用);这里只钉住 Director 的场景词与流水描述,并把 storyId 带进
 * metadata。
 */
import 'server-only';

import { chargeAgentTurn, type AgentUsage } from './agent-turn-billing';

export {
  AGENT_TURN_FALLBACK_CREDITS,
  AGENT_TURN_MIN_CREDITS,
  agentTokenRates,
  creditsForAgentUsage,
  type AgentUsage,
} from './agent-turn-billing';

/** 本场景专属词 —— 流水读面按它白名单展示。 */
export const DIRECTOR_AGENT_SCENE = 'director_agent';

export async function chargeDirectorAgentTurn(params: {
  userId: string;
  sessionId: string;
  storyId: string;
  usage: AgentUsage | null;
  agentModel: string;
  maxCredits?: number;
}): Promise<{ credits: number; charged: boolean }> {
  return chargeAgentTurn({
    userId: params.userId,
    sessionId: params.sessionId,
    scene: DIRECTOR_AGENT_SCENE,
    description: 'Director Agent',
    usage: params.usage,
    agentModel: params.agentModel,
    maxCredits: params.maxCredits,
    metadata: { storyId: params.storyId },
  });
}
