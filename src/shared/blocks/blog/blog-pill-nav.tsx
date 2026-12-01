'use client';

import { useEffect, useState } from 'react';

import { cn } from '@/shared/lib/utils';

import { BLOG_CONTAINER } from './categories';

export type BlogNavItem = { id: string; label: string };

/**
 * 吸顶分类胶囊条:锚点跳段 + 滚动时当前段胶囊变粉(scrollspy)。
 * 顶栏 64/80 高,条本身贴在它下面;段落用 scroll-margin-top 让锚点落在条下方。
 */
export function BlogPillNav({ items }: { items: BlogNavItem[] }) {
  const [active, setActive] = useState(items[0]?.id ?? '');

  useEffect(() => {
    if (items.length === 0) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      // 顶栏(80)+ 条(≈70)再留一点余量:段顶过了这条线就算进入了该段。
      const threshold = 190;
      let current = items[0].id;
      for (const item of items) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - threshold <= 0) current = item.id;
      }
      // 滚到底时最后一段可能永远到不了阈值,按「已到底」判定。
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
      if (atBottom) current = items[items.length - 1].id;
      setActive(current);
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
  }, [items]);

  return (
    <div
      className="sticky top-[64px] z-40 md:top-[80px]"
      style={{
        background: 'rgba(11,9,12,0.85)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
      data-testid="blog-pill-nav"
    >
      <div className={BLOG_CONTAINER}>
        <div className="flex flex-col pt-[24px] pb-[12px]">
          <div className="blog-no-scrollbar flex items-center gap-[8px] overflow-x-auto lg:justify-center">
            {items.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={cn('blog-tag-btn', active === item.id && 'active')}
                aria-current={active === item.id ? 'true' : undefined}
                onClick={() => setActive(item.id)}
              >
                {item.label}
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
