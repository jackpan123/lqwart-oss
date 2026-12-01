import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { redirect } from '@/core/i18n/navigation';
import {
  DEFAULT_ANIMATE_MODEL,
  VIDEO_ROUTE_ALIASES,
} from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  defaultVideoModel,
  findVideoModelBySegment,
} from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchVideoModelCatalog } from '@/shared/models/video-catalog';

/*
 * 服务端读 cookies()(#110 侧栏折叠 SSR),整棵布局树只能动态渲染;
 * generateStaticParams + revalidate 会让本页在生产按 SSG/ISR 渲染,运行时
 * 撞 cookies() 直接 500(DYNAMIC_SERVER_USAGE,本地 dev 看不出来)。
 */

export const metadata: Metadata = {
  title: 'Frame to Video | lqwart',
  description:
    'Animate a still frame into a short clip — set the start and end frame, then describe the motion in between.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  // 不再从路由进);面的形态全部来自 data.ts 里那条声明,本页只负责解析段。
  const tool = videoToolBySlug('animate-video');
  if (!tool) {
    notFound();
  }

  // registry 投影。
  const models = await fetchVideoModelCatalog();
  const matched = findVideoModelBySegment(models, model);
  if (matched) {
    return (
      <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
    );
  }

  const target = VIDEO_ROUTE_ALIASES.i2v[model];
  if (target && models.some((entry) => entry.routeSlug === target)) {
    redirect({ href: `/suite/animate-video/${target}`, locale });
  }

  // 其余对不上的段(含只差大小写、别名目标不在池里)落与裸路由同一个默认条,
  const fallback = defaultVideoModel(models, DEFAULT_ANIMATE_MODEL);
  if (!fallback) {
    notFound();
  }
  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={fallback.slug} />
  );
}
