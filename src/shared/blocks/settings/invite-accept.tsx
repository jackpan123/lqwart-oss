'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient } from '@/core/auth/client';
import { Button } from '@/shared/components/ui/button';
import { useAppContext } from '@/shared/contexts/app';

type InvitationView = {
  id: string;
  email: string;
  organizationName: string;
  inviterEmail: string;
  status: string;
  expiresAt?: Date | string | null;
};

/**
 * /invite/[id](团队工作区第一期,spec §3.4):邀请链接落地页。
 * 未登录 → 开登录弹窗,登录后本页自动重查;邮箱不匹配 → 明说;接受后切到
 * 该工作区并进 /home。
 */
export function InviteAccept({ invitationId }: { invitationId: string }) {
  const t = useTranslations('settings.workspace.invite_page');
  const { user, isCheckSign, openSignModal } = useAppContext();
  const [invitation, setInvitation] = useState<InvitationView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'invalid'>(
    'loading'
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await authClient.organization.getInvitation({
        query: { id: invitationId },
      });
      if (cancelled) return;
      if (error || !data || data.status !== 'pending') {
        setState('invalid');
        return;
      }
      setInvitation(data as unknown as InvitationView);
      setState('ready');
    })();
    return () => {
      cancelled = true;
    };
  }, [user, invitationId]);

  const accept = async () => {
    if (busy || !invitation) return;
    setBusy(true);
    const { data, error } = await authClient.organization.acceptInvitation({
      invitationId,
    });
    if (error || !data) {
      setBusy(false);
      toast.error(error?.message || t('invalid'));
      return;
    }
    await authClient.organization.setActive({
      organizationId: data.member.organizationId,
    });
    toast.success(t('accepted', { organization: invitation.organizationName }));
    window.location.assign('/home');
  };

  const decline = async () => {
    if (busy) return;
    setBusy(true);
    const { error } = await authClient.organization.rejectInvitation({
      invitationId,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || t('invalid'));
      return;
    }
    toast.success(t('declined'));
    window.location.assign('/home');
  };

  const card =
    'mx-auto mt-16 w-full max-w-md rounded-[20px] border border-white/10 bg-[#111214] p-8 text-[#edeef0]';

  if (!user) {
    return (
      <div className={card}>
        <h1 className="text-xl font-bold">{t('title')}</h1>
        <div className="mt-6">
          {isCheckSign ? (
            <Loader2 className="size-5 animate-spin text-[#696e77]" />
          ) : (
            <Button onClick={() => openSignModal('sign-in')}>
              {t('sign_in')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (state === 'loading') {
    return (
      <div className={card}>
        <Loader2 className="size-5 animate-spin text-[#696e77]" />
      </div>
    );
  }

  if (state === 'invalid' || !invitation) {
    return (
      <div className={card}>
        <h1 className="text-xl font-bold">{t('title')}</h1>
        <p className="mt-3 text-sm text-[#9ba1a6]">{t('invalid')}</p>
      </div>
    );
  }

  const emailMismatch =
    invitation.email.toLowerCase() !== (user.email || '').toLowerCase();

  return (
    <div className={card}>
      <h1 className="text-xl font-bold">{t('title')}</h1>
      <p className="mt-3 text-sm text-[#9ba1a6]">
        {t('description', {
          inviter: invitation.inviterEmail,
          organization: invitation.organizationName,
        })}
      </p>
      {emailMismatch ? (
        <p className="mt-4 text-sm text-[#ff82db]">
          {t('wrong_account', {
            email: invitation.email,
            current: user.email || '',
          })}
        </p>
      ) : (
        <div className="mt-6 flex gap-3">
          <Button onClick={() => void accept()} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : t('accept')}
          </Button>
          <Button variant="outline" onClick={() => void decline()} disabled={busy}>
            {t('decline')}
          </Button>
        </div>
      )}
    </div>
  );
}
