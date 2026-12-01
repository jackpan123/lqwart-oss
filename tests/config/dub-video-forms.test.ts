/**
 * Dub Video 表单(0099,LQW-110)的服务端不变量:
 *   - 单模型面走 VIDEO_TOOL_SPECS,formId `dub-video:heygen-translate`,deadline 30 分钟;
 *   - toolParams.targetLanguage 必须是共享语言表的 22 个码之一,lipSync 可选布尔 ——
 *     未知码 / 缺码校验失败,不受理不扣费;
 *   - 计费秒数 = max(duration, 10),上限 180;缺 duration 按 180 估(镜像内核 fail-closed);
 *     resolve 把 duration 抬到下限,估价与实扣同一个数。
 */
import { describe, expect, it } from 'vitest';

import {
  buildVideoToolForms,
  VIDEO_TOOL_CAPABILITIES,
} from '@/config/tools/video-forms';
import { DUB_LANGUAGE_CODES } from '@/shared/contracts/dub-languages';

const MODEL = {
  slug: 'heygen-translate',
  name: 'HeyGen Translate',
  credits: 89,
  unit: 'second',
};

const dubForm = () => {
  const form = buildVideoToolForms(new Map([['video.dub', MODEL]])).find(
    (entry) => entry.tool === 'dub-video'
  );
  if (!form) throw new Error('dub-video form missing');
  return form;
};

const base = {
  tool: 'dub-video',
  prompt: '',
  videoUrl: 'https://media.example.com/uploads/media/talk.mp4',
};

describe('Dub Video 表单', () => {
  it('能力登记 + formId + 30 分钟 deadline', () => {
    expect(VIDEO_TOOL_CAPABILITIES).toContain('video.dub');
    const form = dubForm();
    expect(form.formId).toBe('dub-video:heygen-translate');
    expect(form.deadlineMs).toBe(30 * 60_000);
  });

  it('22 个语言码都受理;lipSync 可选布尔', () => {
    const form = dubForm();
    expect(DUB_LANGUAGE_CODES).toHaveLength(22);
    for (const code of DUB_LANGUAGE_CODES) {
      const parsed = form.inputSchema.safeParse({
        ...base,
        duration: 10,
        toolParams: { targetLanguage: code, lipSync: true },
      });
      expect(parsed.success).toBe(true);
    }
    expect(
      form.inputSchema.safeParse({
        ...base,
        toolParams: { targetLanguage: 'ja' },
      }).success
    ).toBe(true);
  });

  it('拒收:未知码(Punjabi)/ 缺码 / 数组 / lipSync 非布尔 / 缺源片 / 超 180s', () => {
    const form = dubForm();
    const bad = [
      { ...base, toolParams: { targetLanguage: 'pa' } },
      { ...base, toolParams: {} },
      { ...base },
      { ...base, toolParams: { targetLanguage: ['ja', 'es'] } },
      { ...base, toolParams: { targetLanguage: 'ja', lipSync: 'yes' } },
      { tool: 'dub-video', prompt: '', toolParams: { targetLanguage: 'ja' } },
      { ...base, duration: 181, toolParams: { targetLanguage: 'ja' } },
    ];
    for (const input of bad) {
      expect(form.inputSchema.safeParse(input).success).toBe(false);
    }
  });

  it('估价 = 89 × max(duration, 10);缺 duration 按 180 上限', () => {
    const form = dubForm();
    const tp = { toolParams: { targetLanguage: 'ja', lipSync: true } };
    expect(form.estimateCredits({ ...base, ...tp, duration: 8 })).toBe(890);
    expect(form.estimateCredits({ ...base, ...tp, duration: 10 })).toBe(890);
    expect(form.estimateCredits({ ...base, ...tp, duration: 42 })).toBe(
      89 * 42
    );
    expect(form.estimateCredits({ ...base, ...tp, duration: 180 })).toBe(
      16020
    );
    expect(form.estimateCredits({ ...base, ...tp })).toBe(16020);
  });

  it('resolve:capability video.dub,duration 抬到 10,其余原样', () => {
    const form = dubForm();
    const input = {
      ...base,
      duration: 8,
      toolParams: { targetLanguage: 'es', lipSync: false },
    };
    const route = form.resolve(input);
    expect(route.capability).toBe('video.dub');
    expect(route.canonicalModelId).toBe('heygen-translate');
    expect(route.input).toMatchObject({
      duration: 10,
      toolParams: { targetLanguage: 'es', lipSync: false },
    });
    expect(
      (form.resolve({ ...input, duration: 42 }).input as { duration: number })
        .duration
    ).toBe(42);
  });

  it('其余单模型面不受影响:无下限、无 toolParams 闸', () => {
    // video-upscale 自 0104(LQW-45)起是池面,不在单模型 specs 里;换 add-sound-effect 作对照。
    const forms = buildVideoToolForms(
      new Map([
        ['video.sfx', { slug: 'mmaudio-v2', name: 'x', credits: 195, unit: 'job' }],
      ])
    );
    const sfx = forms.find((form) => form.tool === 'add-sound-effect')!;
    expect(sfx.deadlineMs).toBeUndefined();
    expect(
      sfx.inputSchema.safeParse({
        tool: 'add-sound-effect',
        prompt: '',
        videoUrl: base.videoUrl,
        toolParams: { anything: 1 },
      }).success
    ).toBe(true);
  });
});
