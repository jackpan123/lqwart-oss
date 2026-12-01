import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_LIPSYNC_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoModelSegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchLipSyncCatalog } from '@/shared/models/video-catalog';

/*
 * byte-plus-omni-human-1-5),映射在 video-decor.ts 的 LIPSYNC_MODEL_DECOR。
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染。
 */

export const metadata: Metadata = {
  title: 'Lip-Sync | lqwart',
  description:
    'Sync any face to any voice — upload who talks and what they say.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('lip-sync');
  if (!tool) {
    notFound();
  }

  // 池空时才 404。
  const models = await fetchLipSyncCatalog();
  const matched = resolveVideoModelSegment(
    models,
    model,
    DEFAULT_LIPSYNC_MODEL
  );
  if (!matched) {
    notFound();
  }

  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
  );
}
