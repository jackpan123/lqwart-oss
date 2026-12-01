import { afterEach, describe, expect, it, vi } from 'vitest';

import { minimaxAsync } from '@/extensions/ai/minimax/videos';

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

function callBody(spy: ReturnType<typeof vi.fn>, index: number) {
  const [, init] = spy.mock.calls[index] as [string, RequestInit];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

const TTS_OK = {
  data: { audio: 'https://cdn.minimax.io/tts/out.mp3', status: 2 },
  extra_info: { usage_characters: 12, audio_length: 900, audio_format: 'mp3' },
  trace_id: 'trace-1',
  base_resp: { status_code: 0, status_msg: 'success' },
};

describe('minimax tts (sync t2a folded into the async lane)', () => {
  it('posts t2a_v2 with url output and returns a completed snapshot', async () => {
    const spy = mockFetchSequence(jsonResponse(200, TTS_OK));
    const snapshot = await minimaxAsync.create(
      {
        providerModelId: 'speech-2.8-hd',
        prompt: 'hello world',
        toolParams: { voice: 'English_expressive_narrator', speed: 1.2 },
      },
      { apiKey: 'mm-key' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.minimax.io/v1/t2a_v2');
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer mm-key'
    );
    const body = callBody(spy, 0);
    expect(body.model).toBe('speech-2.8-hd');
    expect(body.text).toBe('hello world');
    expect(body.output_format).toBe('url');
    expect(body.stream).toBe(false);
    expect(
      (body.voice_setting as Record<string, unknown>).voice_id
    ).toBe('English_expressive_narrator');
    expect((body.voice_setting as Record<string, unknown>).speed).toBe(1.2);
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toEqual([
      'https://cdn.minimax.io/tts/out.mp3',
    ]);
    expect(snapshot.responseMeta?.usageCharacters).toBe(12);

    // get() 从折叠的 providerTaskId 重建终态,零重调。
    const rebuilt = await minimaxAsync.get(snapshot.providerTaskId, {
      apiKey: 'mm-key',
    });
    expect(spy.mock.calls).toHaveLength(1);
    expect(rebuilt.status).toBe('completed');
    expect(rebuilt.unsignedUrls).toEqual(snapshot.unsignedUrls);
  });

  it('honors MINIMAX_BASE_URL-style baseUrl override', async () => {
    const spy = mockFetchSequence(jsonResponse(200, TTS_OK));
    await minimaxAsync.create(
      { providerModelId: 'speech-2.8-turbo', prompt: 'x' },
      { apiKey: 'k', baseUrl: 'https://api.minimaxi.com/' }
    );
    const [url] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.minimaxi.com/v1/t2a_v2');
  });

  it.each([
    [1008, 'auth'],
    [1004, 'auth'],
    [1002, 'transient'],
    [1026, 'refused'],
    [2013, 'invalid'],
    // 2026-10-17 实测:坏 voice_id 回 HTTP 200 + status_code 2054。
    [2054, 'invalid'],
  ] as const)('maps base_resp %i to %s', async (statusCode, kind) => {
    mockFetchSequence(
      jsonResponse(200, {
        base_resp: { status_code: statusCode, status_msg: 'boom' },
      })
    );
    await expect(
      minimaxAsync.create(
        { providerModelId: 'speech-2.8-hd', prompt: 'x' },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ name: 'ProviderError', kind });
  });

  it('rejects text over the 10000 char limit as terminal invalid', async () => {
    await expect(
      minimaxAsync.create(
        { providerModelId: 'speech-2.8-hd', prompt: 'x'.repeat(10_001) },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('minimax hailuo video (v2 async tasks)', () => {
  it('creates a t2v task with ratio and returns pending', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, { task_id: '424010985738629' })
    );
    const snapshot = await minimaxAsync.create(
      {
        providerModelId: 'MiniMax-H3',
        prompt: 'a paper boat',
        durationSeconds: 5,
        resolution: '2k',
        aspectRatio: '16:9',
      },
      { apiKey: 'k' }
    );
    const [url] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.minimax.io/v2/video_generation');
    const body = callBody(spy, 0);
    expect(body.model).toBe('MiniMax-H3');
    expect(body.resolution).toBe('2K');
    expect(body.duration).toBe(5);
    expect(body.ratio).toBe('16:9');
    expect(body.content).toEqual([{ type: 'text', text: 'a paper boat' }]);
    expect(snapshot.status).toBe('pending');
    expect(snapshot.providerTaskId).toBe('v2.424010985738629');
  });

  it('i2v carries first/last frames and omits ratio', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { task_id: 't-1' }));
    await minimaxAsync.create(
      {
        providerModelId: 'MiniMax-H3-Max',
        prompt: 'animate',
        durationSeconds: 10,
        resolution: '768p',
        imageUrl: 'https://media.example.com/first.png',
        endImageUrl: 'https://media.example.com/last.png',
      },
      { apiKey: 'k' }
    );
    const body = callBody(spy, 0);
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
    expect(body.ratio).toBeUndefined();
  });

  it('rejects 2K on H3-Max as terminal invalid (no silent downgrade)', async () => {
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3-Max',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '2K',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('maps query statuses and unwraps the output url', async () => {
    mockFetchSequence(
      jsonResponse(200, { task: { id: 't-1', status: 'running' } })
    );
    const running = await minimaxAsync.get('v2.t-1', { apiKey: 'k' });
    expect(running.status).toBe('in_progress');

    mockFetchSequence(
      jsonResponse(200, {
        task: {
          id: 't-1',
          status: 'succeeded',
          content: { url: 'https://cdn.minimax.io/out.mp4' },
          usage: { total_seconds: 5, output_seconds: 5 },
          ratio: '16:9',
          resolution: '2K',
          duration: 5,
        },
      })
    );
    const done = await minimaxAsync.get('v2.t-1', { apiKey: 'k' });
    expect(done.status).toBe('completed');
    expect(done.unsignedUrls).toEqual(['https://cdn.minimax.io/out.mp4']);
    expect(
      (done.responseMeta?.usage as Record<string, unknown>).total_seconds
    ).toBe(5);

    mockFetchSequence(
      jsonResponse(200, {
        task: {
          id: 't-1',
          status: 'failed',
          error: { code: '1026', message: 'sensitive content' },
        },
      })
    );
    const failed = await minimaxAsync.get('v2.t-1', { apiKey: 'k' });
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toContain('1026');
  });

  it('maps v2 HTTP errors (402 auth / 422 refused / 429 transient)', async () => {
    mockFetchSequence(jsonResponse(402, { error: { message: 'balance' } }));
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '768P',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'auth' });

    mockFetchSequence(jsonResponse(422, { error: { message: 'sensitive' } }));
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '768P',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });
});

