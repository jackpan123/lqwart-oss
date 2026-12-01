'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

import { getCookie, setCookie } from '@/shared/lib/cookie';

const SOURCE_COOKIE = 'utm_source';
const SOURCE_TTL_DAYS = 30;

/** Keeps letters, digits and `_ - . :`, at most 100 characters. */
export function cleanSource(raw: string): string {
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    // keep the raw value
  }
  return text.trim().replace(/[^\w.:-]/g, '').slice(0, 100);
}

/**
 * Remembers the first `utm_source` a visitor arrives with (first touch wins),
 * so sign-up can attribute the account to it.
 */
export function UtmCapture() {
  const source = useSearchParams().get('utm_source');

  useEffect(() => {
    if (!source || getCookie(SOURCE_COOKIE)) return;
    const cleaned = cleanSource(source);
    if (cleaned) setCookie(SOURCE_COOKIE, encodeURIComponent(cleaned), SOURCE_TTL_DAYS);
  }, [source]);

  return null;
}
