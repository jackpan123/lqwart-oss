import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { ImageSuiteHome } from '@/shared/blocks/image-suite/image-suite-home';


export const metadata: Metadata = {
  title: 'Image | lqwart',
  description:
    'Create, edit, expand and upscale images — every lqwart image tool in one place.',
};

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <ImageSuiteHome />;
}
