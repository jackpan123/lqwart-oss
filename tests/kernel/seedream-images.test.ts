import { afterEach, describe, expect, it, vi } from 'vitest';

import { seedreamImages } from '@/extensions/ai/seedream/images';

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

function submittedBody(
  spy: ReturnType<typeof mockFetchSequence>
): Record<string, unknown> {
  const [, init] = spy.mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

function submittedBodies(
  spy: ReturnType<typeof mockFetchSequence>
): Record<string, unknown>[] {
  return spy.mock.calls.map(([, init]) => {
    const request = init as RequestInit;
    return JSON.parse(request.body as string) as Record<string, unknown>;
  });
}

/** 每个响应多带一个尾字节,用来证明 n>1 的产物逐次独立、未被合并。 */
function taggedPngBase64(tag: number): string {
  return Buffer.from(new Uint8Array([...PNG_BYTES, tag])).toString('base64');
}

afterEach(() => vi.unstubAllGlobals());

describe('seedream official adapter (ADR 0006 R3 补 — BytePlus ModelArk)', () => {
  it('t2i posts to the default Ark base with Bearer auth and watermark off', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    const result = await seedreamImages.generate(
      { providerModelId: 'dola-seedream-5-0-pro-260628', prompt: 'a cat' },
      { apiKey: 'ark-key' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
    );
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer ark-key'
    );
    const body = submittedBody(spy);
    expect(body.model).toBe('dola-seedream-5-0-pro-260628');
    expect(body.prompt).toBe('a cat');
    // t2i 不带参考图:顶层 image 必须省略,而不是空串/空数组。
    expect(body.image).toBeUndefined();
    expect(body.response_format).toBe('b64_json');
    expect(body.watermark).toBe(false);
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('png');
    expect(Buffer.from(result.images[0].bytes).equals(PNG_BYTES)).toBe(true);
  });

  it('maps aspect ratio x tier to an explicit WxH size', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await seedreamImages.generate(
      {
        providerModelId: 'dola-seedream-5-0-pro-260628',
        prompt: 'x',
        aspectRatio: '16:9',
        resolutionTier: '2k',
      },
      { apiKey: 'k' }
    );
    const body = submittedBody(spy);
    expect(body.size).toMatch(/^\d+x\d+$/);
    const [w, h] = (body.size as string).split('x').map(Number);
    expect(w / h).toBeCloseTo(16 / 9, 1);
  });

  it('single reference rides the top-level image field as a string', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await seedreamImages.generate(
      {
        providerModelId: 'dola-seedream-5-0-pro-260628',
        prompt: 'restyle',
        imageUrls: ['https://media.example.com/ref.png'],
      },
      { apiKey: 'k' }
    );
    const body = submittedBody(spy);
    expect(body.image).toBe('https://media.example.com/ref.png');
    expect(body.prompt).toBe('restyle');
    expect(body.prompt).not.toBeInstanceOf(Array);
    expect(body.watermark).toBe(false);
    expect(body.response_format).toBe('b64_json');
  });

  it('empty reference list omits the image field entirely', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await seedreamImages.generate(
      {
        providerModelId: 'dola-seedream-5-0-pro-260628',
        prompt: 'no refs',
        imageUrls: [],
      },
      { apiKey: 'k' }
    );
    const body = submittedBody(spy);
    expect(body.image).toBeUndefined();
    expect(body.prompt).toBe('no refs');
  });

  it('multi-reference pro keeps prompt text and ordered refs in the image array', async () => {
    // 生产实锤(2026-10-20):736 字 string prompt + 两张自有参考图,Seedream5
    // pro 返回 HTTP400 InvalidParameter param=prompt —— 因为适配器曾把 prompt
    // 改写成聊天补全的 parts 数组,而官方 Image generation API 的 prompt 是
    // string、image 才是 string|string[]。这里按真实请求形状做回归。
    const prompt =
      'multi reference recast shot with two owned characters and continuity constraints '
        .repeat(20)
        .slice(0, 736);
    expect(prompt).toHaveLength(736);
    const refs = [
      'https://media.example.com/uploads/owned-char-a.jpg',
      'https://media.example.com/uploads/owned-char-b.jpg',
    ];
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await seedreamImages.generate(
      {
        providerModelId: 'dola-seedream-5-0-pro-260628',
        prompt,
        imageUrls: refs,
        aspectRatio: '3:4',
        resolutionTier: '2k',
        outputFormat: 'jpeg',
      },
      { apiKey: 'k' }
    );
    const body = submittedBody(spy);
    expect(body.model).toBe('dola-seedream-5-0-pro-260628');
    expect(body.prompt).toBe(prompt);
    expect(typeof body.prompt).toBe('string');
    expect(body.image).toEqual(refs);
    expect(Array.isArray(body.image)).toBe(true);
    expect(body.response_format).toBe('b64_json');
    expect(body.watermark).toBe(false);
    expect(body.size).toMatch(/^\d+x\d+$/);
    expect(body.output_format).toBe('jpeg');
    expect(body.sequential_image_generation).toBeUndefined();
    expect(body.sequential_image_generation_options).toBeUndefined();
  });

  it('n>1 serial requests each retain the full ordered refs and text prompt', async () => {
    // 组图模式(sequential_image_generation)的 max_images 是上限不是张数:
    // 2026-08-18 生产实测请求 4 张实收 1 张,而 accept 已按 4 张预扣 ——
    // 张数契约必须由适配器自己保证(google/images.ts 同款串行拆批)。
    // 多参考时每次串行请求都必须重发完整 image 数组与 prompt,不能只带首图。
    const prompt = 'same cast, independent candidate';
    const refs = [
      'https://media.example.com/uploads/owned-char-a.jpg',
      'https://media.example.com/uploads/owned-char-b.jpg',
    ];
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: taggedPngBase64(1) }] }),
      jsonResponse(200, { data: [{ b64_json: taggedPngBase64(2) }] }),
      jsonResponse(200, { data: [{ b64_json: taggedPngBase64(3) }] })
    );
    const result = await seedreamImages.generate(
      {
        providerModelId: 'dola-seedream-5-0-pro-260628',
        prompt,
        imageUrls: refs,
        n: 3,
      },
      { apiKey: 'k' }
    );
    expect(spy).toHaveBeenCalledTimes(3);
    expect(result.images).toHaveLength(3);
    expect(result.images.map((image) => image.bytes[PNG_BYTES.length])).toEqual(
      [1, 2, 3]
    );
    const bodies = submittedBodies(spy);
    expect(bodies).toHaveLength(3);
    for (const body of bodies) {
      expect(body.prompt).toBe(prompt);
      expect(body.image).toEqual(refs);
      expect(body.watermark).toBe(false);
      expect(body.response_format).toBe('b64_json');
      expect(body.sequential_image_generation).toBeUndefined();
      expect(body.sequential_image_generation_options).toBeUndefined();
    }
    expect(result.responseMeta).toMatchObject({
      model: 'dola-seedream-5-0-pro-260628',
      requestedCount: 3,
      imageCount: 3,
    });
  });

  it('accepts url items and sniffs their bytes', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ url: 'https://cdn/x.png' }] }),
      new Response(PNG_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    );
    const result = await seedreamImages.generate(
      { providerModelId: 'seedream-4-0-250828', prompt: 'x' },
      { apiKey: 'k' }
    );
    expect(result.images[0].contentType).toBe('image/png');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [429, 'transient'],
    [500, 'transient'],
    [400, 'invalid'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    mockFetchSequence(jsonResponse(status, { error: { message: 'x' } }));
    await expect(
      seedreamImages.generate(
        { providerModelId: 'seedream-4-0-250828', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind, name: 'ProviderError' });
  });

  it('honours a custom baseUrl (domestic Ark / other region)', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await seedreamImages.generate(
      { providerModelId: 'seedream-4-0-250828', prompt: 'x' },
      { apiKey: 'k', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/' }
    );
    const [url] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://ark.cn-beijing.volces.com/api/v3/images/generations'
    );
  });
});
