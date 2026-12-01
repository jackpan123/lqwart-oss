/**
 * animate-video 表单注册表(fixture 注入)。
 *
 * 这里钉的是三件**会花钱或会 422** 的事:
 *  ① capability 恒 video.i2v(选错就会拿到文生视频端点,图被静默丢掉);
 *  ② 时长/分辨率收口到模型档位(端点枚举外的值是终态失败,而钱已经扣了);
 *  ③ 音轨字段只发给声明了 audio 的模型(未知字段 422)。
 */
import { describe, expect, it } from 'vitest';

import { buildVideoCreationForms } from '@/config/tools/video-forms';
import { VIDEO_REFERENCE_SUPPORT } from '@/config/tools/video-references';
import type { VideoModel } from '@/shared/models/video-catalog';

const VEO: VideoModel = {
  slug: 'veo-3.1-lite',
  name: 'Veo 3.1 Lite',
  credits: 10,
  unit: 'job',
  routeSlug: 'veo-3-1-lite',
  tagline: 'x',
  durations: [8, 6, 4],
  resolutions: ['720p', '1080p'],
  t2vAspectRatios: ['16:9', '9:16'],
  audio: true,
  order: 1,
};

const GROK: VideoModel = {
  ...VEO,
  slug: 'grok-imagine-video',
  name: 'Grok Imagine Video',
  credits: 8,
  routeSlug: 'grok-imagine-video',
  durations: [6, 4],
  resolutions: ['720p', '480p'],
  t2vAspectRatios: ['16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16'],
  audio: false,
  order: 3,
};

const baseInput = {
  tool: 'animate-video',
  prompt: 'a slow push-in',
  imageUrls: ['https://media.test/gen/a/o0.png'],
};

const formFor = (model: VideoModel) =>
  buildVideoCreationForms([model], [model])[0];

/**
 * `CreationRoute.input` 在契约里是 `unknown`(注册表对下游载荷不做形状承诺,
 * executor 侧另有白名单闸)。测试要读具体字段,在这里收窄一次而不是逐处断言。
 */
const resolvedInput = (
  model: VideoModel,
  input: Record<string, unknown>
): Record<string, unknown> =>
  formFor(model).resolve(input).input as Record<string, unknown>;

