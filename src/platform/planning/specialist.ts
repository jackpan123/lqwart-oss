/**
 * specialist 节点工厂(M3,2026-10-17;ADR 0010 §2,设计稿 §3/§9)。
 *
 * 每个 specialist = 「该角色系统提示 + 授权工具子集」的一次工具循环,
 * 复用 M2 的共享执行器(assembleSpecialistToolDefinitions:
 * 越权工具不存在于装配结果,模型硬调会被 SDK 以 NoSuchTool 拒,且
 * execute 绝不 throw 由 guardTool 兜底)。
 *
 * 活动落既有 subagent_* 事件族(词表内 kind,零新增):
 *   subagent_start → subagent_tool_start/end × N → subagent_text → subagent_end
 * parentToolCallId = 本次 specialist 活动的 runId(渲染端按它折叠执行详情卡)。
 */
import { Command, END } from '@langchain/langgraph';
import { stepCountIs, streamText, tool } from 'ai';

import { directorReceiptJobIds } from '@/shared/lib/director-narration';
import { getUuid } from '@/shared/lib/hash';

import {
  assembleSpecialistToolDefinitions,
  type SpecialistRoleId,
} from './coordination-tools';
import {
  SPECIALIST_MAX_OUTPUT_TOKENS,
  SPECIALIST_MAX_STEPS,
  type PlanningGraphDeps,
} from './deps';
import type { PlanningStateType, PlanningStateUpdate } from './graph-state';
import { specialistSystemPrompt } from './prompts';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/** 工具结果压成一行给摘要用(与 legacy 历史重放同款的紧凑口径)。 */
function compactJson(value: unknown, max = 300): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? '';
  } catch {
    text = '';
  }
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function summarizeToolOutput(output: unknown): { ok: number; failed: number } {
  const record = asRecord(output);
  if (Array.isArray(record.results)) {
    const results = record.results as { ok?: unknown }[];
    return {
      ok: results.filter((r) => r.ok === true).length,
      failed: results.filter((r) => r.ok !== true).length,
    };
  }
  if (record.ok === false) return { ok: 0, failed: 1 };
  return { ok: 1, failed: 0 };
}

