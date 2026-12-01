/**
 * Upscale Video 池表单(0104,LQW-45)的不变量:
 *   - 主条与 Pro 影子条各一张表,formId `video-upscale:{canonical}`;video-upscale 不再走
 *     单模型 VIDEO_TOOL_SPECS(否则单模型投影在两条同能力模型里按行序取一条);
 *   - toolParams.videoMode 按 canonical 钉死(主条 standard / 影子条 pro),不信客户端;
 *   - 服务端闸:resolution ∈ 1080p|2k|4k、toolParams.frameRate ∈ 30|60(120 未批)、
 *     不收 FlashVSR 的 upscaleFactor / outputQuality、duration ≤ 60;
 *   - 估价 = 内核:每一档(分辨率 × 帧率 × Mode)× 秒数,与 pickVariantPrice 同答;
 *     缺帧率按最贵档估(fail-closed),秒数缺失按 60 估。
 */
import { describe, expect, it } from 'vitest';

import {
  buildUpscaleForms,
  VIDEO_TOOL_CAPABILITIES,
  VIDEO_TOOL_SPECS,
} from '@/config/tools/video-forms';
import {
  UPSCALE_MODEL_DECOR,
  VCUBE_UPSCALE_FRAME_RATES,
  VCUBE_UPSCALE_RESOLUTIONS,
} from '@/shared/blocks/image-suite/video-decor';
import {
  composeVariant,
  pickVariantPrice,
} from '@/shared/models/price-variant';

const MAIN: Record<string, number> = {
  '1080p@30fps': 18,
  '1080p@60fps': 36,
  '2k@30fps': 36,
  '2k@60fps': 54,
  '4k@30fps': 54,
  '4k@60fps': 89,
};
const PRO: Record<string, number> = {
  '1080p@30fps': 107,
  '1080p@60fps': 213,
  '2k@30fps': 213,
  '2k@60fps': 425,
  '4k@30fps': 425,
  '4k@60fps': 849,
};

const POOL = [
  {
    ...UPSCALE_MODEL_DECOR['byteplus-vcube'],
    slug: 'byteplus-vcube',
    credits: 89,
    unit: 'second',
    creditsByVariant: MAIN,
    pro: {
      slug: 'byteplus-vcube-pro',
      credits: 849,
      unit: 'second',
      creditsByVariant: PRO,
    },
  },
];

const VIDEO = 'https://media.example.com/uploads/media/paper-crane.mp4';
const OK = {
  tool: 'video-upscale',
  prompt: '',
  videoUrl: VIDEO,
  duration: 5,
  resolution: '2k',
  toolParams: { frameRate: 30, videoMode: 'standard' },
};

const forms = buildUpscaleForms(POOL);
const formOf = (slug: string) =>
  forms.find((form) => form.formId === `video-upscale:${slug}`)!;

describe('Upscale 池表单:注册', () => {
  it('主条与 Pro 影子条各一张;单模型 specs 里不再有 video-upscale', () => {
    expect(forms.map((f) => f.formId)).toEqual([
      'video-upscale:byteplus-vcube',
      'video-upscale:byteplus-vcube-pro',
    ]);
    expect(VIDEO_TOOL_SPECS.some((s) => s.tool === 'video-upscale')).toBe(
      false
    );
    expect(VIDEO_TOOL_CAPABILITIES).not.toContain('video.upscale');
    for (const form of forms) {
      expect(form.tool).toBe('video-upscale');
      expect(form.deadlineMs).toBe(30 * 60_000);
    }
  });
});

describe('Upscale 池表单:videoMode 按 canonical 钉死', () => {
  it('主条收到 pro 也钉回 standard;影子条收到 standard 也钉成 pro;其余键保留', () => {
    const main = formOf('byteplus-vcube').resolve(
      {
        ...OK,
        toolParams: { frameRate: 60, videoMode: 'pro', directorShotId: 's1' },
      },
      {} as never
    );
    expect(main.capability).toBe('video.upscale');
    expect(main.canonicalModelId).toBe('byteplus-vcube');
    expect((main.input as Record<string, unknown>).toolParams).toEqual({
      frameRate: 60,
      videoMode: 'standard',
      directorShotId: 's1',
    });
    const pro = formOf('byteplus-vcube-pro').resolve(
      { ...OK, toolParams: { frameRate: 30, videoMode: 'standard' } },
      {} as never
    );
    expect(pro.canonicalModelId).toBe('byteplus-vcube-pro');
    expect((pro.input as Record<string, unknown>).toolParams).toEqual({
      frameRate: 30,
      videoMode: 'pro',
    });
    // 缺 videoMode 同样钉上。
    const bare = formOf('byteplus-vcube').resolve(
      { ...OK, toolParams: { frameRate: 30 } },
      {} as never
    );
    expect(
      (
        (bare.input as Record<string, unknown>).toolParams as Record<
          string,
          unknown
        >
      ).videoMode
    ).toBe('standard');
  });
});

