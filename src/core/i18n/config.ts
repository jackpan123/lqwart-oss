import { defineRouting } from 'next-intl/routing';

import { defaultLocale, localeDetection, localePrefix, locales } from '@/config/locale';

/** next-intl routing shared by middleware, navigation helpers and requests. */
export const routing = defineRouting({ locales, defaultLocale, localePrefix, localeDetection });
