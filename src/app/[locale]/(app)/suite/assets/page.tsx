import { Suspense } from 'react';
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { AssetsHub } from '@/shared/blocks/assets/assets-hub';

export const metadata: Metadata = {
  title: 'Assets | lqwart',
  description:
    'Your media, Director projects, characters, worlds and brand kits.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense fallback={null}>
      <AssetsHub />
    </Suspense>
  );
}
