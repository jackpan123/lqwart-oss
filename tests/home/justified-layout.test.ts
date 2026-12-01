import { describe, expect, it } from 'vitest';

import {
  justifyRows,
  type JustifiedBox,
} from '@/shared/blocks/image-suite/justified-layout';

const OPTIONS = { containerWidth: 1156, targetRowHeight: 176, gap: 2 };

function rowWidth(
  row: { items: { width: number }[] },
  gap = OPTIONS.gap
): number {
  return (
    row.items.reduce((sum, item) => sum + item.width, 0) +
    (row.items.length - 1) * gap
  );
}

describe('justified layout', () => {
  it('is empty for no boxes or a zero-width container', () => {
    expect(justifyRows([], OPTIONS)).toEqual([]);
    expect(
      justifyRows([{ width: 1, height: 1 }], { ...OPTIONS, containerWidth: 0 })
    ).toEqual([]);
  });

  /*
   * 各项 aspect ≈ 1.75/1.78/1.00/2.00,合计 6.53 —— (1156-6)/6.53 = 176.1。
   */
  it('reproduces the measured reference row height', () => {
    const boxes: JustifiedBox[] = [
      { width: 1344, height: 768 }, // 1.75
      { width: 1536, height: 864 }, // 1.78
      { width: 1024, height: 1024 }, // 1.00
      { width: 1024, height: 512 }, // 2.00
    ];

    const [row] = justifyRows(boxes, OPTIONS);

    expect(row.items).toHaveLength(4);
    expect(row.height).toBeGreaterThanOrEqual(170);
    expect(row.height).toBeLessThanOrEqual(182);
    // 这一行在目标行高下差 0.7px 才满 —— 落在容差内,仍要拉满而不是当末行处理。
    expect(row.isWidow).toBe(false);
    expect(rowWidth(row)).toBe(OPTIONS.containerWidth);
  });

  /*
   * 与「吃下压缩」哪个行高更接近目标,取偏离小者 —— 不是一律停在超宽前。
   */
  it('吃下超宽项与否,取「行高更接近目标」的一侧', () => {
    const squares: JustifiedBox[] = Array.from({ length: 6 }, () => ({
      width: 1,
      height: 1,
    }));

    // 727 宽、目标 270:2 张拉伸到 363(+34%),3 张压缩到 241(−11%)→ 吃下。
    const include = justifyRows(squares, {
      containerWidth: 727,
      targetRowHeight: 270,
      gap: 2,
    });
    expect(include[0].items).toHaveLength(3);
    expect(include[0].height).toBe(241);
    expect(rowWidth(include[0])).toBe(727);

    // 1156 宽、目标 286.5:4 张仅拉伸 0.3%,吃第 5 张要压缩 20% → 不吃。
    const decline = justifyRows(
      squares.concat(squares).slice(0, 8),
      { containerWidth: 1156, targetRowHeight: 286.5, gap: 2 }
    );
    expect(decline[0].items).toHaveLength(4);
    expect(decline[0].height).toBe(288);
    expect(rowWidth(decline[0])).toBe(1156);
  });

  /*
   * 满行必须像素级铺满 —— 逐项四舍五入的误差会累积成可见的缝或横向溢出,
   * 所以末项吸收余量。
   */
  it('fills every non-widow row to the exact container width', () => {
    const boxes: JustifiedBox[] = Array.from({ length: 19 }, (_, index) => ({
      width: 800 + ((index * 137) % 900),
      height: 600 + ((index * 91) % 500),
    }));

    const rows = justifyRows(boxes, OPTIONS);

    for (const row of rows) {
      if (row.isWidow) continue;
      expect(rowWidth(row)).toBe(OPTIONS.containerWidth);
    }
  });

  it('covers every box exactly once, in order', () => {
    const boxes: JustifiedBox[] = Array.from({ length: 19 }, (_, index) => ({
      width: 500 + index * 40,
      height: 500,
    }));

    const indices = justifyRows(boxes, OPTIONS).flatMap((row) =>
      row.items.map((item) => item.index)
    );

    expect(indices).toEqual(boxes.map((_, index) => index));
  });

  it('leaves a trailing partial row at the target height', () => {
    const boxes: JustifiedBox[] = Array.from({ length: 8 }, () => ({
      width: 1,
      height: 1,
    }));

    const rows = justifyRows(boxes, OPTIONS);
    const last = rows.at(-1)!;

    expect(last.isWidow).toBe(true);
    expect(last.height).toBe(OPTIONS.targetRowHeight);
    expect(rowWidth(last)).toBeLessThan(OPTIONS.containerWidth);
  });

  /*
   * 卡宽的高度而不是目标行高)。满行不受它影响。
   */
  it('renders the widow row at widowRowHeight when given', () => {
    const boxes: JustifiedBox[] = Array.from({ length: 8 }, () => ({
      width: 1,
      height: 1,
    }));

    const rows = justifyRows(boxes, { ...OPTIONS, widowRowHeight: 120 });
    const last = rows.at(-1)!;

    expect(last.isWidow).toBe(true);
    expect(last.height).toBe(120);
    // 满行仍按目标行高装箱铺满,与不带 widowRowHeight 时逐项一致。
    const plain = justifyRows(boxes, OPTIONS);
    expect(rows.slice(0, -1)).toEqual(plain.slice(0, -1));
  });

  /*
   * 单张超宽全景图即使是最后一项也不能算 widow —— 它自己就超出容器了,
   * 保持目标行高会把网格撑破。
   */
  it('still shrinks a lone oversized panorama to fit', () => {
    const rows = justifyRows([{ width: 4608, height: 512 }], OPTIONS);

    expect(rows).toHaveLength(1);
    expect(rows[0].isWidow).toBe(false);
    expect(rowWidth(rows[0])).toBe(OPTIONS.containerWidth);
    expect(rows[0].height).toBeLessThan(OPTIONS.targetRowHeight);
  });

  /*
   * 资产库补全 §5.3 的视觉回归面。
   *
   * 今天 kernel 产物的 media_asset.width/height 全是 NULL,调用方只能按 1:1
   * 兜底排;executor 开始写真实宽高之后,竖图(2:3 ≈ 0.667)第一次进到这个
   * 算法里。同一批 19 个盒子只把 aspect 从 1.0 换成 0.667,**行数真的会变**
   * (更窄 ⇒ 一行装得下更多),这就是那次一次性的排版变化。
   *
   * 这条用例不是去挡住那个变化(数据是单调的,挡不住也不该挡),而是钉住
   * 「变了之后算法仍然成立」:逐行铺满、每项覆盖恰一次、贪心循环收敛
   * (死循环会被 vitest 的用例超时抓住 —— 这个算法只在 start 真的前进时退出)。
   */
  it('竖图(aspect 0.667)与方图走同一条路径:行数变了但仍逐行铺满、不死循环', () => {
    const square: JustifiedBox[] = Array.from({ length: 19 }, () => ({
      width: 1024,
      height: 1024,
    }));
    const portrait: JustifiedBox[] = Array.from({ length: 19 }, () => ({
      width: 683, // 683/1024 = 0.667
      height: 1024,
    }));

    const squareRows = justifyRows(square, OPTIONS);
    const portraitRows = justifyRows(portrait, OPTIONS);

    // 排版确实变了 —— 若这里退化成相等,说明宽高根本没被吃进去。
    expect(portraitRows.length).toBeLessThan(squareRows.length);

    for (const row of portraitRows) {
      if (row.isWidow) continue;
      expect(rowWidth(row)).toBe(OPTIONS.containerWidth);
    }
    const indices = portraitRows.flatMap((row) =>
      row.items.map((item) => item.index)
    );
    expect(indices).toEqual(portrait.map((_, index) => index));
  });

  it('never loops forever on a degenerate box', () => {
    // height=0 会让 ratio 变成 Infinity/NaN;算法要能给它一个兜底比例。
    const rows = justifyRows([{ width: 100, height: 0 }], OPTIONS);

    expect(rows).toHaveLength(1);
    expect(Number.isFinite(rows[0].height)).toBe(true);
    expect(Number.isFinite(rows[0].items[0].width)).toBe(true);
  });
});
