'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

import { AssetCard, type AssetCardMenuActions } from './asset-card';
import {
  buildGridLayout,
  visibleSegmentRange,
  type AssetPreviewLayout,
  type GridLayout,
} from './asset-grid-layout';
import {
  assetIdsInRect,
  MARQUEE_THRESHOLD_PX,
  rectFromPoints,
  type MarqueeRect,
} from './asset-marquee';

const DEFAULT_COLUMNS = 4;
/** 必须与行内 className 里的 gap-0.5(2px)一致。 */
const GRID_GAP = 2;
/**
 * 组头段高度:原 `py-2`(16px)+ 12px 文本在继承 1.5 行高下的 18px。段流布局把
 * 间距全部转译成显式偏移,所以这里渲染也显式定高 + items-center —— 常量即真相,
 * 与真实渲染高度差 1px 都会按组数累积成组头压行。
 */
const HEADER_HEIGHT = 34;
/** 组与组之间的垂直间距(原组容器 mb-4)。 */
const GROUP_GAP = 16;
/**
 * 视口外上下各多渲染这么多像素。按像素不按行数:行高随缩放档(列数)与容器宽
 * 大幅波动,按行数配平会在最小档几乎没有预渲染、最大档白白多挂两屏。
 */
const OVERSCAN_PX = 400;

/** 同一时刻只许开一个浮层:两个叠在同一张卡上会互相盖住。 */
type OpenPopover = { id: string; menu: 'use' | 'more' };

function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}

/**
 * 一行是否算「首屏」(LQW-208):行顶落在网格首屏可视高度之内。
 *
 * `foldPx` = 滚动容器可视高度 − 网格顶边在滚动内容里的偏移,即滚动位置为 0
 * 时网格露出来的那一截高度;它与当前 scrollTop 无关(两者都在内容坐标系)。
 * 未量到(≤ 0)一律判否 —— 退回懒加载,与引入前同形。
 *
 * 只看首屏、不看 overscan:overscan 那 400px 是预渲染,不是可见,给它们
 * 高优先级只会跟真正可见的卡抢带宽。
 */
export function isAboveFold(segmentTop: number, foldPx: number): boolean {
  return foldPx > 0 && segmentTop < foldPx;
}

/**
 * 与视口相交的段区间(含 overscan)。滚动/视口变高/布局重建都会重算,但
 * 区间没变时返回原引用 —— 滚动事件逐像素来,重渲只在跨过段边界时发生。
 *
 * 顺带量出 `foldPx`(见 `isAboveFold`);值不变时同样不触发重渲。
 */
function useVisibleRange(
  scrollRef: React.RefObject<HTMLElement | null>,
  gridRef: React.RefObject<HTMLElement | null>,
  layout: GridLayout<AssetLibraryItem>
): { range: readonly [number, number]; foldPx: number } {
  const [range, setRange] = useState<readonly [number, number]>([0, -1]);
  const [foldPx, setFoldPx] = useState(0);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) {
      // 没拿到滚动源(不该发生)就整层全渲染 —— 宁可退回全量,不可白屏。
      setRange([0, layout.segments.length - 1]);
      return;
    }

    const update = () => {
      const grid = gridRef.current;
      if (!grid) return;
      /*
       * grid 顶边在滚动内容坐标系里的位置:两个 rect 之差 + 当前 scrollTop。
       * grid 和滚动容器之间隔着 aria-busy 包装层等结构,不能假设 offsetParent
       * 链,rect 差法对中间结构免疫。
       */
      const gridTop =
        grid.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      const next = visibleSegmentRange(
        layout.segments,
        scroller.scrollTop - gridTop - OVERSCAN_PX,
        scroller.scrollTop - gridTop + scroller.clientHeight + OVERSCAN_PX
      );
      setRange((prev) =>
        prev[0] === next[0] && prev[1] === next[1] ? prev : next
      );
      // 同值 setState 不重渲;取整避免亚像素抖动反复触发。
      setFoldPx(Math.max(0, Math.round(scroller.clientHeight - gridTop)));
    };

    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [scrollRef, gridRef, layout]);

  return { range, foldPx };
}

