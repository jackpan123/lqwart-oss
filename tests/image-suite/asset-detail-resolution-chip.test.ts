import { describe, expect, it } from 'vitest';

import { shouldShowResolutionChip } from '@/shared/blocks/image-suite/asset-detail-dialog';

describe('资产详情分辨率 chip(LQW-261)', () => {
  it('没声明分辨率档的模型不出', () => {
    expect(shouldShowResolutionChip('gpt-image-2', '1K')).toBe(false);
    expect(shouldShowResolutionChip('recraft-v4', '1K')).toBe(false);
    expect(shouldShowResolutionChip('recraft-v4-pro', '2K')).toBe(false);
  });

  it('声明了该档才出', () => {
    expect(shouldShowResolutionChip('gemini-3.1-flash-image', '1K')).toBe(true);
    expect(shouldShowResolutionChip('gemini-3.1-flash-image', '2K')).toBe(true);
  });

  it('档位不含 1K 的模型不出', () => {
    expect(shouldShowResolutionChip('z-image-turbo', '1K')).toBe(false);
  });

  it('未知 slug / 空 slug 保持修前行为', () => {
    expect(shouldShowResolutionChip('unknown-model', '1K')).toBe(true);
    expect(shouldShowResolutionChip(null, '1K')).toBe(true);
  });
});