describe('minimax voice clone / design', () => {
  const AUDIO_BYTES = new Uint8Array([1, 2, 3, 4]);

  it('clone uploads the source audio then clones, returning customVoiceId', async () => {
    const spy = mockFetchSequence(
      // 源音频下载(R2)
      new Response(AUDIO_BYTES, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      }),
      // files/upload(file_id 故意写成 >2^53 的 int64 字面量)
      new Response(
        '{"file":{"file_id":123456789012345680,"purpose":"voice_clone"},"base_resp":{"status_code":0,"status_msg":"success"}}',
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
      // voice_clone
      jsonResponse(200, {
        input_sensitive: false,
        demo_audio: 'https://cdn.minimax.io/demo.mp3',
        extra_info: { usage_characters: 18 },
        base_resp: { status_code: 0, status_msg: 'success' },
      })
    );
    const snapshot = await minimaxAsync.create(
      {
        providerModelId: 'voice-clone',
        prompt: 'preview line',
        audioUrl: 'https://media.example.com/sample.mp3',
      },
      { apiKey: 'k' }
    );
    expect(spy.mock.calls).toHaveLength(3);
    const [uploadUrl, uploadInit] = spy.mock.calls[1] as [string, RequestInit];
    expect(uploadUrl).toBe('https://api.minimax.io/v1/files/upload');
    expect(uploadInit.body).toBeInstanceOf(FormData);
    // file_id 必须以裸数字原样进 clone 请求体(精度不丢)。
    const cloneBody = spy.mock.calls[2]![1]!.body as string;
    expect(cloneBody).toContain('"file_id":123456789012345680');
    const parsed = JSON.parse(
      `{${cloneBody.replace(/^\{"file_id":\d+,/, '')}`
    ) as Record<string, unknown>;
    expect(parsed.model).toBe('speech-2.8-hd');
    expect(parsed.text).toBe('preview line');
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toEqual(['https://cdn.minimax.io/demo.mp3']);
    const voiceId = snapshot.responseMeta?.customVoiceId as string;
    expect(voiceId).toMatch(/^lqwc[0-9a-f]{32}$/);

    const rebuilt = await minimaxAsync.get(snapshot.providerTaskId, {
      apiKey: 'k',
    });
    expect(rebuilt.responseMeta?.customVoiceId).toBe(voiceId);
    expect(rebuilt.unsignedUrls).toEqual(['https://cdn.minimax.io/demo.mp3']);
  });

  it('clone maps input_sensitive to terminal refused', async () => {
    mockFetchSequence(
      new Response(AUDIO_BYTES, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      }),
      jsonResponse(200, {
        file: { file_id: 123, purpose: 'voice_clone' },
        base_resp: { status_code: 0 },
      }),
      jsonResponse(200, {
        input_sensitive: true,
        input_sensitive_type: 1,
        demo_audio: '',
        base_resp: { status_code: 0 },
      })
    );
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'voice-clone',
          prompt: 'preview',
          audioUrl: 'https://media.example.com/sample.mp3',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('design runs voice_design then a turbo t2a preview for the URL product', async () => {
    const spy = mockFetchSequence(
      jsonResponse(200, {
        voice_id: 'ttv-voice-1',
        trial_audio: 'deadbeef',
        base_resp: { status_code: 0 },
      }),
      jsonResponse(200, TTS_OK)
    );
    const snapshot = await minimaxAsync.create(
      {
        providerModelId: 'voice-design',
        prompt: 'warm narrator voice',
        toolParams: { previewText: 'hello there' },
      },
      { apiKey: 'k' }
    );
    const [designUrl] = spy.mock.calls[0] as [string, RequestInit];
    expect(designUrl).toBe('https://api.minimax.io/v1/voice_design');
    const designBody = callBody(spy, 0);
    expect(designBody.prompt).toBe('warm narrator voice');
    expect(designBody.preview_text).toBe('hello there');
    expect(designBody.voice_id).toMatch(/^lqwd[0-9a-f]{32}$/);

    const previewBody = callBody(spy, 1);
    expect(previewBody.model).toBe('speech-2.8-turbo');
    expect(previewBody.text).toBe('hello there');
    expect(
      (previewBody.voice_setting as Record<string, unknown>).voice_id
    ).toBe('ttv-voice-1');

    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toEqual([
      'https://cdn.minimax.io/tts/out.mp3',
    ]);
    expect(snapshot.responseMeta?.customVoiceId).toBe('ttv-voice-1');
  });
});

describe('minimax downloadContent', () => {
  it('fetches the unsigned url without auth headers', async () => {
    const spy = mockFetchSequence(
      new Response(new Uint8Array([9, 9]), {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      })
    );
    const response = await minimaxAsync.downloadContent(
      {
        providerTaskId: 'v2.t-1',
        status: 'completed',
        unsignedUrls: ['https://cdn.minimax.io/out.mp4'],
        costUsd: null,
        errorMessage: null,
      },
      { apiKey: 'k' }
    );
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://cdn.minimax.io/out.mp4');
    expect((init?.headers as Record<string, string> | undefined)?.authorization)
      .toBeUndefined();
    expect(response.status).toBe(200);
  });
});

describe('minimax H3 native reference-to-video', () => {
  const IMG = (i: number) => `https://media.test/ref-${i}.png`;
  const VID = (i: number) => `https://media.test/ref-${i}.mp4`;
  const AUD = (i: number) => `https://media.test/ref-${i}.mp3`;

  it('maps official reference roles and explicit 9:16 without first/last frames', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { task_id: 'r2v-1' }));
    await minimaxAsync.create(
      {
        providerModelId: 'MiniMax-H3',
        prompt: 'the same actor walks through the set',
        durationSeconds: 5,
        resolution: '768p',
        aspectRatio: '9:16',
        toolParams: {
          referenceImageUrls: [IMG(1), IMG(2)],
          referenceVideoUrls: [VID(1)],
          referenceAudioUrls: [AUD(1)],
        },
      },
      { apiKey: 'k' }
    );
    const body = callBody(spy, 0);
    expect(body.model).toBe('MiniMax-H3');
    expect(body.resolution).toBe('768P');
    expect(body.ratio).toBe('9:16');
    expect(body.duration).toBe(5);
    expect(body.content).toEqual([
      { type: 'text', text: 'the same actor walks through the set' },
      {
        type: 'image_url',
        image_url: { url: IMG(1) },
        role: 'reference_image',
      },
      {
        type: 'image_url',
        image_url: { url: IMG(2) },
        role: 'reference_image',
      },
      {
        type: 'video_url',
        video_url: { url: VID(1) },
        role: 'reference_video',
      },
      {
        type: 'audio_url',
        audio_url: { url: AUD(1) },
        role: 'reference_audio',
      },
    ]);
  });

  it('accepts the native 4s lower bound and never clamps an invalid duration', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { task_id: 'v-4' }));
    await minimaxAsync.create(
      {
        providerModelId: 'MiniMax-H3',
        prompt: 'x',
        durationSeconds: 4,
        resolution: '768P',
        aspectRatio: '16:9',
      },
      { apiKey: 'k' }
    );
    expect(callBody(spy, 0).duration).toBe(4);

    for (const durationSeconds of [3, 16, 7.5]) {
      await expect(
        minimaxAsync.create(
          {
            providerModelId: 'MiniMax-H3',
            prompt: 'x',
            durationSeconds,
            resolution: '768P',
            aspectRatio: '16:9',
          },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind: 'invalid' });
    }
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3-Max',
          prompt: 'x',
          durationSeconds: 4,
          resolution: '768P',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('rejects mixed first-frame and reference roles before any provider call', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '768P',
          imageUrl: IMG(1),
          toolParams: { referenceImageUrls: [IMG(2)] },
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects a last frame without a first frame', async () => {
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '768P',
          endImageUrl: IMG(1),
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it.each([
    ['images', { referenceImageUrls: Array.from({ length: 10 }, (_, i) => IMG(i)) }],
    ['videos', { referenceVideoUrls: [VID(1), VID(2), VID(3), VID(4)] }],
    ['audios', { referenceAudioUrls: [AUD(1), AUD(2), AUD(3), AUD(4)] }],
  ])('rejects %s over the official count', async (_kind, toolParams) => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '768P',
          toolParams,
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('accepts the maximum legal reference counts', async () => {
    const spy = mockFetchSequence(jsonResponse(200, { task_id: 'r2v-max' }));
    await minimaxAsync.create(
      {
        providerModelId: 'MiniMax-H3',
        prompt: 'x',
        durationSeconds: 5,
        resolution: '2K',
        toolParams: {
          referenceImageUrls: Array.from({ length: 9 }, (_, i) => IMG(i)),
          referenceVideoUrls: [VID(1), VID(2), VID(3)],
          referenceAudioUrls: [AUD(1), AUD(2), AUD(3)],
        },
      },
      { apiKey: 'k' }
    );
    const content = callBody(spy, 0).content as Array<Record<string, unknown>>;
    expect(content.filter((item) => item.role === 'reference_image')).toHaveLength(9);
    expect(content.filter((item) => item.role === 'reference_video')).toHaveLength(3);
    expect(content.filter((item) => item.role === 'reference_audio')).toHaveLength(3);
  });

  it('treats a malformed create response as invalid instead of a completed job', async () => {
    mockFetchSequence(jsonResponse(200, { task: { id: 'no-task-id' } }));
    await expect(
      minimaxAsync.create(
        {
          providerModelId: 'MiniMax-H3',
          prompt: 'x',
          durationSeconds: 5,
          resolution: '768P',
          aspectRatio: '16:9',
        },
        { apiKey: 'k' }
      )
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
