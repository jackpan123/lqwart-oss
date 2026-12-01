import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProviderError } from '@/platform/kernel/provider';
import { klingAsync } from '@/extensions/ai/kling/videos';

const OPTS = { apiKey: 'api-key-kling-fake-smoke' };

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

function call(spy: ReturnType<typeof mockFetchSequence>, i = 0) {
  const [url, init] = spy.mock.calls[i] as [string, RequestInit];
  return {
    url,
    init,
    // 惰性解析:GET 轮询无 body,只在 POST 断言时访问。
    get body(): Record<string, unknown> {
      return JSON.parse(init.body as string) as Record<string, unknown>;
    },
    auth: (init.headers as Record<string, string>).authorization,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('kling Bearer auth (新控制台单 API Key,2026-10-17 实测口径)', () => {
  it('sends the API key verbatim as the Bearer token', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: { task_id: 't1', task_status: 'submitted' },
      })
    );
    await klingAsync.create(
      { providerModelId: 'v1/videos/text2video#kling-v2-6@pro', prompt: 'x' },
      OPTS
    );
    expect(call(spy).auth).toBe('Bearer api-key-kling-fake-smoke');
  });

  it('rejects an empty API key as auth before any fetch', async () => {
    const spy = mockFetchSequence();
    await expect(
      klingAsync.create(
        { providerModelId: 'v1/videos/lip-sync', prompt: '', videoUrl: 'v', audioUrl: 'a' },
        { apiKey: '   ' }
      )
    ).rejects.toMatchObject({ kind: 'auth' });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('kling classic family (v1)', () => {
  it('t2v submits model_name/mode/duration/aspect_ratio and encodes task id', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: { task_id: 'task-1', task_status: 'submitted' },
      })
    );
    const snapshot = await klingAsync.create(
      {
        providerModelId: 'v1/videos/text2video#kling-v2-6@pro',
        prompt: 'a cat',
        negativePrompt: 'blurry',
        durationSeconds: 10,
        aspectRatio: '9:16',
        generateAudio: true,
      },
      OPTS
    );
    const { url, body } = call(spy);
    expect(url).toBe('https://api-singapore.klingai.com/v1/videos/text2video');
    expect(body.model_name).toBe('kling-v2-6');
    expect(body.mode).toBe('pro');
    expect(body.duration).toBe('10');
    expect(body.aspect_ratio).toBe('9:16');
    expect(body.sound).toBe('on');
    expect(body.negative_prompt).toBe('blurry');
    expect(snapshot.providerTaskId).toBe('v1|v1/videos/text2video|task-1');
    expect(snapshot.status).toBe('pending');
  });

  it('does not send sound to models without support (v2.5-turbo)', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: { task_id: 't', task_status: 'submitted' },
      })
    );
    await klingAsync.create(
      {
        providerModelId: 'v1/videos/text2video#kling-v2-5-turbo@pro',
        prompt: 'x',
        generateAudio: true,
      },
      OPTS
    );
    expect(call(spy).body.sound).toBeUndefined();
  });

  it('polls the per-endpoint path and maps succeed → completed with urls', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: {
          task_id: 'task-1',
          task_status: 'succeed',
          task_result: { videos: [{ id: 'v1', url: 'https://cdn/x.mp4', duration: '10' }] },
        },
      })
    );
    const snapshot = await klingAsync.get('v1|v1/videos/text2video|task-1', OPTS);
    expect(call(spy).url).toBe(
      'https://api-singapore.klingai.com/v1/videos/text2video/task-1'
    );
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toEqual(['https://cdn/x.mp4']);
  });

  it('surfaces failed tasks with the provider message', async () => {
    mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: {
          task_id: 't',
          task_status: 'failed',
          task_status_msg: 'triggered content risk control',
        },
      })
    );
    const snapshot = await klingAsync.get('v1|v1/videos/lip-sync|t', OPTS);
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorMessage).toContain('risk control');
  });

  it('lip-sync audio2video maps videoUrl/audioUrl into input', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: { task_id: 't', task_status: 'submitted' },
      })
    );
    await klingAsync.create(
      {
        providerModelId: 'v1/videos/lip-sync',
        prompt: '',
        videoUrl: 'https://cdn/in.mp4',
        audioUrl: 'https://cdn/voice.mp3',
      },
      OPTS
    );
    expect(call(spy).body.input).toEqual({
      video_url: 'https://cdn/in.mp4',
      mode: 'audio2video',
      audio_type: 'url',
      audio_url: 'https://cdn/voice.mp3',
    });
  });

  it('avatar pro submits image + sound_file + mode pro', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: { task_id: 't', task_status: 'submitted' },
      })
    );
    await klingAsync.create(
      {
        providerModelId: 'v1/videos/avatar/image2video@pro',
        prompt: 'excitedly talking',
        imageUrl: 'https://cdn/face.png',
        audioUrl: 'https://cdn/voice.mp3',
      },
      OPTS
    );
    const { url, body } = call(spy);
    expect(url).toBe(
      'https://api-singapore.klingai.com/v1/videos/avatar/image2video'
    );
    expect(body).toMatchObject({
      image: 'https://cdn/face.png',
      sound_file: 'https://cdn/voice.mp3',
      mode: 'pro',
      prompt: 'excitedly talking',
    });
  });

  it('image generations clamps n and drops negative_prompt for i2i', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: { task_id: 't', task_status: 'submitted' },
      })
    );
    await klingAsync.create(
      {
        providerModelId: 'v1/images/generations#kling-v3',
        prompt: 'pixar dog',
        negativePrompt: 'city',
        imageUrls: ['https://cdn/dog.png'],
        n: 12,
        resolutionTier: '2k',
        aspectRatio: '4:3',
      },
      OPTS
    );
    const body = call(spy).body;
    expect(body.model_name).toBe('kling-v3');
    expect(body.image).toBe('https://cdn/dog.png');
    expect(body.n).toBe(9);
    expect(body.resolution).toBe('2k');
    expect(body.aspect_ratio).toBe('4:3');
    expect(body.negative_prompt).toBeUndefined();
  });
});

