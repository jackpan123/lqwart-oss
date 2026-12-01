'use client';

import { useEffect, useRef, useState } from 'react';

import type { TOCItemType } from '@/core/docs/toc';
import { cn } from '@/shared/lib/utils';

/**
 * 文章页左栏目录:只列 h2;左侧 3px 轨道 + 粉色进度条,进度 = 当前节链接的
 */
export function BlogToc({
  toc,
  heading,
}: {
  toc: TOCItemType[];
  heading: string;
}) {
  const items = toc.filter((item) => item.depth === 2);
  const [activeId, setActiveId] = useState<string>('');
  const [progress, setProgress] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (items.length === 0) return;
    const ids = items.map((item) => String(item.url).replace(/^#/, ''));
    let raf = 0;
    const measure = () => {
      raf = 0;
      const threshold = 140;
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - threshold <= 0) current = id;
      }
      setActiveId(current);
      const list = listRef.current;
      const link = list?.querySelector<HTMLElement>(
        `[data-toc-target="${CSS.escape(current)}"]`
      );
      if (list && link) {
        setProgress(link.offsetTop + link.offsetHeight);
      }
    };
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
    // items 由 toc 派生,按 toc 表达依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toc]);

  if (items.length === 0) return null;

  return (
    <div data-testid="blog-toc">
      <h4 className="font-display mb-[20px] text-[18px] font-bold">
        {heading}
      </h4>
      <nav className="relative pl-[20px]" aria-label={heading}>
        <div className="absolute top-0 bottom-0 left-0 w-[3px] rounded-full bg-[rgba(255,255,255,0.06)]" />
        <div
          className="absolute top-0 left-0 w-[3px] rounded-full bg-[#fb23c2] transition-all duration-150"
          style={{ height: progress }}
        />
        <div ref={listRef} className="flex flex-col gap-[16px]">
          {items.map((item) => {
            const id = String(item.url).replace(/^#/, '');
            return (
              <a
                key={id}
                href={`#${id}`}
                data-toc-target={id}
                className={cn(
                  'text-[14px] leading-[22px] transition-colors hover:text-white',
                  activeId === id
                    ? 'text-white'
                    : 'text-[rgba(255,255,255,0.4)]'
                )}
                onClick={() => setActiveId(id)}
              >
                {item.title}
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
