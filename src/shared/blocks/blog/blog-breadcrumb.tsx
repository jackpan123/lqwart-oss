import { ChevronRight } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { cn } from '@/shared/lib/utils';

export type BlogCrumb = { label: string; href?: string };

/**
 * 面包屑:13px,分隔符 20% 白;可点项 40% 白 hover 白;当前项 60–70% 白。
 */
export function BlogBreadcrumb({
  items,
  className,
}: {
  items: BlogCrumb[];
  className?: string;
}) {
  return (
    <nav
      className={cn('flex items-center gap-[8px] text-[13px]', className)}
      aria-label="Breadcrumb"
    >
      {items.map((item, index) => {
        const last = index === items.length - 1;
        return (
          <span
            key={`${item.label}-${index}`}
            className="flex min-w-0 items-center gap-[8px]"
          >
            {index > 0 && (
              <ChevronRight
                size={12}
                className="shrink-0 text-[rgba(255,255,255,0.2)]"
                aria-hidden="true"
              />
            )}
            {item.href && !last ? (
              <Link
                href={item.href}
                className="text-[rgba(255,255,255,0.4)] transition-colors hover:text-white"
              >
                {item.label}
              </Link>
            ) : (
              <span
                className={cn(
                  'truncate',
                  last
                    ? 'text-[rgba(255,255,255,0.7)]'
                    : 'text-[rgba(255,255,255,0.4)]'
                )}
              >
                {item.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
