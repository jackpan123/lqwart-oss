import { afterEach, describe, expect, it, vi } from 'vitest';

import { falImageParams, falImages } from '@/extensions/ai/fal/images';
import { falSubmit } from '@/extensions/ai/fal/queue';
import { falVideos, HEYGEN_OUTPUT_LANGUAGE } from '@/extensions/ai/fal/videos';
import { DUB_LANGUAGE_CODES } from '@/shared/contracts/dub-languages';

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

function mockFetchSequence(...responses: Response[]) {
  const spy = vi.fn();
  for (const response of responses) spy.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', spy);
  return spy;
}

async function submittedImageBody(
  providerModelId: string,
  imageUrls: string[],
  n?: number
): Promise<Record<string, unknown>> {
  falImages.pollIntervalMs = 1;
  falImages.budgetMs = 1_000;
  const spy = mockFetchSequence(
    jsonResponse(200, TICKET),
    jsonResponse(200, { status: 'COMPLETED' }),
    jsonResponse(200, {
      images: [{ url: 'https://fal.media/x.png', content_type: 'image/png' }],
    }),
    new Response(new Uint8Array([137, 80, 78, 71]), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })
  );

  await falImages.generate(
    { providerModelId, prompt: 'x', imageUrls, ...(n ? { n } : {}) },
    { apiKey: 'k' }
  );

  const [, init] = spy.mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe('fal queue client (ADR 0002 amendment: all-in fal)', () => {
  it('submits with Key auth and returns the queue ticket', async () => {
    const spy = mockFetchSequence(jsonResponse(200, TICKET));
    const ticket = await falSubmit(
      'fal-ai/nano-banana-pro',
      { prompt: 'x' },
      {
        apiKey: 'fal-key',
      }
    );
    expect(ticket.requestId).toBe('req-1');
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://queue.fal.run/fal-ai/nano-banana-pro');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Key fal-key'
    );
  });

  it.each([
    [403, 'auth'],
    [429, 'transient'],
    [500, 'transient'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    mockFetchSequence(jsonResponse(status, { detail: 'x' }));
    await expect(
      falSubmit('m', { prompt: 'x' }, { apiKey: 'k' })
    ).rejects.toMatchObject({ name: 'ProviderError', kind });
  });

  it('classifies NSFW/moderation rejections as terminal refusals', async () => {
    mockFetchSequence(jsonResponse(422, { detail: 'flagged as NSFW content' }));
    await expect(
      falSubmit('m', { prompt: 'x' }, { apiKey: 'k' })
    ).rejects.toMatchObject({ kind: 'refused' });
  });
});

describe('falImages adapter', () => {
  it('submit -> poll -> result -> download yields bytes with no in-band cost', async () => {
    falImages.pollIntervalMs = 1;
    falImages.budgetMs = 1_000;
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    mockFetchSequence(
      jsonResponse(200, TICKET),
      jsonResponse(200, { status: 'IN_PROGRESS' }),
      jsonResponse(200, { status: 'COMPLETED' }),
      jsonResponse(200, {
        images: [{ url: 'https://fal.media/x.png', content_type: 'image/png' }],
      }),
      new Response(pngBytes, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    );
    const result = await falImages.generate(
      { providerModelId: 'fal-ai/nano-banana-pro', prompt: 'x' },
      { apiKey: 'k' }
    );
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('png');
    expect(result.images[0].bytes.length).toBe(8);
    expect(result.costUsd).toBeNull();
    expect(result.providerTaskId).toBe('req-1');
  });

  it.each([
    ['bytedance/seedream/v5/pro/edit', 10],
    ['fal-ai/gpt-image-1.5/edit', 16],
    ['fal-ai/qwen-image-max/edit', 3],
  ] as const)(
    'keeps image_urls for %s and caps them at %i',
    async (id, cap) => {
      const imageUrls = Array.from(
        { length: 20 },
        (_, index) => `https://example.com/${index}.png`
      );

      const body = await submittedImageBody(id, imageUrls);

      expect(body.image_urls).toEqual(imageUrls.slice(0, cap));
      expect(body).not.toHaveProperty('image_url');
    }
  );

  it('keeps up to four Klein base-edit images and preserves num_images', async () => {
    const imageUrls = Array.from(
      { length: 6 },
      (_, index) => `https://example.com/${index}.png`
    );

    const body = await submittedImageBody(
      'fal-ai/flux-2/klein/9b/base/edit',
      imageUrls,
      3
    );

    expect(body).toMatchObject({
      image_urls: imageUrls.slice(0, 4),
      num_images: 3,
    });
    expect(body).not.toHaveProperty('image_url');
  });

  /*
   * 张数超过端点 num_images 上限时的拆批(2026-08-15,面板上限提到 8)。
   * 这是**保钱**的一段:扣的是 n 张的钱,少交付一张就是收了钱不办事。
   */
  describe('张数超过端点上限时拆批', () => {
    /** 每批回 `perBatch` 张图,返回 fetch spy(提交体/张数都从它上面读)。 */
    async function generateWithBatches(
      providerModelId: string,
      n: number,
      perBatch: number
    ) {
      falImages.pollIntervalMs = 1;
      falImages.budgetMs = 1_000;
      const spy = vi.fn(async (url: string, _init?: RequestInit) => {
        if (url.endsWith('/status'))
          return jsonResponse(200, { status: 'COMPLETED' });
        if (url.startsWith('https://fal.media/')) {
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          });
        }
        // 提交(POST)与取结果(GET response_url)共用 queue.fal.run 前缀:
        // 提交带 body,取结果不带 —— 用它区分。
        return url.includes('/requests/')
          ? jsonResponse(200, {
              images: Array.from({ length: perBatch }, (_, i) => ({
                url: `https://fal.media/${i}.png`,
                content_type: 'image/png',
              })),
            })
          : jsonResponse(200, TICKET);
      });
      vi.stubGlobal('fetch', spy);

      const result = await falImages.generate(
        { providerModelId, prompt: 'x', n },
        { apiKey: 'k' }
      );
      const submits = spy.mock.calls.filter(
        ([, init]) => init?.method === 'POST'
      );
      return { result, submits };
    }

    it('8 张 / 端点上限 4 → 两次提交各 4 张,交付满 8 张', async () => {
      const { result, submits } = await generateWithBatches(
        'fal-ai/nano-banana-2',
        8,
        4
      );
      expect(submits).toHaveLength(2);
      for (const [, init] of submits) {
        const body = JSON.parse(init!.body as string);
        expect(body.num_images).toBe(4);
      }
      expect(result.images).toHaveLength(8);
    });

    it('端点没有 num_images 字段时一张一批,且绝不下发该字段', async () => {
      const { result, submits } = await generateWithBatches(
        'fal-ai/flux-2-pro',
        3,
        1
      );
      expect(submits).toHaveLength(3);
      for (const [, init] of submits) {
        const body = JSON.parse(init!.body as string);
        expect(body).not.toHaveProperty('num_images');
      }
      expect(result.images).toHaveLength(3);
    });

    it.each([
      'fal-ai/flux-2-pro',
      'fal-ai/flux-2-max',
      'fal-ai/flux-2-flex',
      'fal-ai/flux-2-pro/edit',
      'fal-ai/flux-2-max/edit',
      'fal-ai/flux-2-flex/edit',
    ])('flux-2 六条仍一次一张:%s 要 2 张 → 两次提交', async (id) => {
      const { result, submits } = await generateWithBatches(id, 2, 1);
      expect(submits).toHaveLength(2);
      for (const [, init] of submits) {
        const body = JSON.parse(init!.body as string);
        expect(body).not.toHaveProperty('num_images');
      }
      expect(result.images).toHaveLength(2);
    });

    it('recraft v4 要 2 张 → 拆两次各一张,提交体不带 num_images(LQW-134)', async () => {
      const { result, submits } = await generateWithBatches(
        'fal-ai/recraft/v4/text-to-image',
        2,
        1
      );
      expect(submits).toHaveLength(2);
      for (const [url, init] of submits) {
        expect(url).toContain('fal-ai/recraft/v4/text-to-image');
        const body = JSON.parse(init!.body as string);
        expect(body).not.toHaveProperty('num_images');
      }
      expect(result.images).toHaveLength(2);
    });

    it.each([
      'fal-ai/recraft/v4/pro/text-to-image',
      'fal-ai/recraft/v4/text-to-vector',
      'fal-ai/recraft/v4/pro/text-to-vector',
    ])('recraft v4 影子端点同样一次一张:%s 要 2 张 → 两次提交(LQW-56)', async (id) => {
      const { result, submits } = await generateWithBatches(id, 2, 1);
      expect(submits).toHaveLength(2);
      for (const [url, init] of submits) {
        expect(url).toContain(id);
        const body = JSON.parse(init!.body as string);
        expect(body).not.toHaveProperty('num_images');
      }
      expect(result.images).toHaveLength(2);
    });

    it('张数在端点上限内时仍是一次提交(旧行为零回归)', async () => {
      const { submits } = await generateWithBatches(
        'fal-ai/nano-banana-2',
        3,
        3
      );
      expect(submits).toHaveLength(1);
    });
  });

  it('SVG 交付存成 .svg,不落兜底 png(recraft text-to-vector,LQW-56)', async () => {
    falImages.pollIntervalMs = 1;
    falImages.budgetMs = 1_000;
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    mockFetchSequence(
      jsonResponse(200, TICKET),
      jsonResponse(200, { status: 'COMPLETED' }),
      jsonResponse(200, {
        images: [
          { url: 'https://fal.media/image.svg', content_type: 'image/svg+xml' },
        ],
      }),
      new Response(svg, {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      })
    );
    const result = await falImages.generate(
      { providerModelId: 'fal-ai/recraft/v4/text-to-vector', prompt: 'x' },
      { apiKey: 'k' }
    );
    expect(result.images).toHaveLength(1);
    expect(result.images[0].ext).toBe('svg');
    expect(result.images[0].contentType).toBe('image/svg+xml');
  });

  it('recraft pro 端点缺分辨率档时按 2K 面积下发,标准端点仍按 1K(LQW-56)', () => {
    for (const id of [
      'fal-ai/recraft/v4/pro/text-to-image',
      'fal-ai/recraft/v4/pro/text-to-vector',
    ]) {
      expect(
        falImageParams({ providerModelId: id, prompt: 'x', aspectRatio: '1:1' })
      ).toEqual({ image_size: { width: 2048, height: 2048 } });
      expect(
        falImageParams({ providerModelId: id, prompt: 'x', aspectRatio: '4:3' })
      ).toEqual({ image_size: { width: 2048, height: 1536 } });
    }
    for (const id of [
      'fal-ai/recraft/v4/text-to-image',
      'fal-ai/recraft/v4/text-to-vector',
    ]) {
      expect(
        falImageParams({ providerModelId: id, prompt: 'x', aspectRatio: '1:1' })
      ).toEqual({ image_size: { width: 1024, height: 1024 } });
    }
  });

  it('z-image image-to-image takes a single image_url and preset image_size', async () => {
    // 0027 车道:fal-ai/z-image/turbo/image-to-image 收单数 image_url
    // (OpenAPI 实证),通用层的数组降为首图。
    const body = await submittedImageBody(
      'fal-ai/z-image/turbo/image-to-image',
      ['https://example.com/src.png', 'https://example.com/extra.png'],
      2
    );

    expect(body.image_url).toBe('https://example.com/src.png');
    expect(body).not.toHaveProperty('image_urls');
    expect(body.num_images).toBe(2);
    expect(
      falImageParams({
        providerModelId: 'fal-ai/z-image/turbo/image-to-image',
        prompt: 'x',
        aspectRatio: '16:9',
      })
    ).toEqual({ image_size: 'landscape_16_9' });
  });
});