describe('animate-video creation forms', () => {
  it('formId 与 tool/model 段一致,capability 恒 video.i2v', () => {
    const form = formFor(VEO);
    expect(form.formId).toBe('animate-video:veo-3.1-lite');
    expect(form.resolve(baseInput).capability).toBe('video.i2v');
    expect(form.resolve(baseInput).canonicalModelId).toBe('veo-3.1-lite');
  });

  it('首图落成单值 imageUrl —— lane 读的是单值,不是数组', () => {
    const input = resolvedInput(VEO, {
      ...baseInput,
      imageUrls: ['https://media.test/a.png', 'https://media.test/b.png'],
    });
    expect(input.imageUrl).toBe('https://media.test/a.png');
  });

  /**
   * 尾帧(2026-09-08 Frame to Video 账本 🔴-1):此前只取 imageUrls[0],
   * 第二张图在这一层就没了,「Add an end frame」是装饰位。
   */
  it('第二张图落成 endImageUrl(尾帧);只有一张时不落这个键', () => {
    const both = resolvedInput(VEO, {
      ...baseInput,
      imageUrls: ['https://media.test/a.png', 'https://media.test/b.png'],
    });
    expect(both.imageUrl).toBe('https://media.test/a.png');
    expect(both.endImageUrl).toBe('https://media.test/b.png');
    const single = resolvedInput(VEO, baseInput);
    expect(single).not.toHaveProperty('endImageUrl');
  });

  it('decor.endFrame === false 的模型(只收起始帧)即使给了两张也不带尾帧', () => {
    const input = resolvedInput(
      { ...GROK, endFrame: false },
      {
        ...baseInput,
        imageUrls: ['https://media.test/a.png', 'https://media.test/b.png'],
      }
    );
    expect(input.imageUrl).toBe('https://media.test/a.png');
    expect(input).not.toHaveProperty('endImageUrl');
  });

  it('档位外的时长/分辨率被夹回该模型的默认(端点枚举外 = 422)', () => {
    const input = resolvedInput(GROK, {
      ...baseInput,
      duration: 15,
      resolution: '1080p',
    });
    // grok 只有 6/4 秒与 720p/480p —— 两个越界值都落回首项。
    expect(input.duration).toBe(6);
    expect(input.resolution).toBe('720p');
  });

  it('档外分辨率夹回 decor.resolutionDefault(升序表默认 720p),没登记才夹首项(账本 create-video 5-3)', () => {
    const ascending: VideoModel = {
      ...GROK,
      resolutions: ['480p', '720p', '1080p'],
      resolutionDefault: '720p',
    };
    expect(resolvedInput(ascending, { ...baseInput, resolution: '4k' })).toMatchObject({
      resolution: '720p',
    });
    expect(resolvedInput(GROK, { ...baseInput, resolution: '4k' })).toMatchObject({
      resolution: '720p',
    });
  });

  it('合法档位原样透传', () => {
    const input = resolvedInput(VEO, {
      ...baseInput,
      duration: 6,
      resolution: '1080p',
    });
    expect(input.duration).toBe(6);
    expect(input.resolution).toBe('1080p');
  });

  it('音轨字段只发给声明了 audio 的模型', () => {
    expect(
      resolvedInput(VEO, { ...baseInput, generateAudio: false })
    ).toMatchObject({ generate_audio: false });
    // grok 端点没有这个字段,送过去就是 422。
    expect(
      resolvedInput(GROK, { ...baseInput, generateAudio: true })
    ).not.toHaveProperty('generate_audio');
  });

  it("计价:unit='job' 按次全价,与时长无关", () => {
    expect(formFor(VEO).estimateCredits?.(baseInput)).toBe(10);
    expect(
      formFor(VEO).estimateCredits?.({ ...baseInput, duration: 4 })
    ).toBe(10);
  });

  it('计价:每秒积分按「分辨率 + 音轨」的档取(0084,与内核 billingVariant 同一只 composeVariant)', () => {
    const tiered: VideoModel = {
      ...VEO,
      unit: 'second',
      credits: 2299,
      resolutions: ['720p', '480p', '1080p', '4k'],
      creditsByVariant: { '480p': 213, '720p': 460, '1080p': 1008, '4k': 2299 },
    };
    // 缺省 resolution → 首档 720p × 首档 8s;给档按档;档外夹回首档。
    expect(formFor(tiered).estimateCredits?.(baseInput)).toBe(460 * 8);
    expect(
      formFor(tiered).estimateCredits?.({ ...baseInput, resolution: '480p' })
    ).toBe(213 * 8);
    expect(
      formFor(tiered).estimateCredits?.({
        ...baseInput,
        resolution: '4k',
        duration: 4,
      })
    ).toBe(2299 * 4);
    expect(
      formFor(tiered).estimateCredits?.({ ...baseInput, resolution: '8k' })
    ).toBe(460 * 8);
    // 音轨开(表单默认)在没有 +audio 行的模型上退回档价,与内核同一条退档规则。
    const audioTiered: VideoModel = {
      ...tiered,
      creditsByVariant: { ...tiered.creditsByVariant, '720p+audio': 999 },
    };
    expect(formFor(audioTiered).estimateCredits?.(baseInput)).toBe(999 * 8);
    expect(
      formFor(audioTiered).estimateCredits?.({ ...baseInput, generateAudio: false })
    ).toBe(460 * 8);
  });

  it("计价:unit='second' 按秒乘收口后的时长(0049,与内核同公式)", () => {
    const perSecond: VideoModel = { ...VEO, unit: 'second', credits: 34 };
    // 缺省 → durations 首项 8s;合法档 4s → ×4;档外 15s → 夹回首项 8s。
    expect(formFor(perSecond).estimateCredits?.(baseInput)).toBe(34 * 8);
    expect(
      formFor(perSecond).estimateCredits?.({ ...baseInput, duration: 4 })
    ).toBe(34 * 4);
    expect(
      formFor(perSecond).estimateCredits?.({ ...baseInput, duration: 15 })
    ).toBe(34 * 8);
  });

  it('没有源图的提交进不了 schema —— 这个面必须有起始帧', () => {
    const form = formFor(VEO);
    expect(form.inputSchema.safeParse({ ...baseInput, imageUrls: [] }).success).toBe(
      false
    );
    expect(form.inputSchema.safeParse(baseInput).success).toBe(true);
  });
});

/**
 * Mode 高档影子条(0054 wan-3.0 Prime):带 `pro` 的池条目每批要多出一张
 * 影子表单 —— 工作台切到 Prime 后提交打 `{tool}:wan-3.0-prime`,没这张表
 * 就是 400(0047 motion-sync 同款纪律);计价按影子条的价、同一套档位收口。
 */
