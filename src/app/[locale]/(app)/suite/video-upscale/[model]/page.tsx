import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { findVideoModelBySegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchUpscaleCatalog } from '@/shared/models/video-catalog';

/*
 * (`byte-plus-vod`),映射在 video-decor.ts 的 UPSCALE_MODEL_DECOR。
 *
 * 与 extend-video 的 `[model]` 页同一口径:**对不上的段一律 404**,不落默认条 ——
 * 渲染成 vCube。
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Upscale Video | lqwart',
  description: 'Push an existing clip to a higher resolution and frame rate.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('video-upscale');
  if (!tool) {
    notFound();
  }

  const models = await fetchUpscaleCatalog();
  const matched = findVideoModelBySegment(models, model);
  if (!matched) {
    notFound();
  }

  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
  );
}
