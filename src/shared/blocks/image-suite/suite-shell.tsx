'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { OaCloseBold, OaFolderFill } from '@/shared/blocks/icons/oa';
import { useIsMobile } from '@/shared/hooks/use-mobile';

import { SuiteDomainNav } from './suite-domain-nav';
import type { SuiteDomain } from './suite-surface-memory';

/**
 * 上下限 400/700 为 2026-09-01 复量值(容器
 * `style="width:480px;min-width:400px;max-width:700px"`);早前记的
 */
const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 400;
const MAX_WIDTH = 700;
const KEYBOARD_STEP = 16;
const STORAGE_KEY = 'lqwart:suite:left-pane-width';

const clamp = (value: number) =>
  Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));

/**
 * /suite/* 工作台外壳:左面板 + 拖拽把手 + 右面板。
 *
 * (cursor:col-resize),hover 时中间由左向右长出一条 2px 品牌色竖线。
 *
 * 三个工作台(image-suite-home / workbench / edit-image-workbench)共用它;
 * 面板几何从此只有这一个落点,不再是三处重复的 `w-[435px] max-w-[42%]`。
 *
 * 注意外层 8px 内距归这里管,**不要**加到 (app)/layout.tsx —— /home 的页面根
 * 已自带 px-3 md:px-8,在外壳上加会一次波及 (app) 下全部路由。
 */
