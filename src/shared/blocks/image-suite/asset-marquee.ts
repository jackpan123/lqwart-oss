/**
 * 框选(select area)—— 在资产网格上拖出一个矩形,框到的卡片一次性加选。
 *
 * 与 shift 连选是同一条能力的两半(批量条那句提示 `Holding shift key or
 * select area to select multiple assets` 说的就是这两个);shift 走
 * `useAssetSelection.selectRange`(线性区间),框选走这里(二维相交)。
 *
 * ## 为什么按布局几何算,而不是拿 DOM rect 算
 *
 * 网格是行级虚拟化的,DOM 里只有可视区那几十张卡。拿 `getBoundingClientRect`
 * 做命中,拖框中途一旦发生滚动(拖到边缘、或者用户同时滚轮),滚过去的卡因为
 * 从没挂载过而漏选 —— 而用户明明把框拉过了它们。`buildGridLayout` 给的
 * top/height/left/width 是**全量**的(未渲染的段也在里面),按它算就没有这个洞。
 *
 * 坐标系统一用「网格内容坐标」:原点 = grid 容器左上角,y 轴不随滚动变化。
 * 指针坐标由调用方换算(clientY - gridRect.top),换算一次,本文件只做纯几何。
 */

import type { GridAsset, GridLayout } from './asset-grid-layout';

/** 网格内容坐标系里的一个矩形(左上原点,x 右为正、y 下为正)。 */
export interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 起点/终点两个点归一成矩形 —— 用户往左上拖时 width/height 会是负的,
 * 直接拿去做相交判定会一个都框不中。
 */
export function rectFromPoints(
  ax: number,
  ay: number,
  bx: number,
  by: number
): MarqueeRect {
  return {
    left: Math.min(ax, bx),
    top: Math.min(ay, by),
    width: Math.abs(ax - bx),
    height: Math.abs(ay - by),
  };
}

/**
 * 落在框内的资产 id。
 *
 * 判定是**相交**而不是「完全包含」:文件管理器与相册的框选都是碰到即选,要求
 * 框住整张卡的话,大图在小视口里永远选不中。
 *
 * leading(生成中占位)格没有 id,天然被跳过 —— 它还不是一条资产,选中它没有
 * 任何批量动作能作用上去。
 */
export function assetIdsInRect<T extends GridAsset>(
  layout: GridLayout<T>,
  rect: MarqueeRect
): string[] {
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  const hits: string[] = [];

  for (const segment of layout.segments) {
    if (segment.kind !== 'row') continue;
    // 段按 top 有序:框底还没到这一行就可以整段跳过,框顶已过则继续找
    // (不能 break —— 后面的行仍可能相交,直到 top 超过 bottom)。
    if (segment.top > bottom) break;
    if (segment.top + segment.height < rect.top) continue;

    for (const cell of segment.cells) {
      if (cell.entry.kind !== 'asset') continue;
      if (cell.left > right) break;
      if (cell.left + cell.width < rect.left) continue;
      hits.push(cell.entry.item.id);
    }
  }

  return hits;
}

/**
 * 起框阈值(px)。低于它的移动当成一次普通点击 —— 否则鼠标在按下瞬间抖两像素,
 * 「打开详情」就被当成框选吞掉,卡片会变得点不开。
 */
export const MARQUEE_THRESHOLD_PX = 6;
