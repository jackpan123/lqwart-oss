import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { findVideoModelBySegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchExtendVideoCatalog } from '@/shared/models/video-catalog';

/*
 * (flux-3-video / ltx2-3;Grok 用 grok-imagine),映射在 video-decor.ts 的
 * EXTEND_VIDEO_MODEL_DECOR。
 *
 * 与 replace-character / modify-video 的 `[model]` 页不同:**对不上的段一律 404**,
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Extend Video | lqwart',
  description: 'Carry a short clip on past its final frame.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('extend-video');
  if (!tool) {
    notFound();
  }

  const models = await fetchExtendVideoCatalog();
  const matched = findVideoModelBySegment(models, model);
  if (!matched) {
    notFound();
  }

  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
  );
}
