/**
 * 博客分类:六个分类 + 「未分类」兜底。标题 / 副题走 i18n
 * `pages.blog.categories.<slug>`,这里只放 slug 与顺序(= 首页区块顺序 =
 * 吸顶胶囊顺序)。文章 frontmatter 的 `category` 与库表文章的 taxonomy slug
 * 都对到这张表;对不上的进「未分类」区,而不是静默消失。
 */
export const BLOG_CATEGORY_SLUGS = [
  'updates',
  'cultural-conversations',
  'case-studies',
  'feature-guides',
  'video-guides',
  'image-guides',
] as const;

export type BlogCategorySlug = (typeof BLOG_CATEGORY_SLUGS)[number];

export const BLOG_UNCATEGORIZED = 'uncategorized';

export function isBlogCategorySlug(slug: string): slug is BlogCategorySlug {
  return (BLOG_CATEGORY_SLUGS as readonly string[]).includes(slug);
}

/** 文章归属的分类 slug;不在注册表里的一律进「未分类」(纯函数,单测直调)。 */
export function blogCategoryOf(post: { category?: string }): string {
  const slug = (post.category || '').trim();
  return isBlogCategorySlug(slug) ? slug : BLOG_UNCATEGORIZED;
}

export const BLOG_CONTAINER =
  'mx-auto w-full max-w-[1440px] px-4 md:px-6 lg:px-10';

export const BLOG_ASSETS = {
  heroBg: '/imgs/placeholders/lq-panel-a.png',
  ctaBg: '/imgs/placeholders/lq-panel-b.png',
} as const;

export const BLOG_SECTION_SIZE = 4;

/** Featured 区篇数:1 张大卡 + 2 张横卡。 */
export const BLOG_FEATURED_SIZE = 3;