describe('pro 影子条表单(wan-3.0 Prime)', () => {
  const WAN: VideoModel = {
    ...VEO,
    slug: 'wan-3.0',
    name: 'Wan 3.0',
    credits: 89,
    unit: 'second',
    routeSlug: 'wan3-0',
    durations: [5, 2, 3, 4],
    resolutions: ['480p', '720p', '1080p'],
    pro: { slug: 'wan-3.0-prime', credits: 107, unit: 'second' },
  };

  it('i2v / t2v 两批各出主条 + 影子两张表,顺序主条在前', () => {
    const forms = buildVideoCreationForms([WAN], [WAN]);
    expect(forms.map((form) => form.formId)).toEqual([
      'animate-video:wan-3.0',
      'animate-video:wan-3.0-prime',
      'create-video:wan-3.0',
      'create-video:wan-3.0-prime',
    ]);
  });

  it('影子表单 resolve 到影子 canonical,档位收口沿用主条的 decor', () => {
    const prime = buildVideoCreationForms([WAN], []).find(
      (form) => form.formId === 'animate-video:wan-3.0-prime'
    );
    const route = prime!.resolve({ ...baseInput, duration: 15, resolution: '4k' });
    expect(route.canonicalModelId).toBe('wan-3.0-prime');
    // 档外值夹回 wan 的默认档(5s / 480p)—— 0054 实证两端点入参同形。
    expect(route.input).toMatchObject({ duration: 5, resolution: '480p' });
  });

  it('影子表单按影子条的每秒价计价(107/s,不是主条 89/s)', () => {
    const prime = buildVideoCreationForms([WAN], []).find(
      (form) => form.formId === 'animate-video:wan-3.0-prime'
    );
    expect(prime?.estimateCredits?.(baseInput)).toBe(107 * 5);
    expect(prime?.estimateCredits?.({ ...baseInput, duration: 3 })).toBe(107 * 3);
  });

  it('没有 pro 的模型不出影子表单(既有池零变化)', () => {
    expect(buildVideoCreationForms([VEO], [GROK]).map((f) => f.formId)).toEqual([
      'animate-video:veo-3.1-lite',
      'create-video:grok-imagine-video',
    ]);
  });
});

/**
 * 音频生视频表单(0085 LTX 2.5 Audio-to-Video):主输入是音频,秒数 = 音频秒数,
 * 首帧可选、prompt 与首帧二选一,端点没有 resolution / duration 字段。
 */
