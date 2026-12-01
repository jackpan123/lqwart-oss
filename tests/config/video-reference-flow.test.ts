import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildVideoCreationForms } from '@/config/tools/video-forms';
import { falVideos } from '@/extensions/ai/fal/videos';
import { parseInputRefs } from '@/shared/lib/asset-meta';
import { referenceImageSlotOf } from '@/shared/models/director-media-tools';
import type { VideoModel } from '@/shared/models/video-catalog';

import { parseVideoInput } from '../../services/platform-executor/src/engine';

const model: VideoModel = {
  slug: 'seedance-2.0',
  name: 'Seedance 2.0',
  credits: 460,
  unit: 'second',
  routeSlug: 'byte-plus-seedance-2',
  tagline: '',
  durations: [5, 10],
  resolutions: ['720p', '1080p'],
  t2vAspectRatios: ['9:16', '16:9'],
  audio: true,
  order: 1,
  referenceVideo: { maxImages: 9, resolutions: ['720p', '480p'] },
};
const images = [
  'https://media.test/bag.webp',
  'https://media.test/street.webp',
];
const formFor = (m = model) => buildVideoCreationForms([], [m])[0];
afterEach(() => vi.unstubAllGlobals());

/**
 * 视频 / 音频参考:seedance-2.0 的 ref2v
 * 端点收 video_urls / audio_urls,表单以 videoReferences / audioReferences 收、
 * 翻成 toolParams;只有音频没有图/视频端点会拒,在表单层先拦。
 */
describe('video / audio references (seedance-2.0 ref2v media)', () => {
  const mediaModel: VideoModel = {
    ...model,
    referenceVideo: {
      maxImages: 9,
      resolutions: ['480p', '720p', '1080p', '4k'],
      maxVideos: 3,
      maxAudios: 3,
      maxTotal: 12,
    },
  };
  const VIDEO = 'https://media.test/clip.mp4';
  const AUDIO = 'https://media.test/voice.mp3';

  it('videoReferences / audioReferences → toolParams.referenceVideoUrls / referenceAudioUrls,capability ref2v', () => {
    const route = formFor(mediaModel).resolve({
      tool: 'create-video',
      prompt: 'a dance cover of @video1 with @audio1',
      visualReferences: [images[0]],
      videoReferences: [VIDEO],
      audioReferences: [AUDIO],
      duration: 5,
      resolution: '720p',
    });
    expect(route.capability).toBe('video.ref2v');
    const toolParams = (route.input as { toolParams: Record<string, unknown> })
      .toolParams;
    expect(toolParams).toMatchObject({
      referenceImageUrls: [images[0]],
      referenceVideoUrls: [VIDEO],
      referenceAudioUrls: [AUDIO],
    });
    expect(route.input).not.toHaveProperty('videoReferences');
    expect(route.input).not.toHaveProperty('audioReferences');
  });

  it('只有视频参考也算 ref2v;只有音频(没图没视频)在表单层就拒', () => {
    expect(
      formFor(mediaModel).resolve({
        tool: 'create-video',
        prompt: 'x',
        videoReferences: [VIDEO],
      }).capability
    ).toBe('video.ref2v');
    expect(() =>
      formFor(mediaModel).resolve({
        tool: 'create-video',
        prompt: 'x',
        audioReferences: [AUDIO],
      })
    ).toThrow(/at least one reference image or video/);
  });

  it('没登记媒体上限的模型:schema 不收视频 / 音频参考', () => {
    const schema = formFor(model).inputSchema;
    expect(
      schema.safeParse({ tool: 'create-video', prompt: 'x', videoReferences: [VIDEO] }).success
    ).toBe(false);
    expect(
      formFor(mediaModel).inputSchema.safeParse({
        tool: 'create-video',
        prompt: 'x',
        videoReferences: [VIDEO, VIDEO, VIDEO, VIDEO],
      }).success
    ).toBe(false);
  });
});

