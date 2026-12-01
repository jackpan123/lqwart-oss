/**
 * supervisor 路由节点(M3,2026-10-17;ADR 0010 §2,设计稿 §3/§9)。
 *
 * 中心辐射:用户消息先进 supervisor,它用三个决策工具(route_to_specialist /
 * finish_turn / ask_user)收口每一次调用 —— 路由可被断言、可被 scripted
 * model 驱动(图测试口径)。specialist 的干活动静走 subagent_* 事件族,
 * supervisor 自己的发言走 `token`(群聊里领衔角色的气泡)。
 *
 * 事件纪律(设计稿 §6.4,不加新 event kind):
 * - 首次入群 → status{system:'agent_joined', agent, invitedBy};
 * - 阶段推进 → agent_progress{stage};
 * - supervisor 文本 → token(过 verifiedDirectorNarration,与 legacy 同口径)。
 */
import { Command, END } from '@langchain/langgraph';
import { stepCountIs, streamText, tool } from 'ai';

import type { AgentRoleId } from '@/shared/contracts/director';
import { verifiedDirectorNarration } from '@/shared/lib/director-narration';
import { unavailableDirectorToolNames } from '@/shared/models/agent-tools/availability';

import {
  assembleSupervisorToolDefinitions,
  resetSupervisorCoordination,
} from './coordination-tools';
import { SUPERVISOR_MAX_STEPS, type PlanningGraphDeps } from './deps';
import type { PlanningStateType, PlanningStateUpdate } from './graph-state';
import { supervisorSystemPrompt } from './prompts';

/** supervisor 看到的当前指令:用户原文 + 上一棒的交棒简报 + 各角色摘要。 */
function supervisorUserMessage(state: PlanningStateType): string {
  const parts: string[] = [`User message:\n${state.userInput}`];
  if (state.handoffRequest) {
    const handoff = state.handoffRequest;
    parts.push(
      `Last handoff — ${handoff.from} reported: ${handoff.summary}\n(reason: ${handoff.reason}; suggested next: ${handoff.to ?? 'you decide'})`
    );
  }
  const notes = Object.entries(state.specialistNotes);
  if (notes.length > 0) {
    parts.push(
      `Specialist notes so far:\n${notes.map(([role, note]) => `- ${role}: ${note}`).join('\n')}`
    );
  }
  if (state.turnSummary) {
    parts.push(`Running summary:\n${state.turnSummary}`);
  }
  return parts.join('\n\n');
}

