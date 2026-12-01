import { describe, expect, it } from 'vitest';

import { modelChipLabel } from '@/shared/blocks/image-suite/asset-detail-dialog';

describe('资产详情型号标签(LQW-210)', () => {
  it('影子条显示父条展示名,不露影子 id', () => {
    for (const slug of [
      'recraft-v4-vector',
      'recraft-v4-pro',
      'recraft-v4-pro-vector',
    ]) {
      expect(modelChipLabel(slug)).toBe('Recraft V4');
    }
    expect(modelChipLabel('wan-2.7-image-pro')).toBe('Wan 2.7');
  });

  it('父条自己出的图(modelSlug 为父条 slug)同样显示展示名', () => {
    expect(modelChipLabel('recraft-v4')).toBe('Recraft V4');
    expect(modelChipLabel('wan-2.7-image')).toBe('Wan 2.7');
  });

  it('普通模型行为不变', () => {
    expect(modelChipLabel('gpt-image-2')).toBe('GPT Image 2');
    expect(modelChipLabel('z-image-turbo')).toBe('Z-Image');
    expect(modelChipLabel('qwen-image-max')).toBe('qwen-image-max');
    expect(modelChipLabel('unknown-model')).toBe('unknown-model');
  });
});
