'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient } from '@/core/auth/client';
import { Link, useRouter } from '@/core/i18n/navigation';

import {
  authCardClassName,
  authInputClassName,
  authPrimaryButtonClassName,
} from './auth-form';

/**
 * 邮件链接落地页表单。
 * better-auth 链接式重置:邮件 URL 校验 token 后 302 到本页并带 ?token=;
 * token 失效时带 ?error=INVALID_TOKEN。设新密码成功后回 /sign-in。
 */
export function ResetPasswordForm() {
  const t = useTranslations('common.sign');
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const errorParam = searchParams.get('error') || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const invalidToken = !token || errorParam === 'INVALID_TOKEN';

  const handleSubmit = async () => {
    if (loading) return;
    if (password.length < 8) {
      toast.error(t('password_too_short'));
      return;
    }
    if (password !== confirmPassword) {
      toast.error(t('password_mismatch'));
      return;
    }
    setLoading(true);
    try {
      const { error } = await authClient.resetPassword({
        newPassword: password,
        token,
      });
      if (error) {
        toast.error(error.message || t('reset_invalid_token'));
        setLoading(false);
        return;
      }
      toast.success(t('reset_success'));
      router.push('/sign-in');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('reset_invalid_token'));
      setLoading(false);
    }
  };

  return (
    <div className={authCardClassName}>
      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold text-[#edeef0]">
          {t('reset_password_title')}
        </h2>

        {invalidToken ? (
          <>
            <p className="text-sm text-[#9b9c9e]">{t('reset_invalid_token')}</p>
            <Link
              href="/sign-in"
              className={authPrimaryButtonClassName}
            >
              {t('back_to_sign_in')}
            </Link>
          </>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmit();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="text-xs text-[#9b9c9e]">
                {t('new_password_title')}
              </label>
              <input
                id="password"
                type="password"
                className={authInputClassName}
                placeholder={t('password_min_placeholder')}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="confirm-password"
                className="text-xs text-[#9b9c9e]"
              >
                {t('confirm_password_title')}
              </label>
              <input
                id="confirm-password"
                type="password"
                className={authInputClassName}
                placeholder={t('confirm_password_placeholder')}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className={authPrimaryButtonClassName}
              disabled={loading}
            >
              {loading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                t('reset_password_submit')
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
