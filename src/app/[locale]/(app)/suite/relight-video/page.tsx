import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchVideoToolModel } from '@/shared/models/video-catalog';

export const metadata: Metadata = {
  title: 'Relight Video | lqwart',
  description:
    'Re-light a clip you already shot — swap the time of day, the key light, or the whole mood.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // 所以三条 slug 各占一页,形态差异全在 data.ts 里。
  const tool = videoToolBySlug('relight-video');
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
