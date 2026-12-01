'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import { cn } from '@/shared/lib/utils';

/**
 * 资产库全部菜单/浮层的定位底座(Filters 面板、⋮ 卡片菜单、范围下拉、标签选择器)。
 *
 * **为什么手写而不是复用现成件**:已把 `src/shared/components/ui/` 全目录过了一遍
 * ——里面没有 popover.tsx,`@radix-ui/react-popover` 也不在 package.json 的依赖里
 * (只有 dialog / dropdown-menu / hover-card / select 这几个 Radix 包)。
 * `dropdown-menu.tsx` 看着像,但它把 role 与键盘语义一起焊死成 menu/menuitem,
 * Filters 面板里是三组 `menuitemradio` 加一个 `Clear filters` 按钮,套进去要么
 * 语义错要么处处 `asChild` 打补丁;`infinite-slider.tsx` 是跑马灯不是滑块。
 * 于是照方案 §3.1 指定的先例 `home/all-tools-popover.tsx:40-56` 扩写这一个底座:
 * 真模态(详情/建集合/删除确认)仍然一律走 Radix Dialog,不在这里重造焦点陷阱。
 *
 * **必须 `position: fixed`,不能 absolute**:卡片根是 `overflow-hidden`、网格祖先是
 * `overflow-y-auto`,absolute 浮层会连 X 轴一起被裁掉。fixed 不受祖先 overflow 影响,
 * 只怕祖先建立了包含块(transform / filter / backdrop-filter / will-change / contain)
 * ——已 grep 过 asset-grid / asset-card / suite-shell 与 (app)/layout,资产库这条
 * 祖先链上零命中,唯一的 transform 在侧栏高亮条上,不在链上。
 *
 * **不 portal 到 body**:方案 §3.7 的结构性护栏是「今后所有资产库 e2e 一律
 * `getByTestId('asset-library').getByRole(...)`」。portal 会把浮层挪出这个子树,
 * 那条护栏当场失效。fixed 已经解决了裁剪问题,portal 只剩坏处。
 */

/** 触发钮:可以直接给元素(卡片 ⋮ 从 `event.currentTarget` 拿),也可以给 ref。 */
export type AssetPopoverAnchor =
  | HTMLElement
  | RefObject<HTMLElement | null>
  | null;

export type AssetPopoverSide = 'bottom' | 'top';
export type AssetPopoverAlign = 'start' | 'center' | 'end';

/** 浮层不承担交互语义,只承担定位;role 由调用方按内容给。 */
export type AssetPopoverRole = 'menu' | 'group' | 'dialog' | 'none';

/** 浮层与视口边缘的最小留白。 */
const VIEWPORT_MARGIN = 8;
/** 浮层与触发钮之间的间距。 */
const ANCHOR_GAP = 6;
/** 翻转后仍然放不下时的兜底高度——宁可内部滚动,也不要 0 高的空壳。 */
const MIN_PANEL_HEIGHT = 120;

interface Placement {
  left: number;
  top: number;
  maxHeight: number;
  minWidth: number | undefined;
}

function resolveAnchor(anchor: AssetPopoverAnchor): HTMLElement | null {
  if (!anchor) return null;
  return 'current' in anchor ? anchor.current : anchor;
}

