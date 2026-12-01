import { envConfigs } from '@/config';
import { defaultLocale, locales } from '@/config/locale';

/**
 * 博客三种页的绝对 URL 与 hreflang。纯函数,不带 IO,
 * 单测直调;models/blog.ts 与三个 page.tsx 都从这里拿。
 */

/** 站内绝对 URL(canonical / 分享 / JSON-LD 用);默认语言不带前缀。 */
export function blogAbsoluteUrl(locale: string, path: string): string {
  const prefix = locale && locale !== defaultLocale ? `/${locale}` : '';
  return `${envConfigs.app_url}${prefix}${path}`;
}

/**
 * 我们只有 en / zh,两语都真有页(zh 走 `/zh/...`)。
 */
export function blogAlternateLanguages(path: string): Record<string, string> {
  const languages: Record<string, string> = {};
  for (const locale of locales) {
    languages[locale] = blogAbsoluteUrl(locale, path);
  }
  languages['x-default'] = blogAbsoluteUrl(defaultLocale, path);
  return languages;
}
