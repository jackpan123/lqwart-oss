'use client';

import { FormEvent, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient, signOut } from '@/core/auth/client';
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

const MIN_PASSWORD_LENGTH = 8;

/**
 * /settings/security 的两张卡(2026-09-11,账户就绪度审计「security 页空壳」):
 * 改密码走 better-auth `changePassword`(顺手踢掉其它设备的会话);删账号走
 * `/api/user/delete-account`(匿名化 + 断登录途径,见 services/account-deletion)。
 * 此前这页的表单对象是死代码,两颗按钮都是指回本页的链接。
 */
export function SecurityPanel({
  email,
  hasPassword,
}: {
  email: string;
  /** 有 credential account 才能改密码;纯社交登录的账号没有密码可改。 */
  hasPassword: boolean;
}) {
  const t = useTranslations('settings.security');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changing, setChanging] = useState(false);

  const [confirmEmail, setConfirmEmail] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (changing) return;
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      toast.error(t('password.too_short'));
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(t('password.mismatch'));
      return;
    }
    setChanging(true);
    try {
      const { error } = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (error) {
        throw new Error(error.message || t('password.failed'));
      }
      toast.success(t('password.success'));
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('password.failed'));
    } finally {
      setChanging(false);
    }
  };

  const emailMatches =
    confirmEmail.trim().toLowerCase() === email.trim().toLowerCase();

  const handleDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (deleting) return;
    if (!emailMatches) {
      toast.error(t('delete.mismatch'));
      return;
    }
    setDeleting(true);
    try {
      const response = await fetch('/api/user/delete-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmEmail: confirmEmail.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body?.code !== 0) {
        throw new Error(body?.message || t('delete.failed'));
      }
      toast.success(t('delete.success'));
      // 服务端已经删光会话,这一步只是清客户端状态;失败也无妨。
      await signOut().catch(() => undefined);
      window.location.assign('/');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('delete.failed'));
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>{t('password.title')}</CardTitle>
          <CardDescription>{t('password.description')}</CardDescription>
        </CardHeader>
        {hasPassword ? (
          <form onSubmit={handleChangePassword}>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="current-password">{t('password.current')}</Label>
                <Input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password">{t('password.new')}</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">{t('password.confirm')}</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
            </CardContent>
            <CardFooter className="bg-muted mt-6 flex justify-start gap-4 py-4">
              <Button type="submit" size="sm" disabled={changing}>
                {changing ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  t('password.submit')
                )}
              </Button>
            </CardFooter>
          </form>
        ) : (
          <CardContent className="text-muted-foreground text-sm">
            {t('password.no_credential')}
          </CardContent>
        )}
      </Card>

      <Card className="max-w-md border-destructive/40">
        <CardHeader>
          <CardTitle>{t('delete.title')}</CardTitle>
          <CardDescription>{t('delete.description')}</CardDescription>
        </CardHeader>
        <form onSubmit={handleDelete}>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground text-sm">{t('delete.tip')}</p>
            <div className="space-y-2">
              <Label htmlFor="confirm-email">
                {t('delete.confirm_label', { email })}
              </Label>
              <Input
                id="confirm-email"
                type="email"
                autoComplete="off"
                placeholder={email}
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
              />
            </div>
          </CardContent>
          <CardFooter className="bg-muted mt-6 flex justify-start gap-4 py-4">
            <Button
              type="submit"
              size="sm"
              variant="destructive"
              disabled={deleting || !emailMatches}
            >
              {deleting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                t('delete.submit')
              )}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
