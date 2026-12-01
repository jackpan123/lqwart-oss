import { describe, expect, it } from 'vitest';

import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  VIDEO_TOOL_BY_TEMPLATE_TOOL,
  resolveVideoTemplateTarget,
  templateRouteSlug,
  videoHandoffFromPreset,
  videoTemplateChips,
} from '@/shared/blocks/video-suite/template-recreate';

const base = (over: Partial<TemplatePreset>): TemplatePreset => ({
  id: 't',
  name: 'T',
  poster: 'https://media.example.com/p.webp',
  posterWidth: 512,
  posterHeight: 288,
  prompt: 'a prompt',
  resourceType: 'video',
  tool: 'text-to-video',
  ...over,
});

/** 生产库里实际出现过的 formId 前缀(2026-08-21 抽样)。 */
const T2V_I2V_PREFIXES = [
  'byte-plus-seedance-2',
  'byte-plus-seedance-2-5',
  'kling-3-omni',
  'kling-v3',
  'kling2-6',
  'kling2-5',
  'grok-imagine',
  'veo3-1',
  'kling-O1',
];

describe('VIDEO_TOOL_BY_TEMPLATE_TOOL', () => {
  it('maps every reference tool key to a registered video tool slug', () => {
    expect(Object.keys(VIDEO_TOOL_BY_TEMPLATE_TOOL).sort()).toEqual([
      'image-to-video',
      'motion-sync',
      'relight-video',
      'replace-background',
      'text-to-video',
    ]);
    for (const slug of Object.values(VIDEO_TOOL_BY_TEMPLATE_TOOL)) {
      expect(videoToolBySlug(slug), slug).toBeTruthy();
    }
    expect(VIDEO_TOOL_BY_TEMPLATE_TOOL['text-to-video']).toBe('create-video');
    expect(VIDEO_TOOL_BY_TEMPLATE_TOOL['image-to-video']).toBe('animate-video');
    // VFX 关停(LQW-302):video-inpaint 模板不再映射,走未知工具的 create-video 兜底。
    expect(VIDEO_TOOL_BY_TEMPLATE_TOOL['video-inpaint']).toBeUndefined();
  });
});

describe('templateRouteSlug', () => {
  it('takes the segment before the colon', () => {
    expect(templateRouteSlug('byte-plus-seedance-2:text2video')).toBe('byte-plus-seedance-2');
    expect(templateRouteSlug('kling2-6:motion-sync')).toBe('kling2-6');
    expect(templateRouteSlug(undefined)).toBeNull();
    expect(templateRouteSlug('')).toBeNull();
  });
});

describe('resolveVideoTemplateTarget', () => {
  it.each(T2V_I2V_PREFIXES)('sends %s to the bare tool route and carries the model', (prefix) => {
    expect(
      resolveVideoTemplateTarget({ tool: 'text-to-video', formId: `${prefix}:text2video` })
    ).toEqual({ tool: 'create-video', href: '/suite/create-video', routeSlug: prefix });
    expect(
      resolveVideoTemplateTarget({ tool: 'image-to-video', formId: `${prefix}:image2video` })
    ).toEqual({ tool: 'animate-video', href: '/suite/animate-video', routeSlug: prefix });
  });

  it('carries the motion-sync model prefix on the bare motion-sync route', () => {
    expect(
      resolveVideoTemplateTarget({ tool: 'motion-sync', formId: 'kling2-6:motion-sync' })
    ).toEqual({ tool: 'motion-sync', href: '/suite/motion-sync', routeSlug: 'kling2-6' });
  });

  it('carries any prefix for model-routed tools and null for the rest', () => {
    // 前缀在不在池里由目标面自己判断 —— 客户端只负责把它带过去。
    expect(
      resolveVideoTemplateTarget({ tool: 'text-to-video', formId: 'no-such-model:text2video' })
    ).toEqual({ tool: 'create-video', href: '/suite/create-video', routeSlug: 'no-such-model' });
    expect(resolveVideoTemplateTarget({ tool: 'text-to-video' })).toEqual({
      tool: 'create-video',
      href: '/suite/create-video',
      routeSlug: null,
    });
    for (const [refTool, slug] of [
      ['relight-video', 'relight-video'],
      ['replace-background', 'replace-background'],
    ] as const) {
      expect(
        resolveVideoTemplateTarget({ tool: refTool, formId: 'switchx-v1:x' })
      ).toEqual({ tool: slug, href: `/suite/${slug}`, routeSlug: null });
    }
  });

  it('defaults an unknown reference tool to create-video', () => {
    expect(resolveVideoTemplateTarget({ tool: 'something-new' })).toEqual({
      tool: 'create-video',
      href: '/suite/create-video',
      routeSlug: null,
    });
  });
});

