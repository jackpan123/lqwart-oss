import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchVideoToolModel } from '@/shared/models/video-catalog';

/*
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Add Sound Effect | lqwart',
  description: 'Score a silent clip with sound written from a description.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('add-sound-effect');
  if (!tool) {
    notFound();
  }

  /*
   * 这一面背后那条模型(迁移 0032 上架)。查不到 = 该能力这一轮没有
   * 可路由的供给,工作台据此把 Generate 关闸 —— 而不是落到别的模型
   * 上去「点了必失败」。
   */
  const toolModel = tool.capability
    ? await fetchVideoToolModel(tool.capability)
    : null;
  return <VideoWorkbench tool={tool} toolModel={toolModel} />;
}
