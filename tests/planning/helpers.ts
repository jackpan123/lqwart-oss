/**
 * tests/planning 的共享基座(M3 图测试,设计稿 §11):
 *
 * - `ScriptedModel`:MockLanguageModelV3 驱动,按系统提示里的 `ROLE: <id>`
 *   标记行寻址角色脚本(supervisor / 各 specialist),每次 doStream 弹出该
 *   角色队列的下一步 —— 图测试据脚本报表断言路由顺序、subagent_* 事件序
 *   列与阶段推进,不打真实 LLM。
 * - PGlite 真实迁移链(0140 在链尾),与 tests/models 同姿态。
 */
import { MockLanguageModelV3 } from 'ai/test';

/** 一个脚本步:纯文本 / 纯工具调用 / 文本+工具调用。 */
export interface ScriptStep {
  text?: string;
  toolCall?: { name: string; input: unknown };
}

export type PlanningScript = Record<string, ScriptStep[]>;

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

let callSeq = 0;

/* 返回类型用缺省泛型(ReadableStream<any>):@ai-sdk/provider 是 ai 的
   传递依赖,pnpm 下不可直接 import 其类型。 */
function stepToStream(step: ScriptStep): ReadableStream {
  const callId = `call_${++callSeq}`;
  return new ReadableStream({
    start(controller) {
      if (step.text) {
        controller.enqueue({ type: 'text-start', id: 't1' });
        controller.enqueue({ type: 'text-delta', id: 't1', delta: step.text });
        controller.enqueue({ type: 'text-end', id: 't1' });
      }
      if (step.toolCall) {
        controller.enqueue({
          type: 'tool-call',
          toolCallId: callId,
          toolName: step.toolCall.name,
          input: JSON.stringify(step.toolCall.input),
        });
      }
      controller.enqueue({
        type: 'finish',
        finishReason: {
          unified: step.toolCall ? 'tool-calls' : 'stop',
          raw: step.toolCall ? 'tool_calls' : 'stop',
        },
        usage: USAGE,
      });
      controller.close();
    },
  });
}

function roleOfPrompt(prompt: unknown): string {
  const text = JSON.stringify(prompt);
  const match = /ROLE: (\w+)/.exec(text);
  return match?.[1] ?? 'unknown';
}

/**
 * scripted model:每角色一份步进队列,doStream 每被调一次弹一步;
 * 队列耗尽后回纯文本(让 supervisor/specialist 自然收尾,不死循环)。
 */
export function createScriptedModel(script: PlanningScript) {
  return new MockLanguageModelV3({
    doStream: async (options) => {
      const role = roleOfPrompt((options as { prompt?: unknown }).prompt);
      const queue = script[role];
      const step = queue && queue.length > 0 ? queue.shift()! : { text: '' };
      return { stream: stepToStream(step) };
    },
  });
}
