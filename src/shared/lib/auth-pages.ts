import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { envConfigs } from '@/config';
import { defaultLocale } from '@/config/locale';

export { safeCallbackPath, withoutLocalePrefix } from './callback-path';

/** Title and canonical URL for an auth page such as /sign-in. */
export async function authPageMetadata(
  params: Promise<{ locale: string }>,
  slug: string,
  titleKey: string
): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations('common');
  const prefix = locale === defaultLocale ? '' : `/${locale}`;
  return {
    title: `${t(titleKey)} - ${t('metadata.title')}`,
    alternates: { canonical: `${envConfigs.app_url}${prefix}/${slug}` },
  };
}
