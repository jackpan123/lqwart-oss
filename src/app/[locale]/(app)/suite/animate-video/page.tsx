import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_ANIMATE_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchVideoModelCatalog } from '@/shared/models/video-catalog';

/*
 * 裸路由从「redirect 到默认模型段」改成直接渲染工作台。
 *
 * 当初写 redirect 的理由是「不想维护两份渲染」——现在这条理由没了:本页与
 * `[model]/page.tsx` 渲染的是同一个 <VideoWorkbench>,唯一差别只是 activeSlug
 * 从哪来(这里没有段,交给工作台回落池首项)。既然不会漂移,就没必要让每个
 * 从域页/侧栏进来的人先吃一次跳转。
 *
 * 不做静态生成 —— 理由见 [model]/page.tsx 头注((app)/layout.tsx 读 cookies())。
 */

export const metadata: Metadata = {
  title: 'Frame to Video | lqwart',
  description:
    'Animate a still frame into a short clip — set the start and end frame, then describe the motion in between.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('animate-video');
  if (!tool) {
    notFound();
  }

  // 这一面接的是 `video.i2v`,所以要真模型池:价签与提交打的模型同源
  const models = await fetchVideoModelCatalog();
  /*
   * 池首是 order 0 的 Seedance 2.5(198 分),把最贵的一条当默认落点不是
   */
  const fallback =
    models.find((entry) => entry.routeSlug === DEFAULT_ANIMATE_MODEL) ??
    models[0];
  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={fallback?.slug} />
  );
}
