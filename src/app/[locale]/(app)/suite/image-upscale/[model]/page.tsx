import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { toolBySlug } from '@/shared/blocks/image-suite/data';
import { ImageWorkbench } from '@/shared/blocks/image-suite/workbench';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';

// 不做静态生成:(app) 布局读 cookies(),SSG 语义在生产会 500——见
// create-image/[model]/page.tsx 的同款注释。非法段由 notFound() 兜底。

export const metadata: Metadata = {
  title: 'Image Upscale | lqwart',
  description: 'Push an image to a higher resolution with the detail intact.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  /*
   * i2i 子集 —— 那批通用模型没有超分能力,面上的 Upscale factor / Preset /
   * Advanced settings 在它们身上一个也不落地。
   * 池空(迁移未跑)时回落生图 i2i 子集,退化成引入前形态而不是整页 404。
   */
  const { upscaleModels, createModels } = await fetchImageModelCatalog();
  const pool =
    upscaleModels.length > 0
      ? upscaleModels
      : createModels.filter((entry) => entry.i2i);
  // 裸路由段(routeSlug === '')不从这里进 —— 那条模型住在上一级壳页。
  const resolved = pool.find(
    (entry) => entry.routeSlug !== '' && entry.routeSlug === model
  )?.slug;
  if (!resolved) {
    notFound();
  }

  const tool = toolBySlug('image-upscale');
  if (!tool) {
    notFound();
  }

  return (
    <ImageWorkbench
      tool={tool}
      modelSlug={resolved}
      models={createModels}
      upscaleModels={pool}
    />
  );
}
