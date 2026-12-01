import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { envConfigs } from '@/config';
import { defaultLocale } from '@/config/locale';

type MetadataOptions = {
  title?: string;
  description?: string;
  keywords?: string;
  /** Message namespace holding title / description / keywords for this page. */
  metadataKey?: string;
  /** Relative path or absolute URL. Only pages that know their URL set it. */
  canonicalUrl?: string;
  imageUrl?: string;
  appName?: string;
  noIndex?: boolean;
};

type Texts = { title: string; description: string; keywords: string };

async function textsFrom(namespace: string): Promise<Texts> {
  const t = await getTranslations(namespace);
  const read = (key: keyof Texts) => (t.has(key) ? t(key) : '');
  return { title: read('title'), description: read('description'), keywords: read('keywords') };
}

const absolute = (url: string) => (/^https?:\/\//.test(url) ? url : `${envConfigs.app_url}${url}`);

function canonicalFor(path: string, locale: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const prefix = locale && locale !== defaultLocale ? `/${locale}` : '';
  const url = `${envConfigs.app_url}${prefix}${normalized}`;
  return prefix && url.endsWith('/') ? url.slice(0, -1) : url;
}

/**
 * Builds a `generateMetadata` function for a page. Texts resolve in order:
 * explicit options → `metadataKey` messages → `common.metadata`. A canonical
 * link is emitted only when `canonicalUrl` is given, so pages without one are
 * never declared duplicates of the home page.
 */
export function getMetadata(options: MetadataOptions = {}) {
  return async function generateMetadata({
    params,
  }: {
    params: Promise<{ locale: string }>;
  }): Promise<Metadata> {
    const { locale } = await params;
    setRequestLocale(locale);

    const fallback = await textsFrom('common.metadata');
    const page = options.metadataKey ? await textsFrom(options.metadataKey) : undefined;
    const pick = (key: keyof Texts) => options[key] || page?.[key] || fallback[key];

    const title = pick('title');
    const description = pick('description');
    const image = absolute(options.imageUrl || envConfigs.app_preview_image);
    const canonical = options.canonicalUrl ? canonicalFor(options.canonicalUrl, locale) : undefined;
    const indexable = !options.noIndex;

    return {
      title,
      description,
      keywords: pick('keywords'),
      ...(canonical ? { alternates: { canonical } } : {}),
      openGraph: {
        type: 'website',
        locale,
        ...(canonical ? { url: canonical } : {}),
        title,
        description,
        siteName: options.appName || envConfigs.app_name || '',
        images: [image],
      },
      twitter: { card: 'summary_large_image', title, description, images: [image], site: envConfigs.app_url },
      robots: { index: indexable, follow: indexable },
    };
  };
}
