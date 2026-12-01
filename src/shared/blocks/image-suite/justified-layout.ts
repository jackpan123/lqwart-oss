/**
 * Justified 行式装箱 —— 资产库网格的布局算法。
 *
 * 按宽高比把媒体项分行,行内共享一个行高、按各自比例分配宽度,使每行(末行
 * 行高吻合,确认就是这套算法。
 *
 * **加载骨架**(骨架确实是 3 列等宽),加载完成后才是这个形态。
 *
 * 纯函数、不碰 DOM:未来要上虚拟滚动时,行高与每项宽度都是现成的,套任意
 * windowing 方案都不用改这里。
 */

export interface JustifiedBox {
  /** 只取 width/height 之商,真实像素或纯比例都行。 */
  width: number;
  height: number;
}

export interface JustifiedItem {
  /** 对应输入数组下标,供调用方映回原始资产。 */
  index: number;
  /** 行内最终渲染宽度(px,已取整)。 */
  width: number;
}

export interface JustifiedRow {
  /** 行内共享高度(px,已取整)。 */
  height: number;
  items: JustifiedItem[];
  /** 末行且天然凑不满一整行 —— 不拉伸,右侧留白。 */
  isWidow: boolean;
}

export interface JustifyOptions {
  containerWidth: number;
  targetRowHeight: number;
  gap: number;
  /**
   * 末行(widow)的渲染行高,缺省 = targetRowHeight。
   *
   * 而**末行停在约一个卡宽的高度**(cols=8 档末行 128 ≈ 卡宽 131,cols=10 档
   * 末行 110 ≈ 卡宽 104)—— 不是目标行高(那是卡宽的 1.5 倍)。不分开给的话,
   * 末行那几张会比满行的还高出一半,越翻到底越突兀。
   */
  widowRowHeight?: number;
}

export function justifyRows(
  boxes: readonly JustifiedBox[],
  { containerWidth, targetRowHeight, gap, widowRowHeight }: JustifyOptions
): JustifiedRow[] {
  if (containerWidth <= 0 || boxes.length === 0) return [];

  const ratios = boxes.map((box) =>
    box.height > 0 ? box.width / box.height : 1
  );
  const rows: JustifiedRow[] = [];
  let start = 0;

  while (start < boxes.length) {
    let end = start;
    let widthAtTarget = 0;

    /*
     * **比较「不吃(整行拉伸铺满)」与「吃下(整行压缩铺满)」哪个行高更接近目标**,
     * 取偏离小者 —— 对数距离比较恒等改写成乘积法则(withWidth×withoutWidth 与
     * container² 比大小)。旧规则是「再吃就超宽则一律停」再拉伸,方图在列数语义
     * 3 张压到 241px(三组扫档数据全部落在「谁更接近目标谁赢」这一侧)。
     * 至少吃一项,否则超宽的单图会死循环。
     */
    while (end < boxes.length) {
      const candidate = widthAtTarget + ratios[end] * targetRowHeight;
      const gaps = (end - start) * gap;
      if (end > start && candidate + gaps > containerWidth) {
        const withoutWidth = widthAtTarget + (end - start - 1) * gap;
        const withWidth = candidate + gaps;
        if (withWidth * withoutWidth < containerWidth * containerWidth) {
          widthAtTarget = candidate;
          end += 1;
        }
        break;
      }
      widthAtTarget = candidate;
      end += 1;
    }

    const gapsWidth = (end - start - 1) * gap;
    const reachedEnd = end === boxes.length;
    /*
     * 才满 —— 不给容差的话,同样一批图多一张少一张会让末行在「拉满」与
     * 「停在目标行高」之间突兀跳变。0.9 是这个容差,不是像素级判定。
     */
    const FILL_TOLERANCE = 0.9;
    const fills = widthAtTarget + gapsWidth >= containerWidth * FILL_TOLERANCE;
    /*
     * 末行 = 吃到数组末尾、且在目标行高下明显凑不满一行。
     * 单张超宽全景图即使是最后一项也不算 widow —— 它自己就已经溢出了,
     * 仍要缩到刚好铺满,否则会把容器撑破。
     */
    const isWidow = reachedEnd && !fills;
    const rowHeight = isWidow
      ? (widowRowHeight ?? targetRowHeight)
      : ((containerWidth - gapsWidth) / widthAtTarget) * targetRowHeight;

    const items: JustifiedItem[] = [];
    let widthSum = 0;
    for (let index = start; index < end; index += 1) {
      const isLast = index === end - 1;
      const raw = ratios[index] * rowHeight;
      // 满行的末项吸收舍入余量,保证整行总宽像素级精确 —— 逐项四舍五入的
      // 误差会累积成 1~2px 的缝或溢出。
      const width =
        isLast && !isWidow
          ? containerWidth - gapsWidth - widthSum
          : Math.round(raw);
      widthSum += width;
      items.push({ index, width });
    }

    rows.push({ height: Math.round(rowHeight), items, isWidow });
    start = end;
  }

  return rows;
}
