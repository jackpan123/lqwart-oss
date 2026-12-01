/**
 * Edit Video 池表单的不变量:
 *   - 逐模型一张表,formId `modify-video:{canonical}`,prompt + video 必填;
 *   - 按秒 + 按档估价:每秒积分按提交体一等字段 resolution 取(720p 195 / 1080p 248),
 *     没给档落最贵那档、缺 duration 按 30 s 上限(镜像内核 fail-closed);
 *   - deadline 30 分钟(Kling O1 v2v edit 分钟级出片,2026-09-10 生产实跑 325 s)。
 */
import { describe, expect, it } from 'vitest';

import { buildEditVideoForms } from '@/config/tools/video-forms';

const POOL = [
  {
    slug: 'kling-o1-edit',
    credits: 248,
    unit: 'second',
    creditsByVariant: { '720p': 195, '1080p': 248 },
  },
];

const BASE = {
  tool: 'modify-video',
  prompt: 'Change the coat to red',
  videoUrl: 'https://media.example.com/uploads/media/a.mp4',
};

describe('buildEditVideoForms', () => {
  it('逐模型一张表,formId 带 canonical 段,deadline 30 分钟', () => {
    const forms = buildEditVideoForms(POOL);
    expect(forms.map((f) => f.formId)).toEqual(['modify-video:kling-o1-edit']);
    expect(forms[0].tool).toBe('modify-video');
    expect(forms[0].deadlineMs).toBe(30 * 60_000);
  });

  it('按秒 × 按档估价:6 s 1080p = 1488、6 s 720p = 1170;没给档按最贵;缺秒按 30 s', () => {
    const [form] = buildEditVideoForms(POOL);
    expect(
      form.estimateCredits({ ...BASE, duration: 6, resolution: '1080p' })
    ).toBe(248 * 6);
    expect(
      form.estimateCredits({ ...BASE, duration: 6, resolution: '720p' })
    ).toBe(195 * 6);
    expect(form.estimateCredits({ ...BASE, duration: 6 })).toBe(248 * 6);
    expect(form.estimateCredits({ ...BASE, resolution: '720p' })).toBe(
      195 * 30
    );
  });

  it('resolve 原样透传 resolution / duration / toolParams(方言与档 → 端点在适配器)', () => {
    const [form] = buildEditVideoForms(POOL);
    const input = {
      ...BASE,
      duration: 6,
      resolution: '720p',
      toolParams: { keepAudio: true },
    };
    expect(form.resolve(input)).toEqual({
      capability: 'video.edit',
      canonicalModelId: 'kling-o1-edit',
      input,
    });
  });

  it('缺 prompt / video 服务端闸拦下', () => {
    const [form] = buildEditVideoForms(POOL);
    expect(
      form.inputSchema.safeParse({
        tool: 'modify-video',
        prompt: '',
        videoUrl: BASE.videoUrl,
      }).success
    ).toBe(false);
    expect(
      form.inputSchema.safeParse({ tool: 'modify-video', prompt: 'x' }).success
    ).toBe(false);
    expect(
      form.inputSchema.safeParse({ ...BASE, resolution: '720p', duration: 6 })
        .success
    ).toBe(true);
  });
});

describe('LTX 2.3 Retake 秒数规范化(LQW-145)', () => {
  const RETAKE_POOL = [
    { slug: 'ltx-2.3-retake', credits: 160, unit: 'second' },
    ...POOL,
  ];
  const RETAKE_BASE = {
    tool: 'modify-video',
    prompt: '',
    videoUrl: 'https://media.example.com/uploads/media/a.mp4',
  };
  const retakeForm = () =>
    buildEditVideoForms(RETAKE_POOL).find(
      (f) => f.formId === 'modify-video:ltx-2.3-retake'
    )!;

  it('duration 1 + retakeSeconds 12 → duration 12,估价 160×12', () => {
    const form = retakeForm();
    const input = {
      ...RETAKE_BASE,
      duration: 1,
      toolParams: {
        retakeMode: 'replace_audio',
        startTime: 0,
        retakeSeconds: 12,
      },
    };
    const route = form.resolve(input);
    expect(route.input).toMatchObject({
      duration: 12,
      toolParams: {
        retakeMode: 'replace_audio',
        startTime: 0,
        retakeSeconds: 12,
      },
    });
    expect(form.estimateCredits(input)).toBe(160 * 12);
  });

  it('无 retakeSeconds、duration 1 → 夹到 2,估价 160×2', () => {
    const form = retakeForm();
    const input = {
      ...RETAKE_BASE,
      duration: 1,
      toolParams: { retakeMode: 'replace_audio', startTime: 0 },
    };
    expect(form.resolve(input).input).toMatchObject({
      duration: 2,
      toolParams: { retakeSeconds: 2 },
    });
    expect(form.estimateCredits(input)).toBe(160 * 2);
  });

  it('retakeSeconds 25 → 夹到 20', () => {
    const form = retakeForm();
    const input = { ...RETAKE_BASE, toolParams: { retakeSeconds: 25 } };
    expect(form.resolve(input).input).toMatchObject({
      duration: 20,
      toolParams: { retakeSeconds: 20 },
    });
    expect(form.estimateCredits(input)).toBe(160 * 20);
  });

  it('retakeSeconds 2.4 / 2.6 → 一位小数保留,duration 向上取整为 3', () => {
    const form = retakeForm();
    for (const secs of [2.4, 2.6]) {
      const input = {
        ...RETAKE_BASE,
        duration: 1,
        toolParams: {
          retakeMode: 'replace_audio',
          startTime: 0,
          retakeSeconds: secs,
        },
      };
      expect(form.resolve(input).input).toMatchObject({
        duration: 3,
        toolParams: { retakeSeconds: secs },
      });
      expect(form.estimateCredits(input)).toBe(160 * 3);
    }
  });

  it('都没给 → 缺省 5 秒;前台形状(duration = ceil(选段))幂等', () => {
    const form = retakeForm();
    expect(form.resolve({ ...RETAKE_BASE }).input).toMatchObject({
      duration: 5,
      toolParams: { retakeSeconds: 5 },
    });
    const front = {
      ...RETAKE_BASE,
      duration: 3,
      toolParams: {
        retakeMode: 'replace_audio',
        startTime: 0.5,
        retakeSeconds: 2.6,
      },
    };
    expect(form.resolve(front).input).toEqual(front);
  });

  it('其它模型不受规范化影响', () => {
    const form = buildEditVideoForms(RETAKE_POOL).find(
      (f) => f.formId === 'modify-video:kling-o1-edit'
    )!;
    const input = { ...BASE, duration: 1, toolParams: { retakeSeconds: 12 } };
    expect(form.resolve(input).input).toEqual(input);
    expect(form.estimateCredits(input)).toBe(248);
  });
});
