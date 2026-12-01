'use client';

import { Mail, MessageSquare, ScrollText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  RiDiscordFill,
  RiInstagramFill,
  RiTwitterXFill,
  RiYoutubeFill,
} from 'react-icons/ri';

import { Link } from '@/core/i18n/navigation';
import { OaChevronDownBold, OaHelp } from '@/shared/blocks/icons/oa';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

/** Operator contact address; the email entry is hidden when it is not configured. */
const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '';

const ITEM_CLASS =
  'flex h-9 cursor-pointer items-center gap-3 rounded-[8px] px-2.5 text-[13px] font-medium text-[#edeef0] focus:bg-white/5 focus:text-[#edeef0] [&_svg]:size-4 [&_svg]:text-[#edeef0]';

// href 填官方账号链接后才会出现;目前没有已知官方账号,整行不渲染。
const SOCIALS: ReadonlyArray<{
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  href?: string;
}> = [
  { label: 'Twitter', Icon: RiTwitterXFill },
  { label: 'Discord', Icon: RiDiscordFill },
  { label: 'YouTube', Icon: RiYoutubeFill },
  { label: 'Instagram', Icon: RiInstagramFill },
];

/**
 * Topbar Help menu: help links, the
 * Feedback modal trigger, and the social row. Entries without real content
 * (What's New / Help Center) are not rendered; the social row is not rendered
 * until official account links are filled in (deviation D3).
 */
export function HelpMenu({ onOpenFeedback }: { onOpenFeedback: () => void }) {
  const t = useTranslations('common.topbar');
  const socials = SOCIALS.filter((s) => s.href);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex cursor-pointer items-center gap-[2px] rounded-[20px] px-3.5 py-2.5 text-[#edeef0] transition-colors hover:bg-white/5"
        >
          <span className="flex items-center gap-1.5">
            <OaHelp size={20} />
            <span className="text-[14px] font-medium">{t('help')}</span>
          </span>
          <OaChevronDownBold size={14} className="pt-0.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-[240px] rounded-[16px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
      >
        <div className="flex flex-col gap-0.5">
          <DropdownMenuItem className={ITEM_CLASS} onClick={onOpenFeedback}>
            <MessageSquare />
            {t('feedback')}
          </DropdownMenuItem>
          {SUPPORT_EMAIL ? (
            <DropdownMenuItem asChild className={ITEM_CLASS}>
              <a href={`mailto:${SUPPORT_EMAIL}`} target="_blank" rel="noreferrer">
                <Mail />
                {t('email_us')}
              </a>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem asChild className={ITEM_CLASS}>
            <Link href="/terms-of-service">
              <ScrollText />
              {t('terms_policies')}
            </Link>
          </DropdownMenuItem>
        </div>

        {socials.length > 0 && (
          <>
            <div className="px-2.5 py-2">
              <div className="h-px w-full bg-[#edeef0]/10" />
            </div>

            <div className="flex gap-0.5 pt-2">
              {socials.map(({ label, Icon, href }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                  className="flex h-10 flex-1 cursor-pointer items-center justify-center rounded-[10px] bg-[rgba(221,234,248,0.08)] text-[#edeef0] transition-colors hover:bg-[rgba(221,234,248,0.14)]"
                >
                  <Icon className="size-4" />
                </a>
              ))}
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
