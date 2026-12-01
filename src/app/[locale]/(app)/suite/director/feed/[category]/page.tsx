import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { getCommunityCategory } from '@/app/api/community/queries';
import { DirectorCategoryFeedPage } from '@/shared/blocks/director/director-category-feed-page';

/*
 * (app)/layout.tsx 服务端读 cookies(),SSG/ISR 会在生产撞
 * DYNAMIC_SERVER_USAGE 500。
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: string }>;
}): Promise<Metadata> {
  const { category: slug } = await params;
  const category = await getCommunityCategory('director', slug);
  if (!category) return { title: 'Director feed | lqwart' };
  return {
    title: `${category.label} · Director feed | lqwart`,
    description: category.blurb,
  };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; category: string }>;
}) {
  const { locale, category: slug } = await params;
  setRequestLocale(locale);

  /* 未上架 / 不存在的品类当 404 —— 不渲染一个空壳页把用户留在死路上。 */
  const category = await getCommunityCategory('director', slug);
  if (!category) notFound();

  return <DirectorCategoryFeedPage category={category} />;
}