describe('falVideos adapter', () => {
  it('creates a pending snapshot with a reconstructible task id', async () => {
    mockFetchSequence(jsonResponse(200, TICKET));
    const snapshot = await falVideos.create(
      {
        providerModelId: 'fal-ai/veo3.1/lite',
        prompt: 'waves',
        durationSeconds: 4,
        resolution: '720p',
        generateAudio: false,
      },
      { apiKey: 'k' }
    );
    expect(snapshot.status).toBe('pending');
    // App root comes from the submit response's status_url ('m' in the
    // ticket fixture) — NOT the full endpoint path (sub-routes 405).
    expect(snapshot.providerTaskId).toBe('m::req-1');
    expect(falVideos.webhookCapable).toBe(false);
  });

  it('maps duration to the "<n>s" string convention on submit', async () => {
    const spy = mockFetchSequence(jsonResponse(200, TICKET));
    await falVideos.create(
      {
        providerModelId: 'fal-ai/veo3.1/lite',
        prompt: 'w',
        durationSeconds: 4,
      },
      { apiKey: 'k' }
    );
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ duration: '4s' });
  });

  /**
   * Seedance 2.0 的 t2v 端点(`bytedance/seedance-2.0/text-to-video`)——
   * 定义层试点的执行侧对照:
   *  ① duration 是**不带 s 的数字字符串**('5',bytedance/ 前缀那一支),
   *     送整数 5 或 '5s' 都是 422 终态失败,而那一单用户已经付过钱了;
   *  ② t2v 提交体里**绝不能有 image_url** —— 端点 schema 没有这个键。
   */
  it('seedance-2.0 t2v:duration 走数字字符串方言,且不带 image_url', async () => {
    const spy = mockFetchSequence(jsonResponse(200, TICKET));
    await falVideos.create(
      {
        providerModelId: 'bytedance/seedance-2.0/text-to-video',
        prompt: 'ocean sunrise',
        durationSeconds: 5,
        aspectRatio: '16:9',
        generateAudio: true,
      },
      { apiKey: 'k' }
    );
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(payload).toMatchObject({
      prompt: 'ocean sunrise',
      duration: '5',
      aspect_ratio: '16:9',
      generate_audio: true,
    });
    expect(payload).not.toHaveProperty('image_url');
  });

  /**
   * 尾帧(2026-09-08 Frame to Video 账本 🔴-1)。此前尾帧在表单层就被丢掉,
   * 页面上的「Add an end frame」是装饰位。键名是端点方言(逐端点 OpenAPI
   * 实证):seedance / kling o1·o3·v2.6·v3 / wan 2.2·2.7·3.0 / hailuo-02 /
   * minimax h3 / vidu / gemini omni 1.1 / ltx 2.5 叫 `end_image_url`,
   * kling v2.5-turbo 叫 `tail_image_url`;veo3.1 与 flux-3 的 i2v 端点没有
   * 尾帧键,fal 另有 first-last-frame 专用端点。没有任何尾帧形的端点收到
   * 尾帧必须当场拒绝(invalid → 退款),不能再静默丢掉。
   */
  /**
   * dreamactor/v2 的 image_url 有 4,928,307 字节硬上限(2026-09-10 生产实锤:
   * 5.36MB 的 PNG 主体图 kling 收、dreamactor 422 file_too_large)。自家媒体域
   * 上的图片下发前换成边缘变换后的 JPEG(宽 ≤2048),外站 URL 原样。
   */
  describe('dreamactor 主体图边缘缩图', () => {
    const submitted = async (imageUrl: string) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/bytedance/dreamactor/v2',
          prompt: '',
          imageUrl,
          videoUrl: 'https://media.example.com/uploads/motion.mp4',
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      return JSON.parse(init.body as string) as Record<string, unknown>;
    };

    it('media.example.com 的 png 换成 cdn-cgi/image 宽 2048 的 jpeg', async () => {
      const body = await submitted(
        'https://media.example.com/uploads/c939015774cad670a15feb9f8c2b3ebb.png'
      );
      expect(body.image_url).toBe(
        'https://media.example.com/cdn-cgi/image/width=2048,quality=90,format=jpeg,onerror=redirect/uploads/c939015774cad670a15feb9f8c2b3ebb.png'
      );
      expect(body.video_url).toBe(
        'https://media.example.com/uploads/motion.mp4'
      );
    });

    it('外站图片 URL 原样下发', async () => {
      const body = await submitted('https://cdn.example.com/a.png');
      expect(body.image_url).toBe('https://cdn.example.com/a.png');
    });
  });

  /**
   * Replace Character:换成 wan animate/replace 后,下发的必须是
   * video_url + image_url + resolution;端点默认 480p,所以 resolution 缺省 / 端点
   */
  describe('wan animate/replace(Replace Character)', () => {
    const submitted = async (extra: Record<string, unknown>) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/wan/v2.2-14b/animate/replace',
          prompt: '',
          imageUrl: 'https://media.example.com/uploads/pirate.png',
          videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
          ...extra,
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };

    it('缺省落 720p,且只带 video_url / image_url / resolution 三键', async () => {
      const { url, body } = await submitted({});
      expect(url).toContain('fal-ai/wan/v2.2-14b/animate/replace');
      expect(body).toEqual({
        video_url: 'https://media.example.com/uploads/media/talk.mp4',
        image_url: 'https://media.example.com/uploads/pirate.png',
        resolution: '720p',
      });
    });

    it('端点没有的 1080p 钉回 720p,端点真有的 480p 原样', async () => {
      expect((await submitted({ resolution: '1080p' })).body.resolution).toBe(
        '720p'
      );
      expect((await submitted({ resolution: '480p' })).body.resolution).toBe(
        '480p'
      );
    });
  });

  /**
   * Dub Video(0099,LQW-110):HeyGen v2 translate。output_language 按共享语言表
   * 的 code 映射成端点枚举原文(22 条全覆盖);Lip Sync Off = translate_audio_only;
   * enable_dynamic_duration 钉 false;面上没有的参数不下发;未知 code 当场 invalid。
   */
  describe('heygen v2 translate(Dub Video)', () => {
    const submitted = async (
      toolParams: Record<string, unknown>,
      providerModelId = 'fal-ai/heygen/v2/translate/speed'
    ) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId,
          prompt: '',
          videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
          durationSeconds: 10,
          seed: 7,
          toolParams,
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };

    it('映射表的键集合 = 共享语言表的 22 个 code', () => {
      expect(Object.keys(HEYGEN_OUTPUT_LANGUAGE).sort()).toEqual(
        [...DUB_LANGUAGE_CODES].sort()
      );
      expect(DUB_LANGUAGE_CODES).toHaveLength(22);
      expect(HEYGEN_OUTPUT_LANGUAGE.es_419).toBe('Spanish (Mexico)');
      expect(HEYGEN_OUTPUT_LANGUAGE.tr).toBe('Turkish (Türkiye)');
    });

    it('Lip Sync On:只下发四个键,dynamic duration 关', async () => {
      const { url, body } = await submitted({
        targetLanguage: 'ja',
        lipSync: true,
      });
      expect(url).toContain('fal-ai/heygen/v2/translate/speed');
      expect(body).toEqual({
        video_url: 'https://media.example.com/uploads/media/talk.mp4',
        output_language: 'Japanese (Japan)',
        translate_audio_only: false,
        enable_dynamic_duration: false,
      });
    });

    it('Lip Sync Off → translate_audio_only: true;precision 档同形', async () => {
      const { body } = await submitted(
        { targetLanguage: 'fr', lipSync: false },
        'fal-ai/heygen/v2/translate/precision'
      );
      expect(body).toMatchObject({
        output_language: 'French (France)',
        translate_audio_only: true,
      });
    });

    it('未知语言码当场 invalid,不提交', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await expect(
        falVideos.create(
          {
            providerModelId: 'fal-ai/heygen/v2/translate/speed',
            prompt: '',
            videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
            toolParams: { targetLanguage: 'pa' },
          },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind: 'invalid' });
      expect(spy).not.toHaveBeenCalled();
    });
  });

  /**
   * Replace Character 的 Kling O1 面:同一条 o1 video-to-video/edit
   * 端点,靠 toolParams.replaceType 在场分岔 —— 角色图进 image_urls、提示词由模板
   */
  describe('kling o1 edit × Replace Character(replaceType 分岔)', () => {
    const submitted = async (
      extra: Record<string, unknown>,
      toolParams?: Record<string, unknown>
    ) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/kling-video/o1/video-to-video/edit',
          prompt: '',
          videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
          ...extra,
          ...(toolParams ? { toolParams } : {}),
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      return JSON.parse(init.body as string) as Record<string, unknown>;
    };

    it('Full Body:角色图进 image_urls,模板提示词引用 @Image1,原声默认保留', async () => {
      const body = await submitted(
        { imageUrl: 'https://media.example.com/uploads/pirate.png' },
        { replaceType: 'body' }
      );
      expect(body.video_url).toBe(
        'https://media.example.com/uploads/media/talk.mp4'
      );
      expect(body.image_urls).toEqual([
        'https://media.example.com/uploads/pirate.png',
      ]);
      expect(body.keep_audio).toBe(true);
      expect(String(body.prompt)).toContain('@Image1');
      expect(String(body.prompt)).toMatch(/Replace the main character/);
    });

    it('Face Only:换成只换脸的模板', async () => {
      const body = await submitted(
        { imageUrl: 'https://media.example.com/uploads/pirate.png' },
        { replaceType: 'face' }
      );
      expect(String(body.prompt)).toMatch(/only the face/);
      expect(String(body.prompt)).toContain('@Image1');
    });

    it('没有 replaceType(Edit Video 面)形状逐字不变:prompt + video_url,不带 image_urls', async () => {
      const body = await submitted({ prompt: 'make it snow' });
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: 'https://media.example.com/uploads/media/talk.mp4',
      });
    });
  });

  /**
   * Edit Video 的 Output 档 = fal 端点档:路由表登记的是
   * o1/video-to-video/edit(pro,1080p),resolution=720p 换到 o1/standard 端点提交;
   * 两条端点都没有 resolution 字段,载荷里不能出现它。没给档 / Replace Character
   * 面(不带档)按 pro 发。
   */
  describe('kling o1 edit × Output 档换端点(0090)', () => {
    const submittedTo = async (extra: Record<string, unknown>) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/kling-video/o1/video-to-video/edit',
          prompt: 'make it snow',
          videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
          ...extra,
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };

    it('720p → o1/standard 端点,载荷不带 resolution', async () => {
      const { url, body } = await submittedTo({ resolution: '720p' });
      expect(url).toContain(
        'fal-ai/kling-video/o1/standard/video-to-video/edit'
      );
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: 'https://media.example.com/uploads/media/talk.mp4',
      });
    });

    it('1080p / 没给档 → 路由表那条 pro 端点', async () => {
      expect((await submittedTo({ resolution: '1080p' })).url).toContain(
        'fal-ai/kling-video/o1/video-to-video/edit'
      );
      expect((await submittedTo({ resolution: '1080p' })).url).not.toContain(
        '/standard/'
      );
      expect((await submittedTo({})).url).not.toContain('/standard/');
    });
  });

  /**
   * Edit Video 池第一批(0091,账本 §8):五条编辑端点各自的方言 —— 分辨率是端点
   * **参数**,没给按装饰表唯一档发;音轨 / 参考图键名逐端点不同。
   */
  describe('Edit Video 池第一批方言(0091)', () => {
    const bodyFor = async (
      providerModelId: string,
      extra: Record<string, unknown>,
      toolParams?: Record<string, unknown>
    ) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId,
          prompt: 'make it snow',
          videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
          ...extra,
          ...(toolParams ? { toolParams } : {}),
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };
    const VIDEO = 'https://media.example.com/uploads/media/talk.mp4';

    it('Gemini:prompt + video_url + resolution(缺省 720p)', async () => {
      expect(
        (await bodyFor('google/gemini-omni-flash/v1.1/edit', {})).body
      ).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        resolution: '720p',
      });
    });

    it('Wan 2.7:resolution 按请求、音轨开关翻成 audio_setting、参考图只发第一张', async () => {
      const { body } = await bodyFor(
        'fal-ai/wan/v2.7/edit-video',
        { resolution: '1080p' },
        {
          keepAudio: true,
          referenceImageUrls: ['https://x/a.png', 'https://x/b.png'],
        }
      );
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        resolution: '1080p',
        audio_setting: 'origin',
        reference_image_url: 'https://x/a.png',
      });
      expect((await bodyFor('fal-ai/wan/v2.7/edit-video', {})).body).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        resolution: '720p',
      });
    });

    it('HappyHorse:audio_setting auto|origin、reference_image_urls ≤5', async () => {
      const refs = ['1', '2', '3', '4', '5', '6'].map(
        (n) => `https://x/${n}.png`
      );
      const { body } = await bodyFor(
        'alibaba/happy-horse/video-edit',
        { resolution: '720p' },
        { keepAudio: false, referenceImageUrls: refs }
      );
      expect(body.audio_setting).toBe('auto');
      expect(body.reference_image_urls).toEqual(refs.slice(0, 5));
      expect(body.resolution).toBe('720p');
    });

    it('Grok:resolution 缺省 480p', async () => {
      expect(
        (await bodyFor('xai/grok-imagine-video/edit-video', {})).body
      ).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        resolution: '480p',
      });
    });

    it('Kling 3.0 Omni(o3/standard):keep_audio 缺省 true(设计稿 Audio 关 = 保留原声,LQW-37),image_urls ≤4,不带 resolution', async () => {
      const { url, body } = await bodyFor(
        'fal-ai/kling-video/o3/standard/video-to-video/edit',
        { resolution: '720p' },
        { referenceImageUrls: ['https://x/a.png'] }
      );
      expect(url).toContain('o3/standard/video-to-video/edit');
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        keep_audio: true,
        image_urls: ['https://x/a.png'],
      });
      expect(
        (
          await bodyFor(
            'fal-ai/kling-video/o3/standard/video-to-video/edit',
            { resolution: '720p' },
            { keepAudio: false }
          )
        ).body.keep_audio
      ).toBe(false);
    });

    it('Kling 3.0 Omni edit:1080p 换 o3/pro 端点,入参与 standard 逐字同', async () => {
      const { url, body } = await bodyFor(
        'fal-ai/kling-video/o3/standard/video-to-video/edit',
        { resolution: '1080p' }
      );
      expect(url).toContain('fal-ai/kling-video/o3/pro/video-to-video/edit');
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        keep_audio: true,
      });
    });

    it('Kling 3.0 Omni edit:没给档按 pro 发(内核没档按最贵的 1080p 收,货价同档)', async () => {
      const { url } = await bodyFor(
        'fal-ai/kling-video/o3/standard/video-to-video/edit',
        {}
      );
      expect(url).toContain('fal-ai/kling-video/o3/pro/video-to-video/edit');
    });

    it('LTX 2.3 retake:retake_mode / start_time / duration(选段秒数)按端点值域夹回', async () => {
      const { body } = await bodyFor(
        'fal-ai/ltx-2.3/retake-video',
        { durationSeconds: 7 },
        { retakeMode: 'replace_video', startTime: 3 }
      );
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        retake_mode: 'replace_video',
        start_time: 3,
        duration: 7,
      });
      const fallback = (
        await bodyFor(
          'fal-ai/ltx-2.3/retake-video',
          { durationSeconds: 99 },
          { startTime: -4, retakeMode: 'bogus' }
        )
      ).body;
      expect(fallback.retake_mode).toBe('replace_audio_and_video');
      expect(fallback.start_time).toBe(0);
      expect(fallback.duration).toBe(20);
      expect(
        (await bodyFor('fal-ai/ltx-2.3/retake-video', {})).body.duration
      ).toBe(5);
    });

    it('LTX 2.3 retake(LQW-38/LQW-158):duration 取精确选段 retakeSeconds(一位小数、夹 2–20),start_time 一位小数,空提示词代填非空默认句', async () => {
      const { body } = await bodyFor(
        'fal-ai/ltx-2.3/retake-video',
        { durationSeconds: 3 },
        { retakeMode: 'replace_audio_and_video', startTime: 1, retakeSeconds: 2.5 }
      );
      expect(body).toEqual({
        prompt: 'make it snow',
        video_url: VIDEO,
        retake_mode: 'replace_audio_and_video',
        start_time: 1,
        duration: 2.5,
      });
      const audioOnly = (
        await bodyFor(
          'fal-ai/ltx-2.3/retake-video',
          { prompt: '', durationSeconds: 6 },
          { retakeMode: 'replace_audio', startTime: 0.04, retakeSeconds: 5.06 }
        )
      ).body;
      expect(audioOnly.prompt).toBe('Keep the audio natural and consistent with the scene.');
      expect(audioOnly.start_time).toBe(0);
      expect(audioOnly.duration).toBe(5.1);
      expect(
        (
          await bodyFor(
            'fal-ai/ltx-2.3/retake-video',
            { durationSeconds: 30 },
            { retakeSeconds: 1.2 }
          )
        ).body.duration
      ).toBe(2);
      expect(
        (
          await bodyFor(
            'fal-ai/ltx-2.3/retake-video',
            { durationSeconds: 30 },
            { retakeSeconds: 25 }
          )
        ).body.duration
      ).toBe(20);
    });
  });

  /**
   * Extend Video 池(0102,LQW-61):FLUX 3 Video / LTX 2.3 两条扩展端点的方言(fal
   * queue OpenAPI 实证)。两条 schema 都没有 seed(ownsSeed);FLUX 的 duration 不发 auto。
   */
  describe('Extend Video 池方言(0102)', () => {
    const VIDEO = 'https://media.example.com/uploads/media/sea-monster.mp4';
    const bodyFor = async (
      providerModelId: string,
      extra: Record<string, unknown>,
      toolParams?: Record<string, unknown>
    ) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId,
          prompt: 'The sea monster dives back under the waves.',
          videoUrl: VIDEO,
          seed: 42,
          ...extra,
          ...(toolParams ? { toolParams } : {}),
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };

    it('FLUX 3:prompt / video_url / duration 整数 / resolution / aspect_ratio / generate_audio,不带 seed', async () => {
      const { url, body } = await bodyFor(
        'blackforestlabs/flux-3/extend-video',
        {
          durationSeconds: 5,
          resolution: '720p',
          aspectRatio: '16:9',
          generateAudio: true,
        }
      );
      expect(url).toContain('blackforestlabs/flux-3/extend-video');
      expect(body).toEqual({
        prompt: 'The sea monster dives back under the waves.',
        video_url: VIDEO,
        duration: 5,
        resolution: '720p',
        aspect_ratio: '16:9',
        generate_audio: true,
      });
    });

    it('FLUX 3:duration 夹 5..20、从不发 auto;没给档按 1080p 发(内核按最贵档收,货价同档);画幅枚举外不发', async () => {
      const long = (
        await bodyFor('blackforestlabs/flux-3/extend-video', {
          durationSeconds: 99,
          resolution: '1080p',
          aspectRatio: '5:4',
          generateAudio: false,
        })
      ).body;
      expect(long.duration).toBe(20);
      expect(long.resolution).toBe('1080p');
      expect(long).not.toHaveProperty('aspect_ratio');
      expect(long.generate_audio).toBe(false);
      const bare = (await bodyFor('blackforestlabs/flux-3/extend-video', {}))
        .body;
      expect(bare.duration).toBe(5);
      expect(bare.resolution).toBe('1080p');
      expect(bare).not.toHaveProperty('generate_audio');
      expect(bare).not.toHaveProperty('seed');
      expect(
        (
          await bodyFor('blackforestlabs/flux-3/extend-video', {
            durationSeconds: 2,
          })
        ).body.duration
      ).toBe(5);
    });

    it('LTX 2.3:video_url / duration / mode(extendMode,缺省 end)/ prompt 可空,不带 seed / resolution', async () => {
      const { url, body } = await bodyFor(
        'fal-ai/ltx-2.3/extend-video',
        { durationSeconds: 4, resolution: '720p' },
        { extendMode: 'end' }
      );
      expect(url).toContain('fal-ai/ltx-2.3/extend-video');
      expect(body).toEqual({
        video_url: VIDEO,
        duration: 4,
        mode: 'end',
        prompt: 'The sea monster dives back under the waves.',
      });
      const start = (
        await bodyFor(
          'fal-ai/ltx-2.3/extend-video',
          { prompt: '', durationSeconds: 10 },
          { extendMode: 'start' }
        )
      ).body;
      expect(start).toEqual({ video_url: VIDEO, duration: 10, mode: 'start' });
      const fallback = (
        await bodyFor(
          'fal-ai/ltx-2.3/extend-video',
          { durationSeconds: 1 },
          { extendMode: 'bogus' }
        )
      ).body;
      expect(fallback.duration).toBe(2);
      expect(fallback.mode).toBe('end');
      expect(
        (await bodyFor('fal-ai/ltx-2.3/extend-video', {})).body.duration
      ).toBe(5);
    });
  });

  /**
   * Upscale Video 池(0104,LQW-45):BytePlus vCube = fal bytedance-upscaler。载荷只有
   * video_url / target_resolution / target_fps / enhancement_tier 四个键;不发
   * scale_ratio / fidelity / bit_depth / enhancement_preset / seed / prompt。
   */
  describe('BytePlus vCube 超分方言(0104)', () => {
    const VIDEO = 'https://media.example.com/uploads/media/paper-crane.mp4';
    const ENDPOINT = 'fal-ai/bytedance-upscaler/upscale/video';
    const bodyFor = async (
      extra: Record<string, unknown>,
      toolParams?: Record<string, unknown>
    ) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: ENDPOINT,
          prompt: '',
          videoUrl: VIDEO,
          seed: 42,
          durationSeconds: 5,
          ...extra,
          ...(toolParams ? { toolParams } : {}),
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };

    it('只发四个键:分辨率原样、帧率数字、Standard → standard', async () => {
      const { url, body } = await bodyFor(
        { resolution: '2k' },
        { frameRate: 30, videoMode: 'standard', directorShotId: 's1' }
      );
      expect(url).toContain(ENDPOINT);
      expect(body).toEqual({
        video_url: VIDEO,
        target_resolution: '2k',
        target_fps: 30,
        enhancement_tier: 'standard',
      });
    });

    it('Pro → enhancement_tier pro;1080p / 4k × 60fps 原样', async () => {
      expect(
        (await bodyFor({ resolution: '1080p' }, { frameRate: 60, videoMode: 'pro' }))
          .body
      ).toEqual({
        video_url: VIDEO,
        target_resolution: '1080p',
        target_fps: 60,
        enhancement_tier: 'pro',
      });
      expect(
        (await bodyFor({ resolution: '4k' }, { frameRate: 60 })).body
      ).toEqual({
        video_url: VIDEO,
        target_resolution: '4k',
        target_fps: 60,
        enhancement_tier: 'standard',
      });
    });

    it('缺失 / 非法与内核 fail-closed 同向:按最贵档 4k@60fps 出,不落端点默认 1080p / 30fps', async () => {
      expect((await bodyFor({})).body).toEqual({
        video_url: VIDEO,
        target_resolution: '4k',
        target_fps: 60,
        enhancement_tier: 'standard',
      });
      const odd = (
        await bodyFor(
          { resolution: '8k' },
          { frameRate: 120, videoMode: 'max', upscaleFactor: 4, outputQuality: 'maximum' }
        )
      ).body;
      expect(odd).toEqual({
        video_url: VIDEO,
        target_resolution: '4k',
        target_fps: 60,
        enhancement_tier: 'standard',
      });
      expect(
        (await bodyFor({ resolution: '720p' }, { frameRate: '30' })).body
      ).toMatchObject({ target_resolution: '4k', target_fps: 60 });
    });
  });

  describe('尾帧方言(end frame)', () => {
    const submittedVideoBody = async (
      providerModelId: string,
      extra: Record<string, unknown>
    ) => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId,
          prompt: 'the wolf howls',
          durationSeconds: 6,
          imageUrl: 'https://media.test/start.jpg',
          ...extra,
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    };

    it('seedance-2.0 fast i2v:尾帧落成 end_image_url,首帧仍是 image_url', async () => {
      const { body } = await submittedVideoBody(
        'bytedance/seedance-2.0/fast/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg', aspectRatio: '9:16' }
      );
      expect(body).toMatchObject({
        image_url: 'https://media.test/start.jpg',
        end_image_url: 'https://media.test/end.jpg',
        duration: '6',
        aspect_ratio: '9:16',
      });
    });

    it('没有尾帧时绝不下发尾帧键(旧行为零回归)', async () => {
      const { body } = await submittedVideoBody(
        'bytedance/seedance-2.0/fast/image-to-video',
        {}
      );
      expect(body).not.toHaveProperty('end_image_url');
      expect(body).not.toHaveProperty('tail_image_url');
    });

    it('kling v3:start_image_url + end_image_url', async () => {
      const { body } = await submittedVideoBody(
        'fal-ai/kling-video/v3/standard/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg' }
      );
      expect(body).toMatchObject({
        start_image_url: 'https://media.test/start.jpg',
        end_image_url: 'https://media.test/end.jpg',
      });
      expect(body).not.toHaveProperty('image_url');
    });

    it('kling v2.5-turbo:尾帧键叫 tail_image_url', async () => {
      const { body } = await submittedVideoBody(
        'fal-ai/kling-video/v2.5-turbo/pro/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg' }
      );
      expect(body).toMatchObject({
        image_url: 'https://media.test/start.jpg',
        tail_image_url: 'https://media.test/end.jpg',
      });
      expect(body).not.toHaveProperty('end_image_url');
    });

    it('veo3.1 i2v 端点没有尾帧键:带尾帧时换到 first-last-frame 专用端点', async () => {
      const { url, body } = await submittedVideoBody(
        'fal-ai/veo3.1/lite/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg' }
      );
      expect(url).toContain('fal-ai/veo3.1/lite/first-last-frame-to-video');
      expect(body).toMatchObject({
        first_frame_url: 'https://media.test/start.jpg',
        last_frame_url: 'https://media.test/end.jpg',
        duration: '6s',
      });
      expect(body).not.toHaveProperty('image_url');
    });

    it('flux-3 i2v 带尾帧:换到 first-last-frame-to-video,键是 start/end_image_url', async () => {
      const { url, body } = await submittedVideoBody(
        'blackforestlabs/flux-3/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg' }
      );
      expect(url).toContain('blackforestlabs/flux-3/first-last-frame-to-video');
      expect(body).toMatchObject({
        start_image_url: 'https://media.test/start.jpg',
        end_image_url: 'https://media.test/end.jpg',
        duration: 6,
      });
      expect(body).not.toHaveProperty('image_url');
    });

    /*
     * pixverse c1 / v6 / v5(LQW-186):i2v 端点没有尾帧键,fal 另有同价的
     * `…/transition` 端点(first_image_url / end_image_url)。带尾帧换端点,
     */
    describe.each([
      ['c1', true],
      ['v6', true],
      ['v5', false],
    ] as const)('pixverse %s 首尾帧', (version, hasAudioSwitch) => {
      const I2V = `fal-ai/pixverse/${version}/image-to-video`;

      it('带尾帧:换到 transition,键是 first/end_image_url', async () => {
        const { url, body } = await submittedVideoBody(I2V, {
          endImageUrl: 'https://media.test/end.jpg',
          ...(hasAudioSwitch ? { generateAudio: true } : {}),
        });
        expect(url).toBe(
          `https://queue.fal.run/fal-ai/pixverse/${version}/transition`
        );
        expect(body).toMatchObject({
          first_image_url: 'https://media.test/start.jpg',
          end_image_url: 'https://media.test/end.jpg',
        });
        expect(body).not.toHaveProperty('image_url');
        if (hasAudioSwitch) {
          expect(body).toMatchObject({ generate_audio_switch: true });
          expect(body).not.toHaveProperty('generate_audio');
        }
      });

      it('不带尾帧:仍走 i2v 端点,首帧键是 image_url', async () => {
        const { url, body } = await submittedVideoBody(I2V, {});
        expect(url).toBe(`https://queue.fal.run/${I2V}`);
        expect(body).toMatchObject({
          image_url: 'https://media.test/start.jpg',
        });
        expect(body).not.toHaveProperty('first_image_url');
        expect(body).not.toHaveProperty('end_image_url');
      });
    });

    it('换端点规则只给 pixverse:同池 kling o3 / seedance 2.0 带尾帧端点不变', async () => {
      const o3 = await submittedVideoBody(
        'fal-ai/kling-video/o3/standard/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg' }
      );
      expect(o3.url).toBe(
        'https://queue.fal.run/fal-ai/kling-video/o3/standard/image-to-video'
      );
      const seedance = await submittedVideoBody(
        'bytedance/seedance-2.0/image-to-video',
        { endImageUrl: 'https://media.test/end.jpg' }
      );
      expect(seedance.url).toBe(
        'https://queue.fal.run/bytedance/seedance-2.0/image-to-video'
      );
      expect(seedance.body).toMatchObject({
        image_url: 'https://media.test/start.jpg',
        end_image_url: 'https://media.test/end.jpg',
      });
    });

    it('没有任何尾帧形的端点收到尾帧:invalid 拒绝,不提交、不静默丢', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await expect(
        falVideos.create(
          {
            providerModelId: 'xai/grok-imagine-video/image-to-video',
            prompt: 'x',
            durationSeconds: 6,
            imageUrl: 'https://media.test/start.jpg',
            endImageUrl: 'https://media.test/end.jpg',
          },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind: 'invalid' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('只给尾帧不给首帧:invalid 拒绝', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await expect(
        falVideos.create(
          {
            providerModelId: 'bytedance/seedance-2.0/fast/image-to-video',
            prompt: 'x',
            durationSeconds: 6,
            endImageUrl: 'https://media.test/end.jpg',
          },
          { apiKey: 'k' }
        )
      ).rejects.toMatchObject({ kind: 'invalid' });
      expect(spy).not.toHaveBeenCalled();
    });
  });

  /**
   * Multi-shot 分镜:kling o3 / v3 收 `multi_prompt`
   * (秒数字符串枚举)+ `shot_type: 'customize'`,且 prompt 与 multi_prompt
   * 二选一;只开开关不给分镜沿用 'intelligent'。
   */
  describe('Multi-shot 分镜方言', () => {
    it('kling o3 带 multiPrompt:送 multi_prompt + customize,剥掉顶层 prompt', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/kling-video/o3/standard/image-to-video',
          prompt: 'one\n\ntwo',
          durationSeconds: 8,
          imageUrl: 'https://media.test/start.jpg',
          toolParams: {
            multiShot: true,
            shotType: 'customize',
            multiPrompt: [
              { index: 1, prompt: 'one', duration: 3 },
              { index: 2, prompt: 'two', duration: 5 },
            ],
          },
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({
        image_url: 'https://media.test/start.jpg',
        duration: '8',
        shot_type: 'customize',
        multi_prompt: [
          { prompt: 'one', duration: '3' },
          { prompt: 'two', duration: '5' },
        ],
      });
      expect(body).not.toHaveProperty('prompt');
    });

    it('只开开关不给分镜:仍是 intelligent + 顶层 prompt(旧行为零回归)', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/kling-video/v3/standard/image-to-video',
          prompt: 'a walk',
          durationSeconds: 5,
          imageUrl: 'https://media.test/start.jpg',
          toolParams: { multiShot: true },
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({
        prompt: 'a walk',
        shot_type: 'intelligent',
      });
      expect(body).not.toHaveProperty('multi_prompt');
    });

    it('非 kling 端点收到 multiPrompt:不送 multi_prompt,顶层 prompt 照旧', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'bytedance/seedance-2.0/image-to-video',
          prompt: 'one\n\ntwo',
          durationSeconds: 6,
          imageUrl: 'https://media.test/start.jpg',
          toolParams: { multiPrompt: [{ prompt: 'one', duration: 3 }] },
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body.prompt).toBe('one\n\ntwo');
      expect(body).not.toHaveProperty('multi_prompt');
      expect(body).not.toHaveProperty('shot_type');
    });
  });

  /*
   * Kling 3.0 Omni 分辨率档 = 端点档:路由表登记 o3/standard,
   * 请求里的 resolution 按 720p→standard / 1080p→pro / 4k→4k 换端点提交;o3 三档
   * 六条端点入参同形且都**没有** resolution 字段(OpenAPI 实证),送了是 422。
   */
  describe('Kling 3.0 Omni 分辨率档 → 端点', () => {
    async function submitted(
      providerModelId: string,
      extra: Partial<Parameters<typeof falVideos.create>[0]>
    ) {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId,
          prompt: 'a walk',
          durationSeconds: 5,
          ...extra,
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      return {
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      };
    }
    const O3 = 'fal-ai/kling-video/o3/standard/image-to-video';

    it('1080p → o3/pro、4k → o3/4k、720p / 不带 → standard;载荷里都没有 resolution', async () => {
      const pro = await submitted(O3, {
        imageUrl: 'https://media.test/start.jpg',
        resolution: '1080p',
      });
      expect(pro.url).toBe(
        'https://queue.fal.run/fal-ai/kling-video/o3/pro/image-to-video'
      );
      expect(pro.body).not.toHaveProperty('resolution');
      expect(pro.body).toMatchObject({
        image_url: 'https://media.test/start.jpg',
        duration: '5',
      });

      const uhd = await submitted(O3, {
        imageUrl: 'https://media.test/start.jpg',
        resolution: '4K',
      });
      expect(uhd.url).toBe(
        'https://queue.fal.run/fal-ai/kling-video/o3/4k/image-to-video'
      );
      expect(uhd.body).not.toHaveProperty('resolution');

      const hd = await submitted(O3, {
        imageUrl: 'https://media.test/start.jpg',
        resolution: '720p',
      });
      expect(hd.url).toBe(`https://queue.fal.run/${O3}`);
      expect(hd.body).not.toHaveProperty('resolution');

      const bare = await submitted(O3, {
        imageUrl: 'https://media.test/start.jpg',
      });
      expect(bare.url).toBe(`https://queue.fal.run/${O3}`);
    });

    it('t2v 端点同一条规则;尾帧在场时换完档仍带 end_image_url', async () => {
      const t2v = await submitted(
        'fal-ai/kling-video/o3/standard/text-to-video',
        { resolution: '4k', aspectRatio: '16:9' }
      );
      expect(t2v.url).toBe(
        'https://queue.fal.run/fal-ai/kling-video/o3/4k/text-to-video'
      );
      expect(t2v.body).toMatchObject({ aspect_ratio: '16:9' });
      expect(t2v.body).not.toHaveProperty('resolution');

      const frames = await submitted(O3, {
        imageUrl: 'https://media.test/start.jpg',
        endImageUrl: 'https://media.test/end.jpg',
        resolution: '1080p',
      });
      expect(frames.url).toBe(
        'https://queue.fal.run/fal-ai/kling-video/o3/pro/image-to-video'
      );
      expect(frames.body).toMatchObject({
        image_url: 'https://media.test/start.jpg',
        end_image_url: 'https://media.test/end.jpg',
      });
      expect(frames.body).not.toHaveProperty('resolution');
    });

    it('非 o3 端点不换端点、resolution 照发(seedance 的档是真字段)', async () => {
      const seedance = await submitted(
        'bytedance/seedance-2.0/image-to-video',
        { imageUrl: 'https://media.test/start.jpg', resolution: '1080p' }
      );
      expect(seedance.url).toBe(
        'https://queue.fal.run/bytedance/seedance-2.0/image-to-video'
      );
      expect(seedance.body).toMatchObject({ resolution: '1080p' });
    });
  });

  /*
   * MiniMax H3 Max / Turbo(0083):整数秒、大写档位字面量、prompt_expansion_mode 必填、
   * 尾帧 end_image_url —— 与 h3 同形,正则漏了 `-max` 就是 "5s" 字符串 422。
   */
  describe('MiniMax H3 Max 方言', () => {
    it('h3-max / h3-max-turbo:整数 duration + prompt_expansion_mode + 尾帧键', async () => {
      for (const id of [
        'minimax/h3-max/image-to-video',
        'minimax/h3-max-turbo/image-to-video',
      ]) {
        const spy = mockFetchSequence(jsonResponse(200, TICKET));
        await falVideos.create(
          {
            providerModelId: id,
            prompt: 'a walk',
            durationSeconds: 5,
            resolution: '768P',
            imageUrl: 'https://media.test/start.jpg',
            endImageUrl: 'https://media.test/end.jpg',
          },
          { apiKey: 'k' }
        );
        const [url, init] = spy.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`https://queue.fal.run/${id}`);
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        expect(body).toMatchObject({
          prompt: 'a walk',
          duration: 5,
          resolution: '768P',
          image_url: 'https://media.test/start.jpg',
          end_image_url: 'https://media.test/end.jpg',
          prompt_expansion_mode: 'balanced',
        });
        expect(body).not.toHaveProperty('generate_audio');
      }
    });

    it('t2v 端点:aspect_ratio 照发,仍是整数秒', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'minimax/h3-max/text-to-video',
          prompt: 'a walk',
          durationSeconds: 8,
          resolution: '480P',
          aspectRatio: '16:9',
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({
        duration: 8,
        resolution: '480P',
        aspect_ratio: '16:9',
        prompt_expansion_mode: 'balanced',
      });
    });
  });

  describe('Seedance ref2v 的视频 / 音频参考(账本 create-video 3-3 / 3-8)', () => {
    it('video_urls / audio_urls 随 toolParams 下发;只有音频没图没视频当场 invalid', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'bytedance/seedance-2.0/reference-to-video',
          prompt: 'a dance cover',
          durationSeconds: 5,
          resolution: '720p',
          toolParams: {
            referenceImageUrls: ['https://media.test/a.png'],
            referenceVideoUrls: ['https://media.test/clip.mp4'],
            referenceAudioUrls: ['https://media.test/voice.mp3'],
          },
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({
        image_urls: ['https://media.test/a.png'],
        video_urls: ['https://media.test/clip.mp4'],
        audio_urls: ['https://media.test/voice.mp3'],
        duration: '5',
        resolution: '720p',
      });
      await expect(
        falVideos.create(
          {
            providerModelId: 'bytedance/seedance-2.0/reference-to-video',
            prompt: 'x',
            toolParams: {
              referenceAudioUrls: ['https://media.test/voice.mp3'],
            },
          },
          { apiKey: 'k' }
        )
      ).rejects.toThrow(/at least one reference image or video/);
    });
  });

  describe('Veo 3.1 参考图方言(LQW-74,0103)', () => {
    it('image_urls ≤3 + duration 恒 "8s" + resolution / aspect_ratio / generate_audio;不落 seed', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/veo3.1/fast/reference-to-video',
          prompt: 'a paper boat on a pond',
          durationSeconds: 8,
          resolution: '1080p',
          aspectRatio: '16:9',
          generateAudio: false,
          seed: 7,
          toolParams: { referenceImageUrls: ['https://media.test/a.png'] },
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('fal-ai/veo3.1/fast/reference-to-video');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({
        prompt: 'a paper boat on a pond',
        image_urls: ['https://media.test/a.png'],
        duration: '8s',
        resolution: '1080p',
        aspect_ratio: '16:9',
        generate_audio: false,
      });
    });

    it('没图 / 超过 3 张 / Fast 带图 4K 当场 invalid;Quality 带图 4K 放行', async () => {
      const make = (providerModelId: string, images: string[], resolution = '720p') =>
        falVideos.create(
          {
            providerModelId,
            prompt: 'x',
            resolution,
            toolParams: { referenceImageUrls: images },
          },
          { apiKey: 'k' }
        );
      await expect(
        make('fal-ai/veo3.1/reference-to-video', [])
      ).rejects.toThrow(/1 to 3 reference images/);
      await expect(
        make('fal-ai/veo3.1/reference-to-video', ['a', 'b', 'c', 'd'].map((n) => `https://media.test/${n}.png`))
      ).rejects.toThrow(/1 to 3 reference images/);
      await expect(
        make('fal-ai/veo3.1/fast/reference-to-video', ['https://media.test/a.png'], '4k')
      ).rejects.toThrow(/720p or 1080p/);
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await make('fal-ai/veo3.1/reference-to-video', ['https://media.test/a.png'], '4k');
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toMatchObject({ resolution: '4k', duration: '8s' });
    });

    it('Fast / Lite 的 t2v 端点走通用分支:duration "4s"、generate_audio、4k 照发', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'fal-ai/veo3.1/fast',
          prompt: 'x',
          durationSeconds: 4,
          resolution: '4k',
          generateAudio: true,
        },
        { apiKey: 'k' }
      );
      const [, init] = spy.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toMatchObject({
        duration: '4s',
        resolution: '4k',
        generate_audio: true,
      });
    });
  });

  describe('LTX 2.5 Audio-to-Video 方言(0085)', () => {
    it('audio_url 必填 + 可选 image_url / prompt / aspect_ratio;不落 duration / resolution / seed', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await falVideos.create(
        {
          providerModelId: 'lightricks/ltx-2.5/audio-to-video/fast',
          prompt: 'a singer on stage',
          durationSeconds: 6,
          resolution: '1080p',
          aspectRatio: 'auto',
          audioUrl: 'https://media.test/voice.mp3',
          imageUrl: 'https://media.test/frame.png',
          seed: 7,
        },
        { apiKey: 'k' }
      );
      const [url, init] = spy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        'https://queue.fal.run/lightricks/ltx-2.5/audio-to-video/fast'
      );
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toEqual({
        audio_url: 'https://media.test/voice.mp3',
        prompt: 'a singer on stage',
        image_url: 'https://media.test/frame.png',
        aspect_ratio: 'auto',
      });
    });

    it('缺音频、或既无 prompt 也无首帧:当场 invalid,不打端点', async () => {
      const spy = mockFetchSequence(jsonResponse(200, TICKET));
      await expect(
        falVideos.create(
          {
            providerModelId: 'lightricks/ltx-2.5/audio-to-video/pro',
            prompt: 'x',
          },
          { apiKey: 'k' }
        )
      ).rejects.toThrow(/audio file/);
      await expect(
        falVideos.create(
          {
            providerModelId: 'lightricks/ltx-2.5/audio-to-video/pro',
            prompt: '',
            audioUrl: 'https://media.test/voice.mp3',
          },
          { apiKey: 'k' }
        )
      ).rejects.toThrow(/prompt or a start frame/);
      expect(spy).not.toHaveBeenCalled();
    });
  });

  it('get() returns in_progress, then completed with the video url', async () => {
    mockFetchSequence(
      jsonResponse(200, { status: 'IN_PROGRESS' }),
      jsonResponse(200, { status: 'COMPLETED' }),
      jsonResponse(200, { video: { url: 'https://fal.media/v.mp4' } })
    );
    const taskId = 'fal-ai/veo3.1/lite::req-1';
    expect((await falVideos.get(taskId, { apiKey: 'k' })).status).toBe(
      'in_progress'
    );
    const done = await falVideos.get(taskId, { apiKey: 'k' });
    expect(done.status).toBe('completed');
    expect(done.unsignedUrls).toEqual(['https://fal.media/v.mp4']);
  });

  it('treats a completed result with no video as failed', async () => {
    mockFetchSequence(
      jsonResponse(200, { status: 'COMPLETED' }),
      jsonResponse(200, {})
    );
    const snapshot = await falVideos.get('m::r', { apiKey: 'k' });
    expect(snapshot.status).toBe('failed');
  });
});

