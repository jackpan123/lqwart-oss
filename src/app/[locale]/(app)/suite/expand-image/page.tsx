import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { ExpandImageWorkbench } from '@/shared/blocks/image-suite/expand-image-workbench';
import { toolBySlug } from '@/shared/blocks/image-suite/data';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';


export const metadata: Metadata = {
  title: 'Expand Image | lqwart',
  description: 'Widen the frame and let the scene continue past its original edges.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // 工具本身仍登记在 IMAGE_TOOLS(那张表同时是提交表单注册表的输入),
  // 但这个面的 UI 是自有画布工作台,不走通用 field schema 渲染。
  if (!toolBySlug('expand-image')) {
    notFound();
  }

  // 模型池从 registry 投影(model-catalog):本页无模型路由段,提交模型
  // 取池首个具备 i2i 能力的模型。
  const { createModels } = await fetchImageModelCatalog();
  return <ExpandImageWorkbench models={createModels} />;
}