/** 拖框进行中的全部状态。放 ref 不放 state:每一次 pointermove 都变。 */
interface MarqueeDrag {
  originX: number;
  originY: number;
  /** 位移是否已越过阈值 —— 没越过就还是一次普通点击。 */
  moved: boolean;
  /** 按下那一刻已经选中的 id。回缩框时这些不能被取消:用户不是靠这次拖框选中它们的。 */
  baseline: ReadonlySet<string>;
  /** 上一帧框到的 id,用来算增量(进框 → 选上,出框 → 取消)。 */
  hits: Set<string>;
}

/**
 * 框选交互。
 *
 * 命中是**实时增减**的:框划过去就选上,回缩就取消(只取消这次框进来的,见
 * `baseline`)——与文件管理器一致。增量只发变化的那几个 id,
 * `onToggleSelectMany` 收到的是绝对目标态,所以重复/乱序都幂等。
 *
 * 拖完那一下的 click 必须吞掉:卡片上铺着一个「打开详情」的透明钮,不吞的话
 * 每次框选结束都会顺手弹开一个详情弹层。
 */
function useMarqueeSelection(
  containerRef: React.RefObject<HTMLDivElement | null>,
  layout: GridLayout<AssetLibraryItem>,
  selected: ReadonlySet<string>,
  onToggleSelectMany: (ids: string[], checked: boolean) => void
) {
  const [rect, setRect] = useState<MarqueeRect | null>(null);
  const dragRef = useRef<MarqueeDrag | null>(null);
  const suppressClickRef = useRef(false);
  // move/up 回调挂在 window 上、活得比一次渲染长,读最新值要走 ref。
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const applyRef = useRef(onToggleSelectMany);
  applyRef.current = onToggleSelectMany;

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // 左键、非触摸笔势;右键要留给上下文菜单。
      if (event.button !== 0) return;
      const container = containerRef.current;
      if (!container) return;

      /*
       * 卡内控件(☐ / ⋮ / ☆ / Use)与浮层上按下是要点它们,不起框。唯一放行的
       * 交互元素是那个铺满卡片的「打开详情」透明钮 —— 它盖住了整张卡,不放行
       * 就等于只能在 2px 的行缝里起框。
       */
      const interactive = (event.target as HTMLElement).closest(
        'button, input, a, [role="menu"], [role="dialog"]'
      );
      if (
        interactive &&
        interactive.getAttribute('data-testid') !== 'asset-card-open'
      ) {
        return;
      }

      const bounds = container.getBoundingClientRect();
      dragRef.current = {
        originX: event.clientX - bounds.left,
        originY: event.clientY - bounds.top,
        moved: false,
        baseline: new Set(selected),
        hits: new Set(),
      };

      const handleMove = (moveEvent: PointerEvent) => {
        const drag = dragRef.current;
        const element = containerRef.current;
        if (!drag || !element) return;
        // 每一帧重新取 rect:拖到边缘时滚动容器会动,用按下那刻的 rect 算
        // 会让框和指针逐渐脱节。
        const live = element.getBoundingClientRect();
        const x = moveEvent.clientX - live.left;
        const y = moveEvent.clientY - live.top;

        if (!drag.moved) {
          if (
            Math.abs(x - drag.originX) < MARQUEE_THRESHOLD_PX &&
            Math.abs(y - drag.originY) < MARQUEE_THRESHOLD_PX
          ) {
            return;
          }
          drag.moved = true;
        }

        const next = rectFromPoints(drag.originX, drag.originY, x, y);
        setRect(next);

        const hits = new Set(assetIdsInRect(layoutRef.current, next));
        const added = [...hits].filter((id) => !drag.hits.has(id));
        const removed = [...drag.hits].filter(
          // 按下前就选中的不撤 —— 那不是这次框选的战果。
          (id) => !hits.has(id) && !drag.baseline.has(id)
        );
        drag.hits = hits;
        if (added.length > 0) applyRef.current(added, true);
        if (removed.length > 0) applyRef.current(removed, false);
      };

      const handleUp = () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleUp);
        // 真拖过才吞 click:纯点击(没越过阈值)必须原样放行,否则卡片点不开。
        suppressClickRef.current = dragRef.current?.moved === true;
        dragRef.current = null;
        setRect(null);
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleUp);
    },
    [containerRef, selected]
  );

  const onClickCapture = useCallback((event: React.MouseEvent) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.stopPropagation();
    event.preventDefault();
  }, []);

  return { rect, onPointerDown, onClickCapture };
}

