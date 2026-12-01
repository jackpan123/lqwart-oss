import { MetadataRoute } from 'next';

import { envConfigs } from '@/config';
import { defaultLocale } from '@/config/locale';
import { getBlogCategories, getBlogPosts } from '@/shared/models/blog';

// Replaces the static public/sitemap.xml, which shipped the template's
// placeholder host. Deriving the host from app_url keeps
// it correct across workers.dev today and a custom domain later, same as
// robots.ts.
//
// /blog,我们多列是为了让搜索引擎直接抓到文章;读不到文章时退回静态清单,不让
// sitemap 整个 500。
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const appUrl = envConfigs.app_url;

  const entries: MetadataRoute.Sitemap = [
    '',
    '/blog',
    '/showcases',
    '/pricing',
    '/docs',
  ].map((path) => ({
    url: `${appUrl}${path}`,
  }));

  try {
    const [categories, posts] = await Promise.all([
      getBlogCategories(defaultLocale),
      getBlogPosts(defaultLocale),
    ]);
    for (const category of categories) {
      entries.push({ url: `${appUrl}${category.url}` });
    }
    for (const post of posts) {
      if (!post.url) continue;
      entries.push({ url: `${appUrl}${post.url}` });
    }
  } catch (err) {
    console.error('[sitemap] blog entries skipped', err);
  }

  return entries;
}
