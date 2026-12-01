'use client';

import { FormEvent, useState } from 'react';
import Image from 'next/image';
import { Loader2, Plus, Settings2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { workspaceSlug } from '@/shared/blocks/home/workspace-slug';
import { OaChevronDownBold } from '@/shared/blocks/icons/oa';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { Input } from '@/shared/components/ui/input';
import { useAppContext } from '@/shared/contexts/app';
import { cn } from '@/shared/lib/utils';

const ROW_CLASS =
  'flex h-12 cursor-pointer items-center gap-2 rounded-[12px] px-3 text-[14px] font-medium text-[#edeef0] focus:bg-white/[0.06] focus:text-[#edeef0] data-[highlighted]:bg-white/[0.06]';
const CURRENT_BG = 'bg-[rgba(211,237,248,0.11)]';
const ITEM_CLASS =
  'flex h-9 cursor-pointer items-center gap-2 rounded-[10px] px-3 text-[13px] font-medium text-[#edeef0] focus:bg-white/[0.06] focus:text-[#edeef0] data-[highlighted]:bg-white/[0.06]';

/** 组织名 → 唯一 slug;本体搬去 workspace-slug.ts(避免与团队弹框互相引用成环),这里保留导出。 */
export { workspaceSlug };

function OrgMark({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full bg-[#fb23c2]/20 font-semibold text-[#ff82db]"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
    >
      {(name.trim()[0] || '?').toUpperCase()}
    </span>
  );
}

/**
 * 标题 → `{name} · Personal` → 各组织 → `Create Business Workspace`。
 * 切换 = 写 session.activeOrganizationId 后整页刷新 —— 服务端组件按会话取数,
 * 不刷新就是两半世界。
 */
export function WorkspaceSwitcher({ avatarSrc }: { avatarSrc: string }) {
  const t = useTranslations('common.workspace');
  const { user } = useAppContext();
  const { data: organizations } = authClient.useListOrganizations();
  const { data: activeOrg } = authClient.useActiveOrganization();
  const [switching, setSwitching] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const personalName = t('personal_name', {
    name: user?.name || user?.email?.split('@')[0] || 'My',
  });
  const currentName = activeOrg?.name || personalName;

  const switchTo = async (organizationId: string | null) => {
    if (switching) return;
    if ((activeOrg?.id ?? null) === organizationId) return;
    setSwitching(true);
    const { error } = await authClient.organization.setActive({
      organizationId,
    });
    if (error) {
      toast.error(error.message || t('switch_failed'));
      setSwitching(false);
      return;
    }
    window.location.reload();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('switcher_label')}
            className="flex h-[34px] min-w-0 cursor-pointer items-center gap-1.5 rounded-[10px] px-2 transition-colors hover:bg-white/5"
          >
            {activeOrg ? (
              <OrgMark name={activeOrg.name} />
            ) : (
              <Image
                src={avatarSrc}
                alt=""
                aria-hidden
                width={22}
                height={22}
                unoptimized
                className="size-[22px] shrink-0 rounded-full object-cover"
              />
            )}
            <span className="truncate text-[13px] font-medium text-[#edeef0]">
              {currentName}
            </span>
            {switching ? (
              <Loader2
                size={12}
                className="shrink-0 animate-spin text-[#696e77]"
              />
            ) : (
              <OaChevronDownBold
                size={12}
                className="shrink-0 text-[#696e77]"
              />
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          className="w-[300px] rounded-[16px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
        >
          <p className="px-3 pt-2 pb-1.5 text-[12px] font-medium text-[#696e77]">
            {t('title')}
          </p>
          <DropdownMenuItem
            className={cn(ROW_CLASS, !activeOrg && CURRENT_BG)}
            aria-current={!activeOrg ? 'true' : undefined}
            onSelect={() => void switchTo(null)}
          >
            <Image
              src={avatarSrc}
              alt=""
              aria-hidden
              width={22}
              height={22}
              unoptimized
              className="size-[22px] shrink-0 rounded-full object-cover"
            />
            <span className="min-w-0 flex-1 truncate">
              {user?.name || user?.email?.split('@')[0]}
            </span>
            <span className="shrink-0 text-[11px] font-semibold text-[#b0b4ba]">
              {t('personal_badge')}
            </span>
          </DropdownMenuItem>

          {(organizations ?? []).map((org) => (
            <DropdownMenuItem
              key={org.id}
              className={cn(ROW_CLASS, activeOrg?.id === org.id && CURRENT_BG)}
              aria-current={activeOrg?.id === org.id ? 'true' : undefined}
              onSelect={() => void switchTo(org.id)}
            >
              <OrgMark name={org.name} />
              <span className="min-w-0 flex-1 truncate">{org.name}</span>
            </DropdownMenuItem>
          ))}

          <div className="px-1.5 py-2">
            <div className="h-px w-full bg-[#edeef0]/10" />
          </div>

          {activeOrg && (
            <DropdownMenuItem asChild className={ITEM_CLASS}>
              <Link href="/settings/workspace">
                <Settings2 size={16} />
                {t('settings')}
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className={ITEM_CLASS}
            onSelect={() => setCreateOpen(true)}
          >
            <Plus size={16} />
            {t('create')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateWorkspaceDialog open={createOpen} onOpenChange={setCreateOpen} />
    </>
  );
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('common.workspace');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const { data, error } = await authClient.organization.create({
        name: trimmed,
        slug: workspaceSlug(trimmed),
      });
      if (error || !data) {
        throw new Error(error?.message || t('create_failed'));
      }
      const active = await authClient.organization.setActive({
        organizationId: data.id,
      });
      if (active.error) {
        throw new Error(active.error.message || t('switch_failed'));
      }
      toast.success(t('created', { name: trimmed }));
      window.location.assign('/settings/workspace');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('create_failed'));
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[440px] rounded-[20px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] text-[#edeef0]">
        <DialogHeader>
          <DialogTitle className="text-[18px] font-bold">
            {t('create_title')}
          </DialogTitle>
          <DialogDescription className="text-[13px] text-[#9ba1a6]">
            {t('create_description')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Input
            autoFocus
            placeholder={t('name_placeholder')}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            className="h-11 rounded-xl border-white/[0.08] bg-[#101112] text-[14px] text-[#edeef0] placeholder:text-[#696e77]"
          />
          <Button
            type="submit"
            disabled={busy || !name.trim()}
            className={cn(
              'h-11 w-full rounded-xl bg-[#fb23c2] text-[14px] font-semibold text-white hover:bg-[#fb23c2]/90'
            )}
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              t('create_submit')
            )}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
