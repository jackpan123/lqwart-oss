'use client';

import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { buttonVariants } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/utils';
import type { Pagination as PaginationConfig } from '@/shared/types/blocks/common';

/** Page numbers to show: first, last, and the current page with its neighbours. */
export function pageWindow(page: number, pages: number): (number | 'gap')[] {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((p) => p >= 1 && p <= pages)
    .sort((a, b) => a - b);
  const out: (number | 'gap')[] = [];
  let previous = 0;
  for (const p of wanted) {
    if (p - previous > 1) out.push('gap');
    out.push(p);
    previous = p;
  }
  return out;
}

function PageLink({
  href,
  current,
  disabled,
  label,
  children,
}: {
  href: string;
  current?: boolean;
  disabled?: boolean;
  label?: string;
  children: ReactNode;
}) {
  const className = cn(buttonVariants({ variant: current ? 'outline' : 'ghost', size: 'icon' }), 'size-8');
  if (disabled) {
    return (
      <span aria-disabled className={cn(className, 'pointer-events-none opacity-40')} aria-label={label}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} aria-current={current ? 'page' : undefined} aria-label={label} className={className}>
      {children}
    </Link>
  );
}

/** Page links driven by the `page` query parameter. */
export function Pagination({ total, page, limit, className }: PaginationConfig & { className?: string }) {
  const t = useTranslations('common.pagination');
  const pathname = usePathname();
  const params = useSearchParams();
  const pages = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  const current = Math.min(Math.max(1, page), pages);

  const hrefFor = (target: number) => {
    const next = new URLSearchParams(params.toString());
    next.set('page', String(target));
    return `${pathname}?${next.toString()}`;
  };

  return (
    <nav aria-label={t('label')} className={cn('flex w-full flex-wrap items-center gap-2', className)}>
      <span className="text-muted-foreground text-sm">{t('summary', { total, page: current, pages })}</span>
      <ul className="ml-auto flex items-center gap-1">
        <li>
          <PageLink href={hrefFor(current - 1)} disabled={current <= 1} label={t('previous')}>
            <ChevronLeft className="size-4" />
          </PageLink>
        </li>
        {pageWindow(current, pages).map((p, i) =>
          p === 'gap' ? (
            <li key={`gap-${i}`} className="text-muted-foreground px-1" aria-hidden>
              …
            </li>
          ) : (
            <li key={p}>
              <PageLink href={hrefFor(p)} current={p === current}>
                {p}
              </PageLink>
            </li>
          )
        )}
        <li>
          <PageLink href={hrefFor(current + 1)} disabled={current >= pages} label={t('next')}>
            <ChevronRight className="size-4" />
          </PageLink>
        </li>
      </ul>
    </nav>
  );
}