function specialistUserMessage(state: PlanningStateType): string {
  return [
    `Task from the director: ${state.currentTask || state.userInput}`,
    state.userInput &&
    state.currentTask &&
    state.userInput !== state.currentTask
      ? `\nOriginal user message:\n${state.userInput}`
      : '',
    state.turnSummary ? `\nRunning summary:\n${state.turnSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function createSpecialistNode(
  role: SpecialistRoleId,
  deps: PlanningGraphDeps
) {
  return async (state: PlanningStateType): Promise<Command> => {
    const runId = `spn_${getUuid()}`;
    deps.toolContext.pushEvent({
      kind: 'subagent_start',
      payload: {
        parentToolCallId: runId,
        subagentName: role,
        ...(state.currentTask ? { runLabel: state.currentTask } : {}),
        runId,
      },
      messageId: deps.messageId,
    });
    await deps.toolContext.commit();

    let loopStop = false;
    const definitions = assembleSpecialistToolDefinitions(
      deps.toolContext,
      role,
      deps.coord,
      () => {
        loopStop = true;
      }
    );
    /*
     * 顺序闸:SDK 一解析出工具调用就开跑 execute,而本节点的流消费者可能
     * 还没读到它前面的那段发言 —— 卡片(ui_block)就会落在发言之前。每个
     * execute 先等消费者读到自己的 tool-call(届时发言已落库),最多等 300ms,
     * 等不到也照跑(顺序次要,工具不能卡死)。
     */
    const consumedCalls = new Set<string>();
    const callWaiters = new Map<string, () => void>();
    const markConsumed = (toolCallId: string) => {
      consumedCalls.add(toolCallId);
      callWaiters.get(toolCallId)?.();
      callWaiters.delete(toolCallId);
    };
    const waitForConsumer = (toolCallId: string | undefined) =>
      !toolCallId || consumedCalls.has(toolCallId)
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              callWaiters.delete(toolCallId);
              resolve();
            }, 300);
            callWaiters.set(toolCallId, () => {
              clearTimeout(timer);
              resolve();
            });
          });
    const tools = Object.fromEntries(
      Object.values(definitions).map((definition) => [
        definition.name,
        tool({
          description: definition.description,
          inputSchema: definition.parameters,
          execute: async (input: unknown, options: { toolCallId?: string }) => {
            await waitForConsumer(options?.toolCallId);
            return definition.execute(input as never, options as never);
          },
        }),
      ])
    );

    const callTitles = new Map<string, { tool: string; title: string }>();
    let text = '';
    let receipts = '';
    let error: string | undefined;
    /* 发言按段落地:每次要调工具前先把已说的话落成一条 subagent_text,*/
    let flushed = 0;
    const flushText = () => {
      const chunk = text.slice(flushed);
      flushed = text.length;
      if (!chunk.trim()) return;
      deps.toolContext.pushEvent({
        kind: 'subagent_text',
        payload: {
          parentToolCallId: runId,
          text: chunk.length > 4000 ? chunk.slice(0, 4000) : chunk,
        },
        messageId: deps.messageId,
      });
    };

    try {
      const result = streamText({
        model: deps.model,
        /* 一份 7 镜的 set_scene_plan 入参(全量 id + 中文走位)就能顶破 4096:
           半截工具调用被丢弃、不报错,supervisor 只会一遍遍重派。 */
        maxOutputTokens: SPECIALIST_MAX_OUTPUT_TOKENS,
        system: specialistSystemPrompt(
          role,
          deps.contextBlock,
          Object.keys(definitions)
        ),
        messages: [{ role: 'user', content: specialistUserMessage(state) }],
        tools,
        stopWhen: [
          stepCountIs(SPECIALIST_MAX_STEPS),
          () => loopStop || deps.isTurnTerminated(),
        ],
        abortSignal: deps.toolContext.signal,
      });
      for await (const part of result.fullStream) {
        const kind = (part as { type: string }).type;
        if (kind === 'text-delta') {
          text +=
            (part as { text?: string; textDelta?: string }).text ??
            (part as { textDelta?: string }).textDelta ??
            '';
        } else if (kind === 'tool-call') {
          flushText();
          const call = part as {
            toolCallId?: string;
            toolName?: string;
            input?: unknown;
          };
          const input = asRecord(call.input);
          const progress = asRecord(input.progress);
          const title =
            typeof progress.title === 'string' && progress.title
              ? progress.title
              : 'Working on the project…';
          const toolName = call.toolName ?? 'tool';
          if (call.toolCallId) {
            callTitles.set(call.toolCallId, { tool: toolName, title });
          }
          deps.toolContext.pushEvent({
            kind: 'subagent_tool_start',
            payload: {
              parentToolCallId: runId,
              ...(call.toolCallId ? { toolCallId: call.toolCallId } : {}),
              tool: toolName,
              progress: input.progress ?? { title },
            },
            messageId: deps.messageId,
          });
          await deps.toolContext.commit();
          if (call.toolCallId) markConsumed(call.toolCallId);
        } else if (kind === 'tool-result' || kind === 'tool-error') {
          const res = part as {
            toolCallId?: string;
            toolName?: string;
            output?: unknown;
            result?: unknown;
            error?: unknown;
          };
          const failedPart =
            kind === 'tool-error'
              ? {
                  error:
                    res.error instanceof Error
                      ? res.error.message
                      : String(res.error ?? 'tool failed'),
                }
              : null;
          const output = failedPart ?? res.output ?? res.result;
          for (const id of directorReceiptJobIds(output)) {
            deps.verifiedJobIds.add(id);
          }
          const meta = (res.toolCallId
            ? callTitles.get(res.toolCallId)
            : undefined) ?? {
            tool: res.toolName ?? 'tool',
            title: res.toolName ?? 'a step',
          };
          const counts = failedPart
            ? { ok: 0, failed: 1 }
            : summarizeToolOutput(output);
          deps.toolContext.pushEvent({
            kind: 'subagent_tool_end',
            payload: {
              parentToolCallId: runId,
              ...(res.toolCallId ? { toolCallId: res.toolCallId } : {}),
              tool: meta.tool,
              title: meta.title,
              success: counts.failed === 0,
            },
            messageId: deps.messageId,
          });
          await deps.toolContext.commit();
          receipts += `${receipts ? '\n' : ''}${meta.title} → ${compactJson(output)}`;
        } else if (kind === 'finish-step') {
          const step = part as {
            usage?: { inputTokens?: number; outputTokens?: number };
            finishReason?: string;
          };
          if (step.usage) deps.meterUsage(step.usage);
          if (step.finishReason === 'length')
            error = `output hit the ${SPECIALIST_MAX_OUTPUT_TOKENS}-token limit before the step finished — any tool call in it was dropped; split the work into smaller calls`;
        } else if (kind === 'error') {
          throw (
            (part as { error?: unknown }).error ?? new Error('stream error')
          );
        }
      }
    } catch (err) {
      error = err instanceof Error ? err.message.slice(0, 500) : 'step failed';
    }

    /* 收尾:最后一次工具调用之后说的话。 */
    flushText();
    deps.toolContext.pushEvent({
      kind: 'subagent_end',
      payload: { parentToolCallId: runId, ...(error ? { error } : {}) },
      messageId: deps.messageId,
    });
    await deps.toolContext.commit();

    const handoff = deps.coord.handoff;
    const summary = (
      handoff?.from === role ? handoff.summary : text || receipts
    ).slice(0, 2000);
    const update: PlanningStateUpdate = {
      currentAgent: role,
      specialistNotes: { [role]: summary || '(no report)' },
      turnSummary: `[${role}] ${summary || (error ? `failed: ${error}` : '(no report)')}`,
      handoffRequest: handoff,
    };

    /* 扣费门已落卡 → spend_gate 节点 interrupt();提问/审片卡(askIds)
       或回合终止标志 → 直接收尾(runner 落 awaiting_user_input)。 */
    if (deps.coord.pendingGate) {
      return new Command({
        goto: 'spend_gate',
        update: { ...update, pendingGate: deps.coord.pendingGate },
      });
    }
    if (deps.isAwaitingUser() || deps.isTurnTerminated() || error) {
      return new Command({ goto: END, update });
    }
    return new Command({ goto: 'supervisor', update });
  };
}
