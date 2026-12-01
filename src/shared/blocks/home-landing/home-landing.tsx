import type { ComponentType } from 'react';
import {
  AudioLines,
  Boxes,
  Clapperboard,
  ImageIcon,
  ScrollText,
  SquareCheckBig,
  Users,
  Video,
  Wand2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Link } from '@/core/i18n/navigation';

import { REPO_URL, SELF_HOSTING_GUIDE_URL } from './data';

type Icon = ComponentType<{ className?: string; size?: number }>;

const FEATURES: readonly { key: string; icon: Icon }[] = [
  { key: 'director', icon: Clapperboard },
  { key: 'image', icon: ImageIcon },
  { key: 'video', icon: Video },
  { key: 'audio', icon: AudioLines },
  { key: 'characters', icon: Users },
  { key: 'models', icon: Boxes },
];

const STEPS: readonly { key: string; icon: Icon }[] = [
  { key: 'describe', icon: ScrollText },
  { key: 'review', icon: SquareCheckBig },
  { key: 'export', icon: Wand2 },
];

const primaryButton =
  'inline-flex h-11 items-center justify-center rounded-full bg-[#16d866] px-6 text-[15px] font-semibold text-[#06140b] transition-opacity hover:opacity-90';
const secondaryButton =
  'inline-flex h-11 items-center justify-center rounded-full border border-white/15 px-6 text-[15px] font-semibold text-[#eeedf0] transition-colors hover:bg-white/5';

function Hero() {
  const t = useTranslations('landing.hero');
  return (
    <section className="relative isolate overflow-hidden px-4 pt-20 pb-16 text-center md:pt-28 md:pb-24">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(60%_50%_at_50%_0%,rgba(22,216,102,0.18),transparent_70%)]"
      />
      <p className="mx-auto mb-5 inline-flex rounded-full border border-white/10 px-3 py-1 text-[13px] text-[#b0b4ba]">
        {t('eyebrow')}
      </p>
      <h1 className="mx-auto max-w-3xl text-[40px] leading-[1.1] font-bold tracking-tight md:text-[60px]">
        {t('title')}
      </h1>
      <p className="mx-auto mt-6 max-w-2xl text-[17px] leading-relaxed text-[#b0b4ba]">
        {t('subtitle')}
      </p>
      <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
        <Link href="/home" className={primaryButton}>
          {t('primary')}
        </Link>
        <a href={REPO_URL} target="_blank" rel="noreferrer" className={secondaryButton}>
          {t('secondary')}
        </a>
      </div>
    </section>
  );
}

function Features() {
  const t = useTranslations('landing.features');
  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-16">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h2 className="text-[30px] font-bold tracking-tight md:text-[36px]">{t('title')}</h2>
        <p className="mt-3 text-[16px] text-[#b0b4ba]">{t('subtitle')}</p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ key, icon: FeatureIcon }) => (
          <li key={key} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <FeatureIcon className="mb-4 text-[#16d866]" size={24} />
            <h3 className="text-[17px] font-semibold">{t(`items.${key}.title`)}</h3>
            <p className="mt-2 text-[14px] leading-relaxed text-[#b0b4ba]">
              {t(`items.${key}.body`)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Steps() {
  const t = useTranslations('landing.steps');
  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-16">
      <h2 className="mb-10 text-center text-[30px] font-bold tracking-tight md:text-[36px]">
        {t('title')}
      </h2>
      <ol className="grid gap-4 md:grid-cols-3">
        {STEPS.map(({ key, icon: StepIcon }, index) => (
          <li key={key} className="rounded-2xl border border-white/10 p-6">
            <div className="mb-4 flex items-center gap-3 text-[#b0b4ba]">
              <span className="flex size-8 items-center justify-center rounded-full bg-white/5 text-[14px] font-semibold text-[#eeedf0]">
                {index + 1}
              </span>
              <StepIcon size={20} />
            </div>
            <h3 className="text-[17px] font-semibold">{t(`items.${key}.title`)}</h3>
            <p className="mt-2 text-[14px] leading-relaxed text-[#b0b4ba]">
              {t(`items.${key}.body`)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function CallToAction() {
  const t = useTranslations('landing.cta');
  return (
    <section className="mx-auto w-full max-w-6xl px-4 pt-8 pb-24">
      <div className="rounded-3xl border border-white/10 bg-[linear-gradient(135deg,rgba(22,216,102,0.12),rgba(139,92,246,0.10))] px-6 py-12 text-center md:px-12">
        <h2 className="text-[28px] font-bold tracking-tight md:text-[34px]">{t('title')}</h2>
        <p className="mx-auto mt-4 max-w-2xl text-[16px] leading-relaxed text-[#b0b4ba]">
          {t('body')}
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <a
            href={SELF_HOSTING_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className={primaryButton}
          >
            {t('primary')}
          </a>
          <Link href="/home" className={secondaryButton}>
            {t('secondary')}
          </Link>
        </div>
      </div>
    </section>
  );
}

/** Marketing home page. */
export function HomeLanding() {
  return (
    <main className="flex w-full flex-col">
      <Hero />
      <Features />
      <Steps />
      <CallToAction />
    </main>
  );
}
