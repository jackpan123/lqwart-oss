/**
 * `[[23,120],[35,105],[50,90],[85,75],[135,60],[200,45],[300,30]]`,滑杆停在
 * 85mm 时相机 fov=75。我们此前按 35mm 全幅算 `2·atan(12/85)≈16°`,同一个视口
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LENS_MM,
  fovToLens,
  LENS_FOV_TABLE,
  lensToFov,
  ROAM_DEFAULT_FOV,
} from '@/shared/blocks/world-suite/data';

describe('lensToFov / fovToLens', () => {
  it('七个刻度逐字对上设计稿查表;默认 85mm = 75°', () => {
    for (const [mm, fov] of LENS_FOV_TABLE) expect(lensToFov(mm)).toBe(fov);
    expect(lensToFov(DEFAULT_LENS_MM)).toBe(ROAM_DEFAULT_FOV);
    expect(ROAM_DEFAULT_FOV).toBe(75);
  });

  it('刻度之间按段线性插值,越界夹到两端', () => {
    // 50→85mm 对应 90→75°:中点 67.5mm 应为 82.5°。
    expect(lensToFov(67.5)).toBeCloseTo(82.5, 6);
    expect(lensToFov(1)).toBe(120);
    expect(lensToFov(9999)).toBe(30);
  });

  it('fovToLens 是 lensToFov 的反函数(刻度点上精确,段内互逆)', () => {
    for (const [mm, fov] of LENS_FOV_TABLE) expect(fovToLens(fov)).toBe(mm);
    expect(fovToLens(lensToFov(110))).toBeCloseTo(110, 6);
    expect(fovToLens(200)).toBe(23);
    expect(fovToLens(0)).toBe(300);
  });
});
