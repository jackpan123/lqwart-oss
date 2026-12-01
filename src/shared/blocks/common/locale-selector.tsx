'use client';

import { Check, Globe, Languages } from 'lucide-react';
import { useLocale } from 'next-intl';

import { usePathname, useRouter } from '@/core/i18n/navigation';
import { localeNames } from '@/config/locale';
import { Button } from '@/shared/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { cacheSet } from '@/shared/lib/cache';

/** Storage key shared with LocaleDetector: an explicit choice wins over browser detection. */
export const PREFERRED_LOCALE_KEY = 'locale';

/*
 * The query string is read from window.location at click time on purpose:
 * useSearchParams() would force statically rendered pages into client rendering.
 */
function currentHref(pathname: string): string {
  const query = typeof window === 'undefined' ? '' : window.location.search;
  return query ? `${pathname}${query}` : pathname;
}

/** Language menu. `icon` is a bare glyph; `button` shows the current language name. */
export function LocaleSelector({ type = 'icon' }: { type?: 'icon' | 'button' }) {
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();

  const choose = (next: string) => {
    if (next === locale) return;
    cacheSet(PREFERRED_LOCALE_KEY, next);
    router.push(currentHref(pathname), { locale: next });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {type === 'button' ? (
          <Button variant="outline" size="sm" className="gap-1.5">
            <Globe className="size-4" />
            {localeNames[locale]}
          </Button>
        ) : (
          <Button variant="ghost" size="icon" className="size-8" aria-label={localeNames[locale]}>
            <Languages className="size-[18px]" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {Object.entries(localeNames).map(([code, name]) => (
          <DropdownMenuItem key={code} onSelect={() => choose(code)} className="justify-between gap-6">
            <span lang={code}>{name}</span>
            {code === locale ? <Check className="text-primary size-4" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
