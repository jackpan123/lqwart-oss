import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { toolBySlug } from '@/shared/blocks/image-suite/data';
import { ImageWorkbench } from '@/shared/blocks/image-suite/workbench';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';


export const metadata: Metadata = {
  title: 'Change Background | lqwart',
  description: 'Swap the backdrop behind your subject with a reference or a description.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = toolBySlug('change-image-background');
  if (!tool) {
    notFound();
  }

  // 模型池从 registry 投影(model-catalog):本页无模型路由段,提交模型
  // 取池首项/工作台默认逻辑。
  const { createModels } = await fetchImageModelCatalog();
  return <ImageWorkbench tool={tool} models={createModels} />;
}
