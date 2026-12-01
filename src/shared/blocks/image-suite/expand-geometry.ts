/**
 * Expand Image 的几何 —— 目标画布尺寸、画布内位图的落位与夹取。
 *
 * 与 UI 分开的理由:这几条式子是整个工具面的语义核心(用户拖到哪、扩到多大、
 * 最终交给模型的那张合成图长什么样全由它们决定),而它们是纯函数,值得单独
 * 被钉住。
 *
 * | 比例档 | 输出尺寸 | 位图占比 |
 * |---|---|---|
 * | Original | 2742×1567 | 宽高同为 1/2.04 |
 * | 16:9 | 2785×1567 | **高**为 1/2.04(框比图更扁,高是紧的那一边) |
 * | 9:16 | 2742×4096 | **宽**为 1/2.04;高被 canvasLimit 夹住(未夹前 4874) |
 *
 * 归纳出的规则:扩展倍率 s 作用在**紧的那一条边**上 —— 目标框比源图更宽时
 * 卡高、更竖时卡宽。等价说法:输出框 = 「把源图放大 s 倍后,能装下它的最小
 * (见 tests)。
 *
 * 现行为改对。
 */

export interface Size {
  width: number;
  height: number;
}

/** 位图在输出框内的归一化落位:0 = 贴左/贴上,1 = 贴右/贴下,0.5 = 居中。 */
export interface Offset {
  x: number;
  y: number;
}

/** 比例档的值:`null` = Original(跟随源图比例)。 */
export type RatioValue = number | null;

export const EXPAND_MIN = 100;
export const EXPAND_MAX = 300;

/** 合成图长边上限:再大只是白白撑大上传体积,供应商侧一律会缩。 */
export const COMPOSITE_MAX_EDGE = 2560;

export const CENTERED: Offset = { x: 0.5, y: 0.5 };

/**
 * `Math.max(3*round(sourceWidth), 3*round(sourceHeight), 4096)`,两边同值)。
 */
export function canvasLimit(natural: Size): Size {
  const edge = Math.max(
    3 * Math.max(1, Math.round(natural.width)),
    3 * Math.max(1, Math.round(natural.height)),
    4096
  );
  return { width: edge, height: edge };
}

/**
 * `min(limit, max(1, round(source), round(size)))`)。上下限都要 —— 只夹上限
 * 会放过「画布比源图还小」的手填值。逐边独立夹,超限时画布形状会变
 */
export function clampCanvas(natural: Size, size: Size): Size {
  const limit = canvasLimit(natural);
  return {
    width: Math.min(
      limit.width,
      Math.max(1, Math.round(natural.width), Math.round(size.width))
    ),
    height: Math.min(
      limit.height,
      Math.max(1, Math.round(natural.height), Math.round(size.height))
    ),
  };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

export const clampOffset = (offset: Offset): Offset => ({
  x: clamp01(offset.x),
  y: clamp01(offset.y),
});

export const clampExpand = (value: number) =>
  Math.min(EXPAND_MAX, Math.max(EXPAND_MIN, value));

/**
 * 目标输出尺寸。`expand` 是百分比(100 = 原样,300 = 长边扩到三倍)。
 *
 * 允许小数:面板里手填尺寸时会反解出一个非整数倍率(2000 / 1344 = 148.81%),
 * 若在这里取整,用户填 2000 会得到 2003 —— 那不是他填的数。
 */
export function outputSize(
  natural: Size,
  ratio: RatioValue,
  expand: number
): Size {
  const scale = Math.max(1, expand) / 100;
  if (!natural.width || !natural.height) return { width: 0, height: 0 };
  if (ratio === null) {
    // Original 档同样过夹取:源图长边超 4096/3 时,300% 也会顶到上限。
    return clampCanvas(natural, {
      width: natural.width * scale,
      height: natural.height * scale,
    });
  }
  const imageRatio = natural.width / natural.height;
  // 目标框比源图更扁(ratio 更大)→ 高是紧边;更竖 → 宽是紧边。
  const width =
    ratio >= imageRatio
      ? natural.height * scale * ratio
      : natural.width * scale;
  const height = ratio >= imageRatio ? natural.height * scale : width / ratio;
  // 逐边夹到 max(长边×3, 4096):9:16 拉满时高被夹住、画布变近方形
  return clampCanvas(natural, { width, height });
}

/**
 * 手填尺寸 → 倍率反解。与 `outputSize` 互为逆:填进去的 W×H 再算回来还是
 * 同一个 W×H(舍入误差内),所以面板不必额外记一份「显式尺寸」状态。
 */
export function expandForSize(natural: Size, target: Size): number {
  if (!natural.width || !natural.height) return EXPAND_MIN;
  const imageRatio = natural.width / natural.height;
  const targetRatio = target.width / target.height;
  const scale =
    targetRatio >= imageRatio
      ? target.height / natural.height
      : target.width / natural.width;
  return clampExpand(scale * 100);
}

/**
 * 位图在输出框里的**百分比**落位 —— 画布渲染直接用它,不必测量舞台像素:
 * 框自身靠 `aspect-ratio` + `max-w/h-full` 由浏览器做 contain 收缩,框内一切
 * 用百分比表达就自动跟着走。
 */
export function placementPercent(natural: Size, out: Size, offset: Offset) {
  const width = out.width ? (natural.width / out.width) * 100 : 100;
  const height = out.height ? (natural.height / out.height) * 100 : 100;
  const clamped = clampOffset(offset);
  return {
    width,
    height,
    left: clamped.x * (100 - width),
    top: clamped.y * (100 - height),
  };
}

/**
 * 拖拽落点 → 归一化偏移。`delta` 是本次拖拽的 CSS 位移,`frame` 是拖拽开始
 * 时框的像素尺寸;自由行程为 0(位图与框等大)时偏移恒 0.5,不除零。
 */
export function offsetAfterDrag(
  start: Offset,
  delta: { x: number; y: number },
  frame: Size,
  natural: Size,
  out: Size
): Offset {
  const percent = placementPercent(natural, out, start);
  const freeX = (frame.width * (100 - percent.width)) / 100;
  const freeY = (frame.height * (100 - percent.height)) / 100;
  return clampOffset({
    x: freeX > 0.5 ? start.x + delta.x / freeX : 0.5,
    y: freeY > 0.5 ? start.y + delta.y / freeY : 0.5,
  });
}

/** 合成用的像素坐标(位图按原始像素落在输出画布上)。 */
export function compositeRect(
  natural: Size,
  out: Size,
  offset: Offset
): { x: number; y: number; scale: number; canvas: Size } {
  const longest = Math.max(out.width, out.height);
  const scale = longest > COMPOSITE_MAX_EDGE ? COMPOSITE_MAX_EDGE / longest : 1;
  const canvas = {
    width: Math.max(1, Math.round(out.width * scale)),
    height: Math.max(1, Math.round(out.height * scale)),
  };
  const drawn = {
    width: natural.width * scale,
    height: natural.height * scale,
  };
  const clamped = clampOffset(offset);
  return {
    x: clamped.x * (canvas.width - drawn.width),
    y: clamped.y * (canvas.height - drawn.height),
    scale,
    canvas,
  };
}

export function hasExpansion(natural: Size, out: Size): boolean {
  if (!natural.width || !natural.height) return false;
  return out.width > natural.width + 1 || out.height > natural.height + 1;
}
