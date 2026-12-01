/**
 * File-based content: blog posts (content/posts), static pages (content/pages)
 * and release notes (content/logs), all loaded through fumadocs-mdx.
 */
import type { ReactNode } from 'react';
import { getMDXComponents } from '@/mdx-components';
import { createRelativeLink } from 'fumadocs-ui/mdx';

import { logsSource, pagesSource, postsSource } from '@/core/docs/source';
import type {
  Category as BlogCategoryType,
  Post as BlogPostType,
} from '@/shared/types/blocks/blog';

import { resolveReadMinutes } from './reading-time';

/** Which collection a listing reads from. */
export enum PostType {
  ARTICLE = 'article',
  LOG = 'log',
}

type Frontmatter = Record<string, unknown>;
type MdxPage = NonNullable<ReturnType<typeof postsSource.getPage>>;

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Locale-aware display date for a frontmatter date string. */
export function getPostDate({
  created_at,
  locale,
}: {
  created_at: string;
  locale?: string;
}): string {
  const date = new Date(created_at);
  if (Number.isNaN(date.getTime())) return created_at;
  if (locale?.startsWith('zh')) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getUTCFullYear()}/${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}`;
  }
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Strips the collection prefix (and optional locale segment) from a page URL. */
export function getPostSlug({
  url,
  locale,
  prefix = '/blog/',
}: {
  url: string;
  locale: string;
  prefix?: string;
}): string {
  for (const head of [prefix, `/${locale}${prefix}`]) {
    if (url.startsWith(head)) return url.slice(head.length);
  }
  return url;
}

/** Removes a leading YAML front-matter block from markdown source. */
export function removePostFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
}

function blogExtras(
  frontmatter: Frontmatter,
  locale: string
): Pick<BlogPostType, 'category' | 'featured' | 'read_minutes' | 'hero_video'> {
  return {
    category: str(frontmatter.category),
    featured: frontmatter.featured === true,
    read_minutes: resolveReadMinutes({
      explicit: frontmatter.read_minutes,
      structuredData: frontmatter.structuredData,
      locale,
    }),
    hero_video: str(frontmatter.hero_video),
  };
}

function renderBody(page: MdxPage, source: typeof postsSource | typeof pagesSource): ReactNode {
  const Body = page.data.body;
  return (
    <Body components={getMDXComponents({ a: createRelativeLink(source, page) })} />
  );
}

function displayDate(frontmatter: Frontmatter, locale: string): string {
  const raw = str(frontmatter.created_at);
  return raw ? getPostDate({ created_at: raw, locale }) : '';
}

/** One blog post with its rendered body, or null when the slug does not exist. */
export async function getLocalPost({
  slug,
  locale,
  postPrefix = '/blog/',
}: {
  slug: string;
  locale: string;
  postPrefix?: string;
}): Promise<BlogPostType | null> {
  const page = postsSource.getPage([slug], locale);
  if (!page) return null;
  const frontmatter = page.data as unknown as Frontmatter;
  return {
    id: page.path,
    slug,
    title: page.data.title || '',
    description: page.data.description || '',
    content: '',
    body: renderBody(page, postsSource),
    toc: page.data.toc,
    created_at: displayDate(frontmatter, locale),
    author_name: str(frontmatter.author_name),
    author_image: str(frontmatter.author_image),
    author_role: '',
    image: str(frontmatter.image),
    url: `${postPrefix}${slug}`,
    ...blogExtras(frontmatter, locale),
  };
}

/** Blog post lookup used by the post route (file-based only). */
export async function getPost(args: {
  slug: string;
  locale: string;
  postPrefix?: string;
}): Promise<BlogPostType | null> {
  return getLocalPost(args);
}

/** A static page from content/pages, or null. */
export async function getLocalPage({
  slug,
  locale,
}: {
  slug: string;
  locale: string;
}): Promise<BlogPostType | null> {
  const page = pagesSource.getPage([slug], locale);
  if (!page) return null;
  const frontmatter = page.data as unknown as Frontmatter;
  return {
    id: page.path,
    slug,
    title: page.data.title || '',
    description: page.data.description || '',
    content: '',
    body: renderBody(page, pagesSource),
    toc: page.data.toc,
    created_at: displayDate(frontmatter, locale),
    author_name: str(frontmatter.author_name),
    author_image: str(frontmatter.author_image),
    author_role: '',
    url: `/${locale}/${slug}`,
  };
}

/** All posts (or release notes) for a locale, newest first. */
export async function getLocalPostsAndCategories({
  locale,
  postPrefix = '/blog/',
  type = PostType.ARTICLE,
}: {
  locale: string;
  postPrefix?: string;
  categoryPrefix?: string;
  type?: PostType;
}): Promise<{
  posts: BlogPostType[];
  postsCount: number;
  categories: BlogCategoryType[];
  categoriesCount: number;
}> {
  const pages = type === PostType.LOG ? logsSource.getPages(locale) : postsSource.getPages(locale);
  const posts = pages.map((page): BlogPostType => {
    const frontmatter = page.data as unknown as Frontmatter;
    const slug = getPostSlug({ url: page.url, locale, prefix: postPrefix });
    const createdAt = displayDate(frontmatter, locale);
    let body: ReactNode = undefined;
    if (type === PostType.LOG) {
      const Body = page.data.body;
      body = <Body components={getMDXComponents()} />;
    }
    return {
      id: page.path,
      slug,
      title: page.data.title || '',
      description: page.data.description || '',
      author_name: str(frontmatter.author_name),
      author_image: str(frontmatter.author_image),
      created_at: createdAt,
      date: str(frontmatter.date) || createdAt,
      image: str(frontmatter.image),
      url: `${postPrefix}${slug}`,
      version: str(frontmatter.version),
      tags: Array.isArray(frontmatter.tags) ? (frontmatter.tags as string[]) : [],
      body,
      ...blogExtras(frontmatter, locale),
    };
  });
  const time = (p: BlogPostType) => {
    const t = new Date(p.date || p.created_at || 0).getTime();
    return Number.isNaN(t) ? 0 : t;
  };
  posts.sort((a, b) => time(b) - time(a));
  return { posts, postsCount: posts.length, categories: [], categoriesCount: 0 };
}

/** Blog listing data (file-based posts; categories come from frontmatter). */
export async function getPostsAndCategories({
  locale,
  postPrefix = '/blog/',
  categoryPrefix = '/blog/category/',
}: {
  page?: number;
  limit?: number;
  locale: string;
  postPrefix?: string;
  categoryPrefix?: string;
}) {
  return getLocalPostsAndCategories({ locale, postPrefix, categoryPrefix });
}