describe('audio-to-video 表单(ltx-2.5-a2v,0085)', () => {
  const A2V: VideoModel = {
    ...VEO,
    slug: 'ltx-2.5-a2v',
    name: 'LTX 2.5 Audio-to-Video',
    credits: 195,
    unit: 'second',
    routeSlug: 'ltx2-5-a2v',
    durations: [],
    resolutions: [],
    t2vAspectRatios: ['auto', '16:9', '9:16'],
    audio: false,
    audioInput: true,
    audioSeconds: { min: 2, max: 20, proMax: 10 },
    promptOrStartFrame: true,
    pro: { slug: 'ltx-2.5-a2v-pro', credits: 266, unit: 'second' },
  };
  const AUDIO = 'https://media.test/uploads/voice.mp3';
  const FRAME = 'https://media.test/uploads/frame.png';
  const forms = () => buildVideoCreationForms([], [A2V]);
  const main = () => forms().find((f) => f.formId === 'create-video:ltx-2.5-a2v')!;
  const pro = () => forms().find((f) => f.formId === 'create-video:ltx-2.5-a2v-pro')!;

  it('t2v 批出主条 + pro 影子两张表,formId 照旧', () => {
    expect(forms().map((f) => f.formId)).toEqual([
      'create-video:ltx-2.5-a2v',
      'create-video:ltx-2.5-a2v-pro',
    ]);
  });

  it('schema:audioUrl 必填;prompt 与首帧二选一', () => {
    const schema = main().inputSchema;
    expect(schema.safeParse({ tool: 'create-video', prompt: 'a singer' }).success).toBe(false);
    expect(
      schema.safeParse({ tool: 'create-video', prompt: '', audioUrl: AUDIO }).success
    ).toBe(false);
    expect(
      schema.safeParse({ tool: 'create-video', prompt: '', audioUrl: AUDIO, imageUrls: [FRAME] })
        .success
    ).toBe(true);
    expect(
      schema.safeParse({ tool: 'create-video', prompt: 'a singer', audioUrl: AUDIO }).success
    ).toBe(true);
  });

  it('resolve:capability video.a2v,首帧落 imageUrl 单值,秒数夹到 2–20,画幅收口到枚举,不落 resolution', () => {
    const route = main().resolve({
      tool: 'create-video',
      prompt: 'a singer on stage',
      audioUrl: AUDIO,
      imageUrls: [FRAME],
      duration: 6,
      resolution: '1080p',
      aspectRatio: 'auto',
    });
    expect(route.capability).toBe('video.a2v');
    expect(route.canonicalModelId).toBe('ltx-2.5-a2v');
    expect(route.input).toMatchObject({
      prompt: 'a singer on stage',
      audioUrl: AUDIO,
      imageUrl: FRAME,
      duration: 6,
      aspectRatio: 'auto',
    });
    expect(route.input).not.toHaveProperty('resolution');
    expect(route.input).not.toHaveProperty('imageUrls');
    // 枚举外的画幅不落键;1 秒夹到下限 2。
    const odd = main().resolve({
      tool: 'create-video',
      prompt: 'x',
      audioUrl: AUDIO,
      duration: 1,
      aspectRatio: '1:1',
    });
    expect(odd.input).toMatchObject({ duration: 2 });
    expect(odd.input).not.toHaveProperty('aspectRatio');
  });

  it('计价:每秒积分 × 音频秒数;没探出秒数按上限 20s 报(面上 ≥ 实扣)', () => {
    expect(
      main().estimateCredits?.({ tool: 'create-video', prompt: 'x', audioUrl: AUDIO, duration: 6 })
    ).toBe(195 * 6);
    expect(main().estimateCredits?.({ tool: 'create-video', prompt: 'x', audioUrl: AUDIO })).toBe(
      195 * 20
    );
  });

  it('pro 影子:266/s,音频超过 10s 直接拒(fal pro 端点上限),不夹回去偷偷提交', () => {
    expect(
      pro().estimateCredits?.({ tool: 'create-video', prompt: 'x', audioUrl: AUDIO, duration: 6 })
    ).toBe(266 * 6);
    expect(() =>
      pro().resolve({ tool: 'create-video', prompt: 'x', audioUrl: AUDIO, duration: 15 })
    ).toThrow(/up to 10s/);
    expect(
      pro().resolve({ tool: 'create-video', prompt: 'x', audioUrl: AUDIO, duration: 8 }).input
    ).toMatchObject({ duration: 8 });
  });
});

