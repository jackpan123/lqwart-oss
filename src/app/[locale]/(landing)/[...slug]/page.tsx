import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { envConfigs } from '@/config';
import { getLocalPage } from '@/shared/models/post';

import '@/config/style/blog.css';

export const revalidate = 3600;

type Params = Promise<{ locale: string; slug: string | string[] }>;

/** `content/pages` slug from the catch-all segment; null for asset-like paths. */
function pageSlug(slug: string | string[]): string | null {
  const value = Array.isArray(slug) ? slug.join('/') : slug;
  if (!value || value.includes('.') || value.startsWith('@')) return null;
  return value;
}

function canonicalFor(locale: string, slug: string): string {
  const prefix = locale === envConfigs.locale ? '' : `/${locale}`;
  return `${envConfigs.app_url}${prefix}/${slug}`;
}

export async function generateMetadata({ params }: { params: Params }) {
  const { locale, slug } = await params;
  const path = pageSlug(slug);
  if (!path) return;
  const page = await getLocalPage({ slug: path, locale });
  if (page) {
    return {
      title: page.title,
      description: page.description,
      alternates: { canonical: canonicalFor(locale, path) },
    };
  }
  const t = await getTranslations('common.metadata');
  return { title: t('title'), description: t('description') };
}

/** Static pages from content/pages (about, privacy policy, terms...). */
export default async function StaticContentPage({ params }: { params: Params }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const path = pageSlug(slug);
  if (!path) notFound();
  const page = await getLocalPage({ slug: path, locale });
  if (!page) notFound();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-[34px] font-bold tracking-tight">{page.title}</h1>
      {page.description ? (
        <p className="mt-3 text-[16px] text-[#b0b4ba]">{page.description}</p>
      ) : null}
      <article className="prose-blog mt-10">{page.body}</article>
    </main>
  );
}