/**
 * 资产网格 —— justified 行式布局 + 月份分组 + 行级虚拟化。
 *
 * 几何全部来自 `buildGridLayout`(纯函数,前缀和段流);这里只二分出可视区间、
 * 把区间内的段绝对定位画出来。容器高度恒等于全量 totalHeight,滚动条长度与
 * 全量渲染一致。「Load the rest」一次 300 张的量级下,DOM 里稳定只有几十张卡。
 *
 * 硬规则:含 leading 生成占位格的行**无条件常驻**,不参与窗口裁剪 ——
 * LiveGenerationCell 的 job 订阅活在自身 effect 里,滚出视口被卸载就等于退订,
 * completed 事件丢了那一格永远不落地。
 */
export const AssetGrid = memo(function AssetGrid({
  items,
  leadingCells = [],
  selected,
  selectionMode = false,
  columns = DEFAULT_COLUMNS,
  previewLayout = 'mixed-grid',
  menuActions,
  scrollRef,
  onToggleSelect,
  onToggleSelectMany,
  onSelectRange,
  onToggleFavorite,
  onOpenDetail,
}: {
  items: AssetLibraryItem[];
  /**
   * 网格首部的进行中/结果占位格,每个元素占一个 4:3 格(multi-model 一次
   */
  leadingCells?: React.ReactNode[];
  /**
   * 只读:`useAssetSelection` 给出的就是 `ReadonlySet`。收窄成可变 `Set` 等于
   * 邀请调用方 `.add()` 一下 —— 值改到了、React 不知道,屏幕不动,下一次真正的
   * setState 又把这次「生效过」的勾选抹掉。
   */
  selected: ReadonlySet<string>;
  /**
   * 多选态:每张卡片的控件层恒显,不等 hover。原样透传给 `AssetCard` ——
   * 网格自己不用它,但触屏上没有 hover,这是那四个控件唯一的出场机会。
   */
  selectionMode?: boolean;
  /** 缩放滑块给出的目标列数(卡宽 = 容器宽/列数,随容器自适应)。 */
  columns?: number;
  /** View Mode 的三档排布;mixed-grid = justified,另两档 = 等宽方格。 */
  previewLayout?: AssetPreviewLayout;
  /** 卡片 ⋮ 菜单的那一整包;见 `AssetCardMenuActions`。 */
  menuActions?: AssetCardMenuActions;
  /** 装配层的滚动容器 —— 虚拟化的视口来源,与翻页监听共用同一个元素。 */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onToggleSelect: (id: string) => void;
  onToggleSelectMany: (ids: string[], checked: boolean) => void;
  /**
   * shift 连选:闭区间 [anchor, target] 加选。anchor 由本组件自己记(它才知道
   * 上一次点的是哪一张),线性顺序也由本组件给(网格序 = 月份分组拍平后的序)——
   * 装配层只要把 `useAssetSelection.selectRange` 接上来。
   */
  onSelectRange?: (
    anchorId: string,
    targetId: string,
    orderedIds: readonly string[]
  ) => void;
  /** 绝对目标态,不是翻转 —— 对齐 `mutations.setFavorite([id], value)`。 */
  onToggleFavorite: (id: string, next: boolean) => void;
  onOpenDetail?: (id: string) => void;
}) {
  const [containerRef, containerWidth] = useContainerWidth<HTMLDivElement>();
  const [openPopover, setOpenPopover] = useState<OpenPopover | null>(null);

  const layout = useMemo(
    () =>
      buildGridLayout<AssetLibraryItem>(items, {
        containerWidth,
        columns,
        previewLayout,
        gap: GRID_GAP,
        headerHeight: HEADER_HEIGHT,
        groupGap: GROUP_GAP,
        // 布局只关心几个格子,不关心格子里渲染什么 —— 内容变化(生成进度)
        // 不触发整层重排。
        leadingCellCount: leadingCells.length,
      }),
    [items, containerWidth, columns, previewLayout, leadingCells.length]
  );
  const { range, foldPx } = useVisibleRange(scrollRef, containerRef, layout);

  const marquee = useMarqueeSelection(
    containerRef,
    layout,
    selected,
    onToggleSelectMany
  );

  /**
   * shift 连选的锚点 = 上一次**不带 shift** 勾选的那张卡。存 ref 不存 state:
   * 它不参与渲染,进 state 只会让每次勾选多重渲一整屏。
   */
  const anchorRef = useRef<string | null>(null);
  /** 网格线性序(月份分组拍平)。shift 区间就在这个序上取。 */
  const orderedIds = useMemo(() => items.map((item) => item.id), [items]);

  const handleToggleSelect = useCallback(
    (id: string, shiftKey: boolean) => {
      const anchor = anchorRef.current;
      if (shiftKey && anchor && anchor !== id && onSelectRange) {
        // 区间加选不动锚点:连续 shift 点击是「从同一个锚点重新拉一段」,
        // 每次把锚点挪到刚点的那张,就变成了逐段接龙,与浏览器/文件管理器相反。
        onSelectRange(anchor, id, orderedIds);
        return;
      }
      anchorRef.current = id;
      onToggleSelect(id);
    },
    [onSelectRange, onToggleSelect, orderedIds]
  );

  if (items.length === 0 && leadingCells.length === 0) {
    return (
      <div ref={containerRef}>
        <p className="py-12 text-center text-[13px] text-[#5c6166]">
          Nothing here yet — what you create shows up in this panel.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="grid"
      aria-label="Assets"
      className="relative"
      style={{ height: layout.totalHeight }}
      onPointerDown={marquee.onPointerDown}
      onClickCapture={marquee.onClickCapture}
    >
      {layout.segments.map((segment, segmentIndex) => {
        const inRange = segmentIndex >= range[0] && segmentIndex <= range[1];

        if (segment.kind === 'header') {
          if (!inRange) return null;
          const selectedCount = segment.groupIds.filter((id) =>
            selected.has(id)
          ).length;
          return (
            <label
              key={`header-${segment.groupKey}`}
              className="absolute inset-x-0 flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[#9ba1a6]"
              style={{ top: segment.top, height: segment.height }}
            >
              <GroupSelectCheckbox
                groupKey={segment.groupKey}
                groupLabel={segment.label}
                total={segment.groupIds.length}
                selectedCount={selectedCount}
                onChange={(checked) =>
                  onToggleSelectMany(segment.groupIds, checked)
                }
              />
              {segment.label}
            </label>
          );
        }

        if (!inRange && !segment.hasLeading) return null;
        const priority = isAboveFold(segment.top, foldPx);
        return (
          <div
            key={`row-${segmentIndex}`}
            role="row"
            className="absolute inset-x-0 flex gap-0.5"
            style={{ top: segment.top, height: segment.height }}
          >
            {segment.cells.map((cell) => {
              const entry = cell.entry;
              if (entry.kind === 'leading') {
                return (
                  <div
                    key={`leading-${entry.cellIndex}`}
                    role="gridcell"
                    style={{ width: cell.width, height: segment.height }}
                    className="shrink-0 overflow-hidden rounded-[12px]"
                  >
                    {leadingCells[entry.cellIndex]}
                  </div>
                );
              }
              const id = entry.item.id;
              return (
                <AssetCard
                  key={id}
                  item={entry.item}
                  width={cell.width}
                  height={segment.height}
                  // Original Ratio 档 = 完整显示留边;另两档格子形状本就贴合
                  // 或有意裁切,cover 才不露缝。
                  fit={previewLayout === 'original-ratio' ? 'contain' : 'cover'}
                  priority={priority}
                  selected={selected.has(id)}
                  selectionMode={selectionMode}
                  useMenuOpen={
                    openPopover?.id === id && openPopover.menu === 'use'
                  }
                  cardMenuOpen={
                    openPopover?.id === id && openPopover.menu === 'more'
                  }
                  menuActions={menuActions}
                  onToggleSelect={handleToggleSelect}
                  onToggleFavorite={onToggleFavorite}
                  onOpenDetail={onOpenDetail}
                  onUseMenuOpenChange={(open) =>
                    setOpenPopover(open ? { id, menu: 'use' } : null)
                  }
                  onCardMenuOpenChange={(open) =>
                    setOpenPopover(open ? { id, menu: 'more' } : null)
                  }
                />
              );
            })}
          </div>
        );
      })}

      {/*
        选框本体。`pointer-events-none` 是硬要求:框跟着指针走,它挡在指针底下
        的那一刻,hover 态与 pointermove 的 target 都会变成框自己。
      */}
      {marquee.rect && (
        <div
          data-testid="asset-marquee"
          aria-hidden="true"
          className="pointer-events-none absolute z-40 rounded-[4px] border border-[#fb23c2] bg-[#fb23c2]/15"
          style={{
            left: marquee.rect.left,
            top: marquee.rect.top,
            width: marquee.rect.width,
            height: marquee.rect.height,
          }}
        />
      )}
    </div>
  );
});

/**
 * 月份组头的复选框。
 *
 * 可访问名是 `Select 18 loaded in July` 而不是可见文案暗示的「全选 July」——
 * 跨页全选是假的:这里能勾到的只有**已经加载进来的**那些,七月还没翻到的页
 * 一条也不在里面。可见文案保持 `July`(几何零变化),屏幕阅读器听到的是实话。
 *
 * `indeterminate` 只有 DOM 属性、没有 HTML 属性,React 不会替我们设,必须提交后
 * 自己写。少了它,半选的组头长得和「一条没选」一模一样,用户按下去以为是全选,
 * 实际拿到的是「取消这组已选的那几条」。
 */
function GroupSelectCheckbox({
  groupKey,
  groupLabel,
  total,
  selectedCount,
  onChange,
}: {
  groupKey: string;
  groupLabel: string;
  total: number;
  selectedCount: number;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const allSelected = total > 0 && selectedCount === total;
  const someSelected = selectedCount > 0 && !allSelected;

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = someSelected;
  }, [someSelected]);

  return (
    <input
      ref={ref}
      type="checkbox"
      data-testid={`asset-group-select-${groupKey}`}
      aria-label={`Select ${total} loaded in ${groupLabel}`}
      checked={allSelected}
      onChange={() => onChange(!allSelected)}
      className="size-4 cursor-pointer accent-[#fb23c2]"
    />
  );
}

/**
 * 加载骨架。
 *
 * 现在把它放回它该在的位置。
 */
export function AssetGridSkeleton() {
  return (
    <div
      data-testid="asset-grid-skeleton"
      className="grid grid-cols-3 gap-px"
      aria-hidden="true"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="aspect-[4/3] animate-pulse bg-[#101112]" />
      ))}
    </div>
  );
}