describe('Veo 3.1 三档表单(LQW-74,0103)', () => {
  const REF_QUALITY = {
    maxImages: 3,
    resolutions: ['720p', '1080p', '4k'] as ('720p' | '1080p' | '4k')[],
    durations: [8],
  };
  const REF_FAST = {
    maxImages: 3,
    resolutions: ['720p', '1080p'] as ('720p' | '1080p')[],
    durations: [8],
  };
  const VEO31: VideoModel = {
    slug: 'veo-3.1',
    name: 'Veo 3.1',
    credits: 884,
    unit: 'second',
    creditsByVariant: {
      '720p': 301,
      '720p+audio': 602,
      '1080p': 301,
      '1080p+audio': 602,
      '4k': 602,
      '4k+audio': 884,
    },
    routeSlug: 'veo3-1',
    tagline: 'x',
    durations: [4, 6, 8],
    resolutions: ['720p', '1080p', '4k'],
    resolutionDefault: '1080p',
    t2vAspectRatios: ['16:9', '9:16'],
    audio: true,
    order: 13,
    durationsByResolution: { '4k': [8] },
    referenceVideo: REF_QUALITY,
    modeTiers: [
      { value: 'lite', slug: 'veo-3.1-lite', resolutions: ['720p', '1080p'] },
      { value: 'fast', slug: 'veo-3.1-fast' },
      { value: 'quality' },
    ],
    tiers: [
      {
        value: 'lite',
        slug: 'veo-3.1-lite',
        credits: 124,
        unit: 'second',
        creditsByVariant: {
          '720p': 54,
          '720p+audio': 89,
          '1080p': 89,
          '1080p+audio': 124,
        },
        resolutions: ['720p', '1080p'],
      },
      {
        value: 'fast',
        slug: 'veo-3.1-fast',
        credits: 531,
        unit: 'second',
        creditsByVariant: {
          '720p': 160,
          '720p+audio': 230,
          '1080p': 160,
          '1080p+audio': 230,
          '4k': 442,
          '4k+audio': 531,
        },
        referenceVideo: REF_FAST,
      },
    ],
  };
  const forms = buildVideoCreationForms([], [VEO31]);
  const byId = (id: string) => {
    const form = forms.find((item) => item.formId === id);
    if (!form) throw new Error(`missing ${id}`);
    return form;
  };
  const t2vInput = {
    tool: 'create-video',
    prompt: 'a lighthouse at dusk',
    duration: 4,
    resolution: '720p',
    aspectRatio: '16:9',
    generateAudio: false,
  };
  const ref = 'https://media.example.com/u/a.png';

  it('三张 create-video 表单:主条(Quality)+ Lite / Fast 两张影子表单', () => {
    expect(forms.map((form) => form.formId)).toEqual([
      'create-video:veo-3.1',
      'create-video:veo-3.1-lite',
      'create-video:veo-3.1-fast',
    ]);
    expect(
      byId('create-video:veo-3.1-lite').resolve(t2vInput).canonicalModelId
    ).toBe('veo-3.1-lite');
  });

  it('验收四单的估价:Lite 216 / Fast 640 / Quality 1204 / Fast 带图 8s 1280', () => {
    expect(byId('create-video:veo-3.1-lite').estimateCredits?.(t2vInput)).toBe(
      216
    );
    expect(byId('create-video:veo-3.1-fast').estimateCredits?.(t2vInput)).toBe(
      640
    );
    expect(byId('create-video:veo-3.1').estimateCredits?.(t2vInput)).toBe(1204);
    expect(
      byId('create-video:veo-3.1-fast').estimateCredits?.({
        ...t2vInput,
        duration: 8,
        imageUrls: [ref],
      })
    ).toBe(1280);
  });

  it('Lite 拒图(没有参考图通道,schema max 0)', () => {
    const lite = byId('create-video:veo-3.1-lite');
    expect(
      lite.inputSchema.safeParse({ ...t2vInput, imageUrls: [ref] }).success
    ).toBe(false);
    expect(lite.inputSchema.safeParse(t2vInput).success).toBe(true);
  });

  it('Lite 没有 4K:4k 夹回默认 1080p', () => {
    const input = byId('create-video:veo-3.1-lite').resolve({
      ...t2vInput,
      resolution: '4k',
    }).input as Record<string, unknown>;
    expect(input.resolution).toBe('1080p');
  });

  it('4K 只能 8s:4s 夹到 8(面上与服务端同一份声明)', () => {
    for (const id of ['create-video:veo-3.1', 'create-video:veo-3.1-fast']) {
      const input = byId(id).resolve({ ...t2vInput, resolution: '4k' })
        .input as Record<string, unknown>;
      expect(input.duration, id).toBe(8);
      expect(input.resolution, id).toBe('4k');
    }
    const hd = byId('create-video:veo-3.1').resolve(t2vInput).input as Record<
      string,
      unknown
    >;
    expect(hd.duration).toBe(4);
  });

  it('带参考图:走 video.ref2v、时长夹到 8,参考图进 toolParams.referenceImageUrls', () => {
    const route = byId('create-video:veo-3.1-fast').resolve({
      ...t2vInput,
      imageUrls: [ref],
    });
    expect(route.capability).toBe('video.ref2v');
    const input = route.input as Record<string, unknown>;
    expect(input.duration).toBe(8);
    expect(
      (input.toolParams as Record<string, unknown>).referenceImageUrls
    ).toEqual([ref]);
  });

  it('Fast + 参考图不放 4K:夹回 1080p;Quality + 参考图可以 4K', () => {
    const fast = byId('create-video:veo-3.1-fast').resolve({
      ...t2vInput,
      resolution: '4k',
      imageUrls: [ref],
    }).input as Record<string, unknown>;
    expect(fast.resolution).toBe('1080p');
    const quality = byId('create-video:veo-3.1').resolve({
      ...t2vInput,
      resolution: '4k',
      imageUrls: [ref],
    }).input as Record<string, unknown>;
    expect(quality.resolution).toBe('4k');
    expect(quality.duration).toBe(8);
  });

  it('参考图超过 3 张被拒', () => {
    expect(
      byId('create-video:veo-3.1-fast').inputSchema.safeParse({
        ...t2vInput,
        imageUrls: [ref, ref, ref, ref],
      }).success
    ).toBe(false);
  });
});

