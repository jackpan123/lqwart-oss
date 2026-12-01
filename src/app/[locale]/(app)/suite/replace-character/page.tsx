import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_REPLACE_CHARACTER_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchReplaceCharacterCatalog } from '@/shared/models/video-catalog';

/*
 * 渲染同一个 <VideoWorkbench>,唯一差别是 activeSlug 从哪来 —— 这里没有段,
 * 记忆,工作台自己 replaceState,#522)。
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Replace Character | lqwart',
  description: 'Put a different character into a clip you already shot.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('replace-character');
  if (!tool) {
    notFound();
  }

  // 真模型池:价签与提交打的模型同源;池空(全部下架)时工作台
  // submitModelSlug 为 null,Generate 恒灰 —— 而不是落到别的模型上去
  // 「点了必失败」。
  const models = await fetchReplaceCharacterCatalog();
  const fallback =
    models.find(
      (entry) => entry.routeSlug === DEFAULT_REPLACE_CHARACTER_MODEL
    ) ?? models[0];
  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={fallback?.slug} />
  );
}