describe('Upscale 池表单:服务端闸', () => {
  const schema = formOf('byteplus-vcube').inputSchema;
  it('合法提交通过(三档分辨率 × 两档帧率)', () => {
    for (const { value } of VCUBE_UPSCALE_RESOLUTIONS) {
      for (const fps of VCUBE_UPSCALE_FRAME_RATES) {
        expect(
          schema.safeParse({
            ...OK,
            resolution: value,
            toolParams: { frameRate: fps },
          }).success,
          `${value}@${fps}`
        ).toBe(true);
      }
    }
    expect(schema.safeParse({ ...OK, duration: 60 }).success).toBe(true);
  });

  it('面上不露的档一律拒:720p / 6k / 8k、120fps、缺分辨率、缺帧率', () => {
    for (const resolution of ['720p', '6k', '8k', '2K', undefined]) {
      expect(
        schema.safeParse({ ...OK, resolution }).success,
        String(resolution)
      ).toBe(false);
    }
    for (const toolParams of [
      { frameRate: 120 },
      { frameRate: 24 },
      { frameRate: '30' },
      {},
      undefined,
    ]) {
      expect(
        schema.safeParse({ ...OK, toolParams }).success,
        JSON.stringify(toolParams)
      ).toBe(false);
    }
  });

  it('不收 FlashVSR 的键;视频必填;秒数上限 60', () => {
    expect(
      schema.safeParse({
        ...OK,
        toolParams: { frameRate: 30, upscaleFactor: 2 },
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        ...OK,
        toolParams: { frameRate: 30, outputQuality: 'high' },
      }).success
    ).toBe(false);
    expect(schema.safeParse({ ...OK, videoUrl: undefined }).success).toBe(
      false
    );
    expect(schema.safeParse({ ...OK, duration: 61 }).success).toBe(false);
    expect(
      schema.safeParse({
        ...OK,
        toolParams: { frameRate: 30, videoMode: 'max' },
      }).success
    ).toBe(false);
  });
});

describe('Upscale 池表单:估价 = 内核取价 × 秒数', () => {
  const rows = (table: Record<string, number>) =>
    Object.entries(table).map(([variant, credits]) => ({
      credits,
      variant,
      effectiveAt: new Date('2026-09-23T00:00:00Z'),
    }));

  it('每一档(分辨率 × 帧率 × Mode)都与 pickVariantPrice 同答', () => {
    for (const [slug, table] of [
      ['byteplus-vcube', MAIN],
      ['byteplus-vcube-pro', PRO],
    ] as const) {
      for (const { value } of VCUBE_UPSCALE_RESOLUTIONS) {
        for (const fps of VCUBE_UPSCALE_FRAME_RATES) {
          const kernel = pickVariantPrice(
            rows(table),
            composeVariant(value, undefined, fps)
          )!.credits;
          expect(kernel).toBe(table[`${value}@${fps}fps`]);
          expect(
            formOf(slug).estimateCredits(
              {
                ...OK,
                resolution: value,
                duration: 7,
                toolParams: { frameRate: fps },
              },
              {} as never
            ),
            `${slug} ${value}@${fps}`
          ).toBe(kernel * 7);
        }
      }
    }
  });

  it('验收四组:2K+30+Std 36/s、1080p+60+Std 36/s、4K+30+Std 54/s、1080p+30+Pro 107/s', () => {
    const est = (slug: string, resolution: string, frameRate: number) =>
      formOf(slug).estimateCredits(
        { ...OK, resolution, duration: 5, toolParams: { frameRate } },
        {} as never
      );
    expect(est('byteplus-vcube', '2k', 30)).toBe(36 * 5);
    expect(est('byteplus-vcube', '1080p', 60)).toBe(36 * 5);
    expect(est('byteplus-vcube', '4k', 30)).toBe(54 * 5);
    expect(est('byteplus-vcube-pro', '1080p', 30)).toBe(107 * 5);
  });

  it('缺帧率按最贵档估、缺秒数按 60 估(与内核 fail-closed 同向)', () => {
    expect(
      formOf('byteplus-vcube').estimateCredits(
        { ...OK, toolParams: {} },
        {} as never
      )
    ).toBe(89 * 5);
    expect(
      formOf('byteplus-vcube').estimateCredits(
        { ...OK, duration: undefined },
        {} as never
      )
    ).toBe(36 * 60);
  });
});