export function AssetAnchoredPopover({
  anchor,
  onClose,
  testId,
  side = 'bottom',
  align = 'end',
  role = 'menu',
  ariaLabel,
  matchAnchorWidth = false,
  className,
  width,
  gap = ANCHOR_GAP,
  children,
}: {
  anchor: AssetPopoverAnchor;
  /** 关闭意图(Esc / 点外部 / 祖先滚动)。开关态由调用方持有:关就别渲染本组件。 */
  onClose: () => void;
  /** testid,例如 asset-lib-filters-panel / asset-card-menu。 */
  testId: string;
  side?: AssetPopoverSide;
  align?: AssetPopoverAlign;
  role?: AssetPopoverRole;
  ariaLabel?: string;
  /** 范围下拉这类「浮层要和触发钮一样宽」的场景。 */
  matchAnchorWidth?: boolean;
  /**
   * 覆盖尺寸/层级。默认 `z-30`(方案 §3.5:卡片覆盖层 z-10,浮层必须压在它们
   * 之上)。开在 Radix Dialog(z-50)内部时调用方传 `z-[60]`。
   */
  className?: string;
  width?: number;
  gap?: number;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  const place = useCallback(() => {
    const anchorElement = resolveAnchor(anchor);
    const panel = panelRef.current;
    if (!anchorElement || !panel) return;

    const anchorRect = anchorElement.getBoundingClientRect();
    // 量的是浮层的自然尺寸:首帧以 visibility:hidden 渲染在 (0,0),布局已经算完,
    // 所以这里读到的宽高就是最终宽高;useLayoutEffect 在绘制前跑完,用户看不到中间态。
    const panelRect = panel.getBoundingClientRect();

    const spaceBelow =
      window.innerHeight - anchorRect.bottom - gap - VIEWPORT_MARGIN;
    const spaceAbove = anchorRect.top - gap - VIEWPORT_MARGIN;

    // 首选边放不下、且另一边更宽敞时才翻转——只要放得下就不翻,避免浮层
    // 在几像素的抖动里上下跳。
    const flipped =
      side === 'bottom'
        ? panelRect.height > spaceBelow && spaceAbove > spaceBelow
        : panelRect.height > spaceAbove && spaceBelow > spaceAbove;
    const resolvedSide: AssetPopoverSide = flipped
      ? side === 'bottom'
        ? 'top'
        : 'bottom'
      : side;

    const room = resolvedSide === 'bottom' ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(MIN_PANEL_HEIGHT, room);
    const height = Math.min(panelRect.height, maxHeight);
    const top =
      resolvedSide === 'bottom'
        ? anchorRect.bottom + gap
        : anchorRect.top - gap - height;

    const width = matchAnchorWidth
      ? Math.max(panelRect.width, anchorRect.width)
      : panelRect.width;
    const rawLeft =
      align === 'start'
        ? anchorRect.left
        : align === 'end'
          ? anchorRect.right - width
          : anchorRect.left + (anchorRect.width - width) / 2;
    // 先夹右边界再夹左边界:窗口比浮层还窄时,左边界胜出(宁可右侧溢出,
    // 也不能让浮层的起始处跑到视口外——那样连第一行都读不到)。
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rawLeft, window.innerWidth - width - VIEWPORT_MARGIN)
    );

    setPlacement({
      left,
      top,
      maxHeight,
      minWidth: matchAnchorWidth ? anchorRect.width : undefined,
    });
  }, [align, anchor, matchAnchorWidth, side, gap, width]);

  useLayoutEffect(() => {
    // 「渲染 → 量 → 再渲染」这一次级联**就是**定位算法本体:浮层的自然宽高只有
    // 先渲出来才量得到,而不量到它就判不了要不要翻转。useLayoutEffect 在浏览器
    // 绘制前跑完、首帧又是 visibility:hidden,用户看不到中间态。按
    // `suite-shell.tsx:56` 的先例走 inline disable + 理由,新文件不进
    // `eslint-suppressions.json`(方案 §3.2 fe-m12)。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [place]);

  useEffect(() => {
    const anchorElement = resolveAnchor(anchor);

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      // 点触发钮自身交给它的 onClick 去做「再点一次收起」,这里放行,
      // 否则一次点击会先关后开,浮层永远关不掉。
      if (anchorElement?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // 嵌套浮层(标签选择器开在卡片菜单里)时只关最里那层:里层先收到并
      // preventDefault,外层看到 defaultPrevented 就不再跟着关。
      if (event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };

    const handleScroll = (event: Event) => {
      // 浮层自己内部滚动不算「祖先滚了」,否则一滚就自杀。
      if (panelRef.current?.contains(event.target as Node)) return;
      // 定位是一次性量出来的 fixed 坐标,祖先一滚就会脱锚;重新定位需要在
      onClose();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    // capture:true —— 滚动事件不冒泡,只能在捕获阶段拿到祖先滚动容器的那一份。
    document.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('scroll', handleScroll, true);
    };
  }, [anchor, onClose]);

  useLayoutEffect(() => {
    const anchorElement = resolveAnchor(anchor);
    const panel = panelRef.current;
    // 开启时把焦点收进浮层:菜单第一项优先,没有可聚焦项就聚焦面板本身
    // (tabIndex=-1),让 Esc 与 Tab 有明确的起点。preventScroll 避免定位刚
    // 算完就被浏览器的对焦滚动顶偏。
    const focusable = panel?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    (focusable ?? panel)?.focus({ preventScroll: true });

    return () => {
      // 关闭时归还焦点。只在焦点还在浮层里(Esc、或选中某项后浮层被拆)或已经
      // 掉回 body 时才还——用户主动点了别处就别抢他的焦点。
      // 用 layout effect 的 cleanup:它在 DOM 节点被摘掉之前跑,contains 还准。
      const active = document.activeElement;
      const inside = panel?.contains(active) ?? false;
      if (inside || active === null || active === document.body) {
        anchorElement?.focus({ preventScroll: true });
      }
    };
  }, [anchor]);

  return (
    <div
      ref={panelRef}
      data-testid={testId}
      role={role === 'none' ? undefined : role}
      aria-label={ariaLabel}
      tabIndex={-1}
      style={{
        width,
        left: placement?.left ?? 0,
        top: placement?.top ?? 0,
        maxHeight: placement?.maxHeight,
        minWidth: placement?.minWidth,
        // 首帧还没量出坐标,先藏起来:visibility 保留布局(能量到真实宽高),
        // display:none 会量成 0 而让翻转判断永远走不对。
        visibility: placement ? undefined : 'hidden',
      }}
      className={cn(
        'fixed z-30 overflow-y-auto overscroll-contain rounded-[12px] border border-white/[0.08] bg-[#17181a] shadow-xl outline-none',
        className
      )}
    >
      {children}
    </div>
  );
}
