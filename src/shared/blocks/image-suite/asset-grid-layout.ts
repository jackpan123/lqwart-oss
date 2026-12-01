/**
 * 网格段流布局 —— 虚拟化的几何层。
 *
 * 把「月份组头 + 组内 justified 行」压平成一条**带前缀和 top 的一维段流**:
 * 渲染层只要二分出可视区间、绝对定位画出区间内的段,其余段不进 DOM。
 * `justifyRows` 的装箱算法零改动(它自己头注就预留了这一步);这里做的只是
 * 把原来散在 className 里的间距(组间 mb-4、行间 mb-0.5、组头 py-2)转译成
 * 显式偏移 —— 转译必须和渲染层的实际高度逐像素一致,否则误差会按段数累积,
 * 表现为组头慢慢「压」进下一行。
 *
 * 纯函数、不碰 DOM,几百项量级整层重算就是几次数组遍历,不做增量布局。
 */

import type { MonthGroup } from './group-by-month';
import { groupByMonth } from './group-by-month';
import {
  justifyRows,
  type JustifiedBox,
  type JustifiedRow,
} from './justified-layout';

/**
 * - `mixed-grid`(默认):justified 装箱,卡片保持原始画幅、行内等高铺满。
 * - `original-ratio`:等宽**正方形**格,媒体 `object-contain` 完整显示、留边。
 * - `crop-to-fill`:同一套方格,媒体 `object-cover` 裁满格子。
 *
 * 后两档共用同一套几何,差别只在卡片的 object-fit —— 所以布局层只区分
 * 「justified / uniform」,contain/cover 由渲染层按档位挑。
 */
export type AssetPreviewLayout = 'mixed-grid' | 'original-ratio' | 'crop-to-fill';

/**
 * Mixed Grid 的目标行高 = 1.5 × 卡宽(2:3 参考画幅)。
 *
 * cols=10 档行高 147 ≈ 104×1.5,全档吻合。装箱语义:一行吃到「按目标行高排
 * 刚好要溢出」为止,再整体压缩铺满 —— 正是 justifyRows 的既有算法,只是目标
 * 行高从固定像素换成了随容器宽自适应的 1.5 × 卡宽。
 */
const MIXED_ROW_HEIGHT_FACTOR = 1.5;

/** 布局只需要的最小资产形状(测试不必构造整个 AssetLibraryItem)。 */
export interface GridAsset {
  id: string;
  groupKey: string;
  width: number | null;
  height: number | null;
  /** 缺尺寸时的画幅兜底要按类型分(视频 16:9),不给按 1:1。 */
  kind?: string;
}

/**
 * 缺尺寸资产的画幅兜底。
 *
 * 装箱契约),且我们的生成管线今天不写视频宽高(#174 已知缺口,全部落库 null),
 * 等管线补上真实宽高后,这条兜底自然只剩历史数据在吃。
 */
const VIDEO_FALLBACK_BOX: JustifiedBox = { width: 16, height: 9 };
const SQUARE_FALLBACK_BOX: JustifiedBox = { width: 1, height: 1 };

function boxOf(asset: GridAsset): JustifiedBox {
  // width/height 必须**成对**存在才可信:单边 null 的 `?? 1` 会把 341×null 变成
  // 比例 341 的横幅 —— 那不是兜底,是事故。
  if (asset.width && asset.height) {
    return { width: asset.width, height: asset.height };
  }
  return asset.kind === 'video' ? VIDEO_FALLBACK_BOX : SQUARE_FALLBACK_BOX;
}

export type GridEntry<T extends GridAsset = GridAsset> =
  | { kind: 'leading'; cellIndex: number }
  | { kind: 'asset'; item: T };

/** leading 格没有天然画幅,给它 4:3 —— 与它自己原本的 aspect-[4/3] 一致。 */
export const LEADING_CELL_BOX: JustifiedBox = { width: 4, height: 3 };

