/**
 * 框选命中判定(纯几何)。
 *
 * 这一层单独测,是因为它在浏览器里最难看出错:框选偏半格、少选一行,用户
 * 只会觉得「怎么没选上」,而不会报 bug。布局用真的 `buildGridLayout` 生成 ——
 * left 是它算的,拿手写常量测等于绕开了要验的东西。
 */
import { describe, expect, it } from 'vitest';

import {
  buildGridLayout,
  type GridAsset,
} from '@/shared/blocks/image-suite/asset-grid-layout';
import {
  assetIdsInRect,
  rectFromPoints,
} from '@/shared/blocks/image-suite/asset-marquee';

/** 六张同尺寸方图,同一个月 —— 稳定装箱成可预期的行。 */
const ITEMS: GridAsset[] = Array.from({ length: 6 }, (_, index) => ({
  id: `a${index}`,
  groupKey: '2026-08',
  width: 100,
  height: 100,
}));

const layout = buildGridLayout(ITEMS, {
  containerWidth: 620,
  // cols=4 ⇒ 卡宽 153.5、目标行高 230:方图一行装 3 张(Flickr 式收尾),6 张成 2 行。
  columns: 4,
  gap: 2,
  headerHeight: 34,
  groupGap: 16,
  leadingCellCount: 0,
});

/** 某张卡在布局里的矩形(测试自己算一次,用来构造「刚好压住它」的框)。 */
function cellRect(id: string) {
  for (const segment of layout.segments) {
    if (segment.kind !== 'row') continue;
    for (const cell of segment.cells) {
      if (cell.entry.kind === 'asset' && cell.entry.item.id === id) {
        return {
          left: cell.left,
          top: segment.top,
          width: cell.width,
          height: segment.height,
        };
      }
    }
  }
  throw new Error(`no cell for ${id}`);
}

describe('rectFromPoints', () => {
  it('往左上拖也得到正的宽高(否则一张都框不中)', () => {
    expect(rectFromPoints(100, 100, 40, 30)).toEqual({
      left: 40,
      top: 30,
      width: 60,
      height: 70,
    });
  });
});

describe('assetIdsInRect', () => {
  it('框空白处什么都不选', () => {
    expect(
      assetIdsInRect(layout, { left: 0, top: 0, width: 1, height: 1 })
    ).toEqual([]);
  });

  it('压住一张卡就选中它,且只有它', () => {
    const rect = cellRect('a1');
    const hits = assetIdsInRect(layout, {
      left: rect.left + 4,
      top: rect.top + 4,
      width: 6,
      height: 6,
    });
    expect(hits).toEqual(['a1']);
  });

  it('相交即选中 —— 不要求把整张卡框进去', () => {
    const rect = cellRect('a0');
    // 只压住右下角一个像素。
    const hits = assetIdsInRect(layout, {
      left: rect.left + rect.width - 1,
      top: rect.top + rect.height - 1,
      width: 2,
      height: 2,
    });
    expect(hits).toContain('a0');
  });

  it('盖住整层就选中全部,且按网格序', () => {
    const hits = assetIdsInRect(layout, {
      left: 0,
      top: 0,
      width: 620,
      height: layout.totalHeight,
    });
    expect(hits).toEqual(ITEMS.map((item) => item.id));
  });

  it('跨行的框把两行都收进来', () => {
    const first = cellRect('a0');
    const rows = layout.segments.filter((segment) => segment.kind === 'row');
    // 这份 fixture 至少两行,否则这条用例没有意义。
    expect(rows.length).toBeGreaterThan(1);
    const second = rows[1];
    const hits = assetIdsInRect(layout, {
      left: first.left,
      top: first.top,
      width: 10,
      height: second.top + 10 - first.top,
    });
    expect(hits.length).toBeGreaterThan(1);
  });

  it('生成中的占位格不进命中集(它还不是一条资产)', () => {
    const withLeading = buildGridLayout(ITEMS, {
      containerWidth: 620,
      columns: 4,
      gap: 2,
      headerHeight: 34,
      groupGap: 16,
      leadingCellCount: 2,
    });
    const hits = assetIdsInRect(withLeading, {
      left: 0,
      top: 0,
      width: 620,
      height: withLeading.totalHeight,
    });
    // 六张资产一张不多一张不少 —— 两个 leading 格没有 id,选不中也不该报错。
    expect(hits.sort()).toEqual(ITEMS.map((item) => item.id).sort());
  });
});
