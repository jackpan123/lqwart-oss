import { useTranslations } from 'next-intl';

import { Link } from '@/core/i18n/navigation';
import { BrandMark } from '@/shared/blocks/common';

import { FOOTER_COLUMNS } from './data';

export function MarketingFooter() {
  const t = useTranslations('landing');
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-white/5">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 md:grid-cols-[1.5fr_repeat(3,1fr)]">
        <div>
          <Link href="/" className="flex items-center gap-2 text-[16px] font-bold">
            <BrandMark size={24} />
            <span>LQW Art</span>
          </Link>
          <p className="mt-3 max-w-xs text-[14px] leading-relaxed text-[#b0b4ba]">
            {t('footer.tagline')}
          </p>
        </div>
        {FOOTER_COLUMNS.map((column) => (
          <div key={column.titleKey}>
            <h3 className="mb-3 text-[13px] font-semibold tracking-wide text-[#eeedf0] uppercase">
              {t(column.titleKey)}
            </h3>
            <ul className="flex flex-col gap-2">
              {column.links.map((link) => (
                <li key={link.href}>
                  {link.external ? (
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[14px] text-[#b0b4ba] hover:text-[#eeedf0]"
                    >
                      {t(link.labelKey)}
                    </a>
                  ) : (
                    <Link
                      href={link.href}
                      className="text-[14px] text-[#b0b4ba] hover:text-[#eeedf0]"
                    >
                      {t(link.labelKey)}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 border-t border-white/5 px-4 py-6 text-[13px] text-[#80858c] md:flex-row md:justify-between">
        <span>{t('footer.copyright', { year })}</span>
        <span>{t('footer.license')}</span>
      </div>
    </footer>
  );
}
