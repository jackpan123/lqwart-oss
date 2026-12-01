import { afterEach, describe, expect, it, vi } from 'vitest';

import { openaiImages } from '@/extensions/ai/openai/images';
import { reveImages } from '@/extensions/ai/reve/images';
import { xaiImages } from '@/extensions/ai/xai/images';

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString('base64');

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetchSequence(...responses: Response[]) {
  const spy = vi.fn();
  for (const response of responses) spy.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => vi.unstubAllGlobals());

describe('xAI official images adapter (ADR 0006 R3)', () => {
  it('t2i posts /v1/images/generations with b64_json and n', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        data: [{ b64_json: PNG_BASE64, mime_type: 'image/png' }],
      })
    );
    const result = await xaiImages.generate(
      { providerModelId: 'grok-imagine-image-2.0', prompt: 'a cat', n: 2 },
      { apiKey: 'xai-key' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.x.ai/v1/images/generations');
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer xai-key'
    );
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('grok-imagine-image-2.0');
    expect(body.response_format).toBe('b64_json');
    expect(body.n).toBe(2);
    expect(result.images).toHaveLength(1);
    expect(Buffer.from(result.images[0].bytes).equals(PNG_BYTES)).toBe(true);
  });

  it('i2i posts /v1/images/edits with the first reference as image_url', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        data: [{ b64_json: PNG_BASE64, mime_type: 'image/png' }],
      })
    );
    await xaiImages.generate(
      {
        providerModelId: 'grok-imagine-image-2.0',
        prompt: 'sketch this',
        imageUrls: ['https://media.example.com/a.png', 'https://media.example.com/b.png'],
      },
      { apiKey: 'k' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.x.ai/v1/images/edits');
    const body = JSON.parse(init.body as string);
    expect(body.image).toEqual({
      url: 'https://media.example.com/a.png',
      type: 'image_url',
    });
  });

  it.each([[401, 'auth'], [429, 'transient'], [500, 'transient'], [400, 'invalid']] as const)(
    'maps HTTP %i to %s',
    async (status, kind) => {
      mockFetchSequence(jsonResponse(status, { error: 'x' }));
      await expect(
        xaiImages.generate(
          { providerModelId: 'grok-imagine-image-2.0', prompt: 'x' },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind, name: 'ProviderError' });
    }
  );
});

describe('Reve official images adapter (ADR 0006 R3)', () => {
  it('posts /v2/image/create with version + aspect_ratio and decodes base64', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { image: PNG_BASE64 }));
    const result = await reveImages.generate(
      {
        providerModelId: 'latest',
        prompt: 'a poster',
        aspectRatio: '16:9',
      },
      { apiKey: 'reveal-key' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.reve.com/v2/image/create');
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer reveal-key'
    );
    const body = JSON.parse(init.body as string);
    expect(body.version).toBe('latest');
    expect(body.aspect_ratio).toBe('16:9');
    expect(body.references).toBeUndefined();
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('png');
  });

  it('embeds references for i2i and accepts data: URL prefix on the response', async () => {
    const spy = mockFetchSequence(
      new Response(PNG_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
      jsonResponse(200, { image: `data:image/png;base64,${PNG_BASE64}` })
    );
    const result = await reveImages.generate(
      {
        providerModelId: 'latest',
        prompt: 'remix',
        imageUrls: ['https://media.example.com/ref.png'],
      },
      { apiKey: 'k' }
    );
    const [, init] = spy.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.references).toEqual([{ data: PNG_BASE64 }]);
    expect(result.images[0].ext).toBe('png');
  });

  it('maps content_violation to refused', async () => {
    mockFetchSequence(
      jsonResponse(200, { content_violation: 'NSFW image' })
    );
    await expect(
      reveImages.generate(
        { providerModelId: 'latest', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('rejects over-long prompts before any request', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { image: PNG_BASE64 }));
    await expect(
      reveImages.generate(
        { providerModelId: 'latest', prompt: 'x'.repeat(4001) },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('OpenAI official images adapter (ADR 0006 R3)', () => {
  it('t2i posts /v1/images/generations with size mapping and sniffs bytes', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    const result = await openaiImages.generate(
      {
        providerModelId: 'gpt-image-1.5',
        prompt: 'a cat',
        aspectRatio: '16:9',
        quality: 'high',
      },
      { apiKey: 'openai-key' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/images/generations');
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer openai-key'
    );
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('gpt-image-1.5');
    expect(body.size).toBe('1536x1024');
    expect(body.quality).toBe('high');
    expect(body.response_format).toBe('b64_json');
    expect(result.images[0].contentType).toBe('image/png');
  });

  it('i2i posts multipart to /v1/images/edits with image[] fields', async () => {
    const spy = mockFetchSequence(
      new Response(PNG_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await openaiImages.generate(
      {
        providerModelId: 'gpt-image-1.5',
        prompt: 'edit this',
        imageUrls: ['https://media.example.com/ref.png'],
      },
      { apiKey: 'k' }
    );
    const [url, init] = spy.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/images/edits');
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get('model')).toBe('gpt-image-1.5');
    expect(form.get('prompt')).toBe('edit this');
    expect(form.getAll('image[]')).toHaveLength(1);
  });

  it('maps 401/403 to auth and 429/5xx to transient', async () => {
    for (const [status, kind] of [[401, 'auth'], [403, 'auth'], [429, 'transient'], [500, 'transient']] as const) {
      mockFetchSequence(jsonResponse(status, { error: { message: 'x' } }));
      await expect(
        openaiImages.generate(
          { providerModelId: 'gpt-image-1.5', prompt: 'x' },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind });
    }
  });
});
