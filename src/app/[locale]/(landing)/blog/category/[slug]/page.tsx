import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { envConfigs } from '@/config';
import { BlogBreadcrumb } from '@/shared/blocks/blog/blog-breadcrumb';
import { BlogPostGrid } from '@/shared/blocks/blog/blog-category-section';
import { BlogCta } from '@/shared/blocks/blog/blog-cta';
import {
  BlogJsonLd,
  breadcrumbJsonLd,
  webPageJsonLd,
} from '@/shared/blocks/blog/blog-json-ld';
import type { BlogCardLabels } from '@/shared/blocks/blog/blog-post-card';
import { BLOG_CONTAINER } from '@/shared/blocks/blog/categories';
import {
  blogAbsoluteUrl,
  blogAlternateLanguages,
  getBlogCategory,
  getBlogCategoryPosts,
} from '@/shared/models/blog';

import '@/config/style/blog.css';

/*
 * 分类页:面包屑 → h1 + 右侧副题 → 分割线 → 该分类全部
 */
export const revalidate = 3600;
// 空 generateStaticParams = 注册为 ISR 路由、按需生成后进 R2 缓存(缘由见 (landing)/page.tsx)。
export function generateStaticParams() {
  return [];
}


export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const t = await getTranslations({ locale, namespace: 'pages.blog' });
  const category = await getBlogCategory(locale, slug);
  if (!category) {
    return { title: t('metadata.title'), robots: { index: false } };
  }
  return {
    title: `${category.title} — ${envConfigs.app_name || 'lqwart'}`,
    description: category.description,
    alternates: {
      canonical: blogAbsoluteUrl(locale, `/blog/category/${slug}`),
      languages: blogAlternateLanguages(`/blog/category/${slug}`),
    },
  };
}

export default async function CategoryBlogPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const category = await getBlogCategory(locale, slug);
  if (!category) {
    notFound();
  }

  const t = await getTranslations('pages.blog');
  const posts = await getBlogCategoryPosts(locale, slug);

  const labels: BlogCardLabels = {
    by: (name) => t('sections.by', { name }),
    preview: t('sections.preview'),
  };

  const blogUrl = blogAbsoluteUrl(locale, '/blog');
  const pageUrl = blogAbsoluteUrl(locale, `/blog/category/${slug}`);
  const jsonLd = [
    webPageJsonLd({
      name: category.title,
      description: category.description,
      url: pageUrl,
      siteName: envConfigs.app_name || 'lqwart',
      siteUrl: envConfigs.app_url,
    }),
    breadcrumbJsonLd([
      { name: 'Home', item: `${envConfigs.app_url}/` },
      { name: t('messages.crumb'), item: blogUrl },
      { name: category.title, item: pageUrl },
    ]),
  ];

  return (
    <>
      <BlogJsonLd data={jsonLd} />
      <main>
        <section className="pt-[48px] pb-[48px] md:pt-[64px] md:pb-[64px] lg:pt-[80px]">
          <div className={BLOG_CONTAINER}>
            <BlogBreadcrumb
              items={[
                { label: t('messages.crumb'), href: '/blog' },
                { label: category.title },
              ]}
              className="mb-[24px]"
            />
            <div className="flex flex-col gap-[16px] md:flex-row md:items-end md:justify-between md:gap-[64px]">
              <h1 className="font-display text-[40px] leading-[48px] font-bold tracking-[-0.03em] md:text-[56px] md:leading-[64px] lg:text-[72px] lg:leading-[80px]">
                {category.title}
              </h1>
              {category.description && (
                <p className="max-w-[420px] shrink-0 text-[18px] leading-[28px] text-white md:pb-[8px]">
                  {category.description}
                </p>
              )}
            </div>
          </div>
        </section>
        <div className={BLOG_CONTAINER}>
          <div className="h-px bg-[rgba(255,255,255,0.06)]" />
        </div>
        <section className="py-[48px] md:py-[72px] lg:py-[88px]">
          <div className={BLOG_CONTAINER}>
            {posts.length > 0 ? (
              <BlogPostGrid
                posts={posts}
                categoryTitleOf={() => category.title}
                labels={labels}
              />
            ) : (
              <p className="text-[15px] text-[rgba(255,255,255,0.45)]">
                {t('messages.no_content')}
              </p>
            )}
          </div>
        </section>
      </main>
      <BlogCta
        title={t('cta.title')}
        body={t('cta.body')}
        button={t('cta.button')}
      />
    </>
  );
}
