import { getTranslations, setRequestLocale } from 'next-intl/server';

import { getMetadata } from '@/shared/lib/seo';
import { getLocalPostsAndCategories, PostType } from '@/shared/models/post';

import '@/config/style/blog.css';

export const revalidate = 3600;
// Empty generateStaticParams registers the route for on-demand ISR.
export function generateStaticParams() {
  return [];
}

export const generateMetadata = getMetadata({
  metadataKey: 'pages.updates.metadata',
  canonicalUrl: '/updates',
});

/** Release notes from content/logs, newest version first. */
export default async function UpdatesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('pages.updates');

  const { posts } = await getLocalPostsAndCategories({
    locale,
    type: PostType.LOG,
    postPrefix: '/updates/',
  });
  const entries = [...posts].sort((a, b) =>
    (b.version || '').localeCompare(a.version || '', undefined, { numeric: true })
  );

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-[34px] font-bold tracking-tight">{t('title')}</h1>
      <p className="mt-3 text-[16px] text-[#b0b4ba]">{t('description')}</p>
      <ol className="mt-12 flex flex-col gap-12">
        {entries.map((entry) => (
          <li key={entry.id} className="border-l border-white/10 pl-6">
            <div className="flex flex-wrap items-baseline gap-3">
              {entry.version ? (
                <span className="rounded-full bg-[#16d866]/15 px-2.5 py-0.5 text-[12px] font-semibold text-[#16d866]">
                  v{entry.version}
                </span>
              ) : null}
              {entry.date ? (
                <time className="text-[13px] text-[#80858c]">{entry.date}</time>
              ) : null}
            </div>
            <h2 className="mt-2 text-[22px] font-semibold">{entry.title}</h2>
            {entry.description ? (
              <p className="mt-1 text-[15px] text-[#b0b4ba]">{entry.description}</p>
            ) : null}
            <div className="prose-blog mt-4">{entry.body}</div>
          </li>
        ))}
      </ol>
    </main>
  );
}
