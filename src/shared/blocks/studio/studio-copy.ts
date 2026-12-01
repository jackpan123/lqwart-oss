'use client';

import { useCallback } from 'react';
import { useLocale } from 'next-intl';

import zh from './studio-copy.zh.json';

/** UI copy only. Model identifiers, saved user text and API commands stay unchanged. */
export function studioCopy(
  text: string | null | undefined,
  locale: string
): string {
  if (!text) return '';
  if (!locale.startsWith('zh')) return text;
  const copy = (zh as Record<string, string>)[text.trim()];
  if (copy) return text.replace(text.trim(), copy);
  // A blocker response can combine several complete messages.
  let translated = text;
  for (const [english, chinese] of Object.entries(zh)) {
    if (english.length > 40 && /[.!?]$/.test(english))
      translated = translated.replaceAll(english, chinese);
  }
  return translated;
}
export function useStudioCopy() {
  const locale = useLocale();
  return useCallback(
    (text: string | null | undefined) => studioCopy(text, locale),
    [locale]
  );
}
