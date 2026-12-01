/**
 * Edit Video 池面逐模型变形后的字段表:
 * 池化(#537)后 Kling O1 / Kling 3.0 Omni 面的 `Audio | Off` 开关消失 —— 逐模型变形把
 * 标题带 Audio 的开关按 `decor.audio` 摘,而装饰表沿用了 MOTION_DECOR_BASE 的 false。
 * 这里按真装饰表逐模型断言:该有开关的面有、默认 Off;Gemini / Grok / LTX 面没有
 * 音轨开关。Wan 2.7 / HappyHorse 两面随阿里系下架移除(LQW-302)。
 */
import { describe, expect, it } from 'vitest';

import { EDIT_VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoFields } from '@/shared/blocks/video-suite/model-fields';

const TOOL = videoToolBySlug('modify-video')!;

/** 阿里系下架(LQW-302):装饰条留着给旧深链跳转,表单已摘。 */
const DELISTED = new Set(['wan-2.7-edit', 'happyhorse-edit']);

const fieldsOf = (slug: string) =>
  resolveVideoFields(TOOL, '', { ...EDIT_VIDEO_MODEL_DECOR[slug], slug });

const switchLabels = (slug: string) =>
  fieldsOf(slug)
    .filter((f) => f.kind === 'switchRow')
    .map((f) => (f.kind === 'switchRow' ? [f.label, f.value] : null));

describe('Edit Video 池面的音轨开关', () => {
  it('Kling O1:`Audio` 开关在、默认 Off、与 Output 同行各半', () => {
    for (const slug of ['kling-o1-edit']) {
      expect(switchLabels(slug)).toEqual([['Audio', false]]);
      const fields = fieldsOf(slug);
      const audio = fields.find((f) => f.kind === 'switchRow');
      const output = fields.find(
        (f) => f.kind === 'selectCard' && f.title === 'Output'
      );
      expect(audio && audio.kind === 'switchRow' && audio.half).toBe(true);
      expect(output && output.kind === 'selectCard' && output.half).toBe(true);
    }
  });

  it('Kling 3.0 Omni:没有音轨开关(设计稿 Audio 开 = AI 音效,摘掉;默认保留原声,LQW-37),Output 720p ‖ 1080p 默认 720p', () => {
    expect(switchLabels('kling-3-omni-edit')).toEqual([]);
    const output = fieldsOf('kling-3-omni-edit').find(
      (f) => f.kind === 'selectCard' && f.title === 'Output'
    );
    expect(output && output.kind === 'selectCard' ? output.value : null).toBe(
      '720p'
    );
    const section =
      output && output.kind === 'selectCard'
        ? output.panel?.sections[0]
        : undefined;
    expect(
      section && 'options' in section
        ? (section.options as { value: string }[]).map((o) => o.value)
        : null
    ).toEqual(['720p', '1080p']);
  });

  it('Gemini / Grok / LTX 2.3:没有音轨开关(设计稿同)', () => {
    for (const slug of [
      'gemini-omni-flash-edit',
      'grok-imagine-edit',
      'ltx-2.3-retake',
    ]) {
      expect(switchLabels(slug)).toEqual([]);
    }
  });

  it('Prompt Examples 逐模型不同:Kling 两面 10 条、其余面没有(设计稿放片后真点)', () => {
    const labels = (slug: string) => {
      const prompt = fieldsOf(slug).find((f) => f.kind === 'prompt');
      return prompt && prompt.kind === 'prompt'
        ? (prompt.examples ?? []).map((e) => e.label)
        : null;
    };
    expect(labels('kling-o1-edit')).toHaveLength(10);
    expect(labels('kling-3-omni-edit')).toEqual(labels('kling-o1-edit'));
    for (const slug of [
      'gemini-omni-flash-edit',
      'grok-imagine-edit',
      'ltx-2.3-retake',
    ]) {
      expect(labels(slug)).toEqual([]);
    }
  });

  it('在架模型面都有各自的上传限制句与 Output 档(逐模型形态不同)', () => {
    const summary = Object.fromEntries(
      Object.keys(EDIT_VIDEO_MODEL_DECOR)
        .filter((slug) => !DELISTED.has(slug))
        .map((slug) => {
          const fields = fieldsOf(slug);
          const upload = fields.find((f) => f.kind === 'videoUpload');
          const output = fields.find(
            (f) => f.kind === 'selectCard' && f.title === 'Output'
          );
          return [
            slug,
            [
              upload && upload.kind === 'videoUpload'
                ? upload.hint?.slice(0, 40)
                : null,
              output && output.kind === 'selectCard' ? output.value : null,
            ],
          ];
        })
    );
    expect(summary).toEqual({
      'gemini-omni-flash-edit': [
        'Supports MP4/MOV files, 60MB max file si',
        null,
      ],
      'kling-o1-edit': ['Supports MP4/MOV files, 60MB max file si', '1080p'],
      'kling-3-omni-edit': ['Supports MP4/MOV files, 60MB max file si', '720p'],
      'grok-imagine-edit': ['Support MP4/MOV, 60MB max. 3–8s duration', null],
      'ltx-2.3-retake': ['MP4/MOV/MKV, 60MB max. 3–21s duration, m', null],
    });
  });
});
