/**
 * 逐模型字段表变形(model-fields.ts)的形态锁 —— 2026-08-31 Frame to Video /
 *
 * 只收起始帧的模型、没有音轨行的模型、wan 那三条的 Prompt expansion、
 * kling 的时长在前节序、t2v 一半模型没有参考图区。
 *
 * 这些形态此前全是**一份表铺全池**,所以这张测试同时是回归闸:任何人把
 * 变形改回「所有模型一个样」,这里立刻红。
 */
import { describe, expect, it } from 'vitest';

import {
  VIDEO_MODEL_DECOR,
  type VideoModelDecor,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoFields } from '@/shared/blocks/video-suite/model-fields';
import type { VideoField } from '@/shared/blocks/video-suite/types';

function fieldsFor(
  toolSlug: string,
  modelId: string,
  /** 模拟目录已下发参考图通道(LQW-67:t2v 面只在有通道时摆参考区)。 */
  withChannel = false
): VideoField[] {
  const tool = videoToolBySlug(toolSlug);
  if (!tool) throw new Error(`no tool ${toolSlug}`);
  const decor: VideoModelDecor | undefined = VIDEO_MODEL_DECOR[modelId];
  if (!decor) throw new Error(`no decor ${modelId}`);
  return resolveVideoFields(tool, '', {
    ...decor,
    slug: modelId,
    ...(withChannel
      ? { referenceVideo: { maxImages: 99, resolutions: ['720p'] } }
      : {}),
  });
}

const labelsOf = (fields: VideoField[]): string[] =>
  fields.map((field) =>
    field.kind === 'switchRow'
      ? `switch:${field.label}`
      : field.kind === 'selectCard'
        ? `card:${field.title}`
        : field.kind
  );

describe('Frame to Video 逐模型形态', () => {
  it('只收起始帧的模型不摆结束帧格,标题跟着变', () => {
    const single = fieldsFor('animate-video', 'grok-imagine-1.5').find(
      (field) => field.kind === 'frameSlots'
    );
    expect(single).toMatchObject({
      title: 'Set start frame',
      endLabel: null,
    });

    const both = fieldsFor('animate-video', 'kling-3-omni-video').find(
      (field) => field.kind === 'frameSlots'
    );
    expect(both).toMatchObject({
      title: 'Set start & end frame',
      endLabel: 'Add an end frame',
    });
  });

  it('端点没有音轨字段的模型整条不摆,剩下的 Output 撑回整行', () => {
    const fields = fieldsFor('animate-video', 'grok-imagine-1.5');
    expect(labelsOf(fields)).not.toContain('switch:Audio');
    const output = fields.find(
      (field) => field.kind === 'selectCard' && field.title === 'Output'
    );
    expect(output).toMatchObject({ half: false });
  });

  it('wan 2.5/2.7 那一格是 Prompt expansion 而不是 Audio', () => {
    for (const slug of ['wan-2.5', 'wan-2.7']) {
      const row = fieldsFor('animate-video', slug).find(
        (field) => field.kind === 'switchRow'
      );
      expect(row, slug).toMatchObject({
        label: 'Prompt expansion',
        value: true,
        param: 'promptExpansion',
      });
    }
  });

  it('音轨行的默认值随模型(Kling 2.6 / PixVerse V6 是 Off)', () => {
    const off = fieldsFor('animate-video', 'kling-2.6').find(
      (field) => field.kind === 'switchRow' && field.label === 'Audio'
    );
    expect(off).toMatchObject({ value: false });
    const on = fieldsFor('animate-video', 'seedance-2.5').find(
      (field) => field.kind === 'switchRow' && field.label === 'Audio'
    );
    expect(on).toMatchObject({ value: true });
  });

  it('kling 全系的 Output 节序是时长在前', () => {
    const output = fieldsFor('animate-video', 'kling-3-omni-video').find(
      (field) => field.kind === 'selectCard' && field.title === 'Output'
    );
    const kinds =
      output?.kind === 'selectCard'
        ? (output.panel?.sections.map((section) => section.kind) ?? [])
        : [];
    expect(kinds).toEqual(['modelAspect', 'modelDuration', 'modelResolution']);
  });

  it('Multi-shot 只挂在设计稿有它的两条 kling 上', () => {
    const withToggle = Object.keys(VIDEO_MODEL_DECOR).filter((slug) => {
      const prompt = fieldsFor('animate-video', slug).find(
        (field) => field.kind === 'prompt'
      );
      return prompt?.kind === 'prompt' && prompt.multiShot === true;
    });
    expect(withToggle.sort()).toEqual(['kling-3-omni-video', 'kling-3.0']);
  });

  it('prompt 可选的模型带 Optional 标 —— 但只在 i2v 面', () => {
    const i2v = fieldsFor('animate-video', 'kling-2.5').find(
      (field) => field.kind === 'prompt'
    );
    expect(i2v).toMatchObject({ optional: true });
    /*
     * 积分换一段噪声,服务端 CreateVideoInput 也把 prompt 标成 min(1)。
     */
    const t2v = fieldsFor('create-video', 'kling-2.5').find(
      (field) => field.kind === 'prompt'
    );
    expect(t2v).not.toMatchObject({ optional: true });
  });
});

describe('Text to Video 逐模型形态', () => {
  it('没有参考图区的模型把标题让给 prompt', () => {
    const fields = fieldsFor('create-video', 'kling-3.0');
    expect(fields.some((field) => field.kind === 'reference')).toBe(false);
    const prompt = fields.find((field) => field.kind === 'prompt');
    expect(prompt).toMatchObject({
      title: 'Describe your video',
      maximizable: true,
    });
  });

  it('参考图区的限制句/上限/来源钮文案随模型', () => {
    const veo = fieldsFor('create-video', 'veo-3.1', true).find(
      (field) => field.kind === 'reference'
    );
    expect(veo).toMatchObject({
      hint: 'JPEG/PNG/WEBP, 20 MB max',
      max: 3,
      sourceLabels: { media: 'Images', entity: 'Characters & Worlds' },
    });

    // LQW-300 round 1: H3 reference-to-video is provider-validated but not
    // advertised until trusted metadata and input-cost accounting are done.
    const h3 = fieldsFor('create-video', 'minimax-h3', true).find(
      (field) => field.kind === 'reference'
    );
    expect(h3).toBeUndefined();
  });

  it('同族两代的限制句不同(HappyHorse 10 MB vs 1.1 的 20 MB)', () => {
    const hints = ['happyhorse', 'happyhorse-1.1'].map((slug) => {
      const field = fieldsFor('create-video', slug, true).find(
        (item) => item.kind === 'reference'
      );
      return field?.kind === 'reference' ? field.hint : null;
    });
    expect(hints).toEqual([
      'JPEG/PNG/WEBP, 10 MB max, short side ≥ 400 px',
      'JPEG/PNG/WEBP, 20 MB max, short side ≥ 400 px',
    ]);
  });

  it('HappyHorse 的 Output 节序两面不同(t2v 时长在前、i2v 分辨率在前)', () => {
    const orderOf = (tool: string) => {
      const output = fieldsFor(tool, 'happyhorse').find(
        (field) => field.kind === 'selectCard' && field.title === 'Output'
      );
      return output?.kind === 'selectCard'
        ? (output.panel?.sections.map((section) => section.kind) ?? [])
        : [];
    };
    expect(orderOf('create-video')).toEqual([
      'modelAspect',
      'modelDuration',
      'modelResolution',
    ]);
    expect(orderOf('animate-video')).toEqual([
      'modelAspect',
      'modelResolution',
      'modelDuration',
    ]);
  });
});
