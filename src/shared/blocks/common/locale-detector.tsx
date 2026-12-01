'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useLocale } from 'next-intl';

import { usePathname, useRouter } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { localeNames, locales } from '@/config/locale';
import { Button } from '@/shared/components/ui/button';
import { cacheGet, cacheSet } from '@/shared/lib/cache';
import { getTimestamp } from '@/shared/lib/time';

import { PREFERRED_LOCALE_KEY } from './locale-selector';

const DISMISS_KEY = 'locale-suggestion-dismissed';
const DISMISS_SECONDS = 24 * 3600;

/** The suggestion is written in the language it offers, so a reader can understand it. */
const OFFER_COPY: Record<string, { prompt: string; action: string; close: string }> = {
  en: { prompt: 'This page is also available in English.', action: 'Switch to English', close: 'Dismiss' },
  zh: { prompt: '本页面提供中文版本。', action: '切换到中文', close: '关闭' },
};

function browserLocale(): string | null {
  if (typeof navigator === 'undefined') return null;
  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag?.split('-')[0]?.toLowerCase();
    if (base && locales.includes(base)) return base;
  }
  return null;
}

function Suggestion() {
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [offer, setOffer] = useState<string | null>(null);

  const switchTo = (target: string) => {
    cacheSet(PREFERRED_LOCALE_KEY, target);
    const query = window.location.search;
    router.replace(query ? `${pathname}${query}` : pathname, { locale: target });
  };

  useEffect(() => {
    const preferred = cacheGet(PREFERRED_LOCALE_KEY);
    if (preferred) {
      if (preferred !== locale && locales.includes(preferred)) switchTo(preferred);
      return;
    }
    const detected = browserLocale();
    if (detected && detected !== locale && !cacheGet(DISMISS_KEY)) setOffer(detected);
    // Runs once per mount: later manual switches must not be overridden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!offer) return null;
  const copy = OFFER_COPY[offer] ?? {
    prompt: localeNames[offer],
    action: localeNames[offer],
    close: OFFER_COPY.en.close,
  };

  return (
    <div
      role="dialog"
      aria-live="polite"
      lang={offer}
      className="bg-popover text-popover-foreground fixed right-4 bottom-4 z-[60] flex max-w-sm items-center gap-3 rounded-lg border p-3 shadow-lg"
    >
      <p className="text-sm">{copy.prompt}</p>
      <Button size="sm" onClick={() => switchTo(offer)}>
        {copy.action}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-7 shrink-0"
        aria-label={copy.close}
        onClick={() => {
          cacheSet(DISMISS_KEY, '1', getTimestamp() + DISMISS_SECONDS);
          setOffer(null);
        }}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}

/** Offers the visitor's browser language once, and re-applies a language they picked before. */
export function LocaleDetector() {
  return envConfigs.locale_detect_enabled === 'true' ? <Suggestion /> : null;
}
