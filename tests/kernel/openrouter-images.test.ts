import { ProviderError } from '@/platform/kernel/provider';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openRouterImages } from '@/extensions/ai/openrouter/images';

// 1x1 transparent PNG.
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function mockFetchOnce(status: number, body: unknown) {
  const response = new Response(
    typeof body === 'string' ? body : JSON.stringify(body),
    { status, headers: { 'content-type': 'application/json' } }
  );
  const spy = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openRouterImages adapter (ADR 0002 S6)', () => {
  it('decodes base64 payloads and reports authoritative usage.cost', async () => {
    const spy = mockFetchOnce(200, {
      created: 1753200000,
      data: [{ b64_json: TINY_PNG_B64, media_type: 'image/png' }],
      usage: { cost: 0.0004 },
    });
    const result = await openRouterImages.generate(
      { providerModelId: 'google/gemini-3.1-flash-lite-image', prompt: 'x' },
      { apiKey: 'test-key' }
    );
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('png');
    expect(result.images[0].bytes.length).toBeGreaterThan(20);
    expect(result.costUsd).toBe(0.0004);
    // Response snapshot must never carry image bytes.
    expect(JSON.stringify(result.responseMeta)).not.toContain(TINY_PNG_B64);

    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/images');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-key'
    );
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'google/gemini-3.1-flash-lite-image',
      prompt: 'x',
      n: 1,
    });
  });

  it.each([
    [401, 'auth'],
    [402, 'auth'],
    [429, 'transient'],
    [500, 'transient'],
    [422, 'invalid'],
  ] as const)('maps HTTP %i to ProviderError kind %s', async (status, kind) => {
    mockFetchOnce(status, { error: { message: 'nope' } });
    await expect(
      openRouterImages.generate(
        { providerModelId: 'm', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ name: 'ProviderError', kind });
  });

  it('classifies moderation refusals as terminal "refused"', async () => {
    mockFetchOnce(400, {
      error: { message: 'Your input was flagged by moderation.' },
    });
    const error = await openRouterImages
      .generate({ providerModelId: 'm', prompt: 'x' }, { apiKey: 'k' })
      .catch((e: ProviderError) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe('refused');
  });

  it('rejects malformed response shapes as invalid', async () => {
    mockFetchOnce(200, { data: [] });
    await expect(
      openRouterImages.generate(
        { providerModelId: 'm', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
