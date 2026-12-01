import fs from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';

import { localeMessagesPaths } from '@/config/locale';

type Messages = Record<string, unknown>;

const cache = new Map<string, Messages>();

/** Every registered message file for `locale`, nested the same way the app loads them. */
export function allMessages(locale: 'en' | 'zh' = 'en'): Messages {
  const hit = cache.get(locale);
  if (hit) return hit;
  const messages: Messages = {};
  for (const name of localeMessagesPaths) {
    const file = path.join(process.cwd(), 'src/config/locale/messages', locale, `${name}.json`);
    const keys = name.split('/');
    let node = messages;
    for (const key of keys.slice(0, -1)) node = (node[key] ??= {}) as Messages;
    node[keys[keys.length - 1]] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  cache.set(locale, messages);
  return messages;
}

/** Real next-intl provider with the app's messages, for component tests. */
export function IntlWrapper({ children, locale = 'en' }: { children: ReactNode; locale?: 'en' | 'zh' }) {
  return (
    <NextIntlClientProvider locale={locale} messages={allMessages(locale)} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}
