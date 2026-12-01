import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { EditImageWorkbenchClient } from '@/shared/blocks/image-suite/edit-image-workbench-client';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';


export const metadata: Metadata = {
  title: 'Edit Image | lqwart',
  description:
    'Describe it, mark it up, or mask an area — three ways to change a picture.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // 编辑池从 registry 投影(model-catalog):上下架/改价改数据库即生效。
  const { editModels } = await fetchImageModelCatalog();
  return <EditImageWorkbenchClient models={editModels} />;
}
