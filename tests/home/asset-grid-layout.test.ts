import { describe, expect, it } from 'vitest';

import {
  buildGridLayout,
  visibleSegmentRange,
  type GridAsset,
  type GridSegment,
} from '@/shared/blocks/image-suite/asset-grid-layout';
import { justifyRows } from '@/shared/blocks/image-suite/justified-layout';

/** 固定「现在」= 2026-08,让 '2026-08' 组标签稳定为 This Month。 */
const NOW = new Date(Date.UTC(2026, 7, 12));

const OPTIONS = {
  containerWidth: 1156,
  columns: 6,
  gap: 2,
  headerHeight: 34,
  groupGap: 16,
  leadingCellCount: 0,
  now: NOW,
} as const;

/** OPTIONS 对应的卡宽与 mixed-grid 的 justifyRows 参数(与实现的换算保持一致)。 */
const CELL_WIDTH = (OPTIONS.containerWidth - (OPTIONS.columns - 1) * OPTIONS.gap) / OPTIONS.columns; // 191
const JUSTIFY_OPTIONS = {
  containerWidth: OPTIONS.containerWidth,
  targetRowHeight: CELL_WIDTH * 1.5,
  widowRowHeight: CELL_WIDTH,
  gap: OPTIONS.gap,
};

function square(id: string, groupKey: string): GridAsset {
  return { id, groupKey, width: 1024, height: 1024 };
}

/** 段流的自洽检查:top 严格递增,且间距规则与渲染层的显式偏移一致。 */
function expectPrefixSums(segments: readonly GridSegment[], groupGap: number) {
  for (let i = 1; i < segments.length; i += 1) {
    const prev = segments[i - 1];
    const current = segments[i];
    const prevBottom = prev.top + prev.height;
    if (prev.kind === 'header') {
      // 组头与首行之间无间距(原 py-2 已折进组头高度)。
      expect(current.top).toBe(prevBottom);
    } else if (current.kind === 'header') {
      // 换组:上一组末行与下一组头之间是组间距(原 mb-4)。
      expect(current.top).toBe(prevBottom + groupGap);
    } else {
      // 组内行间距(原 mb-0.5 = gap)。
      expect(current.top).toBe(prevBottom + 2);
    }
  }
}