describe('videoHandoffFromPreset', () => {
  it('maps a text-to-video preset (refs + output params + audio + view)', () => {
    const preset = base({
      formId: 'byte-plus-seedance-2:text2video',
      originInput: {
        mode: 'normal',
        prompt: 'a prompt',
        duration: 15,
        resolution: '720p',
        aspectRatio: '16:9',
        generateAudio: true,
        visualReferences: [
          { id: 'a', url: 'https://media.example.com/v/a/input-0.jpg', type: 'image' },
          { id: 'b', url: 'https://media.example.com/v/a/input-1.jpg', type: 'image' },
        ],
      },
    });
    const handoff = videoHandoffFromPreset(preset, {
      tool: 'create-video',
      href: '/suite/create-video',
      routeSlug: 'byte-plus-seedance-2',
    });
    expect(handoff).toEqual({
      tool: 'create-video',
      modelRouteSlug: 'byte-plus-seedance-2',
      prompt: 'a prompt',
      refs: ['https://media.example.com/v/a/input-0.jpg', 'https://media.example.com/v/a/input-1.jpg'],
      video: { duration: 15, resolution: '720p', aspectRatio: '16:9', generateAudio: true },
      view: 'templates',
    });
    // 带过去的模型段就是 formId 前缀 —— 两处不许各算各的。
    expect(handoff.modelRouteSlug).toBe(templateRouteSlug(preset.formId));
  });

  it('maps an image-to-video preset with start/end frames and generateSound', () => {
    const preset = base({
      tool: 'image-to-video',
      formId: 'kling-v3:image2video',
      originInput: {
        prompt: 'a prompt',
        duration: 10,
        resolution: 'pro',
        generateSound: false,
        startFrame: { url: 'https://media.example.com/v/b/input-0.png', type: 'image' },
        endFrame: { url: 'https://media.example.com/v/b/input-1.png', type: 'image' },
        visualReferences: [],
      },
    });
    expect(
      videoHandoffFromPreset(preset, {
        tool: 'animate-video',
        href: '/suite/animate-video',
        routeSlug: 'kling-v3',
      })
    ).toEqual({
      tool: 'animate-video',
      modelRouteSlug: 'kling-v3',
      prompt: 'a prompt',
      frames: {
        start: 'https://media.example.com/v/b/input-0.png',
        end: 'https://media.example.com/v/b/input-1.png',
      },
      video: { duration: 10, resolution: 'pro', generateAudio: false },
      view: 'templates',
    });
  });

  it('maps a motion-sync preset: the motion reference video becomes the source', () => {
    const preset = base({
      tool: 'motion-sync',
      prompt: '',
      formId: 'kling2-6:motion-sync',
      originInput: {
        reference: { url: 'https://media.example.com/v/c/input-0.mp4', type: 'video' },
      },
    });
    expect(
      videoHandoffFromPreset(preset, {
        tool: 'motion-sync',
        href: '/suite/motion-sync',
        routeSlug: 'kling2-6',
      })
    ).toEqual({
      tool: 'motion-sync',
      modelRouteSlug: 'kling2-6',
      prompt: '',
      source: 'https://media.example.com/v/c/input-0.mp4',
      view: 'templates',
    });
  });

  it('maps a vfx preset: video source + mask + scene reference as target look', () => {
    const preset = base({
      tool: 'video-inpaint',
      prompt: 'medieval knight DJ',
      formId: 'switchx-v1:video-inpaint',
      originInput: {
        prompt: 'medieval knight DJ',
        maskUrl: 'https://media.example.com/v/d/input-0.png',
        videoReference: { url: 'https://media.example.com/v/d/input-1.mp4', type: 'video' },
        referenceImage: { url: 'https://media.example.com/v/d/input-2.png', type: 'image' },
        maxResolution: '1080',
      },
    });
    expect(
      videoHandoffFromPreset(preset, {
        tool: 'vfx',
        href: '/suite/vfx',
        routeSlug: null,
      })
    ).toEqual({
      tool: 'vfx',
      prompt: 'medieval knight DJ',
      source: 'https://media.example.com/v/d/input-1.mp4',
      video: {
        maskUrl: 'https://media.example.com/v/d/input-0.png',
        targetLook: 'https://media.example.com/v/d/input-2.png',
      },
      view: 'templates',
    });
  });

  it('maps a relight preset: video source + gallery preset id, preset image ignored', () => {
    const preset = base({
      tool: 'relight-video',
      prompt: 'golden hour',
      formId: 'switchx-v1:relight-video',
      originInput: {
        prompt: 'golden hour',
        selectedPresetId: 'li-golden-hour-glow',
        videoReference: { url: 'https://media.example.com/v/e/input-1.mp4', type: 'video' },
        referenceImage: { url: 'https://media.example.com/v/e/input-0.webp', type: 'image' },
      },
    });
    expect(
      videoHandoffFromPreset(preset, {
        tool: 'relight-video',
        href: '/suite/relight-video',
        routeSlug: null,
      })
    ).toEqual({
      tool: 'relight-video',
      prompt: 'golden hour',
      source: 'https://media.example.com/v/e/input-1.mp4',
      video: { presetId: 'li-golden-hour-glow' },
      view: 'templates',
    });
  });

  it('keeps prompt and view even when originInput is missing', () => {
    expect(
      videoHandoffFromPreset(base({}), {
        tool: 'create-video',
        href: '/suite/create-video',
        routeSlug: null,
      })
    ).toEqual({
      tool: 'create-video',
      prompt: 'a prompt',
      view: 'templates',
    });
  });
});

describe('videoTemplateChips', () => {
  it('derives model / duration / aspect / resolution / audio chips', () => {
    const preset = base({
      formId: 'byte-plus-seedance-2:text2video',
      originInput: {
        duration: 15,
        aspectRatio: '16:9',
        resolution: '720p',
        generateAudio: true,
      },
    });
    expect(videoTemplateChips(preset)).toEqual(['Seedance 2.0', '15s', '16:9', '720p', 'Audio On']);
  });

  it('omits chips whose field is missing and skips the model chip for unknown prefixes', () => {
    expect(
      videoTemplateChips(
        base({ formId: 'switchx-v1:video-inpaint', originInput: { generateSound: false } })
      )
    ).toEqual(['Audio Off']);
    expect(videoTemplateChips(base({}))).toEqual([]);
  });
});
