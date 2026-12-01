'use client';

import { useEffect, type ReactNode } from 'react';
import { useLocale } from 'next-intl';
import { ThemeProvider as NextThemesProvider } from 'next-themes';

/**
 * The studio is dark-only. Also keeps <html lang> in sync on client-side
 * locale switches.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  useEffect(() => {
    if (locale) document.documentElement.lang = locale;
  }, [locale]);
  return (
    <NextThemesProvider attribute="class" forcedTheme="dark" defaultTheme="dark" disableTransitionOnChange>
      {children}
    </NextThemesProvider>
  );
}
