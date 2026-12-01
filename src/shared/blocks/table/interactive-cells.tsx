'use client';

import type { ReactNode } from 'react';
import { Copy, Ellipsis } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import { SmartIcon } from '@/shared/blocks/common/smart-icon';
import { Button } from '@/shared/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import type { NavItem } from '@/shared/types/blocks/common';

/** Click-to-copy text. */
export function CopyCell({ text, message, children }: { text: string; message?: string; children: ReactNode }) {
  const t = useTranslations('common.copy');
  return (
    <button
      type="button"
      className="flex cursor-pointer items-center gap-2 text-left"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast.success(message ?? t('copied'));
        } catch {
          toast.error(t('failed'));
        }
      }}
    >
      {children}
      <Copy className="size-3 shrink-0 opacity-60" aria-hidden />
    </button>
  );
}

/** Row actions menu. */
export function ActionsCell({ items }: { items: NavItem[] }) {
  const t = useTranslations('common.copy');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8 data-[state=open]:bg-muted">
          <Ellipsis />
          <span className="sr-only">{t('actions')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {items.map((item) => (
          <DropdownMenuItem key={item.url ?? item.title} asChild>
            <Link href={item.url ?? ''} target={item.target} className="flex w-full items-center gap-2">
              {item.icon ? <SmartIcon name={item.icon as string} className="size-4" /> : null}
              {item.title}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
