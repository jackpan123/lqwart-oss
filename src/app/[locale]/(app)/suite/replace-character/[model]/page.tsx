import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { DEFAULT_REPLACE_CHARACTER_MODEL } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { resolveVideoModelSegment } from '@/shared/blocks/video-suite/model-route';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchReplaceCharacterCatalog } from '@/shared/models/video-catalog';

/*
 * 的 REPLACE_CHARACTER_MODEL_DECOR。
 *
 * (app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染,
 * generateStaticParams + revalidate 会让本页在生产撞 DYNAMIC_SERVER_USAGE。
 */

export const metadata: Metadata = {
  title: 'Replace Character | lqwart',
  description: 'Put a different character into a clip you already shot.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; model: string }>;
}) {
  const { locale, model } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('replace-character');
  if (!tool) {
    notFound();
  }

  // 池空时才 404。
  const models = await fetchReplaceCharacterCatalog();
  const matched = resolveVideoModelSegment(
    models,
    model,
    DEFAULT_REPLACE_CHARACTER_MODEL
  );
  if (!matched) {
    notFound();
  }

  return (
    <VideoWorkbench tool={tool} models={models} activeSlug={matched.slug} />
  );
}