export function createSupervisorNode(deps: PlanningGraphDeps) {
  return async (state: PlanningStateType): Promise<Command> => {
    const update: PlanningStateUpdate = {};
    /* 开场自动在群(invitedBy:null);入群名单在快照里,跨回合不重复发。 */
    if (!state.invitedAgents.includes('supervisor')) {
      deps.toolContext.pushEvent({
        kind: 'status',
        payload: {
          system: 'agent_joined',
          agent: 'supervisor',
          invitedBy: null,
        },
        messageId: deps.messageId,
      });
      await deps.toolContext.commit();
      update.invitedAgents = ['supervisor'];
    }

    /* 图内循环上限:回合预算耗尽就不再调 LLM,直接收尾 —— runner 据
       iterations 挂 autoContinue(与 legacy 步数触顶同语义)。 */
    if (state.iterations >= deps.maxIterations) {
      return new Command({
        goto: END,
        update: { ...update, currentAgent: 'supervisor' as const },
      });
    }

    resetSupervisorCoordination(deps.coord);
    let loopStop = false;
    const definitions = assembleSupervisorToolDefinitions(
      deps.toolContext,
      deps.coord,
      () => {
        loopStop = true;
      }
    );
    const tools = Object.fromEntries(
      Object.values(definitions).map((definition) => [
        definition.name,
        tool({
          description: definition.description,
          inputSchema: definition.parameters,
          execute: definition.execute,
        }),
      ])
    );

    let buffer = '';
    let hasNarrated = false;
    const flushBuffer = () => {
      if (!buffer) return;
      if (buffer.trim()) hasNarrated = true;
      deps.toolContext.pushEvent({
        kind: 'token',
        payload: {
          text: verifiedDirectorNarration(buffer, deps.verifiedJobIds),
        },
        messageId: deps.messageId,
      });
      buffer = '';
    };

    try {
      const result = streamText({
        model: deps.model,
        maxOutputTokens: 4096,
        system: supervisorSystemPrompt(
          deps.contextBlock,
          unavailableDirectorToolNames(deps.toolContext.state0.catalog)
        ),
        messages: [{ role: 'user', content: supervisorUserMessage(state) }],
        tools,
        stopWhen: [
          stepCountIs(SUPERVISOR_MAX_STEPS),
          () => loopStop || deps.isTurnTerminated(),
        ],
        abortSignal: deps.toolContext.signal,
      });
      for await (const part of result.fullStream) {
        const kind = (part as { type: string }).type;
        if (kind === 'text-delta') {
          buffer +=
            (part as { text?: string; textDelta?: string }).text ??
            (part as { textDelta?: string }).textDelta ??
            '';
        } else if (kind === 'finish-step') {
          flushBuffer();
          const step = part as {
            usage?: { inputTokens?: number; outputTokens?: number };
          };
          if (step.usage) deps.meterUsage(step.usage);
        } else if (kind === 'error') {
          throw (
            (part as { error?: unknown }).error ?? new Error('stream error')
          );
        }
        /* tool-call/tool-result 不在 supervisor 层落事件:ask_user 的卡片
           由工具 execute 自己落 ui_block(与 legacy 同),路由决策工具是
           图内部机制,不是用户可见的干活动静。 */
      }
      flushBuffer();
      await deps.toolContext.commit();
    } catch {
      /* 流被中止(硬超时/用户按停):已落的文本都算数,交给 runner 的收尾
         路径决定终态 —— 这里不再路由。 */
      flushBuffer();
      await deps.toolContext.commit().catch(() => undefined);
      return new Command({
        goto: END,
        update: { ...update, currentAgent: 'supervisor' as const },
      });
    }

    /* supervisor 落了制作启动卡(production_run 报价)→ spend_gate 节点
       interrupt()(与 specialist 的 spend 卡同一出口,设计稿 §7)。 */
    if (deps.coord.pendingGate) {
      return new Command({
        goto: 'spend_gate',
        update: {
          ...update,
          currentAgent: 'supervisor' as const,
          pendingGate: deps.coord.pendingGate,
        },
      });
    }

    /* ask_user 落了卡 → 本回合到此为止(终态 awaiting_user_input)。 */
    if (deps.isAwaitingUser() || deps.isTurnTerminated()) {
      return new Command({
        goto: END,
        update: { ...update, currentAgent: 'supervisor' as const },
      });
    }

    const decision = deps.coord.decision;
    if (decision?.type === 'route') {
      const target: AgentRoleId = decision.agent;
      if (!state.invitedAgents.includes(target)) {
        /* 「@总导演 邀请 @角色设计师 加入了群聊」。 */
        deps.toolContext.pushEvent({
          kind: 'status',
          payload: {
            system: 'agent_joined',
            agent: target,
            invitedBy: 'supervisor',
          },
          messageId: deps.messageId,
        });
        update.invitedAgents = [
          ...((update.invitedAgents as AgentRoleId[] | undefined) ?? []),
          target,
        ];
      }
      if (decision.stage !== state.stage) {
        deps.toolContext.pushEvent({
          kind: 'agent_progress',
          payload: { stage: decision.stage },
          messageId: deps.messageId,
        });
        update.stage = decision.stage;
      }
      await deps.toolContext.commit();
      return new Command({
        goto: target,
        update: {
          ...update,
          currentAgent: target,
          currentTask: decision.task,
          iterations: 1,
        },
      });
    }

    // A tool-only finish must still give the user a visible completion receipt.
    if (decision?.type === 'finish' && !hasNarrated) {
      deps.toolContext.pushEvent({
        kind: 'token',
        payload: {
          text: verifiedDirectorNarration(
            decision.summary,
            deps.verifiedJobIds
          ),
        },
        messageId: deps.messageId,
      });
      await deps.toolContext.commit();
    }

    /* finish_turn 或纯文本收尾(模型没调决策工具 = 它说完了)。 */
    return new Command({
      goto: END,
      update: { ...update, currentAgent: 'supervisor' as const },
    });
  };
}
