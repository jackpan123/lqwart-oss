/**
 * 博客三种页的数据装配:
 * - 首页 = Featured(≤3)+ 六个分类区块(各 ≤4,按目录顺序)+ 未分类区;
 * - 文章页 = getPost(post.tsx)+ 分类信息。
 *
 * 文章来源仍是 post.tsx 的「本地 MDX + 库表」合并;这里只负责按分类分组与
 * i18n 文案,不碰 IO 细节。
 */
import { getTranslations } from 'next-intl/server';

import {
  BLOG_CATEGORY_SLUGS,
  BLOG_FEATURED_SIZE,
  BLOG_SECTION_SIZE,
  BLOG_UNCATEGORIZED,
  blogCategoryOf,
  isBlogCategorySlug,
} from '@/shared/blocks/blog/categories';
import {
  blogAbsoluteUrl,
  blogAlternateLanguages,
} from '@/shared/blocks/blog/urls';
import type { Post as BlogPostType } from '@/shared/types/blocks/blog';

import { getPostsAndCategories } from './post';

export type BlogCategoryInfo = {
  slug: string;
  title: string;
  description: string;
  url: string;
  anchor: string;
};

export type BlogSection = {
  category: BlogCategoryInfo;
  posts: BlogPostType[];
};

export type BlogIndexData = {
  featured: BlogPostType[];
  sections: BlogSection[];
  uncategorized: BlogPostType[];
  uncategorizedCategory: BlogCategoryInfo;
};

export { blogAbsoluteUrl, blogAlternateLanguages };

export { blogCategoryOf };

export async function getBlogCategories(
  locale: string
): Promise<BlogCategoryInfo[]> {
  const t = await getTranslations({
    locale,
    namespace: 'pages.blog.categories',
  });
  return BLOG_CATEGORY_SLUGS.map((slug) => ({
    slug,
    title: t(`${slug}.title`),
    description: t(`${slug}.description`),
    url: `/blog/category/${slug}`,
    anchor: slug,
  }));
}

export async function getUncategorizedCategory(
  locale: string
): Promise<BlogCategoryInfo> {
  const t = await getTranslations({ locale, namespace: 'pages.blog.nav' });
  return {
    slug: BLOG_UNCATEGORIZED,
    title: t('uncategorized'),
    description: '',
    url: '/blog',
    anchor: BLOG_UNCATEGORIZED,
  };
}

export async function getBlogCategory(
  locale: string,
  slug: string
): Promise<BlogCategoryInfo | null> {
  if (!isBlogCategorySlug(slug)) return null;
  const categories = await getBlogCategories(locale);
  return categories.find((c) => c.slug === slug) ?? null;
}

/** 全部已发布文章(本地 + 库表合并,按日期倒序)。 */
export async function getBlogPosts(locale: string): Promise<BlogPostType[]> {
  const { posts } = await getPostsAndCategories({
    locale,
    page: 1,
    limit: 1000,
  });
  return posts;
}

export async function getBlogIndexData(locale: string): Promise<BlogIndexData> {
  const [posts, categories, uncategorizedCategory] = await Promise.all([
    getBlogPosts(locale),
    getBlogCategories(locale),
    getUncategorizedCategory(locale),
  ]);

  const flagged = posts.filter((p) => p.featured);
  const featured = [...flagged];
  for (const p of posts) {
    if (featured.length >= BLOG_FEATURED_SIZE) break;
    if (!featured.includes(p)) featured.push(p);
  }

  const sections: BlogSection[] = categories
    .map((category) => ({
      category,
      posts: posts
        .filter((p) => blogCategoryOf(p) === category.slug)
        .slice(0, BLOG_SECTION_SIZE),
    }))
    .filter((section) => section.posts.length > 0);

  const uncategorized = posts.filter(
    (p) => blogCategoryOf(p) === BLOG_UNCATEGORIZED
  );

  return {
    featured: featured.slice(0, BLOG_FEATURED_SIZE),
    sections,
    uncategorized,
    uncategorizedCategory,
  };
}

export async function getBlogCategoryPosts(
  locale: string,
  slug: string
): Promise<BlogPostType[]> {
  const posts = await getBlogPosts(locale);
  return posts.filter((p) => blogCategoryOf(p) === slug);
}

/** 分类标题查表(卡片芯片用);未分类回「Uncategorized」文案。 */
export function blogCategoryTitle(
  categories: BlogCategoryInfo[],
  uncategorized: BlogCategoryInfo,
  post: BlogPostType
): string {
  const slug = blogCategoryOf(post);
  return categories.find((c) => c.slug === slug)?.title ?? uncategorized.title;
}
