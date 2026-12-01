'use client';

/**
 * Expand Image 的画布 —— 选图之后 `Choose an image to expand` 卡的内容。
 *
 * - 舞台高 280px、圆角 12、1px 虚线边;里面是**按输出比例 contain 收缩的框**,
 *   框底铺 20px 棋盘格(四段 45° 线性渐变,rgba 白 8%)——格子露出来的部分
 *   就是待补的画幅。
 * - 位图绝对定位在框内,`cursor: move` 可拖,且被夹在框内(拖到头就是 0/1)。
 *   换比例、换图一律回正中。
 * - 悬停时框右上角浮出三枚 32×32 圆角钮(gap 2、bg 黑 95%):
 *   `Expand preview` / `Replace` / `Remove`。
 * - 框下是一条 100%–300% 的滑杆(左侧已填段品牌粉、18px 白色圆钮),
 *   两端标注 `100%` / `300%`。100% = 不扩,此时提交钮置灰。
 */

import { useRef, useState } from 'react';
import { RefreshCw, Trash2, ZoomIn } from 'lucide-react';

import {
  EXPAND_MAX,
  EXPAND_MIN,
  offsetAfterDrag,
  placementPercent,
  type Offset,
  type Size,
} from './expand-geometry';

const CHECKERBOARD = {
  backgroundColor: '#0a0b0c',
  backgroundImage: [
    'linear-gradient(45deg, rgba(237,238,240,0.08) 25%, transparent 25%)',
    'linear-gradient(-45deg, rgba(237,238,240,0.08) 25%, transparent 25%)',
    'linear-gradient(45deg, transparent 75%, rgba(237,238,240,0.08) 75%)',
    'linear-gradient(-45deg, transparent 75%, rgba(237,238,240,0.08) 75%)',
  ].join(', '),
  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
  backgroundSize: '20px 20px',
} as const;

const TOOL_BUTTON =
  'flex size-8 cursor-pointer items-center justify-center rounded-[10px] bg-black/95 text-white transition-colors hover:bg-black active:bg-black/80';

const STAGE_HEIGHT = 280;

