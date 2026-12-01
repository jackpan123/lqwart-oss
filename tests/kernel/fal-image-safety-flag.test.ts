/**
 * LQW-260:fal 图像端点的安全检查器把某张判违规时,HTTP 仍是 200,结果里
 * `has_nsfw_concepts` 对应位为 true、那张图是纯黑的。适配器必须把它当成
 * 内容拒绝(ProviderError kind 'refused' → 执行器映射 PROVIDER_REFUSED、
 * 释放冻结),而不是成功交付一张黑图扣费。
 *
 * 结果体取自生产单 c7e74e6e 向 fal 重取的原文形状(z-image/turbo):
 *   {"images":[{url,content_type,file_name,file_size,width,height}],
 *    "timings":{...},"seed":...,"has_nsfw_concepts":[true],"prompt":...}
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { falImages } from '@/extensions/ai/fal/images';

const TICKET = {
  request_id: 'req-1',
  status_url: 'https://queue.fal.run/m/requests/req-1/status',
  response_url: 'https://queue.fal.run/m/requests/req-1',
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function pngResponse() {
  return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
}

function falImage(i: number) {
  return {
    url: `https://v3b.fal.media/files/b/x/${i}.png`,
    content_type: 'image/png',
    file_name: `${i}.png`,
    file_size: null,
    width: 1152,
    height: 864,
  };
}

function resultBody(flags: unknown, count = 1) {
  return {
    images: Array.from({ length: count }, (_, i) => falImage(i)),
    timings: { inference: 0.74, safety_checker: 0.01 },
    seed: 1782997866,
    ...(flags === undefined ? {} : { has_nsfw_concepts: flags }),
    prompt: 'A beautiful young woman portrait, soft studio light',
  };
}

/** submit → COMPLETED → result → 按需下载 count 张。返回 fetch spy。 */
function mockRun(result: unknown, downloads: number) {
  const spy = vi.fn();
  spy.mockResolvedValueOnce(jsonResponse(200, TICKET));
  spy.mockResolvedValueOnce(jsonResponse(200, { status: 'COMPLETED' }));
  spy.mockResolvedValueOnce(jsonResponse(200, result));
  for (let i = 0; i < downloads; i++) spy.mockResolvedValueOnce(pngResponse());
  vi.stubGlobal('fetch', spy);
  return spy;
}

function generate(providerModelId: string, n?: number) {
  falImages.pollIntervalMs = 1;
  falImages.budgetMs = 1_000;
  return falImages.generate(
    {
      providerModelId,
      prompt: 'A beautiful young woman portrait, soft studio light',
      aspectRatio: '4:3',
      resolutionTier: '1mp',
      ...(n ? { n } : {}),
    },
    { apiKey: 'k' }
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('fal image safety flag (LQW-260)', () => {
  it('z-image flagged by the safety checker -> terminal refusal, nothing downloaded', async () => {
    const spy = mockRun(resultBody([true]), 1);
    await expect(generate('fal-ai/z-image/turbo')).rejects.toMatchObject({
      name: 'ProviderError',
      kind: 'refused',
      message: expect.stringContaining('safety checker'),
    });
    // submit + status + result;黑图不下载。
    expect(spy).toHaveBeenCalledTimes(3);
    for (const [url] of spy.mock.calls as [string][]) {
      expect(url).not.toContain('fal.media');
    }
  });

  it('z-image i2i endpoint flagged -> refused', async () => {
    mockRun(resultBody([true]), 1);
    await expect(
      generate('fal-ai/z-image/turbo/image-to-image')
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('z-image with has_nsfw_concepts [false] -> succeeds as before', async () => {
    mockRun(resultBody([false]), 1);
    const result = await generate('fal-ai/z-image/turbo');
    expect(result.images).toHaveLength(1);
    expect(result.providerTaskId).toBe('req-1');
  });

  it.each([
    ['field absent', undefined],
    ['null', null],
    ['empty array', []],
  ])('no usable flag (%s) -> succeeds as before', async (_label, flags) => {
    mockRun(resultBody(flags), 1);
    const result = await generate('fal-ai/z-image/turbo');
    expect(result.images).toHaveLength(1);
  });

  it('only a strict true counts as flagged (non-boolean junk is ignored)', async () => {
    mockRun(resultBody(['true', 1, null]), 1);
    const result = await generate('fal-ai/z-image/turbo');
    expect(result.images).toHaveLength(1);
  });

  it('n=2, both clean -> whole job succeeds with two images', async () => {
    const spy = mockRun(resultBody([false, false], 2), 2);
    const result = await generate('fal-ai/z-image/turbo', 2);
    expect(result.images).toHaveLength(2);
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).num_images).toBe(2);
  });

  it('n=2, one of two flagged -> whole job refused (no partial delivery)', async () => {
    const spy = mockRun(resultBody([false, true], 2), 2);
    await expect(generate('fal-ai/z-image/turbo', 2)).rejects.toMatchObject({
      kind: 'refused',
      message: expect.stringContaining('1/2'),
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it.each([
    'bytedance/seedream/v5/pro/text-to-image',
    'fal-ai/flux-2/klein/9b',
    'fal-ai/qwen-image-max/text-to-image',
  ])('applies to every fal image endpoint that returns the flag: %s', async (id) => {
    mockRun(resultBody([true]), 1);
    await expect(generate(id)).rejects.toMatchObject({ kind: 'refused' });
  });

  it('does not change the submit body (enable_safety_checker is not sent)', async () => {
    const spy = mockRun(resultBody([false]), 1);
    await generate('fal-ai/z-image/turbo');
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty(
      'enable_safety_checker'
    );
  });
});
