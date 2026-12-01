import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import {
  DEFAULT_UPSCALE_MODEL,
  toolBySlug,
} from '@/shared/blocks/image-suite/data';
import { ImageWorkbench } from '@/shared/blocks/image-suite/workbench';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';

export const metadata: Metadata = {
  title: 'Image Upscale | lqwart',
  description: 'Push an image to a higher resolution with the detail intact.',
};

/**
 * Image Upscale 壳页 —— **不是** 302 到默认模型段。
 *
 * 地址栏就退回 `/suite/image-upscale`,没有 model 段)。所以裸路由必须自己
 *
 * 只有在 upscale 专池整个缺位(0030 迁移未跑)时才退回旧的补段行为。
 */
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { upscaleModels, createModels } = await fetchImageModelCatalog();
  const bare = upscaleModels.find((entry) => entry.routeSlug === '');
  if (!bare) {
    // next-intl 的 redirect 类型不是 never,显式 return 让控制流对 TS 也成立。
    return redirect({
      href: `/suite/image-upscale/${DEFAULT_UPSCALE_MODEL}`,
      locale,
    });
  }

  const tool = toolBySlug('image-upscale');
  if (!tool) {
    notFound();
  }

  return (
    <ImageWorkbench
      tool={tool}
      modelSlug={bare.slug}
      models={createModels}
      upscaleModels={upscaleModels}
    />
  );
}
