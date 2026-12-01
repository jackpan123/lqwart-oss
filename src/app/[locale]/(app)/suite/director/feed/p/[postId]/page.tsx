import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import {
  getCommunityCategory,
  getCommunityPost,
} from '@/app/api/community/queries';
import { DirectorFeedPostPage } from '@/shared/blocks/director/director-category-feed-page';

/*
 * (app)/layout.tsx 服务端读 cookies(),SSG/ISR 会在生产撞
 * DYNAMIC_SERVER_USAGE 500。
 *
 * 路由段 `p` 是静态的,排在同级的 `[category]` 之前解析,两条路由可以并存。
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ postId: string }>;
}): Promise<Metadata> {
  const { postId } = await params;
  const found = await getCommunityPost(postId);
  if (!found) return { title: 'Director feed | lqwart' };
  return {
    title: `${found.post.title || 'Director inspiration'} | lqwart`,
    description: found.post.description || undefined,
  };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; postId: string }>;
}) {
  const { locale, postId } = await params;
  setRequestLocale(locale);

  const found = await getCommunityPost(postId);
  if (!found) notFound();

  const category = await getCommunityCategory('director', found.categorySlug);

  return <DirectorFeedPostPage post={found.post} category={category} />;
}
