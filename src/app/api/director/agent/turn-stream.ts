/**
 * 开一棒 agent 回合(`messages` 与 `resume` 两条路由共用)。
 *
 * 2026-10-22 起回合只在执行器跑(LangGraph 规划层,ADR 0010):Worker 只负责
 * 落 user_message 与派发。原来派发不成时的 Worker 内联 NDJSON 流(跑 legacy
 * 单 Agent 引擎)随 legacy 一起退役 —— 图引擎不进 Worker bundle。
 *
 * 客户端协议不变:回 `{accepted:true, dispatched:true, lastSeq}`,客户端据此
 * 进「追终点事件」循环;**事件真相恒来自快照轮询**。派发不成时这里直接落
 * error 终态事件再放锁,客户端照样从轮询里拿到终点。
 */
import { locales } from '@/config/locale';
import { itemJson } from '@/shared/lib/bff-envelope';
import {
  dispatchDirectorAgentTurn,
  type DirectorTurnDispatchPayload,
} from '@/shared/lib/platform-client';
import {
  appendDirectorAgentEvents,
  readDirectorAgentTurnStartedAt,
  releaseDirectorAgentTurn,
} from '@/shared/models/director-agent';
import { appendDirectorTurnUserMessage } from '@/shared/models/director-agent-turn';

/** 客户端报的界面语言:只收站点支持的 locale,其余当没带(agent 跟随用户书写语言)。 */
export function productLocale(value: string | undefined): string | undefined {
  return value && locales.includes(value) ? value : undefined;
}

/**
 * 顺序固定:
 *   1. 路由已抢到锁(claimDirectorAgentTurn 回真)——锁的释放责任从这一刻
 *      起归这里:派发成功归执行器的 finally;派发不成或预落库失败**当场释放**。
 *   2. 预落这条 user_message(气泡立刻出现、WS 立刻推)。
 *   3. 派发到执行器 → 普通 JSON 信封(客户端进追终点事件循环)。
 *   4. 派发不成(执行器不可达 / 载荷被拒)→ 落 status+error 终态事件(与执行器
 *      failTurn 同形状),放锁,仍回同一个 JSON 信封让客户端从轮询拿到终点。
 */
export async function startDirectorAgentTurn(params: {
  userId: string;
  sessionId: string;
  storyId: string;
  sessionLastSeq: number;
  agentModel: string;
  autoMode: unknown;
  productionSettings?: unknown;
  source: string;
  message: Omit<
    DirectorTurnDispatchPayload,
    | 'userId'
    | 'storyId'
    | 'sessionId'
    | 'sessionLastSeq'
    | 'agentModel'
    | 'autoMode'
    | 'productionSettings'
    | 'preAppended'
    | 'turnStartedAt'
  >;
  onValidationFailed: () => Response;
}): Promise<Response> {
  const { userId, sessionId } = params;

  const appended = await appendDirectorTurnUserMessage({
    userId,
    sessionId,
    sessionLastSeq: params.sessionLastSeq,
    text: params.message.text,
    references: params.message.references as never,
    attachments: params.message.attachments as never,
    answersAskId: params.message.answersAskId,
    uiBlock: params.message.uiBlock as never,
    autoContinue: params.message.autoContinue,
  });
  if (!appended) {
    await releaseDirectorAgentTurn(userId, sessionId).catch(() => undefined);
    return params.onValidationFailed();
  }

  const turnStartedAt = await readDirectorAgentTurnStartedAt(userId, sessionId);
  const dispatched = await dispatchDirectorAgentTurn({
    ...params.message,
    userId,
    storyId: params.storyId,
    sessionId,
    sessionLastSeq: params.sessionLastSeq,
    agentModel: params.agentModel,
    autoMode: params.autoMode,
    productionSettings: params.productionSettings,
    preAppended: { lastSeq: appended.lastSeq },
    turnStartedAt,
  });

  if (dispatched !== 'dispatched') {
    console.error(`[${params.source}] director turn dispatch ${dispatched}`);
    const messageId = `msg_dispatch_${turnStartedAt}`;
    await appendDirectorAgentEvents(userId, sessionId, [
      {
        kind: 'status',
        payload: { error: true, title: 'The director hit a snag — try again.' },
        messageId,
      },
      {
        kind: 'error',
        payload: {
          code: 'RUNTIME_UNAVAILABLE',
          message: 'the director runtime is unavailable',
        },
        messageId,
      },
    ]).catch(() => undefined);
    await releaseDirectorAgentTurn(userId, sessionId, turnStartedAt).catch(
      () => undefined
    );
  }

  return itemJson({
    accepted: true,
    dispatched: true,
    lastSeq: appended.lastSeq,
  });
}
