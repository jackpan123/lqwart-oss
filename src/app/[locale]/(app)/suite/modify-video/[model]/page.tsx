import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_EDIT_VIDEO_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoModelSegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchEditVideoCatalog } from '@/shared/models/video-catalog';

/*
 * 一致(`/suite/modify-video/kling-O1`),映射在 video-decor.ts 的
 * EDIT_VIDEO_MODEL_DECOR。
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Edit Video | lqwart',
  description:
    'Upload a clip and describe the change you want — the edit lands on the footage you already have.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('modify-video');
  if (!tool) {
    notFound();
  }

  // 池空时才 404。
  const models = await fetchEditVideoCatalog();
  const matched = resolveVideoModelSegment(
    models,
    model,
    DEFAULT_EDIT_VIDEO_MODEL
  );
  if (!matched) {
    notFound();
  }

  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
  );
}