describe('falImageParams 方言表(2026-08-12 逐端点 OpenAPI 实证)', () => {
  const base = { prompt: 'x' };

  it.each([
    [
      'bytedance/seedream/v5/pro/text-to-image',
      { aspectRatio: '16:9', resolutionTier: '2k', outputFormat: 'png' },
      {
        image_size: { width: 2720, height: 1536 },
        output_format: 'png',
        enable_safety_checker: true,
      },
    ],
    [
      'fal-ai/gpt-image-1.5',
      { aspectRatio: '16:9', quality: 'medium', outputFormat: 'webp' },
      {
        image_size: '1536x1024',
        quality: 'medium',
        output_format: 'webp',
      },
    ],
    [
      'fal-ai/qwen-image-max/text-to-image',
      { aspectRatio: '1:1', outputFormat: 'png' },
      {
        image_size: 'square_hd',
        output_format: 'png',
        enable_safety_checker: true,
      },
    ],
    [
      'fal-ai/flux-2/klein/9b',
      { aspectRatio: '4:3', outputFormat: 'webp' },
      {
        image_size: 'landscape_4_3',
        output_format: 'webp',
        enable_safety_checker: true,
      },
    ],
    [
      // 开源版 Qwen Image:output_format 枚举仅 jpeg/png —— webp 不送
      // (落进 qwen 通用分支的三格式透传会 422);无 tier 回落 preset。
      'fal-ai/qwen-image',
      { aspectRatio: '1:1', outputFormat: 'webp' },
      { image_size: 'square_hd' },
    ],
  ] as const)(
    'maps %s using its exact schema',
    (providerModelId, input, expected) => {
      expect(
        falImageParams({ providerModelId, prompt: 'x', ...input })
      ).toEqual(expected);
    }
  );

  it('uses GPT 1.5 edit auto sizing and omits unsupported auto quality', () => {
    expect(
      falImageParams({
        providerModelId: 'fal-ai/gpt-image-1.5/edit',
        prompt: 'x',
        quality: 'auto',
        outputFormat: 'png',
      })
    ).toEqual({ image_size: 'auto', output_format: 'png' });
  });

  it('maps an explicit Klein resolution tier to custom dimensions', () => {
    expect(
      falImageParams({
        providerModelId: 'fal-ai/flux-2/klein/9b',
        prompt: 'x',
        aspectRatio: '16:9',
        resolutionTier: '2k',
      })
    ).toEqual({
      image_size: { width: 2720, height: 1536 },
      enable_safety_checker: true,
    });
  });

  it('开源版 qwen-image:比例×分辨率档走任意宽高(面积收口 1536²,比 klein 小),png 透传', () => {
    expect(
      falImageParams({
        providerModelId: 'fal-ai/qwen-image',
        prompt: 'x',
        aspectRatio: '16:9',
        resolutionTier: '2k',
        outputFormat: 'png',
      })
    ).toEqual({
      // 此前按 klein 的 2048² 预算送 2720×1536,端点把两边都截到 1536,
      // 用户选的 16:9 变成正方形。
      image_size: { width: 1536, height: 864 },
      output_format: 'png',
    });
  });

  /*
   * 的边直接截断且不报错,所以送出去的每一边都必须 ≤1536,否则比例被悄悄
   */
  it.each([
    ['1k', { width: 880, height: 1168 }],
    ['2k', { width: 1152, height: 1536 }],
  ] as const)('qwen-image 3:4 在 %s 档保持竖版比例', (tier, expected) => {
    const out = falImageParams({
      providerModelId: 'fal-ai/qwen-image',
      prompt: 'x',
      aspectRatio: '3:4',
      resolutionTier: tier,
    });
    expect(out.image_size).toEqual(expected);
  });

  it('qwen-image 所有比例 × 所有档位都不许有一边超过 1536', () => {
    const ratios = ['9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9', '21:9'];
    for (const tier of ['1k', '2k']) {
      for (const aspectRatio of ratios) {
        const { image_size: size } = falImageParams({
          providerModelId: 'fal-ai/qwen-image',
          prompt: 'x',
          aspectRatio,
          resolutionTier: tier,
        }) as { image_size: { width: number; height: number } };
        expect(
          Math.max(size.width, size.height),
          `${aspectRatio} @ ${tier} = ${size.width}x${size.height}`
        ).toBeLessThanOrEqual(1536);
        // 送出去的比例必须仍是用户选的那个(步长对齐带来的误差 <1%)。
        const [w, h] = aspectRatio.split(':').map(Number);
        expect(
          Math.abs(size.width / size.height / (w / h) - 1),
          `${aspectRatio} @ ${tier} = ${size.width}x${size.height}`
        ).toBeLessThan(0.01);
      }
    }
  });

  it('nano-banana-2-lite:aspect_ratio 直传 + output_format,无 resolution 字段', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'google/nano-banana-2-lite',
        aspectRatio: '16:9',
        resolutionTier: '2k', // lite 的 schema 没有 resolution,给了也不送
        outputFormat: 'webp',
      })
    ).toEqual({ aspect_ratio: '16:9', output_format: 'webp' });
  });

  it('nano-banana-2/pro:另收 resolution(大写档)', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/nano-banana-2',
        aspectRatio: '9:16',
        resolutionTier: '4k',
      })
    ).toEqual({ aspect_ratio: '9:16', resolution: '4K' });
  });

  it('grok-imagine:aspect_ratio 取交集直传 + resolution 小写档,/edit 同分支', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'xai/grok-imagine',
        aspectRatio: '16:9',
        resolutionTier: '2k',
        outputFormat: 'jpeg',
      })
    ).toEqual({
      aspect_ratio: '16:9',
      resolution: '2k',
      output_format: 'jpeg',
    });
    // 端点枚举没有 21:9;无 4k 档 —— 枚举外一律不送,fal 用默认。
    expect(
      falImageParams({
        ...base,
        providerModelId: 'xai/grok-imagine/edit',
        aspectRatio: '21:9',
        resolutionTier: '4k',
      })
    ).toEqual({});
  });

  it('gpt-image:比例映射 image_size preset + quality + output_format', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'openai/gpt-image-2',
        aspectRatio: '9:21',
        quality: 'high',
        outputFormat: 'png',
      })
    ).toEqual({
      image_size: 'portrait_16_9',
      quality: 'high',
      output_format: 'png',
    });
    expect(
      falImageParams({
        ...base,
        providerModelId: 'openai/gpt-image-2',
        aspectRatio: '1:1',
      })
    ).toEqual({ image_size: 'square_hd' });
  });

  it('seedream:比例 × 分辨率算自定义宽高(替代 auto_XK,比例不丢)', () => {
    const id = 'fal-ai/bytedance/seedream/v4.5/text-to-image';
    // 2K 16:9 → 面积 4MP 配比例:2731×1536 → 16 步长**向下**对齐 2720×1536
    // (向上取整会越过端点 max_area,code review #140 抓到的坑)。
    expect(
      falImageParams({
        ...base,
        providerModelId: id,
        aspectRatio: '16:9',
        resolutionTier: '2k',
      })
    ).toEqual({ image_size: { width: 2720, height: 1536 } });
    // 4K 1:1 = 端点上限 4096²。
    expect(
      falImageParams({
        ...base,
        providerModelId: id,
        aspectRatio: '1:1',
        resolutionTier: '4k',
      })
    ).toEqual({ image_size: { width: 4096, height: 4096 } });
    // 3K(5.0-lite 档)同样可表达。
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/bytedance/seedream/v5/lite/text-to-image',
        aspectRatio: '1:1',
        resolutionTier: '3k',
      })
    ).toEqual({ image_size: { width: 3072, height: 3072 } });
    // tier 缺省(异常入参)回落 preset。
    expect(
      falImageParams({
        ...base,
        providerModelId: id,
        aspectRatio: '4:3',
      })
    ).toEqual({ image_size: 'landscape_4_3' });
  });

  it('flux-2:宽高按 x-fal 约束收边(max_area 4MP / 边 ≤2560 / 16 对齐)', () => {
    // 2K 21:9:面积配比超 2560 边 → 等比收缩 + 向下对齐 2560×1088。
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/flux-2-pro',
        aspectRatio: '21:9',
        resolutionTier: '2k',
        outputFormat: 'webp', // 枚举仅 jpeg/png,webp 不送
      })
    ).toEqual({ image_size: { width: 2560, height: 1088 } });
    // 2K 4:3(round 时代的越界重灾区):2352×1760 = 4.14MP ≤ 4MP 上限。
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/flux-2-pro',
        aspectRatio: '4:3',
        resolutionTier: '2k',
      })
    ).toEqual({ image_size: { width: 2352, height: 1760 } });
    // /edit 形同分支同约束。
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/flux-2-max/edit',
        aspectRatio: '1:1',
        resolutionTier: '2k',
        outputFormat: 'png',
      })
    ).toEqual({
      image_size: { width: 2048, height: 2048 },
      output_format: 'png',
    });
  });

  it('flux-1 系:1MP 训练域内按比例算宽高(8 档全表达)', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/flux/dev',
        aspectRatio: '21:9',
        resolutionTier: '1k',
      })
    ).toEqual({ image_size: { width: 1536, height: 656 } });
  });

  it('未知端点:一个新字段都不送(提交体与 params-live 前逐字节一致)', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'some/unknown-model',
        aspectRatio: '16:9',
        resolutionTier: '2k',
        quality: 'high',
        outputFormat: 'png',
      })
    ).toEqual({});
  });

  it('nano 枚举外的比例不送 aspect_ratio(枚举闸)', () => {
    expect(
      falImageParams({
        ...base,
        providerModelId: 'fal-ai/nano-banana-2',
        aspectRatio: '99:1',
      })
    ).toEqual({});
  });

  describe('Image Upscale 生成档控件(LQW-58)', () => {
    const topaz = 'fal-ai/topaz/upscale/image';
    const clarity = 'fal-ai/clarity-upscaler';

    it('Topaz Redefine:带全套新键,autoprompt 开时 prompt 置 null', () => {
      expect(
        falImageParams({
          providerModelId: topaz,
          prompt: '',
          upscale: {
            mode: 'generative',
            factor: 2,
            preset: 'Redefine',
            sharpen: 0,
            denoise: 0,
            subjectDetection: 'All',
            faceEnhancement: true,
            creativity: 5,
            texture: 4,
            autoPrompt: true,
            faceEnhancementStrength: 0.7,
            faceEnhancementCreativity: 0.3,
          },
        })
      ).toEqual({
        upscale_factor: 2,
        model: 'Redefine',
        sharpen: 0,
        denoise: 0,
        subject_detection: 'All',
        face_enhancement: true,
        creativity: 5,
        texture: 4,
        autoprompt: true,
        prompt: null,
        face_enhancement_strength: 0.7,
        face_enhancement_creativity: 0.3,
      });
    });

    it('Topaz Redefine:autoprompt 关时不动 prompt;face 关时不带两杆', () => {
      const out = falImageParams({
        providerModelId: topaz,
        prompt: 'a crane',
        upscale: {
          mode: 'creative',
          preset: 'Redefine',
          creativity: 3,
          texture: 3,
          autoPrompt: false,
          faceEnhancement: false,
          faceEnhancementStrength: 0.5,
          faceEnhancementCreativity: 0.5,
        },
      });
      expect(out).toEqual({
        model: 'Redefine',
        face_enhancement: false,
        creativity: 3,
        texture: 3,
        autoprompt: false,
      });
      expect(out).not.toHaveProperty('prompt');
    });

    it('Topaz Wonder 3:不带 creativity / texture / autoprompt,face 两杆照送', () => {
      const out = falImageParams({
        providerModelId: topaz,
        prompt: 'x',
        upscale: {
          mode: 'generative',
          preset: 'Wonder 3',
          creativity: 5,
          texture: 4,
          autoPrompt: true,
          faceEnhancement: true,
          faceEnhancementStrength: 0.5,
          faceEnhancementCreativity: 0.5,
        },
      });
      expect(out).not.toHaveProperty('creativity');
      expect(out).not.toHaveProperty('texture');
      expect(out).not.toHaveProperty('autoprompt');
      expect(out).not.toHaveProperty('prompt');
      expect(out).toMatchObject({
        model: 'Wonder 3',
        face_enhancement: true,
        face_enhancement_strength: 0.5,
        face_enhancement_creativity: 0.5,
      });
    });

    it('Topaz Precise:请求体与改前逐字节一致(新键一律不下发)', () => {
      const precise = {
        mode: 'precise',
        factor: 2,
        preset: 'Standard V2',
        sharpen: 0,
        denoise: 0,
        fixCompression: 0,
        strength: 1,
        subjectDetection: 'All' as const,
        faceEnhancement: false,
      };
      const expected =
        '{"upscale_factor":2,"model":"Standard V2","sharpen":0,"denoise":0,' +
        '"fix_compression":0,"strength":1,"subject_detection":"All",' +
        '"face_enhancement":false,"creativity":1}';
      expect(
        JSON.stringify(
          falImageParams({ providerModelId: topaz, prompt: '', upscale: precise })
        )
      ).toBe(expected);
      // 即便有客户端夹带新键,Precise 也不送。
      expect(
        JSON.stringify(
          falImageParams({
            providerModelId: topaz,
            prompt: '',
            upscale: {
              ...precise,
              creativity: 5,
              texture: 4,
              autoPrompt: true,
              faceEnhancementStrength: 0.7,
            },
          })
        )
      ).toBe(expected);
    });

    it('Topaz Precise + Face 开:带两根脸部杆,关时不带(LQW-139)', () => {
      const precise = {
        mode: 'precise',
        factor: 2,
        preset: 'Standard V2',
        sharpen: 0,
        denoise: 0,
        fixCompression: 0,
        strength: 1,
        subjectDetection: 'All' as const,
      };
      expect(
        falImageParams({
          providerModelId: topaz,
          prompt: '',
          upscale: {
            ...precise,
            faceEnhancement: true,
            faceEnhancementStrength: 0.7,
            faceEnhancementCreativity: 0.3,
          },
        })
      ).toEqual({
        upscale_factor: 2,
        model: 'Standard V2',
        sharpen: 0,
        denoise: 0,
        fix_compression: 0,
        strength: 1,
        subject_detection: 'All',
        face_enhancement: true,
        creativity: 1,
        face_enhancement_strength: 0.7,
        face_enhancement_creativity: 0.3,
      });
      const off = falImageParams({
        providerModelId: topaz,
        prompt: '',
        upscale: {
          ...precise,
          faceEnhancement: false,
          faceEnhancementStrength: 0.7,
          faceEnhancementCreativity: 0.3,
        },
      });
      expect(off).not.toHaveProperty('face_enhancement_strength');
      expect(off).not.toHaveProperty('face_enhancement_creativity');
    });

    it('clarity:有 enhancementLevel 时 creativity 等于它,resemblance 仍按档', () => {
      expect(
        falImageParams({
          providerModelId: clarity,
          prompt: 'a paper crane',
          upscale: { mode: 'creative', enhancementLevel: 0.8 },
        })
      ).toEqual({ creativity: 0.8, resemblance: 0.35 });
      expect(
        falImageParams({
          providerModelId: clarity,
          prompt: '',
          upscale: { mode: 'refined', enhancementLevel: 0.4 },
        })
      ).toEqual({
        creativity: 0.4,
        resemblance: 0.6,
        prompt: 'masterpiece, best quality, highres',
      });
      // 没给 enhancementLevel:回落按档的值。
      expect(
        falImageParams({
          providerModelId: clarity,
          prompt: 'x',
          upscale: { mode: 'creative' },
        })
      ).toEqual({ creativity: 0.7, resemblance: 0.35 });
    });

    it('clarity Precise:不受 enhancementLevel 影响', () => {
      expect(
        falImageParams({
          providerModelId: clarity,
          prompt: '',
          upscale: { mode: 'precise', version: 'ultra', enhancementLevel: 0.9 },
        })
      ).toEqual({
        creativity: 0.1,
        resemblance: 0.85,
        num_inference_steps: 30,
        prompt: 'masterpiece, best quality, highres',
      });
    });
  });
});
