'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { OaChevronDown, OaChevronUp } from '@/shared/blocks/icons/oa';
import { cn } from '@/shared/lib/utils';

/**
 * 顶 / 底各盖一条 24 高的指示层,里面居中一枚 12px 箭头 —— 不是渐变遮罩。
 * 只有还能往那头滚时对应箭头才可见(scroll + ResizeObserver 双触发)。
 */
export function ScrollFade({
  className,
  scrollClassName,
  children,
}: {
  className?: string;
  scrollClassName?: string;
  children: ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ up: false, down: false });

  const update = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const up = el.scrollTop > 1;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setEdges((prev) =>
      prev.up === up && prev.down === down ? prev : { up, down }
    );
  }, []);

  useEffect(() => {
    update();
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [update]);

  return (
    <div className={cn('relative', className)}>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute top-0 right-0 left-0 z-10 flex h-6 items-center justify-center transition-opacity',
          edges.up ? 'opacity-100' : 'opacity-0'
        )}
      >
        <OaChevronUp size={12} className="text-[#696e77]" />
      </div>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute right-0 bottom-0 left-0 z-10 flex h-6 items-center justify-center transition-opacity',
          edges.down ? 'opacity-100' : 'opacity-0'
        )}
      >
        <OaChevronDown size={12} className="text-[#696e77]" />
      </div>
      <div
        ref={viewportRef}
        onScroll={update}
        className={cn(
          'scrollbar-hide h-full w-full overflow-y-auto',
          scrollClassName
        )}
      >
        {children}
      </div>
    </div>
  );
}
