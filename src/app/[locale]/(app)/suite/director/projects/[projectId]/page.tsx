import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { DirectorSeriesPage } from '@/shared/blocks/director/director-series-page';

/*
 * (app)/layout.tsx 服务端读 cookies(),SSG/ISR 会在生产撞
 * DYNAMIC_SERVER_USAGE 500。
 */

export const metadata: Metadata = {
  title: 'Director Series | lqwart',
  description: 'Manage the episodes of your AI Director series.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; projectId: string }>;
}) {
  const { locale, projectId } = await params;
  setRequestLocale(locale);

  return <DirectorSeriesPage projectId={projectId} />;
}
