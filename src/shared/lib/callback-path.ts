import { defaultLocale } from '@/config/locale';

/**
 * A same-site path to continue to after signing in. Anything that could leave
 * the site — absolute URLs, `//host` and `/\host` forms — falls back to "/".
 */
export function safeCallbackPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  return raw;
}

/** Drops a leading `/<locale>` so the i18n router does not add it twice. */
export function withoutLocalePrefix(path: string, locale: string): string {
  if (locale === defaultLocale) return path;
  if (path === `/${locale}`) return '/';
  return path.startsWith(`/${locale}/`) ? path.slice(locale.length + 1) : path;
}
