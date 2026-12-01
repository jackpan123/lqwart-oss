import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import {
  AUTO_MODEL_SLUG,
  MULTI_MODEL_SLUG,
  toolBySlug,
} from '@/shared/blocks/image-suite/data';
import { LEGACY_CREATE_MODEL_SLUGS } from '@/shared/blocks/image-suite/routes';
import { ImageWorkbench } from '@/shared/blocks/image-suite/workbench';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';

/*
 * 不做静态生成:(app)/layout.tsx 服务端读 cookies()(#110 侧栏折叠 SSR),
 * 整棵布局树只能动态渲染。此前的 generateStaticParams + revalidate 会让
 * 本页在生产按 SSG/ISR 语义渲染,运行时撞 cookies() 直接 500
 * (digest: DYNAMIC_SERVER_USAGE;本地 dev 无此语义所以看不出)。
 * 非法 model 段仍由下方 notFound() 兜底。
 */

export const metadata: Metadata = {
  title: 'Create Image | lqwart',
  description:
    'Turn a prompt into finished images — pick a model, add references, set the output.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const renamed = LEGACY_CREATE_MODEL_SLUGS[model];
  if (renamed) {
    redirect({ href: `/suite/create-image/${renamed}`, locale });
  }

  // 路由段 → canonicalModelId(工作台只认 registry id;段是 URL 友好别名)。
  // auto 段直通:Auto 是选择器首项而非 registry 模型,工作台内部映射默认模型。
  // 模型池从 registry 投影(model-catalog)——路由段解析与工作台喂的是
  // 同一份目录,下架的模型段自然 404。available=false 的 parity 挂牌模型
  // (juggernaut-xl 这类 hidden 行)同样 404:它们没有注册表单,放行会渲染
  // 出一个提交必 400 的「全副武装」工作台。
  const { createModels, variationModels } = await fetchImageModelCatalog();
  const matched = createModels.find((entry) => entry.routeSlug === model);
  const resolved =
    model === MULTI_MODEL_SLUG || model === AUTO_MODEL_SLUG
      ? model
      : matched && matched.available !== false
        ? matched.slug
        : undefined;
  if (!resolved) {
    notFound();
  }

  const tool = toolBySlug('create-image');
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
