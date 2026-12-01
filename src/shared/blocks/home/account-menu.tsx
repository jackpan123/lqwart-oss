'use client';

import Image from 'next/image';
import {
  Database,
  LogOut,
  Settings,
  User as UserIcon,
} from 'lucide-react';

import { signOut } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { OaChevronDownBold } from '@/shared/blocks/icons/oa';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { useAppContext } from '@/shared/contexts/app';

const ITEM_CLASS =
  'flex h-9 cursor-pointer items-center gap-2 rounded-[10px] px-3 text-[13px] font-medium text-[#edeef0] focus:bg-white/5 focus:text-[#edeef0] [&_svg]:size-4 [&_svg]:text-[#edeef0]';

/**
 * Topbar avatar menu: user header,
 * account links, the Credits History modal trigger, and sign-out.
 */
export function AccountMenu({
  avatarSrc,
  onOpenLedger,
  compact = false,
}: {
  avatarSrc: string;
  onOpenLedger: () => void;
  compact?: boolean;
}) {
  const { user } = useAppContext();

  const handleSignOut = async () => {
    await signOut();
    // Full reload: clears AppContext/user state everywhere and lands on the
    // logged-out /home, matching the reference behavior.
    window.location.assign('/home');
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account"
          className={
            compact
              ? 'flex cursor-pointer items-center gap-0.5 outline-none'
              : 'cursor-pointer rounded-full'
          }
        >
          <Image
            src={avatarSrc}
            alt="Account avatar"
            width={36}
            height={36}
            className={`${compact ? 'size-6' : 'size-9'} rounded-full object-cover`}
          />
          {compact && (
            <OaChevronDownBold size={14} className="text-[#b0b4ba]" />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-[280px] rounded-[16px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-0 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
      >
        <div className="flex items-center gap-3 p-2.5">
          <Image
            src={avatarSrc}
            alt=""
            width={32}
            height={32}
            className="size-8 shrink-0 rounded-full object-cover"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="truncate text-[13px] leading-5 font-semibold text-[#edeef0]">
              {user?.name || 'Account'}
            </p>
            <p className="truncate text-[12px] leading-4 font-medium text-[#696e77]">
              {user?.email}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-0.5 p-1.5">
          <DropdownMenuItem asChild className={ITEM_CLASS}>
            <Link href="/settings/profile">
              <UserIcon />
              View Profile
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className={ITEM_CLASS}>
            <Link href="/settings">
              <Settings />
              Manage Account
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className={ITEM_CLASS}>
            <Link href="/settings/workspace">
              <Settings />
              Manage Workspace
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM_CLASS} onClick={onOpenLedger}>
            <Database />
            Credits History
          </DropdownMenuItem>

          <div className="px-1.5 py-2">
            <div className="h-px w-full bg-[#edeef0]/10" />
          </div>

          <DropdownMenuItem className={ITEM_CLASS} onClick={handleSignOut}>
            <LogOut />
            Sign Out
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