describe('Seedance 2.5 多图参考表单(LQW-325,0147 BytePlus ref2v)', () => {
  const support = VIDEO_REFERENCE_SUPPORT['seedance-2.5'];
  const SEEDANCE_25: VideoModel = {
    slug: 'seedance-2.5',
    name: 'Seedance 2.5',
    credits: 708,
    unit: 'second',
    // 0084 分档价:480p 336/秒、720p 708/秒(不改价)。
    creditsByVariant: { '480p': 336, '720p': 708 },
    routeSlug: 'byte-plus-seedance-2-5',
    tagline: 'x',
    durations: [
      5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
      24, 25, 26, 27, 28, 29, 30,
    ],
    resolutions: ['480p', '720p'],
    t2vAspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    audio: true,
    order: 0,
    referenceVideo: support,
  };
  const form = buildVideoCreationForms([], [SEEDANCE_25])[0];
  const t2vInput = {
    tool: 'create-video',
    prompt:
      'Portrait of a beautiful young woman with long dark hair, soft studio lighting, looking at the camera, she slowly turns and smiles',
    duration: 4,
    resolution: '480p',
    aspectRatio: '16:9',
    generateAudio: false,
  };
  const refs = [
    'https://media.example.com/u/a.png',
    'https://media.example.com/u/b.png',
  ];

  it('登记值照官方文档:参考图 ≤30 张、只登记面上有价的 480p / 720p、不登记视频 / 音频参考', () => {
    expect(support).toEqual({ maxImages: 30, resolutions: ['480p', '720p'] });
    expect(form.formId).toBe('create-video:seedance-2.5');
    expect(form.referenceImages?.max).toBe(30);
    expect(form.mediaInputs).toEqual({});
  });

  it('两张参考图:走 video.ref2v,参考图进 toolParams.referenceImageUrls,档位与画幅照传', () => {
    const route = form.resolve({ ...t2vInput, imageUrls: refs });
    expect(route.capability).toBe('video.ref2v');
    expect(route.canonicalModelId).toBe('seedance-2.5');
    const input = route.input as Record<string, unknown>;
    expect(
      (input.toolParams as Record<string, unknown>).referenceImageUrls
    ).toEqual(refs);
    expect(input.duration).toBe(4);
    expect(input.resolution).toBe('480p');
    expect(input.aspectRatio).toBe('16:9');
    expect(input.imageUrl).toBeUndefined();
  });

  it('价签 = 每秒价 × 秒数:带不带参考图同价(参考图不另计)', () => {
    expect(form.estimateCredits?.(t2vInput)).toBe(336 * 4);
    expect(form.estimateCredits?.({ ...t2vInput, imageUrls: refs })).toBe(
      336 * 4
    );
    expect(
      form.estimateCredits?.({
        ...t2vInput,
        resolution: '720p',
        imageUrls: refs,
      })
    ).toBe(708 * 4);
  });

  it('不带参考图的文生视频不变:video.t2v、没有 toolParams.referenceImageUrls', () => {
    const route = form.resolve(t2vInput);
    expect(route.capability).toBe('video.t2v');
    const input = route.input as Record<string, unknown>;
    expect(input.toolParams).toBeUndefined();
  });

  it('参考图超过 30 张:schema 与 resolve 都在受理前拒', () => {
    const tooMany = Array.from(
      { length: 31 },
      (_, index) => `https://media.example.com/u/${index}.png`
    );
    expect(
      form.inputSchema.safeParse({ ...t2vInput, imageUrls: tooMany }).success
    ).toBe(false);
    expect(() => form.resolve({ ...t2vInput, imageUrls: tooMany })).toThrow();
    expect(
      form.inputSchema.safeParse({ ...t2vInput, imageUrls: tooMany.slice(0, 30) })
        .success
    ).toBe(true);
  });

  it('视频 / 音频参考没登记:schema 拒收', () => {
    expect(
      form.inputSchema.safeParse({
        ...t2vInput,
        imageUrls: refs,
        videoReferences: ['https://media.example.com/u/v.mp4'],
      }).success
    ).toBe(false);
    expect(
      form.inputSchema.safeParse({
        ...t2vInput,
        imageUrls: refs,
        audioReferences: ['https://media.example.com/u/a.mp3'],
      }).success
    ).toBe(false);
  });
});