describe('reference-guided video creation', () => {
  it('preserves both references from the form through executor parsing to the provider request', async () => {
    const form = formFor();
    const values = form.inputSchema.parse({
      tool: 'create-video',
      prompt: 'An elegant adult woman carries @Image1 along @Image2.',
      visualReferences: images,
      duration: 5,
      resolution: '720p',
      aspectRatio: '9:16',
      generateAudio: false,
    });
    const route = form.resolve(values as Record<string, unknown>);
    expect(route.capability).toBe('video.ref2v');
    const input = parseVideoInput(JSON.stringify(route.input));
    expect(parseInputRefs(JSON.stringify(route.input))).toEqual(images);
    expect(input.toolParams?.referenceImageUrls).toEqual(images);
    expect(input.imageUrl).toBeUndefined();
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            request_id: 'ref-1',
            response_url:
              'https://queue.fal.run/bytedance/seedance-2.0/requests/ref-1',
            status_url:
              'https://queue.fal.run/bytedance/seedance-2.0/requests/ref-1/status',
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetch);
    await falVideos.create(
      {
        mediaType: 'video',
        providerModelId: 'bytedance/seedance-2.0/reference-to-video',
        prompt: (values as { prompt: string }).prompt,
        ...input,
      },
      { apiKey: 'test-key' }
    );
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(
      'https://queue.fal.run/bytedance/seedance-2.0/reference-to-video'
    );
    expect(JSON.parse(init.body)).toEqual({
      prompt: (values as { prompt: string }).prompt,
      image_urls: images,
      duration: '5',
      resolution: '720p',
      aspect_ratio: '9:16',
      generate_audio: false,
    });
  });

  it('keeps unreferenced prompts on the text-to-video route', () => {
    expect(
      formFor().resolve({
        tool: 'create-video',
        prompt: 'A fashion portrait',
        visualReferences: [],
      }).capability
    ).toBe('video.t2v');
  });

  it('rejects unsupported references and excess images before charging', () => {
    const input = {
      tool: 'create-video',
      prompt: 'A fashion advert',
      visualReferences: images,
    };
    expect(
      formFor({ ...model, referenceVideo: undefined }).inputSchema.safeParse(
        input
      ).success
    ).toBe(false);
    expect(
      formFor().inputSchema.safeParse({
        ...input,
        visualReferences: Array(10).fill(images[0]),
      }).success
    ).toBe(false);
    expect(
      formFor().inputSchema.safeParse({
        ...input,
        visualReferences: [],
        imageUrls: Array(10).fill(images[0]),
      }).success
    ).toBe(false);
    expect(
      referenceImageSlotOf(
        formFor({ ...model, referenceVideo: undefined }).inputSchema
      )
    ).toBeNull();
    expect(referenceImageSlotOf(formFor().inputSchema)).toBe('imageUrls');
  });

  it('normalizes the creation-panel imageUrls alias and supported reference resolution', () => {
    const route = formFor().resolve({
      tool: 'create-video',
      prompt: 'A fashion advert',
      imageUrls: images,
      resolution: '1080p',
    });
    expect(route.capability).toBe('video.ref2v');
    expect(route.input).toMatchObject({
      resolution: '720p',
      toolParams: { referenceImageUrls: images },
    });
  });
});

/**
 * 品牌套件:提交体的 `brandKit` 只有
 * decor.brandKit 的模型收;色值 / 字体 / 规则折进提示词,整份落 toolParams.brandKit
 * 留档,图早已随 imageUrls 进了 referenceImageUrls。
 */
describe('brandKit(create-video 3-7)', () => {
  const brandModel: VideoModel = { ...model, brandKit: true };
  const submission = {
    kitId: 'kit3',
    name: 'Brand kit 3',
    resolved: {
      colors: ['#FF3BCD', '#4F46E5'],
      font: 'Anton',
      logoUrl: 'https://media.test/logo.png',
      logoPlacement: 'integrated',
      brandAssetUrls: ['https://media.test/asset-1.png'],
      styleRefUrls: [],
      rules: ['Tone words: premium, minimal, warm, cinematic'],
    },
    selection: {
      kitId: 'kit3',
      applyColors: true,
      applyRules: true,
      typographyId: 'f1',
      logoId: 'l1',
      logoPosition: 'auto',
      assetIds: ['i1'],
      styleRefIds: [],
    },
  };

  it('带 Brand Kit 的模型:提示词追加品牌附言,brandKit 落 toolParams,图照常进 referenceImageUrls', () => {
    const route = formFor(brandModel).resolve({
      tool: 'create-video',
      prompt: 'A short brand teaser.',
      visualReferences: [
        'https://media.test/logo.png',
        'https://media.test/asset-1.png',
      ],
      duration: 5,
      resolution: '720p',
      brandKit: submission,
    });
    expect(route.capability).toBe('video.ref2v');
    const input = route.input as {
      prompt: string;
      toolParams: Record<string, unknown>;
    };
    expect(input.prompt).toBe(
      'A short brand teaser.\n\nBrand kit: Brand color palette: #FF3BCD, #4F46E5. ' +
        'Brand typography: Anton. Integrate the brand logo (@logo) where it fits naturally. ' +
        'Tone words: premium, minimal, warm, cinematic.'
    );
    expect(input.toolParams.brandKit).toEqual(submission);
    expect(input.toolParams.referenceImageUrls).toEqual([
      'https://media.test/logo.png',
      'https://media.test/asset-1.png',
    ]);
    expect(route.input).not.toHaveProperty('brandKit');
  });

  it('不带 Brand Kit 的模型:schema 拒收 brandKit;形状不对也拒', () => {
    expect(
      formFor(model).inputSchema.safeParse({
        tool: 'create-video',
        prompt: 'x',
        brandKit: submission,
      }).success
    ).toBe(false);
    expect(
      formFor(brandModel).inputSchema.safeParse({
        tool: 'create-video',
        prompt: 'x',
        brandKit: {
          ...submission,
          resolved: { ...submission.resolved, colors: ['pink'] },
        },
      }).success
    ).toBe(false);
    expect(
      formFor(brandModel).inputSchema.safeParse({
        tool: 'create-video',
        prompt: 'x',
        brandKit: submission,
      }).success
    ).toBe(true);
  });
});
