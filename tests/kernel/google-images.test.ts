import { afterEach, describe, expect, it, vi } from 'vitest';

import { googleImages } from '@/extensions/ai/google/images';

// 1x1 png bytes(合法 PNG 头,适配器只透传字节不做像素校验)。
const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const PNG_BASE64 = Buffer.from(PNG_BYTES).toString('base64');

function geminiResponse(parts: unknown[] = []) {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

function imagePart() {
  return { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } };
}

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

describe('google images adapter (ADR 0006 R2 — official Gemini API)', () => {
  it('submits the native generateContent protocol and decodes the image', async () => {
    const spy = mockFetchSequence(geminiResponse([imagePart()]));
    const result = await googleImages.generate(
      { providerModelId: 'gemini-3-pro-image-preview', prompt: 'a cat' },
      { apiKey: 'google-key' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-image-preview:generateContent'
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe(
      'google-key'
    );
    const body = JSON.parse(init.body as string);
    expect(body.contents[0].role).toBe('user');
    expect(body.contents[0].parts[0]).toEqual({ text: 'a cat' });
    expect(body.generationConfig.responseModalities).toEqual(['IMAGE']);
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('png');
    expect(result.images[0].contentType).toBe('image/png');
    expect(Buffer.from(result.images[0].bytes).equals(PNG_BYTES)).toBe(true);
    expect(result.providerTaskId).toBeNull();
    expect(result.costUsd).toBeNull();
  });

  it('sends imageConfig only for known aspectRatio/resolutionTier', async () => {
    const spy = mockFetchSequence(geminiResponse([imagePart()]));
    await googleImages.generate(
      {
        providerModelId: 'gemini-3-pro-image-preview',
        prompt: 'x',
        aspectRatio: '16:9',
        resolutionTier: '2k',
      },
      { apiKey: 'k' }
    );
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig.imageConfig).toEqual({
      aspectRatio: '16:9',
      imageSize: '2K',
    });

    const spy2 = mockFetchSequence(geminiResponse([imagePart()]));
    await googleImages.generate(
      {
        providerModelId: 'gemini-3-pro-image-preview',
        prompt: 'x',
        aspectRatio: '7:7', // 枚举外
        resolutionTier: '3k', // 枚举外
      },
      { apiKey: 'k' }
    );
    const [, init2] = spy2.mock.calls[0] as [string, RequestInit];
    const body2 = JSON.parse(init2.body as string);
    expect(body2.generationConfig.imageConfig).toBeUndefined();
  });

  it('embeds input images as inlineData parts for i2i', async () => {
    const spy = mockFetchSequence(
      new Response(PNG_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
      geminiResponse([imagePart()])
    );
    await googleImages.generate(
      {
        providerModelId: 'gemini-3-pro-image-preview',
        prompt: 'edit this',
        imageUrls: ['https://media.example.com/ref.png'],
      },
      { apiKey: 'k' }
    );
    const [, init] = spy.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.contents[0].parts).toHaveLength(2);
    expect(body.contents[0].parts[1]).toEqual({
      inlineData: { mimeType: 'image/png', data: PNG_BASE64 },
    });
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [429, 'transient'],
    [500, 'transient'],
    [400, 'invalid'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    mockFetchSequence(jsonResponse(status, { error: 'x' }));
    await expect(
      googleImages.generate(
        { providerModelId: 'gemini-3-pro-image-preview', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind, name: 'ProviderError' });
  });

  it('treats a blocked prompt as refused', async () => {
    mockFetchSequence(
      jsonResponse(200, {
        promptFeedback: { blockReason: 'IMAGE_SAFETY' },
      })
    );
    await expect(
      googleImages.generate(
        { providerModelId: 'gemini-3-pro-image-preview', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('treats a response with no image part as refused (content policy)', async () => {
    mockFetchSequence(geminiResponse([]));
    await expect(
      googleImages.generate(
        { providerModelId: 'gemini-3-pro-image-preview', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('generates sequentially when n>1 (no num_images in the protocol)', async () => {
    const spy = mockFetchSequence(
      geminiResponse([imagePart()]),
      geminiResponse([imagePart()])
    );
    const result = await googleImages.generate(
      { providerModelId: 'gemini-3-pro-image-preview', prompt: 'x', n: 2 },
      { apiKey: 'k' }
    );
    expect(result.images).toHaveLength(2);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('rejects oversized input images before calling the provider', async () => {
    const big = new Uint8Array(3_600_000);
    mockFetchSequence(
      new Response(big, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    );
    await expect(
      googleImages.generate(
        {
          providerModelId: 'gemini-3-pro-image-preview',
          prompt: 'x',
          imageUrls: ['https://media.example.com/huge.png'],
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
