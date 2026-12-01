import { describe, expect, it } from 'vitest';

import {
  compositeRect,
  expandForSize,
  hasExpansion,
  offsetAfterDrag,
  outputSize,
  placementPercent,
} from '@/shared/blocks/image-suite/expand-geometry';

/**
 * (源图 1344×768,滑杆 204%),不是推导出来的 —— 它们是这套几何唯一的
 * 事实依据,改动式子必须让这三行仍然成立。
 *
 * 9:16 那行的高因此从首测的 4874 变为夹后的 4096 —— 期望值随现行为更新。
 */
const NATURAL = { width: 1344, height: 768 };
const EXPAND = 204;

describe('outputSize', () => {
  it('Original 档两边同倍', () => {
    expect(outputSize(NATURAL, null, EXPAND)).toEqual({
      width: 2742,
      height: 1567,
    });
  });

  it('目标更扁(16:9)时卡高', () => {
    expect(outputSize(NATURAL, 16 / 9, EXPAND)).toEqual({
      width: 2785,
      height: 1567,
    });
  });

  it('目标更竖(9:16)时卡宽,高被 canvasLimit 夹住', () => {
    // 未夹前 2742×4874;canvasLimit(1344×768) = 4096,高被夹、宽不动。
    expect(outputSize(NATURAL, 9 / 16, EXPAND)).toEqual({
      width: 2742,
      height: 4096,
    });
  });

  it('100% 时不扩画幅', () => {
    expect(outputSize(NATURAL, null, 100)).toEqual(NATURAL);
    expect(hasExpansion(NATURAL, outputSize(NATURAL, null, 100))).toBe(false);
    expect(hasExpansion(NATURAL, outputSize(NATURAL, 9 / 16, 100))).toBe(true);
  });
});

describe('expandForSize', () => {
  it('手填尺寸反解出的倍率能还原同一个尺寸', () => {
    const target = { width: 2000, height: 3555 };
    const expand = expandForSize(NATURAL, target);
    const back = outputSize(NATURAL, target.width / target.height, expand);
    expect(back.width).toBe(2000);
    expect(Math.abs(back.height - 3555)).toBeLessThanOrEqual(1);
  });
});

describe('placementPercent', () => {
  it('居中时位图按 1/倍率 占宽', () => {
    const out = outputSize(NATURAL, null, EXPAND);
    const place = placementPercent(NATURAL, out, { x: 0.5, y: 0.5 });
    expect(place.width).toBeCloseTo(49.01, 1);
    expect(place.left).toBeCloseTo(25.49, 1);
  });
});

describe('offsetAfterDrag', () => {
  it('拖出框外一律夹回 0/1', () => {
    const out = outputSize(NATURAL, null, EXPAND);
    const frame = { width: 434, height: 248 };
    expect(
      offsetAfterDrag({ x: 0.5, y: 0.5 }, { x: -9999, y: -9999 }, frame, NATURAL, out)
    ).toEqual({ x: 0, y: 0 });
    expect(
      offsetAfterDrag({ x: 0.5, y: 0.5 }, { x: 9999, y: 9999 }, frame, NATURAL, out)
    ).toEqual({ x: 1, y: 1 });
  });
});

describe('compositeRect', () => {
  it('长边超上限时整体等比缩,位图与画布同一把尺', () => {
    const out = outputSize(NATURAL, 9 / 16, EXPAND); // 2742×4096,长边超 2560
    const rect = compositeRect(NATURAL, out, { x: 0.5, y: 0.5 });
    expect(rect.canvas.height).toBe(2560);
    // 2742 × (2560/4096) = 1713.75 → 1714。
    expect(rect.canvas.width).toBe(1714);
    // 位图仍占画布宽的 1/2.04
    expect((NATURAL.width * rect.scale) / rect.canvas.width).toBeCloseTo(
      1344 / 2742,
      3
    );
  });
});
