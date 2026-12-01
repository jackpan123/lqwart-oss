import '@/config/style/global.css';

import { Suspense, type ReactNode } from 'react';
import localFont from 'next/font/local';
import { notFound } from 'next/navigation';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import NextTopLoader from 'nextjs-toploader';

import { routing } from '@/core/i18n/config';
import { ThemeProvider } from '@/core/theme/provider';
import { envConfigs } from '@/config';
import { locales } from '@/config/locale';
import { SiteAnalytics } from '@/shared/blocks/common/site-analytics';
import { UtmCapture } from '@/shared/blocks/common/utm-capture';
import { SignModal } from '@/shared/blocks/sign/sign-modal';
import { Toaster } from '@/shared/components/ui/sonner';
import { AppContextProvider } from '@/shared/contexts/app';
import { getMetadata } from '@/shared/lib/seo';
import { getAllConfigs } from '@/shared/models/config';

// Self-hosted fonts (SIL OFL; notices in public/fonts) keep builds offline.
const displayFont = localFont({
  src: '../../config/style/fonts/bricolage-grotesque-latin.woff2',
  weight: '200 800',
  variable: '--font-display',
  display: 'swap',
  adjustFontFallback: 'Arial',
});

const monoFont = localFont({
  src: '../../config/style/fonts/jetbrains-mono-latin.woff2',
  weight: '100 800',
  variable: '--font-mono',
  display: 'swap',
  adjustFontFallback: 'Arial',
});

export const generateMetadata = getMetadata();

/** Inline helpers that must run before anything else paints. */
const BOOT_SCRIPT = [
  // Lets CSS tell "scripts ran" apart from a blocked bundle (see <Reveal>).
  'document.documentElement.dataset.jsReady="";',
  // Some bundlers emit __name(...) calls inside next-themes' inline bootstrap
  // without shipping the helper; define it so theme setup cannot throw.
  "var __name=globalThis.__name||function(t,v){try{Object.defineProperty(t,'name',{value:v,configurable:true})}catch(e){}return t};",
].join('');

async function analyticsSettings() {
  const enabled =
    process.env.NODE_ENV === 'production' || process.env.NEXT_PUBLIC_DEBUG === 'true';
  if (!enabled) return {};
  const configs = await getAllConfigs();
  return {
    googleAnalyticsId: configs.google_analytics_id,
    cloudflareToken: configs.cloudflare_analytics_token,
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const appUrl = envConfigs.app_url || '';
  const analytics = await analyticsSettings();

  return (
    <html
      lang={locale}
      className={`${displayFont.variable} ${monoFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <link rel="icon" type="image/svg+xml" href="/logo.svg" />
        <link rel="icon" href={envConfigs.app_favicon} />
        <link rel="alternate icon" href="/favicon.ico" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        {locales.map((loc) => (
          <link
            key={loc}
            rel="alternate"
            hrefLang={loc}
            href={`${appUrl}${loc === 'en' ? '' : `/${loc}`}`}
          />
        ))}
      </head>
      <body suppressHydrationWarning className="overflow-x-hidden">
        <NextTopLoader color="#16d866" height={3} showSpinner={false} />
        <Suspense fallback={null}>
          <UtmCapture />
        </Suspense>
        <NextIntlClientProvider>
          <ThemeProvider>
            <AppContextProvider>
              {children}
              {/* Single sign-in dialog instance shared by every openSignModal() caller. */}
              <SignModal />
              <Toaster position="top-center" richColors />
            </AppContextProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
        <SiteAnalytics {...analytics} />
      </body>
    </html>
  );
}
