'use client';

import type { ReactNode } from 'react';
import { Menu } from 'lucide-react';

import { Link, usePathname } from '@/core/i18n/navigation';
import { SmartIcon } from '@/shared/blocks/common/smart-icon';
import { Button } from '@/shared/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/shared/components/ui/sheet';
import { cn } from '@/shared/lib/utils';
import type { Nav, NavItem } from '@/shared/types/blocks/common';

/** The item whose URL is the longest prefix of the current path (or one flagged active). */
function activeUrl(items: NavItem[], pathname: string): string | undefined {
  const flagged = items.find((item) => item.is_active);
  if (flagged) return flagged.url;
  return items
    .map((item) => item.url)
    .filter((url): url is string => !!url && (pathname === url || pathname.startsWith(`${url}/`)))
    .sort((a, b) => b.length - a.length)[0];
}

function SideNav({ items, current }: { items: NavItem[]; current?: string }) {
  return (
    <nav className="flex flex-col gap-1">
      {items.map((item, i) => {
        const active = !!item.url && item.url === current;
        return (
          <Link
            key={item.url ?? i}
            href={item.url ?? ''}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
              active
                ? 'bg-secondary text-secondary-foreground font-medium'
                : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
            )}
          >
            {item.icon ? <SmartIcon name={item.icon as string} size={16} /> : null}
            <span>{item.title}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Account-area shell: optional top tabs, a page title, and a side nav (a sheet on mobile). */
export function ConsoleLayout({
  title,
  description,
  nav,
  topNav,
  className,
  children,
}: {
  title?: string;
  description?: string;
  nav?: Nav;
  topNav?: Nav;
  className?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const sideItems = nav?.items ?? [];
  const topItems = topNav?.items ?? [];
  const currentSide = activeUrl(sideItems, pathname);
  const currentTop = activeUrl(topItems, pathname);

  return (
    <div className={cn('bg-background min-h-screen', className)}>
      {topItems.length ? (
        <div className="border-b">
          <nav className="container flex items-center gap-2 overflow-x-auto text-sm">
            {topItems.map((item, i) => {
              const active = !!item.url && item.url === currentTop;
              return (
                <Link
                  key={item.url ?? i}
                  href={item.url ?? ''}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 transition-colors',
                    active ? 'border-primary text-foreground' : 'text-muted-foreground hover:text-foreground border-transparent'
                  )}
                >
                  {item.icon ? <SmartIcon name={item.icon as string} size={16} /> : null}
                  {item.title}
                </Link>
              );
            })}
          </nav>
        </div>
      ) : null}

      <div className="container">
        <div className="flex items-center gap-4 py-8">
          {sideItems.length ? (
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" className="md:hidden" aria-label={title}>
                  <Menu className="size-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-64 px-4">
                <SheetHeader className="px-0">
                  <SheetTitle>{title}</SheetTitle>
                </SheetHeader>
                <SideNav items={sideItems} current={currentSide} />
              </SheetContent>
            </Sheet>
          ) : null}
          <div>
            <h1 className="text-2xl font-semibold md:text-3xl">{title}</h1>
            {description ? <p className="text-muted-foreground mt-1">{description}</p> : null}
          </div>
        </div>

        <div className="flex flex-col gap-8 pb-8 md:flex-row">
          {sideItems.length ? (
            <aside className="hidden w-60 shrink-0 md:block">
              <SideNav items={sideItems} current={currentSide} />
            </aside>
          ) : null}
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </div>
    </div>
  );
}
