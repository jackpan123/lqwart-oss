'use client';

/**
 * 三件事:滚动容器 `scrollbar-hide … overflow-x-auto`、两端 64/128px 的
 * 渐隐遮罩、`lg` 以上才出的 36px 圆形前后钮(scrollBy ±300)。遮罩与圆钮
 * 的显隐都按「还能不能往那个方向滚」算,靠 scroll + ResizeObserver 重算。
 *
 * 注:簇 B 的工单里也有一只通用 `blocks/common/card-carousel.tsx`
 * (Projects 轨要用)。两边形态同源,合并阶段留一只即可 —— 见返回值
 * needsFromOthers。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

import { IconArrowLeftBold, IconArrowRightBold } from './story-type-icons';

const NAV_TOP = 72;
const NAV_INSET = 20;
const SCROLL_STEP = 300;

export function CardCarousel({ children }: { children: ReactNode }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setCanPrev(el.scrollLeft > 1);
    setCanNext(el.scrollLeft < max - 1);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const mutation = new MutationObserver(measure);
    mutation.observe(el, { childList: true });
    return () => {
      observer.disconnect();
      mutation.disconnect();
    };
  }, [measure]);

  const scrollBy = (delta: number) =>
    scrollerRef.current?.scrollBy({ left: delta, behavior: 'smooth' });

  return (
    <div className="relative w-full">
      <div
        ref={scrollerRef}
        onScroll={measure}
        className="scrollbar-hide flex w-full scroll-smooth items-stretch gap-[12px] overflow-x-auto overflow-y-hidden"
      >
        {children}
      </div>

      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-[64px] bg-linear-to-r from-[#090a0a] via-[#090a0a]/80 to-transparent transition-opacity duration-150 lg:w-[128px]',
          canPrev ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-0 right-0 bottom-0 z-10 w-[64px] bg-linear-to-l from-[#090a0a] via-[#090a0a]/80 to-transparent transition-opacity duration-150 lg:w-[128px]',
          canNext ? 'opacity-100' : 'opacity-0'
        )}
      />

      <NavButton
        label="Show previous"
        side="left"
        enabled={canPrev}
        onClick={() => scrollBy(-SCROLL_STEP)}
      >
        <IconArrowLeftBold className="size-[20px]" />
      </NavButton>
      <NavButton
        label="Show more"
        side="right"
        enabled={canNext}
        onClick={() => scrollBy(SCROLL_STEP)}
      >
        <IconArrowRightBold className="size-[20px]" />
      </NavButton>
    </div>
  );
}

function NavButton({
  label,
  side,
  enabled,
  onClick,
  children,
}: {
  label: string;
  side: 'left' | 'right';
  enabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      style={
        side === 'left'
          ? { top: NAV_TOP, left: NAV_INSET }
          : { top: NAV_TOP, right: NAV_INSET }
      }
      className={cn(
        'absolute z-20 hidden size-[36px] cursor-pointer items-center justify-center rounded-full lg:flex',
        'bg-[rgba(20,21,23,0.72)] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16),0_4px_16px_rgba(0,0,0,0.35)]',
        'backdrop-blur-[12px] transition-[opacity,background-color] duration-150 hover:bg-white/[0.14]',
        'focus-visible:ring-1 focus-visible:ring-white/40 focus-visible:outline-none',
        enabled ? 'opacity-100' : 'pointer-events-none opacity-0'
      )}
    >
      {children}
    </button>
  );
}
