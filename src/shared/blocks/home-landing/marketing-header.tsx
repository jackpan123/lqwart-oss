'use client';

import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Link, usePathname, useRouter } from '@/core/i18n/navigation';
import { BrandMark, LocaleSelector } from '@/shared/blocks/common';
import { AccountMenu } from '@/shared/blocks/home/account-menu';
import { DEFAULT_AVATAR } from '@/shared/lib/avatar';
import { useAppContext } from '@/shared/contexts/app';
import { cn } from '@/shared/lib/utils';

import { NAV_LINKS, REPO_URL } from './data';


const primaryButton =
  'inline-flex h-9 items-center justify-center rounded-full bg-[#16d866] px-4 text-[14px] font-semibold text-[#06140b] hover:opacity-90';
const ghostButton =
  'inline-flex h-9 items-center justify-center rounded-full px-4 text-[14px] font-medium text-[#eeedf0] hover:bg-white/5';

/**
 * Right-hand actions. Signed in: open the studio + account menu. While the
 * session is being checked: a skeleton (server render and first client render
 * match). Signed out: log in (opens the sign-in dialog) + get started.
 */
function SessionActions({ stacked, onNavigate }: { stacked?: boolean; onNavigate?: () => void }) {
  const t = useTranslations('landing.nav');
  const { user, isCheckSign, openSignModal } = useAppContext();
  const router = useRouter();

  if (user) {
    return (
      <div className={cn('flex items-center gap-2', stacked && 'flex-col items-stretch')}>
        <Link href="/home" onClick={onNavigate} className={primaryButton}>
          {t('openStudio')}
        </Link>
        {!stacked && (
          <AccountMenu
            avatarSrc={user.image || DEFAULT_AVATAR}
            onOpenLedger={() => router.push('/home?creditLedger=user_menu')}
          />
        )}
      </div>
    );
  }

  if (isCheckSign) {
    return stacked ? null : (
      <div aria-hidden className="h-9 w-40 animate-pulse rounded-full bg-white/5" />
    );
  }

  return (
    <div className={cn('flex items-center gap-2', stacked && 'flex-col items-stretch')}>
      <button
        type="button"
        className={ghostButton}
        onClick={() => {
          onNavigate?.();
          openSignModal('sign-in');
        }}
      >
        {t('signIn')}
      </button>
      <Link href="/home" onClick={onNavigate} className={primaryButton}>
        {t('getStarted')}
      </Link>
    </div>
  );
}

export function MarketingHeader() {
  const t = useTranslations('landing.nav');
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-[#090a0a]/80 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4">
        <Link href="/" className="flex items-center gap-2 text-[16px] font-bold">
          <BrandMark size={26} />
          <span>LQW Art</span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                'rounded-full px-3 py-2 text-[14px] text-[#b0b4ba] hover:text-[#eeedf0]',
                pathname === link.href && 'text-[#eeedf0]'
              )}
            >
              {t(link.labelKey.replace('nav.', ''))}
            </Link>
          ))}
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-full px-3 py-2 text-[14px] text-[#b0b4ba] hover:text-[#eeedf0]"
          >
            {t('github')}
          </a>
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <LocaleSelector />
          <SessionActions />
        </div>

        <button
          type="button"
          className="flex size-9 items-center justify-center rounded-full hover:bg-white/5 md:hidden"
          aria-label={open ? t('close') : t('menu')}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {open && (
        <div className="border-t border-white/5 px-4 pt-2 pb-6 md:hidden">
          <nav className="flex flex-col">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="py-3 text-[16px] text-[#eeedf0]"
              >
                {t(link.labelKey.replace('nav.', ''))}
              </Link>
            ))}
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="py-3 text-[16px]">
              {t('github')}
            </a>
          </nav>
          <div className="mt-4 flex items-center justify-between gap-3">
            <LocaleSelector type="button" />
          </div>
          <div className="mt-4">
            <SessionActions stacked onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}
    </header>
  );
}