export interface GridCell<T extends GridAsset = GridAsset> {
  entry: GridEntry<T>;
  /** 行内最终渲染宽度(px),来自 justifyRows。 */
  width: number;
  /**
   * 行内左偏移(px)。渲染仍走 flex + gap(几何与这里逐像素相同),这个字段是给
   * **框选命中判定**用的:框选要能算到虚拟化窗口之外的段,拿 DOM rect 就只能
   * 命中当前挂载的那几十张卡 —— 拖框中途页面一滚,滚过去的卡会被漏掉。
   */
  left: number;
}

export type GridSegment<T extends GridAsset = GridAsset> =
  | {
      kind: 'header';
      top: number;
      height: number;
      groupKey: string;
      label: string;
      /** 组内全部已加载资产 id —— 组头半选/全选的数据源。 */
      groupIds: string[];
    }
  | {
      kind: 'row';
      top: number;
      height: number;
      cells: GridCell<T>[];
      /**
       * 行内含 leading 生成占位格。这样的行**必须常驻挂载**(渲染层的硬规则):
       * LiveGenerationCell 的 job 订阅活在自身 effect 里,滚出窗口被卸载就等于
       * 退订,completed 事件丢了格子永远不落地。
       */
      hasLeading: boolean;
    };

export interface GridLayout<T extends GridAsset = GridAsset> {
  segments: GridSegment<T>[];
  /** 全量内容高度。恒等于末段 bottom —— 滚动条长度与全量渲染完全一致。 */
  totalHeight: number;
}

export interface GridLayoutOptions {
  containerWidth: number;
  /**
   * 列数 = 12−v)。卡宽 = (容器宽 − (n−1)·gap) / n —— **随容器宽自适应**,
   * 这正是旧「固定目标行高」语义在宽容器下越摊越碎的修法。
   */
  columns: number;
  previewLayout?: AssetPreviewLayout;
  gap: number;
  /** 组头段高度。渲染层按这个值显式定高,常量即真相。 */
  headerHeight: number;
  /** 组与组之间的垂直间距(原 mb-4)。 */
  groupGap: number;
  /** 挂在最新一组最前面的生成占位格数量。 */
  leadingCellCount: number;
  /** 透传 groupByMonth 的「现在」,测试用固定值。 */
  now?: Date;
}

/**
 * 等宽方格装箱(Original Ratio / Crop to Fill 两档共用)。
 *
 * gap 2。返回值复用 JustifiedRow 形状,段流转换与虚拟化零改动。
 * 满行末格吸收舍入余量(与 justifyRows 同一条纪律);短末行不吸收 —— 它本来
 * 就不满铺,格子保持与满行同宽、左对齐。
 */
function uniformRows(
  count: number,
  { containerWidth, columns, gap }: { containerWidth: number; columns: number; gap: number }
): JustifiedRow[] {
  if (count === 0 || containerWidth <= 0) return [];
  const cols = Math.max(1, Math.floor(columns));
  const cell = Math.max(1, Math.floor((containerWidth - (cols - 1) * gap) / cols));
  const rows: JustifiedRow[] = [];
  for (let start = 0; start < count; start += cols) {
    const n = Math.min(cols, count - start);
    const isWidow = n < cols;
    const items = Array.from({ length: n }, (_, i) => ({
      index: start + i,
      width:
        !isWidow && i === n - 1
          ? containerWidth - (n - 1) * (cell + gap)
          : cell,
    }));
    rows.push({ height: cell, items, isWidow });
  }
  return rows;
}

