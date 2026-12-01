import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { envConfigs } from '@/config';
import { BlogCta } from '@/shared/blocks/blog/blog-cta';
import {
  articleJsonLd,
  BlogJsonLd,
  breadcrumbJsonLd,
  webPageJsonLd,
} from '@/shared/blocks/blog/blog-json-ld';
import { BlogPostHeader } from '@/shared/blocks/blog/blog-post-header';
import { BlogShareRail } from '@/shared/blocks/blog/blog-share-rail';
import { BlogToc } from '@/shared/blocks/blog/blog-toc';
import { BLOG_CONTAINER } from '@/shared/blocks/blog/categories';
import { MarkdownPreview } from '@/shared/blocks/common';
import {
  blogAbsoluteUrl,
  blogAlternateLanguages,
  blogCategoryOf,
  getBlogCategories,
  getUncategorizedCategory,
} from '@/shared/models/blog';
import { getPost } from '@/shared/models/post';

import '@/config/style/blog.css';

/*
 * 文章页:面包屑 → 分类眉题 → h1 → 作者行 + Summarize with →
 */
export const revalidate = 3600;
// 空 generateStaticParams = 注册为 ISR 路由、按需生成后进 R2 缓存(缘由见 (landing)/page.tsx)。
export function generateStaticParams() {
  return [];
}


function absoluteImage(image?: string): string {
  if (image && image.startsWith('http')) return image;
  if (image)
    return `${envConfigs.app_url}${image.startsWith('/') ? '' : '/'}${image}`;
  const preview = envConfigs.app_preview_image || '';
  return preview.startsWith('http')
    ? preview
    : `${envConfigs.app_url}${preview}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const t = await getTranslations({ locale, namespace: 'pages.blog' });
  const canonical = blogAbsoluteUrl(locale, `/blog/${slug}`);

  const post = await getPost({ slug, locale });
  if (!post) {
    return { title: t('post.not_found'), robots: { index: false } };
  }

  const image = absoluteImage(post.image);
  return {
    title: post.title,
    description: post.description,
    alternates: {
      canonical,
      languages: blogAlternateLanguages(`/blog/${slug}`),
    },
    openGraph: {
      type: 'article',
      title: post.title,
      description: post.description,
      url: canonical,
      images: [{ url: image, alt: post.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.description,
      images: [image],
    },
  };
}

export default async function BlogDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const post = await getPost({ slug, locale });
  if (!post) {
    notFound();
  }

  const [t, categories, uncategorized] = await Promise.all([
    getTranslations('pages.blog'),
    getBlogCategories(locale),
    getUncategorizedCategory(locale),
  ]);

  const category = categories.find((c) => c.slug === blogCategoryOf(post));
  const categoryTitle = category?.title ?? uncategorized.title;
  const url = blogAbsoluteUrl(locale, `/blog/${slug}`);
  const blogUrl = blogAbsoluteUrl(locale, '/blog');
  const readLabel = post.read_minutes
    ? t('post.min_read', { minutes: post.read_minutes })
    : '';

  const jsonLd = [
    webPageJsonLd({
      name: post.title || '',
      description: post.description || '',
      url,
      image: absoluteImage(post.image),
      siteName: envConfigs.app_name || 'lqwart',
      siteUrl: envConfigs.app_url,
    }),
    breadcrumbJsonLd([
      { name: 'Home', item: `${envConfigs.app_url}/` },
      { name: t('messages.crumb'), item: blogUrl },
      ...(category
        ? [
            {
              name: category.title,
              item: blogAbsoluteUrl(locale, category.url),
            },
          ]
        : []),
      { name: post.title || '', item: url },
    ]),
    articleJsonLd({
      headline: post.title || '',
      description: post.description || '',
      url,
      image: absoluteImage(post.image),
      datePublished: post.date || post.created_at,
      authorName: post.author_name,
      siteName: envConfigs.app_name || 'lqwart',
      siteUrl: envConfigs.app_url,
    }),
  ];

  return (
    <>
      <BlogJsonLd data={jsonLd} />
      <main>
        <BlogPostHeader
          post={post}
          crumbs={[
            { label: t('messages.crumb'), href: '/blog' },
            ...(category
              ? [{ label: category.title, href: category.url }]
              : []),
            { label: post.title || '' },
          ]}
          categoryTitle={categoryTitle}
          categoryHref={category?.url}
          readLabel={readLabel}
          summarize={{
            summarizeWith: t('post.summarize_with'),
            prompt: t('post.summarize_prompt', { url }),
          }}
        />

        {(post.image || post.hero_video) && (
          <section className="pb-[48px] md:pb-[64px]">
            <div className={BLOG_CONTAINER}>
              <div className="aspect-[2/1] overflow-hidden rounded-[20px]">
                {post.hero_video ? (
                  <video
                    className="h-full w-full object-cover"
                    autoPlay
                    muted
                    loop
                    playsInline
                    poster={post.image || undefined}
                  >
                    <source src={post.hero_video} type="video/mp4" />
                  </video>
                ) : (
                  <img
                    src={post.image}
                    alt={post.title || ''}
                    className="h-full w-full object-cover"
                    loading="eager"
                    decoding="async"
                  />
                )}
              </div>
            </div>
          </section>
        )}

        <section className="pb-[48px] md:pb-[72px] lg:pb-[88px]">
          <div className={BLOG_CONTAINER}>
            <div className="blog-layout">
              <aside className="blog-sidebar">
                {post.toc && post.toc.length > 0 && (
                  <BlogToc toc={post.toc} heading={t('post.contents')} />
                )}
              </aside>
              <article className="prose-blog">
                {post.body
                  ? post.body
                  : post.content && <MarkdownPreview content={post.content} />}
              </article>
              <aside className="blog-sidebar">
                <BlogShareRail
                  url={url}
                  title={post.title || ''}
                  labels={{
                    x: t('post.share_x'),
                    linkedin: t('post.share_linkedin'),
                    copy: t('post.copy_link'),
                    copied: t('post.link_copied'),
                    copyFailed: t('post.copy_failed'),
                  }}
                />
              </aside>
            </div>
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