describe('kling new family (v2, 3.0 代)', () => {
  it('t2v submits settings with integer duration and audio native', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { code: 0, data: { id: 'v2-task', status: 'submitted' } })
    );
    const snapshot = await klingAsync.create(
      {
        providerModelId: 'text-to-video/kling-3.0',
        prompt: 'train window',
        durationSeconds: 12.4,
        resolution: '1080p',
        aspectRatio: '16:9',
        generateAudio: true,
        toolParams: { multiShot: true },
      },
      OPTS
    );
    const { url, body } = call(spy);
    expect(url).toBe('https://api-singapore.klingai.com/text-to-video/kling-3.0');
    expect(body.prompt).toBe('train window');
    expect(body.settings).toEqual({
      resolution: '1080p',
      duration: 12,
      audio: 'native',
      multi_shot: true,
      aspect_ratio: '16:9',
    });
    expect(snapshot.providerTaskId).toBe('v2||v2-task');
  });

  it('i2v packs prompt + first_frame into contents and omits aspect_ratio', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { code: 0, data: { id: 't', status: 'submitted' } })
    );
    await klingAsync.create(
      {
        providerModelId: 'image-to-video/kling-3.0-turbo',
        prompt: 'walk',
        imageUrl: 'https://cdn/first.png',
        endImageUrl: 'https://cdn/last.png',
      },
      OPTS
    );
    const body = call(spy).body;
    expect(body.contents).toEqual([
      { type: 'prompt', text: 'walk' },
      { type: 'first_frame', url: 'https://cdn/first.png' },
      { type: 'last_frame', url: 'https://cdn/last.png' },
    ]);
    const settings = body.settings as Record<string, unknown>;
    expect(settings.aspect_ratio).toBeUndefined();
    expect(settings.audio).toBe('off');
  });

  it('motion-control pins the price tier into settings.resolution', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { code: 0, data: { id: 't', status: 'submitted' } })
    );
    await klingAsync.create(
      {
        providerModelId: 'motion-control/kling-3.0#1080p',
        prompt: 'dance',
        imageUrl: 'https://cdn/char.png',
        videoUrl: 'https://cdn/dance.mp4',
        toolParams: { characterOrientation: 'image' },
      },
      OPTS
    );
    const { url, body } = call(spy);
    expect(url).toBe('https://api-singapore.klingai.com/motion-control/kling-3.0');
    expect(body.contents).toEqual([
      { type: 'prompt', text: 'dance' },
      { type: 'image', url: 'https://cdn/char.png' },
      { type: 'video', url: 'https://cdn/dance.mp4' },
    ]);
    expect(body.settings).toEqual({
      character_orientation: 'image',
      resolution: '1080p',
      audio: 'original',
    });
  });

  it('polls the unified /tasks endpoint and reads USD billing as costUsd', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: [
          {
            id: 'v2-task',
            status: 'succeeded',
            outputs: [
              { type: 'video', url: 'https://cdn/out.mp4', duration: '10' },
            ],
            billing: [
              { charge_type: 'cash', amount: '8.00', currency: 'USD' },
              { charge_type: 'unit', amount: '5', currency: null },
            ],
          },
        ],
      })
    );
    const snapshot = await klingAsync.get('v2||v2-task', OPTS);
    expect(call(spy).url).toBe(
      'https://api-singapore.klingai.com/tasks?task_ids=v2-task'
    );
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toEqual(['https://cdn/out.mp4']);
    expect(snapshot.costUsd).toBe(8);
  });

  it('billing without currency (实测资源包扣减形态) → costUsd null', async () => {
    mockFetchSequence(
      jsonResponse(200, {
        code: 0,
        data: [
          {
            id: 'v2-task',
            status: 'succeeded',
            outputs: [{ type: 'video', url: 'https://cdn/out.mp4', duration: '3.041' }],
            billing: [{ charge_type: 'unit', amount: '2.4', package_type: 'video' }],
          },
        ],
      })
    );
    const snapshot = await klingAsync.get('v2||v2-task', OPTS);
    expect(snapshot.status).toBe('completed');
    expect(snapshot.costUsd).toBeNull();
  });
});

