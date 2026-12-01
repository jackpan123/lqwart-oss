import { afterEach, describe, expect, it, vi } from 'vitest';

import { byteplusImages } from '@/extensions/ai/byteplus/images';
import { byteplusAsync } from '@/extensions/ai/byteplus/videos';
import { apiKeyFor } from '@/extensions/ai/registry';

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

function callAt(spy: ReturnType<typeof vi.fn>, index: number) {
  return spy.mock.calls[index] as [string, RequestInit];
}

function bodyOf(spy: ReturnType<typeof vi.fn>, index = 0) {
  const [, init] = callAt(spy, index);
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe('byteplus images adapter (Seedream dialect, sync-image lane)', () => {
  it.each([{}, { BYTEPLUS_ACCESS_KEY: 'signing-id', BYTEPLUS_SECRET_KEY: 'signing-secret' }])(
    'uses only the ModelArk Bearer from registry-composed credentials (%j)',
    async (signingEnv) => {
      const spy = mockFetchSequence(
        jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
      );
      const apiKey = apiKeyFor('byteplus', {
        NODE_ENV: 'test',
        BYTEPLUS_API_KEY: 'ark-bearer',
        ...signingEnv,
      });
      expect(apiKey).toBeDefined();
      await byteplusImages.generate(
        { providerModelId: 'seedream-4-0-250828', prompt: 'a cat' },
        { apiKey: apiKey! }
      );
      const [, init] = callAt(spy, 0);
      expect((init.headers as Record<string, string>).authorization).toBe(
        'Bearer ark-bearer'
      );
    }
  );

  it('t2i posts to the default Ark base with Bearer auth and watermark off', async () => {
    // 响应形态按 2026-10-17 真key实测:data 项实键 { b64_json, size },
    // 顶层 usage { generated_images, output_tokens, total_tokens }。
    const usage = { generated_images: 1, output_tokens: 4096, total_tokens: 4096 };
    const spy = mockFetchSequence(
      jsonResponse(200, {
        data: [{ b64_json: PNG_BASE64, size: '1024x1024' }],
        usage,
      })
    );
    const result = await byteplusImages.generate(
      { providerModelId: 'seedream-4-0-250828', prompt: 'a cat' },
      { apiKey: 'ark-key' }
    );
    const [url, init] = callAt(spy, 0);
    expect(url).toBe(
      'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
    );
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer ark-key'
    );
    const body = bodyOf(spy);
    expect(body.model).toBe('seedream-4-0-250828');
    expect(body.watermark).toBe(false);
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('png');
    expect(result.responseMeta?.usage).toEqual([usage]);
  });

  it('n>1 issues n serial single-image requests (count contract)', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] }),
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] }),
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    const result = await byteplusImages.generate(
      { providerModelId: 'seedream-4-0-250828', prompt: 'x', n: 3 },
      { apiKey: 'k' }
    );
    expect(spy).toHaveBeenCalledTimes(3);
    expect(result.images).toHaveLength(3);
    expect(result.responseMeta?.usage).toBeUndefined();
  });

  it.each([
    { refs: [], expectedImage: undefined },
    {
      refs: ['https://media.example.com/first.jpg'],
      expectedImage: 'https://media.example.com/first.jpg',
    },
    {
      refs: [
        'https://media.example.com/first.jpg',
        'data:image/jpeg;base64,c2Vjb25k',
      ],
      expectedImage: [
        'https://media.example.com/first.jpg',
        'data:image/jpeg;base64,c2Vjb25k',
      ],
    },
  ])('keeps the Seedream prompt string and reference image wire type for $refs.length inputs', async ({ refs, expectedImage }) => {
    // 官方方言是 prompt:string + image:string|string[],不能用 prompt parts。
    const spy = mockFetchSequence(
      jsonResponse(200, { data: [{ b64_json: PNG_BASE64 }] })
    );
    await byteplusImages.generate(
      {
        providerModelId: 'seedream-4-0-250828',
        prompt: 'Preserve image 1 and use the lighting from image 2.',
        imageUrls: refs,
      },
      { apiKey: 'ark-key' }
    );
    const body = bodyOf(spy);
    expect(body.prompt).toBe('Preserve image 1 and use the lighting from image 2.');
    expect(body.image).toEqual(expectedImage);
    if (refs.length === 0) expect(body).not.toHaveProperty('image');
  });

  it('maps 404 ModelNotOpen to terminal invalid (model not activated in console)', async () => {
    // 2026-10-17 实测:未激活模型 = HTTP 404 + OpenAI 形错误信封。
    mockFetchSequence(
      jsonResponse(404, {
        error: {
          code: 'ModelNotOpen',
          message: 'account has not activated the model',
        },
      })
    );
    await expect(
      byteplusImages.generate(
        { providerModelId: 'dreamina-seedance-2-0-mini-260615', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid', name: 'ProviderError' });
  });

  it.each([[401, 'auth'], [429, 'transient'], [500, 'transient'], [400, 'invalid']] as const)(
    'maps HTTP %i to %s',
    async (status, kind) => {
      mockFetchSequence(jsonResponse(status, { error: { message: 'x' } }));
      await expect(
        byteplusImages.generate(
          { providerModelId: 'seedream-4-0-250828', prompt: 'x' },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind, name: 'ProviderError' });
    }
  );
});

describe('byteplus async adapter — seedance lane (ModelArk content tasks)', () => {
  it('t2v create posts content tasks with mapped params', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-1' }));
    const snapshot = await byteplusAsync.create(
      {
        providerModelId: 'dreamina-seedance-2-5-260628',
        prompt: 'a cat yawns',
        durationSeconds: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        generateAudio: true,
        seed: 11,
      },
      { apiKey: 'ark-key' }
    );
    const [url, init] = callAt(spy, 0);
    expect(url).toBe(
      'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks'
    );
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer ark-key'
    );
    const body = bodyOf(spy);
    expect(body.model).toBe('dreamina-seedance-2-5-260628');
    expect(body.content).toEqual([{ type: 'text', text: 'a cat yawns' }]);
    expect(body.resolution).toBe('720p');
    expect(body.ratio).toBe('16:9');
    expect(body.duration).toBe(5);
    expect(body.generate_audio).toBe(true);
    expect(body.seed).toBe(11);
    expect(body.watermark).toBe(false);
    expect(snapshot.providerTaskId).toBe('ark:cgt-1');
    expect(snapshot.status).toBe('pending');
  });

  it('i2v maps first/last frame roles; end frame without first frame is invalid', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-2' }));
    await byteplusAsync.create(
      {
        providerModelId: 'dreamina-seedance-2-0-260128',
        prompt: 'animate',
        imageUrl: 'https://media.example.com/first.png',
        endImageUrl: 'https://media.example.com/last.png',
      },
      { apiKey: 'k' }
    );
    const body = bodyOf(spy);
    expect(body.content).toEqual([
      { type: 'text', text: 'animate' },
      {
        type: 'image_url',
        image_url: { url: 'https://media.example.com/first.png' },
        role: 'first_frame',
      },
      {
        type: 'image_url',
        image_url: { url: 'https://media.example.com/last.png' },
        role: 'last_frame',
      },
    ]);

    await expect(
      byteplusAsync.create(
        {
          providerModelId: 'dreamina-seedance-2-0-260128',
          prompt: 'x',
          endImageUrl: 'https://media.example.com/last.png',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('2.5 ref2v: each reference image becomes a reference_image item; ratio and duration pass through', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-ref' }));
    const refs = [
      'https://media.example.com/scene.png',
      'https://media.example.com/hero.png',
    ];
    await byteplusAsync.create(
      {
        // 0147 路由行:唯一索引所需的 `#ref2v` 区分符,上游只发裸 id。
        providerModelId: 'dreamina-seedance-2-5-260628#ref2v',
        prompt: 'she slowly turns and smiles',
        durationSeconds: 4,
        resolution: '480p',
        aspectRatio: '16:9',
        generateAudio: false,
        toolParams: { referenceImageUrls: refs },
      },
      { apiKey: 'k' }
    );
    const body = bodyOf(spy);
    expect(body.model).toBe('dreamina-seedance-2-5-260628');
    expect(body.content).toEqual([
      { type: 'text', text: 'she slowly turns and smiles' },
      {
        type: 'image_url',
        image_url: { url: refs[0] },
        role: 'reference_image',
      },
      {
        type: 'image_url',
        image_url: { url: refs[1] },
        role: 'reference_image',
      },
    ]);
    // 官方:参考生视频 ratio / duration 无特殊约束 —— 不强制 adaptive。
    expect(body.ratio).toBe('16:9');
    expect(body.duration).toBe(4);
    expect(body.resolution).toBe('480p');
  });

  it('2.5 ref2v accepts the documented maximum of 30 reference images', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-ref30' }));
    const refs = Array.from(
      { length: 30 },
      (_, index) => `https://media.example.com/r${index}.png`
    );
    await byteplusAsync.create(
      {
        providerModelId: 'dreamina-seedance-2-5-260628',
        prompt: 'x',
        toolParams: { referenceImageUrls: refs },
      },
      { apiKey: 'k' }
    );
    const content = bodyOf(spy).content as Record<string, unknown>[];
    expect(
      content.filter((item) => item.role === 'reference_image')
    ).toHaveLength(30);
  });

  it.each([
    [
      'more than 30 reference images on 2.5',
      'dreamina-seedance-2-5-260628',
      { referenceImageUrls: Array.from({ length: 31 }, (_, i) => `https://media.example.com/r${i}.png`) },
      {},
    ],
    [
      'more than 9 reference images on the 2.0 series',
      'dreamina-seedance-2-0-260128',
      { referenceImageUrls: Array.from({ length: 10 }, (_, i) => `https://media.example.com/r${i}.png`) },
      {},
    ],
    [
      'reference images mixed with a first frame',
      'dreamina-seedance-2-5-260628',
      { referenceImageUrls: ['https://media.example.com/r.png'] },
      { imageUrl: 'https://media.example.com/first.png' },
    ],
    [
      'reference images mixed with first and last frames',
      'dreamina-seedance-2-5-260628',
      { referenceImageUrls: ['https://media.example.com/r.png'] },
      {
        imageUrl: 'https://media.example.com/first.png',
        endImageUrl: 'https://media.example.com/last.png',
      },
    ],
    [
      'reference video (not registered on this lane)',
      'dreamina-seedance-2-5-260628',
      {
        referenceImageUrls: ['https://media.example.com/r.png'],
        referenceVideoUrls: ['https://media.example.com/v.mp4'],
      },
      {},
    ],
    [
      'reference audio (not registered on this lane)',
      'dreamina-seedance-2-5-260628',
      { referenceAudioUrls: ['https://media.example.com/a.mp3'] },
      {},
    ],
    [
      'the ref2v route without any reference image',
      'dreamina-seedance-2-5-260628#ref2v',
      {},
      {},
    ],
    [
      'an unknown route tag',
      'dreamina-seedance-2-5-260628#edit',
      { referenceImageUrls: ['https://media.example.com/r.png'] },
      {},
    ],
  ] as const)(
    'rejects %s before submitting',
    async (_label, providerModelId, toolParams, frames) => {
      const spy = mockFetchSequence();
      await expect(
        byteplusAsync.create(
          {
            providerModelId,
            prompt: 'x',
            toolParams: toolParams as Record<string, unknown>,
            ...frames,
          },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind: 'invalid', name: 'ProviderError' });
      expect(spy).not.toHaveBeenCalled();
    }
  );

  it('i2v without reference images keeps the first-frame body unchanged', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-i2v' }));
    await byteplusAsync.create(
      {
        providerModelId: 'dreamina-seedance-2-5-260628',
        prompt: 'animate',
        imageUrl: 'https://media.example.com/first.png',
        aspectRatio: '16:9',
        toolParams: { referenceImageUrls: [] },
      },
      { apiKey: 'k' }
    );
    const body = bodyOf(spy);
    expect(body.content).toEqual([
      { type: 'text', text: 'animate' },
      {
        type: 'image_url',
        image_url: { url: 'https://media.example.com/first.png' },
        role: 'first_frame',
      },
    ]);
    expect(body.ratio).toBe('adaptive');
  });

  it('fail-closed on unknown resolution tier', async () => {
    await expect(
      byteplusAsync.create(
        {
          providerModelId: 'dreamina-seedance-2-0-260128',
          prompt: 'x',
          resolution: '580p',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it.each(['auto', 'adaptive'])(
    'maps shared aspect ratio %s to the ModelArk adaptive value',
    async (aspectRatio) => {
      const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-auto' }));
      await byteplusAsync.create(
        {
          providerModelId: 'dreamina-seedance-2-0-mini-260615',
          prompt: 'animate',
          imageUrl: 'https://media.example.com/first.png',
          aspectRatio,
        },
        { apiKey: 'k' }
      );
      expect(bodyOf(spy).ratio).toBe('adaptive');
    }
  );

  it.each([
    ['dreamina-seedance-2-5-260628', true, false, 'adaptive'],
    ['dreamina-seedance-2-5-260628', true, true, 'adaptive'],
    ['dreamina-seedance-2-5-260628', false, false, '9:16'],
    ['dreamina-seedance-2-0-260128', true, false, '9:16'],
    ['dreamina-seedance-2-0-fast-260128', true, false, '9:16'],
    ['dreamina-seedance-2-0-mini-260615', true, false, '9:16'],
  ] as const)(
    'maps 9:16 for %s (first=%s,last=%s) to %s',
    async (providerModelId, firstFrame, lastFrame, expectedRatio) => {
      const spy = mockFetchSequence(jsonResponse(200, { id: 'cgt-ratio' }));
      await byteplusAsync.create(
        {
          providerModelId,
          prompt: 'animate',
          aspectRatio: '9:16',
          ...(firstFrame ? { imageUrl: 'https://media.example.com/first.png' } : {}),
          ...(lastFrame ? { endImageUrl: 'https://media.example.com/last.png' } : {}),
        },
        { apiKey: 'k' }
      );
      expect(bodyOf(spy).ratio).toBe(expectedRatio);
    }
  );

  it.each([
    ['dreamina-seedance-2-0-mini-260615', undefined],
    ['dreamina-seedance-2-5-260628', 'https://media.example.com/first.png'],
  ])('rejects unsupported aspect ratios before submitting %s', async (providerModelId, imageUrl) => {
    const spy = mockFetchSequence();
    await expect(
      byteplusAsync.create(
        {
          providerModelId: providerModelId!,
          prompt: 'x',
          aspectRatio: '2:1',
          imageUrl,
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid', name: 'ProviderError' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('create maps 404 ModelNotOpen to terminal invalid (2026-10-17 live evidence)', async () => {
    mockFetchSequence(
      jsonResponse(404, {
        error: {
          code: 'ModelNotOpen',
          message: 'account has not activated the model x. Please activate the model service in the Ark Console.',
        },
      })
    );
    await expect(
      byteplusAsync.create(
        { providerModelId: 'dreamina-seedance-2-0-mini-260615', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid', name: 'ProviderError' });
  });

  it('classifies the actual EP1 400 PrivacyInformation response as a terminal content refusal', async () => {
    // 2026-10-18 EP1 Mini 首帧提交的真实错误体;该图不重试其他端点。
    const error = {
      code: 'InputImageSensitiveContentDetected.PrivacyInformation',
      message: "The request failed because the input image 'content[1]' may contain real person. Request id: 021792299812559e0fa5d59a7b50e9f748f37815b909e28a4a4c2",
      param: '',
      type: 'BadRequest',
    };
    mockFetchSequence(jsonResponse(400, { error }));
    const result = await byteplusAsync
      .create(
        {
          providerModelId: 'dreamina-seedance-2-0-mini-260615',
          prompt: 'animate the saved fictional adult character',
          imageUrl: 'https://media.example.com/gen/owned-starting-frame.jpg',
        },
        { apiKey: 'k' }
      )
      .catch((error) => error);
    expect(result).toMatchObject({
      kind: 'refused',
      name: 'ProviderError',
      status: 400,
    });
    expect(result.message).toContain(error.code);
    expect(result.message).toContain(error.message);
  });

  it('recognizes the structured InputImageSensitiveContentDetected root code', async () => {
    mockFetchSequence(
      jsonResponse(400, {
        error: { code: 'InputImageSensitiveContentDetected', message: 'input rejected' },
      })
    );
    await expect(
      byteplusAsync.create(
        { providerModelId: 'dreamina-seedance-2-0-mini-260615', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused', status: 400 });
  });

  it.each([[401, 'auth'], [403, 'auth'], [429, 'transient'], [500, 'transient']] as const)(
    'keeps HTTP %i classified as %s even with a refusal code',
    async (status, kind) => {
      mockFetchSequence(
        jsonResponse(status, {
          error: {
            code: 'InputImageSensitiveContentDetected.PrivacyInformation',
            message: 'input rejected',
          },
        })
      );
      await expect(
        byteplusAsync.create(
          { providerModelId: 'dreamina-seedance-2-0-mini-260615', prompt: 'x' },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind, status });
    }
  );

  it.each([
    JSON.stringify({
      error: {
        code: 'ModelNotOpen',
        message: 'InputImageSensitiveContentDetected.PrivacyInformation',
      },
    }),
    JSON.stringify({
      error: { code: 'InputImageSensitiveContentDetectedOther', message: 'input rejected' },
    }),
    'InputImageSensitiveContentDetected.PrivacyInformation',
  ])('does not infer refusal from an unknown code or free text (%s)', async (body) => {
    mockFetchSequence(new Response(body, { status: 400 }));
    await expect(
      byteplusAsync.create(
        { providerModelId: 'dreamina-seedance-2-0-mini-260615', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid', status: 400 });
  });

  it('get maps ark statuses and surfaces video_url on success', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { id: 'cgt-1', status: 'queued' }),
      jsonResponse(200, { id: 'cgt-1', status: 'running' }),
      jsonResponse(200, {
        id: 'cgt-1',
        status: 'succeeded',
        content: { video_url: 'https://cdn/x.mp4' },
        // 2026-10-18 Mini 4s/480p/9:16 真任务的响应字段与用量。
        usage: { completion_tokens: 40594, total_tokens: 40594 },
        seed: 11,
        duration: 4,
        resolution: '480p',
        ratio: '9:16',
      }),
      jsonResponse(200, {
        id: 'cgt-1',
        status: 'failed',
        error: { code: 'X', message: 'boom' },
      })
    );
    const opts = { apiKey: 'k' };
    expect((await byteplusAsync.get('ark:cgt-1', opts)).status).toBe('pending');
    expect((await byteplusAsync.get('ark:cgt-1', opts)).status).toBe(
      'in_progress'
    );
    const done = await byteplusAsync.get('ark:cgt-1', opts);
    expect(done.status).toBe('completed');
    expect(done.unsignedUrls).toEqual(['https://cdn/x.mp4']);
    expect(done.costUsd).toBeNull();
    expect(done.responseMeta).toEqual({
      usage: { completion_tokens: 40594, total_tokens: 40594 },
      seed: 11,
      duration: 4,
      resolution: '480p',
      ratio: '9:16',
    });
    const failed = await byteplusAsync.get('ark:cgt-1', opts);
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toBe('boom');
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it('get treats 404 as terminal failure (7-day retention)', async () => {
    mockFetchSequence(jsonResponse(404, { error: { message: 'not found' } }));
    const snapshot = await byteplusAsync.get('ark:gone', { apiKey: 'k' });
    expect(snapshot.status).toBe('failed');
  });
});

describe('byteplus async adapter — omnihuman lane (Vision CVSubmitTask, sigv4)', () => {
  const signedKey = 'ark-key|ak-test|sk-test';

  it('submits CVSubmitTask with signed auth and documented fields only', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { code: 10000, data: { task_id: 't-1' } })
    );
    const snapshot = await byteplusAsync.create(
      {
        providerModelId: 'vision:realman_avatar_picture_omni_cv',
        prompt: 'ignored prompt',
        imageUrl: 'https://media.example.com/face.jpg',
        audioUrl: 'https://media.example.com/voice.mp3',
        resolution: '1080p',
      },
      { apiKey: signedKey }
    );
    const [url, init] = callAt(spy, 0);
    expect(url).toBe(
      'https://cv.byteplusapi.com/?Action=CVSubmitTask&Version=2024-06-06'
    );
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      /^HMAC-SHA256 Credential=ak-test\/\d{8}\/ap-southeast-1\/cv\/request, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=[0-9a-f]{64}$/
    );
    const body = bodyOf(spy);
    expect(body).toEqual({
      req_key: 'realman_avatar_picture_omni_cv',
      image_url: 'https://media.example.com/face.jpg',
      audio_url: 'https://media.example.com/voice.mp3',
    });
    expect(snapshot.providerTaskId).toBe('cv:t-1');
    expect(snapshot.responseMeta?.droppedParams).toMatchObject({
      resolution: '1080p',
      prompt: true,
    });
  });

  it('domestic baseUrl switches Vision to volcengineapi + cn-north-1', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { code: 10000, data: { task_id: 't-2' } })
    );
    await byteplusAsync.create(
      {
        providerModelId: 'vision:realman_avatar_picture_omni_cv',
        prompt: 'x',
        imageUrl: 'https://media.example.com/face.jpg',
        audioUrl: 'https://media.example.com/voice.mp3',
      },
      {
        apiKey: signedKey,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      }
    );
    const [url, init] = callAt(spy, 0);
    expect(url).toContain('https://visual.volcengineapi.com/');
    expect(
      (init.headers as Record<string, string>).authorization
    ).toContain('/cn-north-1/cv/request');
  });

  it('requires AK/SK for the vision lane', async () => {
    await expect(
      byteplusAsync.create(
        {
          providerModelId: 'vision:realman_avatar_picture_omni_cv',
          prompt: 'x',
          imageUrl: 'https://media.example.com/face.jpg',
          audioUrl: 'https://media.example.com/voice.mp3',
        },
        { apiKey: 'bearer-only' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('maps vision business codes: 50400 auth, 50510 refused, other invalid', async () => {
    const request = {
      providerModelId: 'vision:realman_avatar_picture_omni_cv',
      prompt: 'x',
      imageUrl: 'https://media.example.com/face.jpg',
      audioUrl: 'https://media.example.com/voice.mp3',
    };
    mockFetchSequence(
      jsonResponse(200, { code: 50400, message: 'Access Denied', data: null })
    );
    await expect(
      byteplusAsync.create(request, { apiKey: signedKey })
    ).rejects.toMatchObject({ kind: 'auth' });

    mockFetchSequence(
      jsonResponse(200, { code: 50510, message: 'Algovproxy Risk Error', data: null })
    );
    await expect(
      byteplusAsync.create(request, { apiKey: signedKey })
    ).rejects.toMatchObject({ kind: 'refused' });

    mockFetchSequence(jsonResponse(200, { code: 50217, message: 'x', data: null }));
    await expect(
      byteplusAsync.create(request, { apiKey: signedKey })
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('get parses done resp_data video_url; not_found is terminal', async () => {
    const respData = JSON.stringify({ video_url: 'https://cdn/omni.mp4' });
    mockFetchSequence(
      jsonResponse(200, {
        code: 10000,
        data: { status: 'done', resp_data: respData },
      }),
      jsonResponse(200, { code: 10000, data: { status: 'in_queue' } }),
      jsonResponse(200, { code: 10000, data: { status: 'not_found' } })
    );
    const opts = { apiKey: signedKey };
    const done = await byteplusAsync.get('cv:t-1', opts);
    expect(done.status).toBe('completed');
    expect(done.unsignedUrls).toEqual(['https://cdn/omni.mp4']);
    expect((await byteplusAsync.get('cv:t-1', opts)).status).toBe('pending');
    expect((await byteplusAsync.get('cv:t-1', opts)).status).toBe('failed');
  });
});

describe('byteplus async adapter — vcube lane (VOD StartExecution)', () => {
  const signedKey = 'ark-key|ak-test|sk-test';
  const ENV = { BYTEPLUS_VOD_SPACE_NAME: 'lqwart-vod' };

  it('create pulls the source url into the VOD space and packs a two-phase task id', async () => {
    vi.stubEnv('BYTEPLUS_VOD_SPACE_NAME', ENV.BYTEPLUS_VOD_SPACE_NAME);
    const spy = mockFetchSequence(
      jsonResponse(200, {
        ResponseMetadata: {},
        Result: { Data: [{ Vid: 'v0abc', SourceUrl: 'https://media.example.com/in.mp4' }] },
      })
    );
    const snapshot = await byteplusAsync.create(
      {
        providerModelId: 'vod:vcube:pro',
        prompt: '',
        videoUrl: 'https://media.example.com/in.mp4',
        resolution: '2k',
        toolParams: { frameRate: 30 },
      },
      { apiKey: signedKey }
    );
    const [url, init] = callAt(spy, 0);
    expect(url).toContain('https://vod.byteplusapi.com/');
    expect(url).toContain('Action=UploadMediaByUrl');
    expect(url).toContain('Version=2020-08-01');
    expect(init.body).toContain('SpaceName=lqwart-vod');
    expect(snapshot.providerTaskId).toBe('vod:v0abc|2k|30|pro');
    expect(snapshot.status).toBe('pending');
    vi.unstubAllEnvs();
  });

  it('missing tier/fps falls closed to the most expensive billed tier (4k/60)', async () => {
    vi.stubEnv('BYTEPLUS_VOD_SPACE_NAME', ENV.BYTEPLUS_VOD_SPACE_NAME);
    mockFetchSequence(
      jsonResponse(200, { ResponseMetadata: {}, Result: { Data: [{ Vid: 'v0def' }] } })
    );
    const snapshot = await byteplusAsync.create(
      { providerModelId: 'vod:vcube:standard', prompt: '', videoUrl: 'https://x/in.mp4' },
      { apiKey: signedKey }
    );
    expect(snapshot.providerTaskId).toBe('vod:v0def|4k|60|standard');
    vi.unstubAllEnvs();
  });

  it('get drives StartExecution idempotently then polls GetExecution to a play url', async () => {
    vi.stubEnv('BYTEPLUS_VOD_SPACE_NAME', ENV.BYTEPLUS_VOD_SPACE_NAME);
    const spy = mockFetchSequence(
      // StartExecution
      jsonResponse(200, { ResponseMetadata: {}, Result: { RunId: 'hb:run-1' } }),
      // GetExecution → Success
      jsonResponse(200, {
        ResponseMetadata: {},
        Result: {
          RunId: 'hb:run-1',
          Status: 'Success',
          Output: { Type: 'Task', Task: { Type: 'Enhance', Enhance: { FileId: 'f-1' } } },
        },
      }),
      // GetPlayInfo
      jsonResponse(200, {
        ResponseMetadata: {},
        Result: { Data: { PlayInfoList: [{ MainPlayUrl: 'https://play/x.mp4' }] } },
      })
    );
    const snapshot = await byteplusAsync.get('vod:v0abc|2k|30|pro', {
      apiKey: signedKey,
    });
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toEqual(['https://play/x.mp4']);

    const [startUrl, startInit] = callAt(spy, 0);
    expect(startUrl).toContain('Action=StartExecution');
    const startBody = bodyOf(spy, 0);
    expect(startBody.Input).toEqual({ Type: 'Vid', Vid: 'v0abc' });
    const enhanceCfg = (
      startBody.Operation as {
        Task: { Enhance: { Type: string; MoeEnhance: Record<string, any> } };
      }
    ).Task.Enhance;
    expect(enhanceCfg.Type).toBe('Moe');
    expect(enhanceCfg.MoeEnhance.Config).toBe('aigc');
    expect(enhanceCfg.MoeEnhance.Target).toEqual({ Res: '2k', Fps: 30 });
    expect(enhanceCfg.MoeEnhance.VideoStrategy.EnhanceLevel).toBe('Pro');
    expect((startBody.Control as Record<string, unknown>).ClientToken).toMatch(
      /^lqw[0-9a-f]{16}$/
    );

    const [getUrl] = callAt(spy, 1);
    expect(getUrl).toContain('Action=GetExecution');
    expect(getUrl).toContain('RunId=hb%3Arun-1');
    const [playUrl] = callAt(spy, 2);
    expect(playUrl).toContain('Action=GetPlayInfo');
    expect(playUrl).toContain('FileId=f-1');
    vi.unstubAllEnvs();
  });

  it('get keeps pending while the vid pull is still in flight (InvalidVidOrUri)', async () => {
    vi.stubEnv('BYTEPLUS_VOD_SPACE_NAME', ENV.BYTEPLUS_VOD_SPACE_NAME);
    mockFetchSequence(
      jsonResponse(200, {
        ResponseMetadata: {
          Error: { Code: 'InvalidParameter.InvalidVidOrUri', Message: 'input not found' },
        },
      })
    );
    const snapshot = await byteplusAsync.get('vod:v0abc|2k|30|pro', {
      apiKey: signedKey,
    });
    expect(snapshot.status).toBe('pending');
    vi.unstubAllEnvs();
  });

  it('maps volc envelope errors: auth / transient / invalid', async () => {
    vi.stubEnv('BYTEPLUS_VOD_SPACE_NAME', ENV.BYTEPLUS_VOD_SPACE_NAME);
    const request = {
      providerModelId: 'vod:vcube:standard',
      prompt: '',
      videoUrl: 'https://x/in.mp4',
    };
    mockFetchSequence(
      jsonResponse(200, {
        ResponseMetadata: { Error: { Code: 'AccessDenied', Message: 'x' } },
      })
    );
    await expect(
      byteplusAsync.create(request, { apiKey: signedKey })
    ).rejects.toMatchObject({ kind: 'auth' });

    mockFetchSequence(
      jsonResponse(200, {
        ResponseMetadata: { Error: { Code: 'InternalError.UploadError', Message: 'x' } },
      })
    );
    await expect(
      byteplusAsync.create(request, { apiKey: signedKey })
    ).rejects.toMatchObject({ kind: 'transient' });

    mockFetchSequence(
      jsonResponse(200, {
        ResponseMetadata: {
          Error: { Code: 'InvalidParameter.SpaceNotExistsError', Message: 'x' },
        },
      })
    );
    await expect(
      byteplusAsync.create(request, { apiKey: signedKey })
    ).rejects.toMatchObject({ kind: 'invalid' });
    vi.unstubAllEnvs();
  });
});
