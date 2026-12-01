import { afterEach, describe, expect, it, vi } from 'vitest';

import { openRouterVideos } from '@/extensions/ai/openrouter/videos';

function mockFetchOnce(status: number, body: unknown) {
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
  const spy = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => vi.unstubAllGlobals());

describe('openRouterVideos adapter (ADR 0002 S7)', () => {
  it('creates an async job with callback_url and normalized snapshot', async () => {
    const spy = mockFetchOnce(202, {
      id: 'task-9',
      polling_url: 'https://openrouter.ai/api/v1/videos/task-9',
      status: 'pending',
    });
    const snapshot = await openRouterVideos.create(
      {
        providerModelId: 'google/veo-3.1-lite',
        prompt: 'waves',
        durationSeconds: 4,
        resolution: '720p',
        generateAudio: false,
        callbackUrl: 'https://platform.example/hooks/openrouter',
      },
      { apiKey: 'k' }
    );
    expect(snapshot).toMatchObject({
      providerTaskId: 'task-9',
      status: 'pending',
      costUsd: null,
    });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/videos');
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'google/veo-3.1-lite',
      prompt: 'waves',
      duration: 4,
      resolution: '720p',
      generate_audio: false,
      callback_url: 'https://platform.example/hooks/openrouter',
    });
  });

  it('polls to a completed snapshot with urls and authoritative cost', async () => {
    mockFetchOnce(200, {
      id: 'task-9',
      status: 'completed',
      unsigned_urls: [
        'https://openrouter.ai/api/v1/videos/task-9/content?index=0',
      ],
      usage: { cost: 0.12 },
    });
    const snapshot = await openRouterVideos.get('task-9', { apiKey: 'k' });
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toHaveLength(1);
    expect(snapshot.costUsd).toBe(0.12);
  });

  it.each([
    [401, 'auth'],
    [500, 'transient'],
    [429, 'transient'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    mockFetchOnce(status, { error: 'x' });
    await expect(
      openRouterVideos.get('task-9', { apiKey: 'k' })
    ).rejects.toMatchObject({ name: 'ProviderError', kind });
  });

  it('classifies moderation refusals on create as terminal', async () => {
    mockFetchOnce(400, { error: { message: 'flagged by moderation' } });
    await expect(
      openRouterVideos.create(
        { providerModelId: 'm', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });
});