describe('kling error mapping', () => {
  it('maps 401 → auth and 429 → transient', async () => {
    mockFetchSequence(jsonResponse(401, { code: 40100, message: 'bad token' }));
    await expect(
      klingAsync.create(
        { providerModelId: 'text-to-video/kling-3.0', prompt: 'x' },
        OPTS
      )
    ).rejects.toMatchObject({ kind: 'auth' });

    mockFetchSequence(jsonResponse(429, { code: 42900, message: 'slow down' }));
    await expect(
      klingAsync.create(
        { providerModelId: 'text-to-video/kling-3.0', prompt: 'x' },
        OPTS
      )
    ).rejects.toMatchObject({ kind: 'transient' });
  });

  it('maps 429 + code 1102 (余额不足,2026-10-17 实测) → auth,不落入 transient', async () => {
    mockFetchSequence(
      jsonResponse(429, { code: 1102, message: 'Account balance not enough' })
    );
    await expect(
      klingAsync.create(
        { providerModelId: 'v1/images/generations#kling-v3', prompt: 'x' },
        OPTS
      )
    ).rejects.toMatchObject({ kind: 'auth' });
  });

  it('maps a non-zero envelope code on HTTP 200 to invalid', async () => {
    mockFetchSequence(jsonResponse(200, { code: 1301, message: 'bad param' }));
    await expect(
      klingAsync.create(
        { providerModelId: 'text-to-video/kling-3.0', prompt: 'x' },
        OPTS
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('rejects unknown providerModelId without hitting the wire', async () => {
    const spy = mockFetchSequence();
    await expect(
      klingAsync.create(
        { providerModelId: 'v1/videos/nope', prompt: 'x' },
        OPTS
      )
    ).rejects.toBeInstanceOf(ProviderError);
    expect(spy).not.toHaveBeenCalled();
  });
});