describe('buildGridLayout', () => {
  it('is empty for a zero-width container', () => {
    const layout = buildGridLayout([square('a', '2026-08')], {
      ...OPTIONS,
      containerWidth: 0,
    });
    expect(layout).toEqual({ segments: [], totalHeight: 0 });
  });

  it('flattens groups into header/row segments with prefix-sum tops', () => {
    const items = [
      square('a1', '2026-08'),
      square('a2', '2026-08'),
      square('a3', '2026-08'),
      square('b1', '2026-07'),
      square('b2', '2026-07'),
    ];
    const layout = buildGridLayout(items, OPTIONS);

    expect(layout.segments.map((segment) => segment.kind)).toEqual([
      'header',
      'row',
      'header',
      'row',
    ]);
    expectPrefixSums(layout.segments, OPTIONS.groupGap);

    const [augHeader, augRow, julHeader, julRow] = layout.segments;
    expect(augHeader).toMatchObject({
      kind: 'header',
      top: 0,
      height: 34,
      groupKey: '2026-08',
      label: 'This Month',
      groupIds: ['a1', 'a2', 'a3'],
    });
    expect(julHeader).toMatchObject({
      kind: 'header',
      groupKey: '2026-07',
      label: 'July',
      groupIds: ['b1', 'b2'],
    });

    // 行几何与逐组 justifyRows 完全等价 —— 压平不改装箱。
    const augRef = justifyRows(
      Array.from({ length: 3 }, () => ({ width: 1024, height: 1024 })),
      JUSTIFY_OPTIONS
    );
    expect(augRow.kind).toBe('row');
    if (augRow.kind === 'row' && julRow.kind === 'row') {
      expect(augRow.height).toBe(augRef[0].height);
      expect(augRow.cells.map((cell) => cell.width)).toEqual(
        augRef[0].items.map((item) => item.width)
      );
      expect(
        augRow.cells.map(
          (cell) => cell.entry.kind === 'asset' && cell.entry.item.id
        )
      ).toEqual(['a1', 'a2', 'a3']);
      expect(julRow.hasLeading).toBe(false);
    }

    const last = layout.segments.at(-1)!;
    expect(layout.totalHeight).toBe(last.top + last.height);
  });

  it('splits a large group into multiple gap-separated rows', () => {
    const items = Array.from({ length: 8 }, (_, index) =>
      square(`s${index}`, '2026-08')
    );
    const layout = buildGridLayout(items, OPTIONS);
    const rows = layout.segments.filter((segment) => segment.kind === 'row');

    // cols=6(卡宽 191、目标行高 286.5)下方图一行吃 4 张:8 张 = 两个满行。
    expect(rows.length).toBe(2);
    expectPrefixSums(layout.segments, OPTIONS.groupGap);
    expect(rows[1].top).toBe(rows[0].top + rows[0].height + OPTIONS.gap);
  });

  it('falls back to 16:9 for videos without stored dimensions (not squares)', () => {
    const items: GridAsset[] = Array.from({ length: 2 }, (_, index) => ({
      id: `v${index}`,
      groupKey: '2026-08',
      width: null,
      height: null,
      kind: 'video',
    }));
    const layout = buildGridLayout(items, { ...OPTIONS, columns: 4 });
    const row = layout.segments.find((segment) => segment.kind === 'row')!;

    // cols=4(卡宽 287.5、目标行高 431):16:9 项目标宽 767 → 2 张压缩铺满一行,
    // 行高 325 —— 宽扁视频卡,而不是 1:1 兜底下的两块方形巨卡。
    expect(row.kind).toBe('row');
    if (row.kind === 'row') {
      expect(row.cells).toHaveLength(2);
      expect(row.height).toBe(325);
      expect(row.cells.reduce((sum, cell) => sum + cell.width, 0) + 2).toBe(
        1156
      );
    }
  });

  it('packs uniform square cells for crop-to-fill / original-ratio', () => {
    const items = Array.from({ length: 5 }, (_, index) =>
      square(`u${index}`, '2026-08')
    );
    const layout = buildGridLayout(items, {
      ...OPTIONS,
      columns: 4,
      previewLayout: 'crop-to-fill',
    });
    const rows = layout.segments.filter((segment) => segment.kind === 'row');

    expect(rows.length).toBe(2);
    // 卡宽 = floor((1156 − 3×2)/4) = 287,格子恒正方;满行末格吸收余量铺满。
    expect(rows[0].height).toBe(287);
    expect(rows[0].cells.map((cell) => cell.width)).toEqual([
      287,
      287,
      287,
      1156 - 3 * (287 + 2),
    ]);
    // 短末行不吸收:与满行同宽、左对齐。
    expect(rows[1].height).toBe(287);
    expect(rows[1].cells.map((cell) => cell.width)).toEqual([287]);
    expectPrefixSums(layout.segments, OPTIONS.groupGap);

    // original-ratio 与 crop-to-fill 共用同一套几何(差别只在渲染层的 object-fit)。
    const original = buildGridLayout(items, {
      ...OPTIONS,
      columns: 4,
      previewLayout: 'original-ratio',
    });
    expect(original.segments).toEqual(layout.segments);
  });

  it('marks rows containing leading cells and keeps later rows unmarked', () => {
    const items = Array.from({ length: 8 }, (_, index) =>
      square(`s${index}`, '2026-08')
    );
    const layout = buildGridLayout(items, {
      ...OPTIONS,
      leadingCellCount: 2,
    });
    const rows = layout.segments.filter((segment) => segment.kind === 'row');

    expect(rows[0].hasLeading).toBe(true);
    expect(rows.slice(1).every((row) => !row.hasLeading)).toBe(true);
    expect(
      rows[0].cells
        .slice(0, 2)
        .map((cell) => cell.entry.kind === 'leading' && cell.entry.cellIndex)
    ).toEqual([0, 1]);
  });

  it('renders leading cells without a header when the library is empty', () => {
    const layout = buildGridLayout([], { ...OPTIONS, leadingCellCount: 1 });

    expect(layout.segments).toHaveLength(1);
    const [row] = layout.segments;
    expect(row.kind).toBe('row');
    if (row.kind === 'row') {
      expect(row.top).toBe(0);
      expect(row.hasLeading).toBe(true);
    }
    expect(layout.totalHeight).toBe(row.top + row.height);
  });
});

describe('visibleSegmentRange', () => {
  const segments = buildGridLayout(
    [
      square('a1', '2026-08'),
      square('a2', '2026-08'),
      square('a3', '2026-08'),
      square('b1', '2026-07'),
    ],
    OPTIONS
  ).segments;
  // 三张方图在 cols=6 下是 widow 行(高 191 = 卡宽):
  // [header 0..34, row 34..225, header 241..275, row 275..466]

  it('finds the intersecting closed range', () => {
    expect(visibleSegmentRange(segments, 0, 100)).toEqual([0, 1]);
    expect(visibleSegmentRange(segments, 40, 200)).toEqual([1, 1]);
    expect(visibleSegmentRange(segments, 0, 1e9)).toEqual([0, 3]);
  });

  it('straddles the group gap and skips a viewport fully inside it', () => {
    // 横跨间隙:上一组末行 + 下一组头都算相交。
    expect(visibleSegmentRange(segments, 220, 250)).toEqual([1, 2]);
    // 完全落在 16px 间隙里 = 与任何段都不相交(真实视口带 overscan,到不了这里)。
    expect(visibleSegmentRange(segments, 227, 239)).toEqual([0, -1]);
  });

  it('is empty above, below, for no segments, and for an inverted viewport', () => {
    expect(visibleSegmentRange(segments, -500, -10)).toEqual([0, -1]);
    expect(visibleSegmentRange(segments, 5000, 6000)).toEqual([0, -1]);
    expect(visibleSegmentRange([], 0, 100)).toEqual([0, -1]);
    expect(visibleSegmentRange(segments, 100, 100)).toEqual([0, -1]);
  });
});
