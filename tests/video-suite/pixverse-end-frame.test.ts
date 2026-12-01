/**
 * PixVerse C1 / V6 / 5 的起止帧格(LQW-186):decor 去掉 `endFrame: false`
 * 后,Frame to Video 面帧槽区与 Kling 2.5 同形(起止两格);Kling 2.1 仍只收
 * 起始帧,本票不动它。
 */
import { describe, expect, it } from 'vitest';

import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoFields } from '@/shared/blocks/video-suite/model-fields';

function frameSlotsFor(modelId: string) {
  const tool = videoToolBySlug('animate-video');
  if (!tool) throw new Error('no animate-video tool');
  const decor = VIDEO_MODEL_DECOR[modelId];
  if (!decor) throw new Error(`no decor ${modelId}`);
  return resolveVideoFields(tool, '', { ...decor, slug: modelId }).find(
    (field) => field.kind === 'frameSlots'
  );
}

describe('PixVerse 起止帧格', () => {
  it.each(['pixverse-c1', 'pixverse-v6', 'pixverse-5'])(
    '%s 摆起止两格,与 Kling 2.5 同形',
    (slug) => {
      expect(VIDEO_MODEL_DECOR[slug]?.endFrame).not.toBe(false);
      expect(frameSlotsFor(slug)).toMatchObject({
        title: 'Set start & end frame',
        endLabel: 'Add an end frame',
      });
      expect(frameSlotsFor(slug)).toEqual(frameSlotsFor('kling-2.5'));
    }
  );

  it('Kling 2.1 仍只收起始帧', () => {
    expect(frameSlotsFor('kling-2.1')).toMatchObject({
      title: 'Set start frame',
      endLabel: null,
    });
  });
});
