'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import {
  IconArrowLeftBold,
  IconArrowRightBold,
} from './director-project-icons';

/** 页面底色;两侧渐隐要与它同色才看得出「淡出」而不是「压了一层灰」。 */
const PAGE_BASE = '#090a0a';

const NAV_BUTTON =
  'absolute z-20 hidden size-[36px] cursor-pointer items-center justify-center rounded-full bg-[rgba(0,0,0,0.5)] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16),0_4px_16px_rgba(0,0,0,0.35)] backdrop-blur-[12px] transition-[opacity,background-color] duration-150 hover:bg-white/[0.12] focus-visible:ring-1 focus-visible:ring-white/40 focus-visible:outline-none lg:flex';

export function DirectorProjectCarousel({
  children,
  navButtonTop = 72,
  navButtonInset = 20,
  className = '',
}: {
  children: ReactNode;
  navButtonTop?: number;
  navButtonInset?: number;
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) {
      setCanPrev(false);
      setCanNext(false);
      return;
    }
    const max = el.scrollWidth - el.clientWidth;
    setCanPrev(el.scrollLeft > 2);
    setCanNext(max > 2 && el.scrollLeft < max - 2);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(measure);
    const resize = new ResizeObserver(measure);
    const mutation = new MutationObserver(measure);
    resize.observe(el);
    mutation.observe(el, { childList: true });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
    };
  }, [measure]);

  const scrollBy = (delta: number) =>
    trackRef.current?.scrollBy({ left: delta, behavior: 'smooth' });

  return (
    <div className={`relative w-full ${className}`}>
      <div
        ref={trackRef}
        onScroll={measure}
        className="scrollbar-hide flex w-full scroll-smooth items-stretch gap-[12px] overflow-x-auto overflow-y-hidden"
      >
        {children}
      </div>

      <div
        aria-hidden
        style={{
          backgroundImage: `linear-gradient(to right, ${PAGE_BASE}, ${PAGE_BASE}cc, transparent)`,
        }}
        className={`pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-[64px] transition-opacity duration-150 lg:w-[128px] ${
          canPrev ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        aria-hidden
        style={{
          backgroundImage: `linear-gradient(to left, ${PAGE_BASE}, ${PAGE_BASE}cc, transparent)`,
        }}
        className={`pointer-events-none absolute top-0 right-0 bottom-0 z-10 w-[64px] transition-opacity duration-150 lg:w-[128px] ${
          canNext ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <button
        type="button"
        aria-label="Show previous"
        onClick={() => scrollBy(-300)}
        style={{ top: navButtonTop, left: navButtonInset }}
        className={`${NAV_BUTTON} ${canPrev ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        <IconArrowLeftBold className="size-[20px]" />
      </button>
      <button
        type="button"
        aria-label="Show more"
        onClick={() => scrollBy(300)}
        style={{ top: navButtonTop, right: navButtonInset }}
        className={`${NAV_BUTTON} ${canNext ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        <IconArrowRightBold className="size-[20px]" />
      </button>
    </div>
  );
}
