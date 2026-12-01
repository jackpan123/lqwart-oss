import { setRequestLocale } from 'next-intl/server';
import { useTranslations } from 'next-intl';
import { Coins, KeyRound, Scale } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { getMetadata } from '@/shared/lib/seo';

export const revalidate = 3600;

export const generateMetadata = getMetadata({
  metadataKey: 'pages.pricing.metadata',
  canonicalUrl: '/pricing',
});

const POINTS = [
  { key: 'credits', icon: Coins },
  { key: 'prices', icon: Scale },
  { key: 'keys', icon: KeyRound },
] as const;

function CreditsInfo() {
  const t = useTranslations('pages.pricing');
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-20">
      <h1 className="text-center text-[36px] font-bold tracking-tight md:text-[44px]">
        {t('title')}
      </h1>
      <p className="mx-auto mt-4 max-w-2xl text-center text-[16px] leading-relaxed text-[#b0b4ba]">
        {t('subtitle')}
      </p>
      <ul className="mt-12 grid gap-4 md:grid-cols-3">
        {POINTS.map(({ key, icon: Icon }) => (
          <li key={key} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <Icon className="mb-4 text-[#16d866]" size={24} />
            <h2 className="text-[17px] font-semibold">{t(`points.${key}.title`)}</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[#b0b4ba]">
              {t(`points.${key}.body`)}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-12 text-center">
        <Link
          href="/home"
          className="inline-flex h-11 items-center rounded-full bg-[#16d866] px-6 text-[15px] font-semibold text-[#06140b] hover:opacity-90"
        >
          {t('cta')}
        </Link>
      </div>
    </main>
  );
}

export default async function PricingPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CreditsInfo />;
}
