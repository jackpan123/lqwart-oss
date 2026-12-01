/**
 * ui_block 块注册表的公共出口(2026-09-06 编辑器批 G)。
 *
 * 域自己的块(Director 的提问卡 / 评审卡)住在域目录里,只有**域无关**的
 * 块(成片卡)放这里,两个 agent 域共用。
 */
export {
  defineAgentUiBlock,
  matchAgentUiBlock,
  type AgentUiBlockContext,
  type AgentUiBlockEntry,
  type AgentUiBlockMatch,
} from './registry';
export {
  AgentFinalVideoBlock,
  AgentFinalVideoCard,
  AGENT_SEND_TO_EDITOR_MESSAGE,
  agentFinalVideoBlockEntry,
} from './final-video-block';
export {
  AgentCreditGateCard,
  agentCreditGateBlockEntry,
} from './credit-gate-block';