export function SuiteShell({
  left,
  right,
  domain,
  mobileForm = false,
  onCreationsOpen,
}: {
  left: ReactNode;
  right: ReactNode;
  /**
   * 创作面所在的域:传了就在左面板**顶部**渲染域分段导航
   * (`Video | Image | Audio | Character | World`,见 suite-domain-nav.tsx),
   * 创作面出现,聊天面没有。
   *
   * 放在壳里而不是各页的 `left` 里:16 个创作面各自拼一遍 = 16 份真相;
   * 而它的位置(面板圆角容器的第一个子节点,在各页自己的 header 之上)本来
   * 就是壳的事。`left` 里用 `h-full` 撑满的根节点要改成 `min-h-0 flex-1`,
   * 否则多出的 56 高会把底部坞顶出 overflow-hidden 的容器。
   */
  domain?: SuiteDomain;
  /** Enabled for creation surfaces verified against the current mobile reference. */
  mobileForm?: boolean;
  onCreationsOpen?: () => void;
}) {
  const isMobile = useIsMobile();
  const mobile = mobileForm && isMobile;
  const [creationsOpen, setCreationsOpen] = useState(false);
  const creationsTitleId = useId();
  const [assetHost, setAssetHost] = useState<HTMLDivElement | null>(null);
  const parkedAssets = useRef<HTMLDivElement>(null);
  const visibleAssets = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mobile || assetHost) return;
    const host = document.createElement('div');
    host.className = 'flex h-full min-h-0 min-w-0 flex-1';
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one client-owned portal container
    setAssetHost(host);
  }, [mobile, assetHost]);
  useLayoutEffect(() => {
    if (!mobile || !assetHost) return;
    const target = creationsOpen ? visibleAssets.current : parkedAssets.current;
    target?.appendChild(assetHost);
  }, [mobile, assetHost, creationsOpen]);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef(DEFAULT_WIDTH);

  useEffect(() => {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    if (!Number.isFinite(stored) || stored <= 0) return;
    const next = clamp(stored);
    widthRef.current = next;
    // 记住的宽度只能在 mount 后读:SSR 阶段没有 localStorage,在渲染期读会造成
    // 水合不匹配。首帧一律用默认 480,读到偏好后再纠正一次 —— 这一次级联渲染
    // 是刻意的,不是可以省掉的那种。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWidth(next);
  }, []);

  const apply = useCallback((next: number) => {
    const value = clamp(next);
    widthRef.current = value;
    setWidth(value);
  }, []);

  const persist = useCallback(() => {
    window.localStorage.setItem(STORAGE_KEY, String(widthRef.current));
  }, []);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // 主键才起拖;preventDefault 挡掉拖拽过程中的文本选中。
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !rowRef.current) return;
    // 行容器有 px-2 内距,左面板从 left + 8 起算。
    apply(event.clientX - rowRef.current.getBoundingClientRect().left - 8);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    persist();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    apply(
      widthRef.current + (event.key === 'ArrowLeft' ? -1 : 1) * KEYBOARD_STEP
    );
    persist();
  };

  return (
    <div
      ref={rowRef}
      data-mobile-form={mobile || undefined}
      className={`flex h-full min-h-0 ${mobile ? 'w-full' : 'px-2 pb-2'} ${dragging ? 'cursor-col-resize select-none' : ''}`}
    >
      <div
        style={{ width: mobile ? '100%' : width }}
        className={`flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden ${mobile ? 'bg-[#090a0a]' : 'rounded-[20px] border border-[rgba(214,225,255,0.02)] bg-[#121314]'}`}
      >
        {domain && !mobile ? <SuiteDomainNav active={domain} /> : null}
        {left}
      </div>

      {!mobile && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panels"
          aria-valuenow={width}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={handleKeyDown}
          className="group relative flex w-2 shrink-0 cursor-col-resize touch-none items-center justify-center outline-none"
        >
          <span
            aria-hidden
            className={`h-full w-0.5 origin-left bg-[#fb23c2] transition-transform duration-500 ${
              dragging
                ? 'scale-x-100 opacity-100'
                : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-100 group-focus-visible:scale-x-100 group-focus-visible:opacity-100'
            }`}
          />
        </div>
      )}

      {mobile ? (
        <>
          {/* Keep live job observers and library state mounted while the drawer is closed. */}
          <div ref={parkedAssets} hidden aria-hidden />
          <button
            type="button"
            aria-label="View creations"
            onClick={() => {
              setCreationsOpen(true);
              onCreationsOpen?.();
            }}
            className="fixed top-[70px] right-0 z-40 flex h-10 w-[46px] cursor-pointer items-center justify-center rounded-l-[20px] bg-[#ddeaf8]/[0.08] text-[#b0b4ba] [color-scheme:normal] [outline-color:-webkit-focus-ring-color] transition-transform active:scale-95"
          >
            <OaFolderFill size={20} />
          </button>
          {creationsOpen && assetHost && (
            <div
              role="dialog"
              aria-labelledby={creationsTitleId}
              className="fixed inset-0 z-50 [color-scheme:normal] outline-none"
            >
              <div
                aria-hidden="true"
                data-testid="creations-backdrop"
                className="animate-in fade-in-0 absolute inset-0 bg-black/70"
                onClick={() => setCreationsOpen(false)}
              />
              <div className="animate-in fade-in-0 zoom-in-95 absolute top-1/2 left-1/2 flex h-[min(498px,calc(100dvh-32px))] w-[calc(100%-26px)] max-w-[367px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] [font-family:ui-sans-serif,system-ui,sans-serif] shadow-[0_9px_64px_0_rgba(0,0,0,0.45)]">
                <header className="flex h-14 shrink-0 items-center px-2 py-2">
                  <h2
                    id={creationsTitleId}
                    className="min-w-0 flex-1 px-3 font-sans text-[16px] leading-6 font-semibold text-white"
                  >
                    Creations
                  </h2>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setCreationsOpen(false)}
                    className="flex size-10 cursor-pointer items-center justify-center rounded-full text-white [outline-color:-webkit-focus-ring-color] transition-colors hover:bg-[#ddeaf814]"
                  >
                    <OaCloseBold size={20} />
                  </button>
                </header>
                <div
                  ref={(node) => {
                    visibleAssets.current = node;
                    if (node && assetHost) node.appendChild(assetHost);
                  }}
                  className="flex min-h-0 min-w-0 flex-1"
                />
              </div>
            </div>
          )}
          {assetHost && createPortal(right, assetHost)}
        </>
      ) : (
        right
      )}
    </div>
  );
}
