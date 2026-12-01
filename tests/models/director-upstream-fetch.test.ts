import { describe, expect, it, vi } from 'vitest';

import {
  directorUpstreamFetch,
  waitForDirectorUpstream,
} from '@/shared/models/director-upstream-fetch';

const transient = () =>
  Response.json(
    {
      error: {
        metadata: {
          reason: 'in_flight_budget_exhausted',
          limit_source: 'openrouter_in_flight_budget',
        },
      },
    },
    { status: 402, headers: { 'Retry-After': '120' } }
  );
function setup(fetchImpl: typeof fetch, signal = new AbortController().signal) {
  const onWaiting = vi.fn(async (_seconds: number) => {}),
    wait = vi.fn(async (_ms: number, _signal: AbortSignal) => {});
  return {
    run: directorUpstreamFetch({
      fetchImpl,
      signal,
      deadline: Date.now() + 18 * 60_000,
      onWaiting,
      wait,
    }),
    onWaiting,
    wait,
  };
}
describe('director transient upstream recovery', () => {
  it('honors the retry hint and preserves the exact request body without replaying successful results', async () => {
    const bodies: string[] = [];
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      bodies.push(await (input as Request).text());
      return bodies.length === 1
        ? transient()
        : new Response('data: completed', { status: 200 });
    });
    const { run, wait, onWaiting } = setup(transport as typeof fetch);
    const body = JSON.stringify({
      model: 'selected-model',
      max_tokens: 8192,
      messages: [{ role: 'user', content: 'continue EP1' }],
    });
    const result = await run('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      body,
    });
    expect(result.status).toBe(200);
    expect(bodies).toEqual([body, body]);
    expect(wait).toHaveBeenCalledWith(120000, expect.any(AbortSignal));
    expect(onWaiting).toHaveBeenCalledWith(120);
  });
  it('stops after two retries and returns the actual rejection', async () => {
    const transport = vi.fn(async () => transient());
    const { run, wait } = setup(transport as typeof fetch);
    expect(
      (await run('https://openrouter.ai/api/v1/chat/completions')).status
    ).toBe(402);
    expect(transport).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });
  it('does not retry exhausted keys, too-large requests, refusals, successes or missing retry hints', async () => {
    for (const response of [
      Response.json(
        { error: { metadata: { limit_source: 'openrouter_key_limit' } } },
        { status: 402 }
      ),
      Response.json(
        {
          error: {
            metadata: {
              reason: 'weight_exceeds_budget',
              limit_source: 'openrouter_credits',
            },
          },
        },
        { status: 402 }
      ),
      new Response('', { status: 403 }),
      new Response('ok'),
      Response.json(
        {
          error: {
            metadata: {
              reason: 'in_flight_budget_exhausted',
              limit_source: 'openrouter_in_flight_budget',
            },
          },
        },
        { status: 402 }
      ),
    ]) {
      const transport = vi.fn(async () => response);
      const { run, wait } = setup(transport as typeof fetch);
      expect(await run('https://openrouter.ai/api/v1/chat/completions')).toBe(
        response
      );
      expect(transport).toHaveBeenCalledTimes(1);
      expect(wait).not.toHaveBeenCalled();
    }
  });
  it('does not wait beyond the turn deadline or send after a user stop', async () => {
    const transport = vi.fn(async () => transient());
    const controller = new AbortController();
    const noTime = directorUpstreamFetch({
      fetchImpl: transport as typeof fetch,
      signal: controller.signal,
      deadline: Date.now() + 1000,
      onWaiting: async () => {},
    });
    expect(
      (await noTime('https://openrouter.ai/api/v1/chat/completions')).status
    ).toBe(402);
    const { run, onWaiting } = setup(
      transport as typeof fetch,
      controller.signal
    );
    onWaiting.mockImplementation(async () => {
      controller.abort(new Error('user stopped'));
    });
    await expect(
      run('https://openrouter.ai/api/v1/chat/completions')
    ).rejects.toThrow('user stopped');
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it('aborts an active wait promptly and releases its timer', async () => {
    const controller = new AbortController();
    const waiting = waitForDirectorUpstream(120000, controller.signal);
    controller.abort(new Error('user stopped'));
    await expect(waiting).rejects.toThrow('user stopped');
  });
});