export function ExpandCanvas({
  src,
  natural,
  out,
  offset,
  expand,
  showHint = false,
  expandDisabled = false,
  onOffsetChange,
  onExpandChange,
  onDragStart,
  onPreview,
  onReplace,
  onRemove,
}: {
  src: string;
  /** 源图原始像素;还没加载出来时传 0,画布退化为空框。 */
  natural: Size;
  out: Size;
  offset: Offset;
  expand: number;
  /** 首次选图的「拖图调位置」提示气泡(工作台按 localStorage 守门)。 */
  showHint?: boolean;
  /**
   * 手填了 Width/Height(纯自定义尺寸)时倍率滑杆熄火 —— 画幅由那对数字
   * targetRatio==='custom' 且未选社交版位)。
   */
  expandDisabled?: boolean;
  onOffsetChange: (offset: Offset) => void;
  onExpandChange: (expand: number) => void;
  /** 用户开始拖位图(工作台用它立刻收掉提示气泡)。 */
  onDragStart?: () => void;
  onPreview: () => void;
  onReplace: () => void;
  onRemove: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startOffset: Offset;
    startX: number;
    startY: number;
    frame: Size;
  } | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);

  const ready = natural.width > 0 && natural.height > 0 && out.width > 0;
  const percent = placementPercent(natural, out, offset);
  const filled =
    ((expand - EXPAND_MIN) / (EXPAND_MAX - EXPAND_MIN)) * 100;

  const beginDrag = (event: React.PointerEvent<HTMLImageElement>) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startOffset: offset,
      startX: event.clientX,
      startY: event.clientY,
      frame: { width: rect.width, height: rect.height },
    };
    setDragging(true);
    onDragStart?.();
  };

  const moveDrag = (event: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    onOffsetChange(
      offsetAfterDrag(
        drag.startOffset,
        { x: event.clientX - drag.startX, y: event.clientY - drag.startY },
        drag.frame,
        natural,
        out
      )
    );
  };

  const endDrag = (event: React.PointerEvent<HTMLImageElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div>
      <div
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className="relative flex h-[280px] w-full items-center justify-center overflow-hidden rounded-[12px] border border-dashed border-white/[0.08] bg-black/25"
      >
        {/*
          contain 收缩纯 CSS 表达:舞台高定值 280px,于是框宽 =
          min(舞台宽, 280 × 比例),高由 aspect-ratio 反推,必 ≤ 280。
          用 aspect-ratio + max-width 那种写法在被 max 夹住时不会回算另一边,
          会拉变形 —— 这里给的是**定宽**,不踩那条。
        */}
        <div
          ref={frameRef}
          className="relative h-auto overflow-hidden"
          style={{
            ...CHECKERBOARD,
            width: ready
              ? `min(100%, ${((STAGE_HEIGHT * out.width) / out.height).toFixed(2)}px)`
              : '100%',
            aspectRatio: ready ? `${out.width} / ${out.height}` : undefined,
            height: ready ? undefined : '100%',
          }}
        >
          {/*
            位图按百分比自由定位并可拖拽,next/image 的布局包装会把它钉死。
            `ready` 之前不画:原始像素还没量出来时框只能退化成整块舞台,
            此时把位图铺成 100%×100% 会先闪一帧被拉变形的图。
          */}
          {ready && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt="Image to expand"
              draggable={false}
              onPointerDown={beginDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute select-none shadow-[0_10px_40px_rgba(0,0,0,0.18)]"
              style={{
                left: `${percent.left}%`,
                top: `${percent.top}%`,
                width: `${percent.width}%`,
                height: `${percent.height}%`,
                touchAction: 'none',
                cursor: dragging ? 'grabbing' : 'move',
              }}
            />
          )}
        </div>

        {/*
          3 秒自动消失且每浏览器只出一次 —— localStorage 守门在工作台)。
        */}
        {showHint && (
          <div className="pointer-events-none absolute top-[10px] left-1/2 z-30 flex -translate-x-1/2 flex-col items-center">
            <div className="rounded-[8px] bg-[#edeef0] px-[10px] py-[6px] text-center text-[13px] leading-[20px] font-medium whitespace-nowrap text-[#1c2024] shadow-[0_8px_24px_rgba(0,0,0,0.20)]">
              Drag the image to adjust the position
            </div>
            <div className="h-0 w-0 border-x-[6px] border-t-[5px] border-x-transparent border-t-[#edeef0]" />
          </div>
        )}

        <div
          className={`absolute top-[4px] right-[4px] z-10 flex gap-[2px] transition-all duration-200 ease-out ${
            hover
              ? 'pointer-events-auto translate-y-0 opacity-100'
              : 'pointer-events-none -translate-y-1 opacity-0'
          }`}
        >
          <button
            type="button"
            aria-label="Expand preview"
            onClick={onPreview}
            className={TOOL_BUTTON}
          >
            <ZoomIn size={16} />
          </button>
          <button
            type="button"
            aria-label="Replace"
            onClick={onReplace}
            className={TOOL_BUTTON}
          >
            <RefreshCw size={16} />
          </button>
          <button
            type="button"
            aria-label="Remove"
            onClick={onRemove}
            className={TOOL_BUTTON}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      <div
        className={`mt-1 rounded-[12px] border border-white/[0.06] bg-black/20 px-3 py-2.5 ${
          expandDisabled ? 'opacity-60' : ''
        }`}
      >
        <input
          type="range"
          aria-label="Expand amount"
          min={EXPAND_MIN}
          max={EXPAND_MAX}
          step={1}
          disabled={expandDisabled}
          value={Math.round(expand)}
          onChange={(event) => {
            if (!expandDisabled) onExpandChange(Number(event.target.value));
          }}
          className="h-[6px] w-full cursor-pointer appearance-none rounded-full outline-none disabled:cursor-not-allowed [&::-moz-range-thumb]:size-[18px] [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#d6e1ff]/20 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-[18px] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#d6e1ff]/20 [&::-webkit-slider-thumb]:bg-white"
          style={{
            background: `linear-gradient(to right, #ff3bcd 0%, #ff3bcd ${filled}%, rgba(255,255,255,0.15) ${filled}%, rgba(255,255,255,0.15) 100%)`,
          }}
        />
        <div className="mt-1.5 flex justify-between text-[11px] text-[#5c6166]">
          <span>{EXPAND_MIN}%</span>
          <span>{EXPAND_MAX}%</span>
        </div>
      </div>
    </div>
  );
}
