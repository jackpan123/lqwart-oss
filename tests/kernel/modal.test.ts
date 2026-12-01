/**
 * Modal ComfyUI adapter 单测(蓝图 05-13 B.4/AC2;fal.test.ts 同范式:
 * mock fetch,零出网)。要点:
 * - proxy auth 双头(Modal-Key/Modal-Secret)由 "id:secret" 单串拆出;
 * - 异步三段 create/get/downloadContent 的契约映射与状态词表;
 * - 错误分类含本适配器特有的「网络层异常 → transient」(poll 车道对非
 *   ProviderError 直接 park,冷启抖动不应一击交收养);
 * - PoC 偏离断言:webhookCapable=false(ingress 未建)、costUsd 恒 null。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { modalVideos } from '@/extensions/ai/modal/videos';
import { modalSubmit } from '@/extensions/ai/modal/client';

const BASE = 'https://ws--comfy-sdxl-t2i-api.modal.run';
const KEY = 'wk-test-id:ws-test-secret';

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

describe('modal client (proxy auth + error taxonomy)', () => {
  it('submits with Modal-Key/Modal-Secret split on the first colon', async () => {
    const spy = mockFetchSequence(jsonResponse(202, { call_id: 'fc-1' }));
    const { callId } = await modalSubmit(
      BASE,
      { slug: 'sdxl-t2i', input: { prompt: 'x' } },
      { apiKey: KEY }
    );
    expect(callId).toBe('fc-1');
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/v1/jobs`);
    const headers = init.headers as Record<string, string>;
    expect(headers['Modal-Key']).toBe('wk-test-id');
    expect(headers['Modal-Secret']).toBe('ws-test-secret');
    expect(JSON.parse(init.body as string)).toEqual({
      slug: 'sdxl-t2i',
      input: { prompt: 'x' },
    });
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [429, 'transient'],
    [500, 'transient'],
    [422, 'invalid'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    mockFetchSequence(jsonResponse(status, { detail: 'x' }));
    await expect(
      modalSubmit(BASE, { slug: 's', input: {} }, { apiKey: KEY })
    ).rejects.toMatchObject({ name: 'ProviderError', kind });
  });

  it('classifies moderation rejections as terminal refusals', async () => {
    mockFetchSequence(jsonResponse(422, { detail: 'flagged as NSFW content' }));
    await expect(
      modalSubmit(BASE, { slug: 's', input: {} }, { apiKey: KEY })
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('wraps network-layer fetch failures as transient (poll lane must not park on wobble)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValueOnce(new TypeError('fetch failed'))
    );
    await expect(
      modalSubmit(BASE, { slug: 's', input: {} }, { apiKey: KEY })
    ).rejects.toMatchObject({ name: 'ProviderError', kind: 'transient' });
  });

  it('rejects a malformed credential before any network call', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(
      modalSubmit(BASE, { slug: 's', input: {} }, { apiKey: 'no-colon' })
    ).rejects.toMatchObject({ kind: 'auth' });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('modalVideos adapter (async seam, mediaType-agnostic)', () => {
  it('create returns a pending snapshot keyed by call_id; PoC deviations hold', async () => {
    mockFetchSequence(jsonResponse(202, { call_id: 'fc-42' }));
    const snapshot = await modalVideos.create(
      { providerModelId: 'sdxl-t2i', prompt: 'a lighthouse', seed: 7 },
      { apiKey: KEY, baseUrl: BASE }
    );
    expect(snapshot).toMatchObject({
      providerTaskId: 'sdxl-t2i::fc-42', // slug 打包(app-per-slug 基址路由)
      status: 'pending',
      unsignedUrls: [],
      costUsd: null, // 蓝图 05-13:估算回退,永不在带内报成本
    });
    expect(modalVideos.webhookCapable).toBe(false); // PoC 偏离(ingress 未建)
  });

  it('base url {slug} 模板按 providerModelId 展开;get/download 从任务 id 解包 slug', async () => {
    const spy = mockFetchSequence(
      jsonResponse(202, { call_id: 'fc-77' }),
      jsonResponse(200, {
        status: 'completed',
        outputs: [{ index: 0, content_type: 'image/png' }],
      })
    );
    const templated = 'https://ws--comfy-{slug}-api.modal.run';
    const created = await modalVideos.create(
      { providerModelId: 'qwen-image-edit', prompt: 'p' },
      { apiKey: KEY, baseUrl: templated }
    );
    expect(created.providerTaskId).toBe('qwen-image-edit::fc-77');
    expect(String(spy.mock.calls[0][0])).toBe(
      'https://ws--comfy-qwen-image-edit-api.modal.run/v1/jobs'
    );

    const got = await modalVideos.get(created.providerTaskId, {
      apiKey: KEY,
      baseUrl: templated,
    });
    expect(String(spy.mock.calls[1][0])).toBe(
      'https://ws--comfy-qwen-image-edit-api.modal.run/v1/jobs/fc-77'
    );
    expect(got.unsignedUrls[0]).toBe(
      'https://ws--comfy-qwen-image-edit-api.modal.run/v1/jobs/fc-77/content?index=0'
    );
  });

  it('旧格式任务 id(无 slug 前缀)配单值 base url 仍自洽(PoC 落库兼容)', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { status: 'pending' }));
    await modalVideos.get('fc-legacy', { apiKey: KEY, baseUrl: BASE });
    expect(String(spy.mock.calls[0][0])).toBe(`${BASE}/v1/jobs/fc-legacy`);
  });

  it('create forwards slug + input params (seed) in the submit body', async () => {
    const spy = mockFetchSequence(jsonResponse(202, { call_id: 'fc-1' }));
    await modalVideos.create(
      { providerModelId: 'sdxl-t2i', prompt: 'p', seed: 123 },
      { apiKey: KEY, baseUrl: BASE }
    );
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      slug: 'sdxl-t2i',
      input: { prompt: 'p', seed: 123 },
    });
  });

  it('create forwards imageUrl as snake image_url (W4 编辑车道:Qwen-Image-Edit 输入图)', async () => {
    const spy = mockFetchSequence(jsonResponse(202, { call_id: 'fc-2' }));
    await modalVideos.create(
      {
        providerModelId: 'qwen-image-edit',
        prompt: 'edit it',
        seed: 7,
        imageUrl: 'https://r2.example/in.png',
      },
      { apiKey: KEY, baseUrl: BASE }
    );
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      slug: 'qwen-image-edit',
      input: {
        prompt: 'edit it',
        seed: 7,
        image_url: 'https://r2.example/in.png',
      },
    });
  });

  it('missing baseUrl is a terminal invalid (config error, zero GPU spend)', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(
      modalVideos.create(
        { providerModelId: 'sdxl-t2i', prompt: 'p' },
        { apiKey: KEY }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('get maps pending, then completed with derived authenticated content urls', async () => {
    mockFetchSequence(
      jsonResponse(200, { status: 'pending' }),
      jsonResponse(200, {
        status: 'completed',
        outputs: [
          { index: 0, content_type: 'image/png' },
          { index: 1, content_type: 'image/png' },
        ],
      })
    );
    const pending = await modalVideos.get('fc-1', { apiKey: KEY, baseUrl: BASE });
    expect(pending.status).toBe('pending');
    const done = await modalVideos.get('fc-1', { apiKey: KEY, baseUrl: BASE });
    expect(done.status).toBe('completed');
    // URL 从 base 派生(基址权威在 env 侧),不信任服务端回传的绝对地址。
    expect(done.unsignedUrls).toEqual([
      `${BASE}/v1/jobs/fc-1/content?index=0`,
      `${BASE}/v1/jobs/fc-1/content?index=1`,
    ]);
  });

  it('treats a completed result with no outputs as failed', async () => {
    mockFetchSequence(jsonResponse(200, { status: 'completed', outputs: [] }));
    const snapshot = await modalVideos.get('fc-1', {
      apiKey: KEY,
      baseUrl: BASE,
    });
    expect(snapshot.status).toBe('failed');
  });

  it('surfaces failed with the server error message', async () => {
    mockFetchSequence(
      jsonResponse(200, {
        status: 'failed',
        error: { kind: 'invalid', message: 'workflow validation failed' },
      })
    );
    const snapshot = await modalVideos.get('fc-1', {
      apiKey: KEY,
      baseUrl: BASE,
    });
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorMessage).toBe('workflow validation failed');
  });

  it('maps unknown status strings to failed (no infinite polling)', async () => {
    mockFetchSequence(jsonResponse(200, { status: 'wedged' }));
    const snapshot = await modalVideos.get('fc-1', {
      apiKey: KEY,
      baseUrl: BASE,
    });
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorMessage).toContain('wedged');
  });

  it('downloadContent fetches with proxy-auth headers (unlike fal public CDN)', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    const spy = mockFetchSequence(
      new Response(pngBytes, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    );
    const response = await modalVideos.downloadContent(
      {
        providerTaskId: 'fc-1',
        status: 'completed',
        unsignedUrls: [`${BASE}/v1/jobs/fc-1/content?index=0`],
        costUsd: null,
        errorMessage: null,
      },
      { apiKey: KEY, baseUrl: BASE }
    );
    expect(response.headers.get('content-type')).toBe('image/png');
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/v1/jobs/fc-1/content?index=0`);
    expect((init.headers as Record<string, string>)['Modal-Key']).toBe(
      'wk-test-id'
    );
  });

  it('downloadContent with no url is a terminal invalid', async () => {
    await expect(
      modalVideos.downloadContent(
        {
          providerTaskId: 'fc-1',
          status: 'completed',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: null,
        },
        { apiKey: KEY, baseUrl: BASE }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
