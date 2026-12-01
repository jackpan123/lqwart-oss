import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_MOTION_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoModelSegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchMotionSyncCatalog } from '@/shared/models/video-catalog';

/*
 * (kling-v3 / kling2-6 / wan2-2 / byte-plus-dreamactor-m2,含 `kling2-6`
 * 这种无连字符拼写),映射在 video-decor.ts 的 MOTION_MODEL_DECOR。
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Motion Sync | lqwart',
  description:
    'Drive a still character with the movement from a reference clip.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('motion-sync');
  if (!tool) {
    notFound();
  }

  // 池空时才 404。
  const models = await fetchMotionSyncCatalog();
  const matched = resolveVideoModelSegment(models, model, DEFAULT_MOTION_MODEL);
  if (!matched) {
    notFound();
  }

  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
  );
}
