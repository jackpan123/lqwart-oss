import { getRequestConfig } from 'next-intl/server';

import { defaultLocale, localeMessagesPaths } from '@/config/locale';

import { routing } from './config';

type Messages = Record<string, unknown>;

/**
 * Loads one message file, falling back to the default locale and then to an
 * empty object, so a missing translation never breaks rendering.
 */
export async function loadMessages(path: string, locale: string = defaultLocale): Promise<Messages> {
  for (const candidate of locale === defaultLocale ? [locale] : [locale, defaultLocale]) {
    try {
      const mod = await import(`@/config/locale/messages/${candidate}/${path}.json`);
      return mod.default as Messages;
    } catch {
      // try the next candidate
    }
  }
  return {};
}

/** Places `value` at the nested key path `a/b/c` → messages.a.b.c. */
function assignPath(target: Messages, path: string, value: Messages) {
  const keys = path.split('/');
  let node = target;
  for (const key of keys.slice(0, -1)) {
    node[key] = (node[key] as Messages | undefined) ?? {};
    node = node[key] as Messages;
  }
  node[keys[keys.length - 1]] = value;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = (await requestLocale) ?? '';
  let locale = routing.locales.includes(requested as never) ? requested : routing.defaultLocale;
  if (locale === 'zh-CN') locale = 'zh';

  const files = await Promise.all(localeMessagesPaths.map((path) => loadMessages(path, locale)));
  const messages: Messages = {};
  localeMessagesPaths.forEach((path, i) => assignPath(messages, path, files[i]));
  return { locale, messages };
});
