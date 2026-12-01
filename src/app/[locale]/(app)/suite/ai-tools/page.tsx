import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { AiToolsPage } from '@/shared/blocks/ai-tools/ai-tools-page';

export const metadata: Metadata = {
  title: 'All Tools | lqwart',
  description:
    'Every lqwart tool in one place — video, image, character, world, and audio.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <AiToolsPage />;
}
