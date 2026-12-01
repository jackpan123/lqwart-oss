'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Copy, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient } from '@/core/auth/client';
import { CreateWorkspaceDialog } from '@/shared/blocks/home/workspace-switcher';
import { WorkspaceCreditsCard } from '@/shared/blocks/settings/workspace-credits-card';
import { Button } from '@/shared/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';

type Role = 'owner' | 'admin' | 'member';
const ROLES: Role[] = ['owner', 'admin', 'member'];
const ASSIGNABLE: Role[] = ['admin', 'member'];

function canManage(role: string | undefined) {
  return role === 'owner' || role === 'admin';
}

function inviteLink(id: string) {
  return `${window.location.origin}/invite/${id}`;
}

/**
 * /settings/workspace(团队工作区第一期,spec §3.4):当前工作区的成员管理。
 * 数据与动作全部走 better-auth organization 客户端插件;每次变更后 refetch
 * 当前组织,不自己维护一份副本。
 */
export function WorkspacePanel() {
  const t = useTranslations('settings.workspace');
  const { data: session } = authClient.useSession();
  const { data: org, isPending, refetch } = authClient.useActiveOrganization();
  const [createOpen, setCreateOpen] = useState(false);

  if (isPending) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" />
      </div>
    );
  }

  if (!org) {
    return (
      <>
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>{t('personal.title')}</CardTitle>
            <CardDescription>{t('personal.description')}</CardDescription>
          </CardHeader>
          <CardFooter className="bg-muted flex justify-start gap-4 py-4">
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              {t('personal.create')}
            </Button>
          </CardFooter>
        </Card>
        <CreateWorkspaceDialog open={createOpen} onOpenChange={setCreateOpen} />
      </>
    );
  }

  const me = org.members?.find((m) => m.userId === session?.user?.id);
  const myRole = me?.role as Role | undefined;
  const manager = canManage(myRole);

  return (
    <div className="space-y-8">
      <GeneralCard
        orgId={org.id}
        name={org.name}
        myRole={myRole}
        editable={myRole === 'owner'}
        onChanged={refetch}
      />
      <WorkspaceCreditsCard orgId={org.id} myRole={myRole} />
      <MembersCard
        orgId={org.id}
        members={org.members ?? []}
        meId={session?.user?.id}
        myRole={myRole}
        manager={manager}
        onChanged={refetch}
      />
      {manager && (
        <InviteCard
          orgId={org.id}
          invitations={(org.invitations ?? []).filter(
            (i) => i.status === 'pending'
          )}
          onChanged={refetch}
        />
      )}
      <DangerCard orgId={org.id} name={org.name} myRole={myRole} />
    </div>
  );
}

function GeneralCard({
  orgId,
  name,
  myRole,
  editable,
  onChanged,
}: {
  orgId: string;
  name: string;
  myRole?: Role;
  editable: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations('settings.workspace');
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(name), [name]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || trimmed === name || busy) return;
    setBusy(true);
    const { error } = await authClient.organization.update({
      organizationId: orgId,
      data: { name: trimmed },
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || t('errors.generic'));
      return;
    }
    toast.success(t('general.saved'));
    onChanged();
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>{t('general.title')}</CardTitle>
        <CardDescription>
          {t('general.description')}
          {myRole && (
            <span className="ml-2">
              · {t('general.role_hint', { role: t(`roles.${myRole}`) })}
            </span>
          )}
        </CardDescription>
      </CardHeader>
      <form onSubmit={save}>
        <CardContent className="space-y-2">
          <Label htmlFor="workspace-name">{t('general.name')}</Label>
          <Input
            id="workspace-name"
            value={value}
            maxLength={60}
            disabled={!editable}
            onChange={(e) => setValue(e.target.value)}
          />
        </CardContent>
        {editable && (
          <CardFooter className="bg-muted mt-6 flex justify-start gap-4 py-4">
            <Button
              type="submit"
              size="sm"
              disabled={busy || !value.trim() || value.trim() === name}
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                t('general.save')
              )}
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}

