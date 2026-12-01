import { setRequestLocale } from 'next-intl/server';

import { HomeHero } from '@/shared/blocks/home/home-hero';
import { SuiteGrid } from '@/shared/blocks/home/suite-grid';
import { getMetadata } from '@/shared/lib/seo';

export const revalidate = 3600;

export const generateMetadata = getMetadata({
  metadataKey: 'pages.home.metadata',
  canonicalUrl: '/home',
});

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <div className="flex w-full flex-col items-center gap-4 px-3 pb-[calc(12px+env(safe-area-inset-bottom))] md:gap-14 md:px-8">
      <HomeHero />
      <SuiteGrid />
    </div>
  );
}
