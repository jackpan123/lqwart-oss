import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import {
  DEFAULT_VARIATIONS_MODEL,
  toolBySlug,
} from '@/shared/blocks/image-suite/data';
import { ImageWorkbench } from '@/shared/blocks/image-suite/workbench';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';

// 不做静态生成:(app) 布局读 cookies(),SSG 语义在生产会 500——见
// create-image/[model]/page.tsx 的同款注释。非法段由 notFound() 兜底。

export const metadata: Metadata = {
  title: 'Image Variations | lqwart',
  description: 'Spin new versions off an image you already have.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  // 路由段 → canonicalModelId(工作台只认 registry id;段是 URL 友好别名)。
  // 模型池从 registry 投影(model-catalog);下架的模型段自然 404。
  // variations 是带源图的 i2i 面:纯 t2i 模型(flux-2 系/recraft/z-image)
  // 的直链段一并 404——它们在这里提交必被内核拒。
  const { createModels, variationModels } = await fetchImageModelCatalog();
  const resolved = variationModels.find(
    (entry) => entry.routeSlug === model
  )?.slug;
  if (!resolved) {
    /*
     * 旧版把 Create Image 的 i2i 子集直接当 Variations 目录。已存在的旧链接
     * 平滑落到新目录默认模型；真正未知的 slug 仍保持 404。
     *
     * 重定向前必须确认目标既不是自己、又确实在 variations 目录里:
     * DEFAULT_VARIATIONS_MODEL 是 grok-imagine,而它在 create 与 variations
     * 两份目录里 routeSlug 同名。一旦它的 i2i 路由被停用/改成同优先级并列
     * (后台改 model_provider_route 即可,不发版),它就只剩在 createModels 里
     * —— 此时访问 /suite/image-variations/grok-imagine 会重定向到自己,
     * 无限 307,整个 Variations 入口不可达。缺了这道闸就是拿 404 换死循环。
     */
    const fallbackRoutable =
      model !== DEFAULT_VARIATIONS_MODEL &&
      variationModels.some(
        (entry) => entry.routeSlug === DEFAULT_VARIATIONS_MODEL
      );
    if (fallbackRoutable && createModels.some((e) => e.routeSlug === model)) {
      redirect({
        href: `/suite/image-variations/${DEFAULT_VARIATIONS_MODEL}`,
        locale,
      });
    }
    notFound();
  }

  const tool = toolBySlug('image-variations');
  if (!tool) {
    notFound();
  }

  return (
    <ImageWorkbench
      tool={tool}
      modelSlug={resolved}
      models={createModels}
      variationModels={variationModels}
    />
  );
}
