import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_LIPSYNC_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchLipSyncCatalog } from '@/shared/models/video-catalog';

/*
 * fal 无端点),本页与 `[model]/page.tsx` 渲染同一个 <VideoWorkbench>,
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染。
 */

export const metadata: Metadata = {
  title: 'Lip-Sync | lqwart',
  description: 'Sync any face to any voice — upload who talks and what they say.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('lip-sync');
  if (!tool) {
    notFound();
  }

  // 真模型池(0048):价签与提交打的模型同源;池空时工作台 Generate 恒灰,
  // 而不是落到别的模型上去「点了必失败」。
  const models = await fetchLipSyncCatalog();
  const fallback =
    models.find((entry) => entry.routeSlug === DEFAULT_LIPSYNC_MODEL) ??
    models[0];
  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={fallback?.slug} />
  );
}
