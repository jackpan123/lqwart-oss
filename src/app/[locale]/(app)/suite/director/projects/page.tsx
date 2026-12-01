import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { DirectorProjectsPage } from '@/shared/blocks/director/director-projects-page';

/*
 * (app)/layout.tsx 服务端读 cookies(),SSG/ISR 会在生产撞
 * DYNAMIC_SERVER_USAGE 500。
 */

export const metadata: Metadata = {
  title: 'Director Projects | lqwart',
  description: 'All your AI Director video projects in one place.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <DirectorProjectsPage />;
}
