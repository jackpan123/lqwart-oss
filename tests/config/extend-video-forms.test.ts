/**
 * Extend Video 池表单(0102,LQW-61)的不变量:
 *   - 逐模型一张表,formId `extend-video:{canonical}`;extend-video 不再走单模型
 *     VIDEO_TOOL_SPECS(否则单模型投影在三条同能力模型里按行序取一条);
 *   - 估价 = 每秒价(按提交体 resolution 取档)× duration:FLUX 720p·5s = 3095、
 *     1080p·5s = 3980,LTX 4s = 640,Grok 一口价 708;
 *   - 服务端闸:FLUX 提示词必填、duration ∈ 5..20(不收 auto / 缺省)、resolution
 *     ∈ 720p|1080p、aspectRatio 在端点枚举内;LTX duration ∈ 2/4/6/8/10、提示词可空、
 *     extendMode ∈ end|start;Grok 与池化前同(提示词可空、duration 可缺)。
 */
import { describe, expect, it } from 'vitest';

import {
  buildExtendVideoForms,
  VIDEO_TOOL_CAPABILITIES,
  VIDEO_TOOL_SPECS,
} from '@/config/tools/video-forms';
import { EXTEND_VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';

const poolEntry = (
  slug: string,
  credits: number,
  unit: string,
  creditsByVariant?: Record<string, number>
) => ({
  ...EXTEND_VIDEO_MODEL_DECOR[slug],
  slug,
  credits,
  unit,
  ...(creditsByVariant ? { creditsByVariant } : {}),
});

const POOL = [
  poolEntry('flux-3-video-extend', 796, 'second', {
    '720p': 619,
    '1080p': 796,
  }),
  poolEntry('ltx-2.3-extend', 160, 'second'),
  poolEntry('grok-extend-video', 708, 'job'),
];

const VIDEO = 'https://media.example.com/uploads/media/sea-monster.mp4';

const formOf = (slug: string) =>
  buildExtendVideoForms(POOL).find(
    (form) => form.formId === `extend-video:${slug}`
  )!;

const FLUX_OK = {
  tool: 'extend-video',
  prompt: 'The sea monster dives back under the waves.',
  videoUrl: VIDEO,
  duration: 5,
  resolution: '720p',
  aspectRatio: '16:9',
  generateAudio: true,
};

const LTX_OK = {
  tool: 'extend-video',
  prompt: '',
  videoUrl: VIDEO,
  duration: 4,
  toolParams: { extendMode: 'end' },
};

describe('buildExtendVideoForms', () => {
  it('逐模型一张表,formId 带 canonical 段;extend-video 已不在单模型 specs', () => {
    expect(buildExtendVideoForms(POOL).map((f) => f.formId)).toEqual([
      'extend-video:flux-3-video-extend',
      'extend-video:ltx-2.3-extend',
      'extend-video:grok-extend-video',
    ]);
    expect(
      buildExtendVideoForms(POOL).every((f) => f.tool === 'extend-video')
    ).toBe(true);
    expect(VIDEO_TOOL_SPECS.some((spec) => spec.tool === 'extend-video')).toBe(
      false
    );
    expect(VIDEO_TOOL_CAPABILITIES).not.toContain('video.extend');
  });

  it('估价:FLUX 720p·5s = 3095、1080p·5s = 3980;LTX 4s = 640;Grok 708 / 次', () => {
    const flux = formOf('flux-3-video-extend');
    expect(flux.estimateCredits(FLUX_OK)).toBe(3095);
    expect(flux.estimateCredits({ ...FLUX_OK, resolution: '1080p' })).toBe(
      3980
    );
    // 音轨不分价(generateAudio 不进估价档键,内核 '720p+audio' 也退到 '720p')。
    expect(flux.estimateCredits({ ...FLUX_OK, generateAudio: false })).toBe(
      3095
    );
    expect(formOf('ltx-2.3-extend').estimateCredits(LTX_OK)).toBe(640);
    expect(
      formOf('grok-extend-video').estimateCredits({
        tool: 'extend-video',
        prompt: '',
        videoUrl: VIDEO,
        duration: 6,
      })
    ).toBe(708);
  });

  it('resolve 原样透传(方言在适配器)', () => {
    expect(formOf('ltx-2.3-extend').resolve(LTX_OK)).toEqual({
      capability: 'video.extend',
      canonicalModelId: 'ltx-2.3-extend',
      input: LTX_OK,
    });
    expect(formOf('flux-3-video-extend').resolve(FLUX_OK)).toEqual({
      capability: 'video.extend',
      canonicalModelId: 'flux-3-video-extend',
      input: FLUX_OK,
    });
  });

  it('FLUX 服务端闸:提示词必填、duration 5..20 必给(不收 auto)、resolution 必在档内、画幅在枚举内', () => {
    const schema = formOf('flux-3-video-extend').inputSchema;
    expect(schema.safeParse(FLUX_OK).success).toBe(true);
    expect(schema.safeParse({ ...FLUX_OK, duration: 20 }).success).toBe(true);
    expect(schema.safeParse({ ...FLUX_OK, prompt: '' }).success).toBe(false);
    expect(schema.safeParse({ ...FLUX_OK, duration: 4 }).success).toBe(false);
    expect(schema.safeParse({ ...FLUX_OK, duration: 21 }).success).toBe(false);
    expect(schema.safeParse({ ...FLUX_OK, duration: 'auto' }).success).toBe(
      false
    );
    const { duration: _duration, ...noDuration } = FLUX_OK;
    expect(schema.safeParse(noDuration).success).toBe(false);
    const { resolution: _resolution, ...noResolution } = FLUX_OK;
    expect(schema.safeParse(noResolution).success).toBe(false);
    expect(schema.safeParse({ ...FLUX_OK, resolution: '4k' }).success).toBe(
      false
    );
    expect(schema.safeParse({ ...FLUX_OK, aspectRatio: 'auto' }).success).toBe(
      true
    );
    expect(schema.safeParse({ ...FLUX_OK, aspectRatio: '5:4' }).success).toBe(
      false
    );
    const { videoUrl: _videoUrl, ...noVideo } = FLUX_OK;
    expect(schema.safeParse(noVideo).success).toBe(false);
  });

  it('LTX 服务端闸:提示词可空、duration ∈ 2/4/6/8/10、extendMode ∈ end|start', () => {
    const schema = formOf('ltx-2.3-extend').inputSchema;
    expect(schema.safeParse(LTX_OK).success).toBe(true);
    expect(
      schema.safeParse({ ...LTX_OK, toolParams: { extendMode: 'start' } })
        .success
    ).toBe(true);
    expect(
      schema.safeParse({ ...LTX_OK, toolParams: { extendMode: 'middle' } })
        .success
    ).toBe(false);
    expect(schema.safeParse({ ...LTX_OK, duration: 3 }).success).toBe(false);
    expect(schema.safeParse({ ...LTX_OK, duration: 10 }).success).toBe(true);
    const { duration: _duration, ...noDuration } = LTX_OK;
    expect(schema.safeParse(noDuration).success).toBe(false);
  });

  it('Grok 与池化前同:提示词可空、duration 可缺(Director 送 2–10)', () => {
    const schema = formOf('grok-extend-video').inputSchema;
    expect(
      schema.safeParse({ tool: 'extend-video', prompt: '', videoUrl: VIDEO })
        .success
    ).toBe(true);
    expect(
      schema.safeParse({
        tool: 'extend-video',
        prompt: '',
        videoUrl: VIDEO,
        duration: 6,
      }).success
    ).toBe(true);
  });
});
