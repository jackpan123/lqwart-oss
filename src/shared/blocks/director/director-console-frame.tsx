'use client';

/**
 * 盖掉整个 suite 外壳),不是嵌在侧栏+顶栏里的普通页面。结构:
 *
 *   [示例横幅 h-12(仅 example)]
 *   [主行 px-2 pb-2]
 *     ├ 聊天列:默认 45vw(钳 380–800),--director-chat-panel-width 变量驱动,
 *     │   自带 header(品牌标→hover 变返回箭头 + 标题)/ 消息滚动区 / 输入区
 *     ├ 8px 拖拽把手(cursor-col-resize,悬停/拖动亮 2px 品牌线;宽度持久化)
 *     └ 编辑器列:自带 tab 栏 h-12(左=三视图切换,右=反馈/undo/redo/画幅/
 *         Preview/Export/积分芯片/Upgrade)+ 内容区(透明,吃 #08090A 底)
 *
 *   集且尺寸统一 16(此前 lucide 线框、13/15 两种尺寸混用)。
 * - **`16:9` 从展示章变成真控件**(Output Ratio 三档弹层)。
 * - **激活 tab 的粉药丸用 framer-motion `layoutId` 滑过去**,不再瞬移。
 * - **三级响应式收纳**:tab 栏自己量左右两段的间隙,窄了就把画幅/Preview/
 *   Export 收成纯图标、再窄把未激活 tab 的文字也收掉 —— 此前是靠
 *   `maxPanelWidth = innerWidth-816` 硬钳聊天列把问题挪走,聊天列因此比
 * - **四条快捷键**:⌘Z / ⌘⇧Z·⌘Y / ⌘⇧E(派发 director:request-export)/
 *   ⌘⇧F(全屏预览)。
 * - 分隔线、分段控件底、积分芯片色值全部换成 css2.css 的 token 真值,
 *   数字过 `Intl.NumberFormat`(3,349 而不是 3349)。
 *
 * 真编辑器与 example 壳共用这一份;移动端(<md)只展示聊天列,编辑器列
 */
