import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchVideoToolModel } from '@/shared/models/video-catalog';

export const metadata: Metadata = {
  title: 'Replace Background | lqwart',
  description:
    'Drop your subject into a different setting — the background changes, the performance stays.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  /*
   * 但 tab 切换切的是路由(banner 标题随之变),所以这里保持三条独立页面 ——
   * 三个 slug 各自去 data.ts 取自己那条声明,modeTabs 的 active 与 href 也写在
   * 数据里。渲染器不认工具名,页面之间也就不需要互相知道对方存在。
   */
  const tool = videoToolBySlug('replace-background');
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