export function buildGridLayout<T extends GridAsset>(
  items: readonly T[],
  options: GridLayoutOptions
): GridLayout<T> {
  const {
    containerWidth,
    columns,
    previewLayout = 'mixed-grid',
    gap,
    headerHeight,
    groupGap,
    leadingCellCount,
    now,
  } = options;

  // 首帧宽度未知时给空布局(与 justifyRows 的空返回同一姿态);ResizeObserver
  // 一到位整层立即重算。
  if (containerWidth <= 0) return { segments: [], totalHeight: 0 };

  /** 卡宽:列数语义下所有档共用的基准(uniform 的格边 = 它,mixed 的行高锚 = 它×1.5)。 */
  const cellWidth =
    (containerWidth - (Math.max(1, columns) - 1) * gap) / Math.max(1, columns);

  const groups: MonthGroup<T>[] = groupByMonth(items, now);
  const leadingEntries: GridEntry<T>[] = Array.from(
    { length: leadingCellCount },
    (_, cellIndex) => ({ kind: 'leading', cellIndex })
  );

  // leading 格永远属于「此刻」,挂在最新那一组的最前面;一条历史都没有时单独
  // 成一个无组头的段落 —— 首次生成 + 空库的组合下首格也必须画得出来。
  const sections: { group: MonthGroup<T> | null; entries: GridEntry<T>[] }[] =
    groups.map((group, groupIndex) => ({
      group,
      entries: [
        ...(groupIndex === 0 ? leadingEntries : []),
        ...group.items.map((item): GridEntry<T> => ({ kind: 'asset', item })),
      ],
    }));
  if (sections.length === 0 && leadingEntries.length > 0) {
    sections.push({ group: null, entries: leadingEntries });
  }

  const segments: GridSegment<T>[] = [];
  let y = 0;

  sections.forEach(({ group, entries }, sectionIndex) => {
    if (sectionIndex > 0) y += groupGap;

    if (group) {
      segments.push({
        kind: 'header',
        top: y,
        height: headerHeight,
        groupKey: group.key,
        label: group.label,
        groupIds: group.items.map((item) => item.id),
      });
      y += headerHeight;
    }

    const rows =
      previewLayout === 'mixed-grid'
        ? justifyRows(
            entries.map((entry) =>
              entry.kind === 'leading' ? LEADING_CELL_BOX : boxOf(entry.item)
            ),
            {
              containerWidth,
              targetRowHeight: cellWidth * MIXED_ROW_HEIGHT_FACTOR,
              widowRowHeight: cellWidth,
              gap,
            }
          )
        : uniformRows(entries.length, { containerWidth, columns, gap });

    rows.forEach((row, rowIndex) => {
      if (rowIndex > 0) y += gap;
      // left 按 flex 的排布规则累加(前面所有格的宽 + 等量 gap)——渲染层用的
      // 就是 `flex gap-0.5`,两边的 gap 必须是同一个常量,差一像素框选就会在
      // 行尾偏出半格。
      let x = 0;
      segments.push({
        kind: 'row',
        top: y,
        height: row.height,
        cells: row.items.map(({ index, width }) => {
          const left = x;
          x += width + gap;
          return { entry: entries[index], width, left };
        }),
        hasLeading: row.items.some(
          ({ index }) => entries[index].kind === 'leading'
        ),
      });
      y += row.height;
    });
  });

  return { segments, totalHeight: y };
}

/**
 * 二分求与视口相交的段区间(segments 按 top 有序,天然前提)。
 * 返回含端闭区间 `[start, end]`;无相交(视口越顶/越底/空数组)返回 `[0, -1]`。
 */
export function visibleSegmentRange(
  segments: readonly GridSegment[],
  viewportTop: number,
  viewportBottom: number
): readonly [number, number] {
  if (segments.length === 0 || viewportBottom <= viewportTop) return [0, -1];

  // start = 第一个 bottom > viewportTop 的段。
  let lo = 0;
  let hi = segments.length - 1;
  let start = segments.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].top + segments[mid].height > viewportTop) {
      start = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  // end = 最后一个 top < viewportBottom 的段。
  lo = 0;
  hi = segments.length - 1;
  let end = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].top < viewportBottom) {
      end = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return start > end ? [0, -1] : [start, end];
}