import {
  createContext,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';

import { Link, useRouter } from '@/core/i18n/navigation';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { CreditsHistoryModal } from '@/shared/blocks/home/credits-history-modal';
import { OaCreditsGem } from '@/shared/blocks/icons/oa';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { useAppContext } from '@/shared/contexts/app';
import { cn } from '@/shared/lib/utils';

import { DirectorFeedbackDialog } from './director-feedback-dialog';
import {
  DirectorAspectMenu,
  type DirectorOutputRatio,
} from './director-topbar-aspect-menu';
import {
  IconPlayBold,
  IconQuestionMarkBold,
  IconRedoArrowBold,
  IconShot,
  IconStoryboard,
  IconTimeline,
  IconUndoArrowBold,
} from './director-topbar-icons';
import { radialHighlight } from './director-topbar-tokens';
import { DirectorToolButton } from './director-topbar-tool-button';

export const DIRECTOR_VIEW_TABS = [
  { key: 'shot', label: 'Shot', icon: IconShot },
  { key: 'scene', label: 'Scene', icon: IconStoryboard },
  { key: 'timeline', label: 'Timeline', icon: IconTimeline },
] as const;

export type DirectorConsoleView = (typeof DIRECTOR_VIEW_TABS)[number]['key'];

/**
 * 顶栏收纳级别(0/1/2)。Export 位是宿主塞进来的插槽,拿不到 tab 栏自己量出
 * 图标 + tooltip。
 */
export const DirectorToolbarStageContext = createContext(0);

/**
 * `CHAT_MIN_WIDTH=380`、`CHAT_MAX_WIDTH=800`、默认 `clamp(380, .45*innerWidth, 800)`。
 */
const PANEL_WIDTH_KEY = 'lqwart:director:chat-panel-width';
const PANEL_WIDTH_MIN = 380;
const PANEL_WIDTH_MAX = 800;

function defaultPanelWidth() {
  return Math.max(
    PANEL_WIDTH_MIN,
    Math.min(PANEL_WIDTH_MAX, 0.45 * window.innerWidth)
  );
}

function clampPanelWidth(width: number) {
  return Math.max(PANEL_WIDTH_MIN, Math.min(PANEL_WIDTH_MAX, width));
}

export type DirectorConsoleToolbar = {
  /** 画幅章文案(9:16 / 1:1 / 16:9,或反推出的裸宽高)。 */
  aspectLabel: string;
  /** 给了才是可改的真控件;不给(example/只读)退化成 disabled 章。 */
  onAspectChange?: (
    value: DirectorOutputRatio,
    resolution: { width: number; height: number }
  ) => void;
  undoDisabled: boolean;
  onUndo?: () => void;
  redoDisabled: boolean;
  onRedo?: () => void;
  previewDisabled?: boolean;
  onPreview: () => void;
  /** Export 位:真编辑器塞 <DirectorExportButton/>,example 塞禁用钮。 */
  exportSlot: ReactNode;
  /** example 模式下 undo/redo 的 title 提示。 */
  lockedHint?: string;
  hidden?: boolean;
};

function ToolbarDivider() {
  return <div className="mx-1 h-3 w-px shrink-0 bg-[#d6e1ff1f]" />;
}

/**
 * (`gap - 复原所需宽度 >= 56`)才降级 —— 少了这条会在临界宽度上反复横跳。
 */
function useToolbarStage() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const leftRef = useRef<HTMLDivElement | null>(null);
  const rightRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState(0);
  const stageRef = useRef(0);
  /** 每一级下右段的实测宽度,用来估算"降一级要多占多少"。 */
  const widthsRef = useRef<Record<number, number>>({});

  useEffect(() => {
    const container = containerRef.current;
    const left = leftRef.current;
    const right = rightRef.current;
    if (!container || !left || !right) return;

    const measure = () => {
      const leftRect = left.getBoundingClientRect();
      const rightRect = right.getBoundingClientRect();
      const gap = rightRect.left - leftRect.right;
      const current = stageRef.current;
      widthsRef.current[current] = rightRect.width;

      if (gap < 32 && current < 2) {
        stageRef.current = current + 1;
        setStage(current + 1);
        return;
      }
      if (current > 0) {
        const prev = widthsRef.current[current - 1];
        const need = prev ? prev - rightRect.width : 160;
        if (gap - Math.max(0, need) >= 56) {
          stageRef.current = current - 1;
          setStage(current - 1);
        }
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(left);
    observer.observe(right);
    return () => observer.disconnect();
  }, []);

  return { containerRef, leftRef, rightRef, stage };
}

export function DirectorConsoleFrame({
  banner,
  title,
  titleSlot,
  backHref = '/suite/director',
  view,
  onViewChange,
  toolbar,
  chatBody,
  chatFooter,
  chatFooterLocked,
  children,
}: {
  banner?: ReactNode;
  title: string;
  /** 覆盖标题位(真编辑器塞项目切换器);缺省是纯文本标题。 */
  titleSlot?: ReactNode;
  backHref?: string;
  view: DirectorConsoleView;
  onViewChange: (view: DirectorConsoleView) => void;
  toolbar: DirectorConsoleToolbar;
  chatBody: ReactNode;
  chatFooter: ReactNode;
  chatFooterLocked?: boolean;
  children: ReactNode;
}) {
  const { user, credits } = useAppContext();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const pillId = useId();
  const { containerRef, leftRef, rightRef, stage } = useToolbarStage();

  /* ---- 聊天列宽度:变量驱动 + 拖拽 + 持久化 ---- */
  const [panelWidth, setPanelWidth] = useState(PANEL_WIDTH_MAX);
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    /*
     * 挂载时按视口算一次默认宽(45vw),localStorage 里的值过同一只 clamp。
     * useLayoutEffect 在 paint 前冲刷,消掉水合后那帧可见跳变(SSR HTML 里
     * 的首帧是避 hydration mismatch 的标准取舍)。
     */
    const clampNow = () => setPanelWidth((w) => clampPanelWidth(w));
    let initial = defaultPanelWidth();
    try {
      const stored = Number(window.localStorage.getItem(PANEL_WIDTH_KEY));
      if (Number.isFinite(stored) && stored > 0) initial = stored;
    } catch {
      /* storage 不可用时用默认宽。 */
    }
    setPanelWidth(clampPanelWidth(initial));
    window.addEventListener('resize', clampNow);
    return () => window.removeEventListener('resize', clampNow);
  }, []);

  /* 覆盖层盖住 suite 外壳期间,把被盖的侧栏/顶栏设为 inert:
     键盘 Tab 与读屏不再走进看不见的导航(对抗审查实锤)。 */
  useEffect(() => {
    const covered = Array.from(
      document.querySelectorAll<HTMLElement>('[data-console-covered]')
    );
    covered.forEach((el) => {
      el.inert = true;
    });
    return () =>
      covered.forEach((el) => {
        el.inert = false;
      });
  }, []);

  const widthRef = useRef(panelWidth);
  widthRef.current = panelWidth;

  const startResize = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return; // 右键/中键不启动拖拽(否则 pointerup 被上下文菜单吞掉,监听器泄漏)。
    e.preventDefault();
    const pointerId = e.pointerId;
    // 捕获指针(仓库拖拽先例:director-timeline / suite-shell 全都捕获),
    // move/up 只认同一 pointerId —— 第二根手指不搅局。
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(pointerId);
    } catch {
      /* 个别环境不支持 capture,退化为纯 window 监听。 */
    }
    const startX = e.clientX;
    const startWidth = widthRef.current;
    setDragging(true);
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      setPanelWidth(clampPanelWidth(startWidth + ev.clientX - startX));
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragging(false);
      try {
        window.localStorage.setItem(PANEL_WIDTH_KEY, String(widthRef.current));
      } catch {
        /* 持久化失败不影响本次会话。 */
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    // 触摸设备上浏览器把拖动判成滚动手势时发的是 pointercancel,不收就泄漏。
    window.addEventListener('pointercancel', onUp);
  }, []);

  const onDividerKey = useCallback((event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 64 : 16;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = widthRef.current - step;
    else if (event.key === 'ArrowRight') next = widthRef.current + step;
    else if (event.key === 'Home') next = PANEL_WIDTH_MIN;
    else if (event.key === 'End') next = PANEL_WIDTH_MAX;
    if (next === null) return;
    event.preventDefault();
    const clamped = clampPanelWidth(next);
    setPanelWidth(clamped);
    try {
      window.localStorage.setItem(PANEL_WIDTH_KEY, String(clamped));
    } catch {
      /* 同上。 */
    }
  }, []);

  const toolbarRef = useRef(toolbar);
  toolbarRef.current = toolbar;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      const t = toolbarRef.current;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        if (!t.undoDisabled) t.onUndo?.();
        return;
      }
      if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        if (!t.redoDisabled) t.onRedo?.();
        return;
      }
      if (key === 'e' && event.shiftKey) {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent('director:request-export'));
        return;
      }
      if (key === 'f' && event.shiftKey) {
        event.preventDefault();
        if (!t.previewDisabled) t.onPreview();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const creditsLabel = credits
    ? new Intl.NumberFormat('en-US').format(credits.availableCredits)
    : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#08090A]">
      {banner}

      <div className="flex min-h-0 flex-1 overflow-hidden px-2 pb-2">
        {/* 聊天列 */}
        <div
          className="flex min-h-0 min-w-0 flex-1 md:w-[var(--director-chat-panel-width)] md:flex-none md:shrink-0"
          style={
            {
              '--director-chat-panel-width': `${panelWidth}px`,
            } as React.CSSProperties
          }
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex h-14 shrink-0 items-center justify-between py-2 pr-3 pl-1">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <Link
                  href={backHref}
                  aria-label="Back to Director"
                  className={cn(
                    'group relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[43px]',
                    'bg-[#edeef0] transition-[background-color,opacity] duration-150 ease-out',
                    'hover:bg-[#d9edfe26] focus-visible:bg-[#d9edfe26] active:bg-[#d9edfe26]',
                    'active:opacity-[0.82]',
                    'focus-visible:ring-2 focus-visible:ring-[#fb23c2] focus-visible:outline-none'
                  )}
                >
                  <BrandMark
                    size={20}
                    className="relative z-[1] text-[#0c0d0e] transition-opacity duration-150 ease-out group-hover:opacity-0"
                  />
                  <ArrowLeft
                    size={20}
                    className="absolute inset-0 z-[1] m-auto text-[#0c0d0e] opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100"
                  />
                  <span className="pointer-events-none absolute inset-0 rounded-[43px] shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]" />
                </Link>
                {titleSlot ?? (
                  <span className="min-w-0 truncate pl-1.5 text-[14px] font-semibold text-white">
                    {title}
                  </span>
                )}
              </div>
            </div>
            {/*
              `mx-auto flex w-full flex-col overflow-hidden px-3 pt-4 pb-16`)。
              `pb-16` 是关键:最后一条消息与 composer 之间要留出这一截,
              否则"滚到底"看着像还压着半条(G 簇那颗 sticky 的
              `Back to bottom` 圆钮也住在这段留白里)。

              (`agent-msg` 各带外距),而 `DirectorChatMessages` 返回的是
              一个 fragment —— 这里去掉间距就会把所有消息挤成一坨。换成
              逐条自带外距要改每一种消息件,留给下一轮。
            */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pt-4 pb-16">
              {chatBody}
            </div>
            <div
              className={
                chatFooterLocked
                  ? 'shrink-0 cursor-not-allowed px-3 pb-3 opacity-50'
                  : 'shrink-0 px-3 pb-3'
              }
            >
              {chatFooterLocked ? (
                <div className="pointer-events-none">{chatFooter}</div>
              ) : (
                chatFooter
              )}
            </div>
          </div>
        </div>

        {/* 拖拽把手:悬停/拖动时从左边缘横向展开一条 2px 品牌线。 */}
        <div className="hidden md:block">
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize chat panel"
            aria-valuenow={Math.round(panelWidth)}
            aria-valuemin={PANEL_WIDTH_MIN}
            aria-valuemax={PANEL_WIDTH_MAX}
            tabIndex={0}
            onKeyDown={onDividerKey}
            onPointerDown={startResize}
            className="group relative flex h-full w-2 cursor-col-resize touch-none items-center justify-center outline-none"
          >
            <div
              className={cn(
                'h-full w-[2px] origin-left bg-[#fb23c2] transition-transform duration-500',
                dragging
                  ? 'scale-x-100 opacity-100'
                  : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-100 group-focus-visible:scale-x-100 group-focus-visible:opacity-100'
              )}
            />
          </div>
        </div>

        {/* 编辑器列 */}
        <DirectorToolbarStageContext.Provider value={stage}>
          <div className="relative hidden min-w-0 flex-1 flex-col overflow-hidden md:flex">
            {toolbar.hidden ? null : (
              <div
                ref={containerRef}
                data-testid="director-tab-bar"
                className="director-tab-bar relative flex h-12 shrink-0 items-center justify-between px-3"
              >
                <div ref={leftRef} className="flex items-center gap-1">
                  <div className="relative flex min-w-0 items-center gap-px rounded-lg bg-[#ddeaf814] p-px shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)] [&>button]:flex-none">
                    {DIRECTOR_VIEW_TABS.map(({ key, label, icon: Icon }) => {
                      const active = view === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => onViewChange(key)}
                          className={cn(
                            'relative flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5',
                            'rounded-[7px] px-[9px] py-[7px] text-[12px] leading-4 tracking-[0.05px]',
                            'whitespace-nowrap transition-colors',
                            active
                              ? 'font-bold text-white'
                              : cn(
                                  'font-medium text-[#edeef0]',
                                  radialHighlight('50-120')
                                )
                          )}
                        >
                          {active ? (
                            <motion.div
                              layoutId={pillId}
                              transition={{
                                type: 'spring',
                                bounce: 0.18,
                                duration: 0.32,
                              }}
                              aria-hidden="true"
                              className="absolute inset-0 rounded-[7px] bg-[#fb23c2] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)]"
                            />
                          ) : null}
                          <Icon className="relative z-10 size-4 shrink-0" />
                          {active || stage < 2 ? (
                            <span className="relative z-10 min-w-0 truncate">
                              {label}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div ref={rightRef} className="flex items-center gap-1">
                  <DirectorToolButton
                    tooltip="Send feedback"
                    onClick={() => setFeedbackOpen(true)}
                    icon={<IconQuestionMarkBold className="size-4 shrink-0" />}
                  />
                  <div className="flex items-center gap-px">
                    <DirectorToolButton
                      className="rounded-r-none"
                      tooltip={toolbar.lockedHint ?? 'Undo'}
                      aria-label="Undo"
                      disabled={toolbar.undoDisabled}
                      onClick={toolbar.onUndo}
                      icon={<IconUndoArrowBold className="size-4 shrink-0" />}
                    />
                    <DirectorToolButton
                      className="rounded-l-none"
                      tooltip={toolbar.lockedHint ?? 'Redo'}
                      aria-label="Redo"
                      disabled={toolbar.redoDisabled}
                      onClick={toolbar.onRedo}
                      icon={<IconRedoArrowBold className="size-4 shrink-0" />}
                    />
                  </div>
                  <ToolbarDivider />
                  <DirectorAspectMenu
                    value={toolbar.aspectLabel}
                    onChange={toolbar.onAspectChange}
                    showLabel={stage < 1}
                  />
                  <DirectorToolButton
                    aria-label="Preview"
                    tooltip={stage >= 1 ? 'Preview' : undefined}
                    disabled={toolbar.previewDisabled}
                    onClick={toolbar.onPreview}
                    icon={<IconPlayBold className="size-4 shrink-0" />}
                  >
                    {stage < 1 ? <span>Preview</span> : null}
                  </DirectorToolButton>
                  {toolbar.exportSlot}
                  <ToolbarDivider />
                  {user ? (
                    <button
                      type="button"
                      aria-label="Credits"
                      onClick={() => setLedgerOpen(true)}
                      className={cn(
                        'relative inline-flex cursor-pointer items-center gap-1 rounded-lg py-2 pr-3 pl-[10px]',
                        'bg-[#ddeaf814] hover:bg-[#d9edfe26] active:opacity-[0.82]',
                        'shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
                        radialHighlight('50-130')
                      )}
                    >
                      <OaCreditsGem size={16} className="text-[#16d866]" />
                      {creditsLabel !== null ? (
                        <span className="text-xs leading-4 font-bold tracking-[0.05px] text-[#16d866] tabular-nums">
                          {creditsLabel}
                        </span>
                      ) : (
                        <span
                          aria-hidden
                          className="h-3 w-6 animate-pulse rounded-full bg-white/10"
                        />
                      )}
                    </button>
                  ) : null}
                  {/*
                   * 它那套里是"钱/额度"的语义色,不属于"品牌色可偏离"的豁免。
                   * 它点开的是升级弹框;我们没有那只弹框(全站升级入口就是
                   * /pricing),于是新标签页打开,不把用户从编辑器里冲走。
                   */}
                  <a
                    href="/pricing"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      'inline-flex h-8 items-center justify-center rounded-lg px-[10px] py-2',
                      'bg-[#16d866] hover:bg-[#00cd5b] active:opacity-[0.82]',
                      'text-[12px] leading-4 font-bold tracking-[0.05px] text-[#0c130d]',
                      'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.4)]'
                    )}
                  >
                    <span className="shrink-0 text-center">Upgrade</span>
                  </a>
                </div>
              </div>
            )}

            <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
          </div>
        </DirectorToolbarStageContext.Provider>
      </div>

      <DirectorFeedbackDialog
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
      />
      <CreditsHistoryModal open={ledgerOpen} onOpenChange={setLedgerOpen} />
    </div>
  );
}

/**
 * 白色药丸 CTA(右上角一枚 sparkle 贴图,R2 转存)。整条可点,引流去
 * Director 入口。移动端两行(h-[82px] flex-col)。
 */
export function DirectorExampleBanner() {
  const router = useRouter();
  const sparkle = assetUrl(
    'suite/presets/director/v1/console/banner-sparkle.webp'
  );
  return (
    <div
      onClick={() => {
        // 拖选横幅文字松手也会触发 click,选区非空时不跳(对抗审查实锤)。
        if (window.getSelection()?.toString()) return;
        router.push('/suite/director');
      }}
      className="relative flex h-[82px] shrink-0 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden bg-[rgba(252,2,165,0.05)] px-4 md:h-12 md:flex-row"
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(45% 300% at 0% 35%, rgba(251,35,194,0.45), transparent 72%), radial-gradient(16% 220% at 9% 100%, rgba(128,160,248,0.4), transparent 70%), radial-gradient(42% 300% at 98% 56%, rgba(171,121,241,0.45), transparent 72%)',
        }}
      />
      <span className="relative text-center text-[15px] leading-[1.21] font-bold text-white">
        Exploring an example project. Editing&apos;s locked.
      </span>
      <div className="relative shrink-0">
        <Link
          href="/suite/director"
          onClick={(e) => e.stopPropagation()}
          className="flex h-8 items-center gap-1.5 rounded-full bg-white/95 px-4 text-[14px] font-semibold text-[#fb23c2] transition-opacity hover:opacity-90"
        >
          Direct your own video
          <ArrowUpRight size={14} />
        </Link>
        {sparkle ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={sparkle}
            alt=""
            width={28}
            height={26}
            className="pointer-events-none absolute top-[11px] -right-[18px] drop-shadow-[0px_0.885px_2.213px_rgba(107,254,70,0.25)]"
          />
        ) : null}
      </div>
    </div>
  );
}