function MembersCard({
  orgId,
  members,
  meId,
  myRole,
  manager,
  onChanged,
}: {
  orgId: string;
  members: NonNullable<
    NonNullable<
      ReturnType<typeof authClient.useActiveOrganization>['data']
    >['members']
  >;
  meId?: string;
  myRole?: Role;
  manager: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations('settings.workspace');
  const [busyId, setBusyId] = useState<string | null>(null);

  const changeRole = async (memberId: string, role: Role) => {
    setBusyId(memberId);
    const { error } = await authClient.organization.updateMemberRole({
      organizationId: orgId,
      memberId,
      role,
    });
    setBusyId(null);
    if (error) {
      toast.error(error.message || t('errors.generic'));
      return;
    }
    toast.success(t('members.role_updated'));
    onChanged();
  };

  const remove = async (memberId: string) => {
    setBusyId(memberId);
    const { error } = await authClient.organization.removeMember({
      organizationId: orgId,
      memberIdOrEmail: memberId,
    });
    setBusyId(null);
    if (error) {
      toast.error(error.message || t('errors.generic'));
      return;
    }
    toast.success(t('members.removed'));
    onChanged();
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>{t('members.title')}</CardTitle>
        <CardDescription>{t('members.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {members.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('members.empty')}</p>
        ) : (
          <ul className="divide-y divide-white/10">
            {members.map((m) => {
              const isMe = m.userId === meId;
              const isOwner = m.role === 'owner';
              const editable =
                manager && !isMe && !isOwner && myRole !== 'member';
              return (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {m.user?.name || m.user?.email}
                      {isMe && (
                        <span className="text-muted-foreground ml-1.5 text-xs">
                          ({t('members.you')})
                        </span>
                      )}
                    </p>
                    <p className="text-muted-foreground truncate text-xs">
                      {m.user?.email}
                    </p>
                  </div>
                  {editable ? (
                    <select
                      className="bg-background h-8 rounded-md border px-2 text-sm"
                      value={m.role}
                      disabled={busyId === m.id}
                      onChange={(e) =>
                        void changeRole(m.id, e.target.value as Role)
                      }
                    >
                      {ASSIGNABLE.map((r) => (
                        <option key={r} value={r}>
                          {t(`roles.${r}`)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-muted-foreground text-xs">
                      {t(
                        `roles.${(ROLES.includes(m.role as Role) ? m.role : 'member') as Role}`
                      )}
                    </span>
                  )}
                  {editable && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === m.id}
                      onClick={() => void remove(m.id)}
                    >
                      {t('members.remove')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function InviteCard({
  orgId,
  invitations,
  onChanged,
}: {
  orgId: string;
  invitations: NonNullable<
    NonNullable<
      ReturnType<typeof authClient.useActiveOrganization>['data']
    >['invitations']
  >;
  onChanged: () => void;
}) {
  const t = useTranslations('settings.workspace');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [busy, setBusy] = useState(false);
  const [lastLink, setLastLink] = useState<string | null>(null);

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t('invite.copied'));
    } catch {
      toast(link);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const { data, error } = await authClient.organization.inviteMember({
      organizationId: orgId,
      email: trimmed,
      role,
    });
    setBusy(false);
    if (error || !data) {
      toast.error(error?.message || t('errors.generic'));
      return;
    }
    setLastLink(inviteLink(data.id));
    setEmail('');
    toast.success(t('invite.sent'));
    onChanged();
  };

  const cancel = async (invitationId: string) => {
    const { error } = await authClient.organization.cancelInvitation({
      invitationId,
    });
    if (error) {
      toast.error(error.message || t('errors.generic'));
      return;
    }
    toast.success(t('invite.cancelled'));
    onChanged();
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>{t('invite.title')}</CardTitle>
        <CardDescription>{t('invite.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1 space-y-2">
            <Label htmlFor="invite-email">{t('invite.email')}</Label>
            <Input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-role">{t('invite.role')}</Label>
            <select
              id="invite-role"
              className="bg-background h-9 rounded-md border px-2 text-sm"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              {ASSIGNABLE.map((r) => (
                <option key={r} value={r}>
                  {t(`roles.${r}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" disabled={busy || !email.trim()}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              t('invite.submit')
            )}
          </Button>
        </form>

        {lastLink && (
          <div className="bg-muted flex items-center gap-2 rounded-md p-3 text-xs">
            <span className="text-muted-foreground shrink-0">
              {t('invite.link')}
            </span>
            <code className="min-w-0 flex-1 truncate">{lastLink}</code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copy(lastLink)}
            >
              <Copy className="size-3.5" />
              {t('invite.copy')}
            </Button>
          </div>
        )}

        <div>
          <p className="mb-2 text-sm font-medium">{t('invite.pending')}</p>
          {invitations.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('invite.none')}</p>
          ) : (
            <ul className="divide-y divide-white/10">
              {invitations.map((inv) => (
                <li
                  key={inv.id}
                  className="flex flex-wrap items-center gap-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate">{inv.email}</span>
                  <span className="text-muted-foreground text-xs">
                    {t(
                      `roles.${(ROLES.includes(inv.role as Role) ? inv.role : 'member') as Role}`
                    )}
                  </span>
                  {inv.expiresAt && (
                    <span className="text-muted-foreground text-xs">
                      {t('invite.expires', {
                        date: new Date(inv.expiresAt).toLocaleDateString(),
                      })}
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copy(inviteLink(inv.id))}
                  >
                    <Copy className="size-3.5" />
                    {t('invite.copy')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void cancel(inv.id)}
                  >
                    {t('invite.cancel')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * 插件的 leave / delete 端点只把库里 session.active_organization_id 清成 null,不刷 session
 * cookie(set-active 才刷);cookieCache 5 分钟内 get-session 仍回旧 org id。离开 / 删除成功后
 * 主动 set-active null 让 cookie 立刻跟上 —— 失败不挡跳转(顶栏本来就会因 org 加载失败回落 Personal)。
 */
async function clearActiveWorkspaceCookie() {
  await authClient.organization
    .setActive({ organizationId: null })
    .catch(() => null);
}

function DangerCard({
  orgId,
  name,
  myRole,
}: {
  orgId: string;
  name: string;
  myRole?: Role;
}) {
  const t = useTranslations('settings.workspace');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const leave = async () => {
    if (busy) return;
    setBusy(true);
    const { error } = await authClient.organization.leave({
      organizationId: orgId,
    });
    if (error) {
      setBusy(false);
      toast.error(error.message || t('errors.generic'));
      return;
    }
    toast.success(t('danger.left'));
    await clearActiveWorkspaceCookie();
    window.location.assign('/home');
  };

  const remove = async () => {
    if (busy || confirm.trim() !== name) return;
    setBusy(true);
    const { error } = await authClient.organization.delete({
      organizationId: orgId,
    });
    if (error) {
      setBusy(false);
      toast.error(error.message || t('errors.generic'));
      return;
    }
    toast.success(t('danger.deleted'));
    await clearActiveWorkspaceCookie();
    window.location.assign('/home');
  };

  return (
    <Card className="border-destructive/40 max-w-2xl">
      <CardHeader>
        <CardTitle>{t('danger.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {myRole !== 'owner' && (
          <div className="space-y-2">
            <p className="text-muted-foreground text-sm">
              {t('danger.leave_tip')}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void leave()}
            >
              {t('danger.leave')}
            </Button>
          </div>
        )}
        {myRole === 'owner' && (
          <div className="space-y-2">
            <p className="text-muted-foreground text-sm">
              {t('danger.delete_tip')}
            </p>
            <Label htmlFor="delete-confirm">
              {t('danger.delete_confirm', { name })}
            </Label>
            <Input
              id="delete-confirm"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder={name}
            />
            <Button
              variant="destructive"
              size="sm"
              disabled={busy || confirm.trim() !== name}
              onClick={() => void remove()}
            >
              {t('danger.delete')}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
