import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchVideoToolModel } from '@/shared/models/video-catalog';

/*
 * Dub Video(LQW-110,迁移 0099)。不做静态生成 —— 理由同 video-upscale/page.tsx:
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染。
 */

export const metadata: Metadata = {
  title: 'Dub Video | lqwart',
  description:
    'Translate the voice in a video into other languages, with optional lip sync.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('dub-video');
  if (!tool?.capability) {
    notFound();
  }

  /*
   * 这一面背后那条模型(heygen-translate)。查不到 = video.dub 这一轮没有可路由的
   * 供给(缺能力 / 缺现行价 / 缺路由任一件)—— 整页 404,不摆一张点了必失败的面。
   */
  const toolModel = await fetchVideoToolModel(tool.capability);
  if (!toolModel) {
    notFound();
  }
  return <VideoWorkbench tool={tool} toolModel={toolModel} />;
}
