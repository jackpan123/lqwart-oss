import { getTranslations, setRequestLocale } from 'next-intl/server';

import { envConfigs } from '@/config';
import { BlogCategorySection } from '@/shared/blocks/blog/blog-category-section';
import { BlogCta } from '@/shared/blocks/blog/blog-cta';
import { BlogFeatured } from '@/shared/blocks/blog/blog-featured';
import { BlogHero } from '@/shared/blocks/blog/blog-hero';
import {
  BlogJsonLd,
  breadcrumbJsonLd,
  webPageJsonLd,
} from '@/shared/blocks/blog/blog-json-ld';
import {
  BlogPillNav,
  type BlogNavItem,
} from '@/shared/blocks/blog/blog-pill-nav';
import type { BlogCardLabels } from '@/shared/blocks/blog/blog-post-card';
import { BLOG_UNCATEGORIZED } from '@/shared/blocks/blog/categories';
import { getMetadata } from '@/shared/lib/seo';
import {
  blogAbsoluteUrl,
  blogAlternateLanguages,
  getBlogIndexData,
} from '@/shared/models/blog';

import '@/config/style/blog.css';

/*
 * 博客首页:hero → 吸顶分类胶囊 → Featured(1 大 + 2 横)
 * → 六个分类区块(各 4 篇 + View All)→ 未分类区 → CTA。全部服务端装配,胶囊条与
 * 目录 / 分享是仅有的客户端组件。
 */
export const revalidate = 3600;
// 空 generateStaticParams = 注册为 ISR 路由、按需生成后进 R2 缓存(缘由见 (landing)/page.tsx)。
export function generateStaticParams() {
  return [];
}

const baseMetadata = getMetadata({
  metadataKey: 'pages.blog.metadata',
  canonicalUrl: '/blog',
});

// 站级 getMetadata 只给 canonical;博客再补 hreflang。
export async function generateMetadata(ctx: {
  params: Promise<{ locale: string }>;
}) {
  const metadata = await baseMetadata(ctx);
  return {
    ...metadata,
    alternates: {
      ...(metadata.alternates ?? {}),
      languages: blogAlternateLanguages('/blog'),
    },
  };
}

export default async function BlogPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations('pages.blog');
  const data = await getBlogIndexData(locale);

  const labels: BlogCardLabels = {
    by: (name) => t('sections.by', { name }),
    preview: t('sections.preview'),
  };

  const navItems: BlogNavItem[] = [
    { id: 'hero', label: t('nav.all') },
    ...(data.featured.length > 0
      ? [{ id: 'featured', label: t('nav.featured') }]
      : []),
    ...data.sections.map((section) => ({
      id: section.category.anchor,
      label: section.category.title,
    })),
    ...(data.uncategorized.length > 0
      ? [{ id: BLOG_UNCATEGORIZED, label: t('nav.uncategorized') }]
      : []),
  ];

  const pageUrl = blogAbsoluteUrl(locale, '/blog');
  const previewImage = envConfigs.app_preview_image?.startsWith('http')
    ? envConfigs.app_preview_image
    : `${envConfigs.app_url}${envConfigs.app_preview_image || ''}`;
  const jsonLd = [
    webPageJsonLd({
      name: t('metadata.title'),
      description: t('metadata.description'),
      url: pageUrl,
      image: previewImage,
      siteName: envConfigs.app_name || 'lqwart',
      siteUrl: envConfigs.app_url,
    }),
    breadcrumbJsonLd([
      { name: 'Home', item: `${envConfigs.app_url}/` },
      { name: t('messages.crumb'), item: pageUrl },
    ]),
  ];

  return (
    <>
      <BlogJsonLd data={jsonLd} />
      <main>
        <BlogHero
          eyebrow={t('hero.eyebrow')}
          titleLine1={t('hero.title_line1')}
          titleLine2={t('hero.title_line2')}
          subtitle={t('hero.subtitle')}
        />
        <BlogPillNav items={navItems} />
        {data.featured.length > 0 && (
          <BlogFeatured
            posts={data.featured}
            heading={t('sections.featured')}
            featuredTag={t('sections.featured_tag')}
            labels={labels}
          />
        )}
        {data.sections.map((section) => (
          <BlogCategorySection
            key={section.category.slug}
            anchor={section.category.anchor}
            title={section.category.title}
            viewAllHref={section.category.url}
            viewAllLabel={t('sections.view_all')}
            posts={section.posts}
            categoryTitle={section.category.title}
            labels={labels}
          />
        ))}
        {data.uncategorized.length > 0 && (
          <BlogCategorySection
            anchor={BLOG_UNCATEGORIZED}
            title={data.uncategorizedCategory.title}
            viewAllLabel={t('sections.view_all')}
            posts={data.uncategorized}
            categoryTitle={data.uncategorizedCategory.title}
            labels={labels}
          />
        )}
      </main>
      <BlogCta
        title={t('cta.title')}
        body={t('cta.body')}
        button={t('cta.button')}
      />
    </>
  );
}
