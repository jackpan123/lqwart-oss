import { streamText, tool } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createAgentToolOrder } from '@/shared/models/agent-tool-order';

describe('agent tool event ordering', () => {
  it('persists a short introduction before a fast tool card in the real SDK stream', async () => {
    const abort = new AbortController();
    const order = createAgentToolOrder(abort.signal);
    const persisted: string[] = [];
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: 'intro' });
            controller.enqueue({
              type: 'text-delta',
              id: 'intro',
              delta: 'Let me check your brief.',
            });
            controller.enqueue({ type: 'text-end', id: 'intro' });
            controller.enqueue({
              type: 'tool-call',
              toolCallId: 'ask-1',
              toolName: 'ask_user',
              input: '{}',
            });
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
              usage: {
                inputTokens: {
                  total: 10,
                  noCache: 10,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 10, text: 10, reasoning: 0 },
              },
            });
            controller.close();
          },
        }),
      }),
    });
    const result = streamText({
      model,
      prompt: 'Create a fashion advert with my reference images.',
      tools: {
        ask_user: tool({
          inputSchema: z.object({}),
          execute: async (_, { toolCallId }) => {
            await order.waitForStart(toolCallId);
            persisted.push('question');
            return { ok: true };
          },
        }),
      },
    });
    let text = '';
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') text += part.text;
      if (part.type === 'tool-call') {
        // Persistence is asynchronous; tool execution must wait for it too.
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
        persisted.push(text, 'tool_start');
        order.didPersistStart(part.toolCallId);
      }
      if (part.type === 'tool-result') persisted.push('tool_end');
    }
    expect(persisted).toEqual([
      'Let me check your brief.',
      'tool_start',
      'question',
      'tool_end',
    ]);
    abort.abort();
  });

  it('releases only the matching call and accepts a start persisted before execution', async () => {
    const order = createAgentToolOrder(new AbortController().signal);
    const released: string[] = [];
    const first = order
      .waitForStart('first')
      .then(() => released.push('first'));
    const second = order
      .waitForStart('second')
      .then(() => released.push('second'));
    order.didPersistStart('second');
    await second;
    expect(released).toEqual(['second']);
    order.didPersistStart('first');
    await first;
    order.didPersistStart('already-started');
    await order.waitForStart('already-started');
    expect(released).toEqual(['second', 'first']);
  });

  it('cancels waiting executions and refuses later executions when the turn aborts', async () => {
    const abort = new AbortController();
    const order = createAgentToolOrder(abort.signal);
    const waiting = order.waitForStart('waiting');
    abort.abort(new Error('Turn cancelled'));
    await expect(waiting).rejects.toThrow('Turn cancelled');
    await expect(order.waitForStart('later')).rejects.toThrow('Turn cancelled');
  });
});
