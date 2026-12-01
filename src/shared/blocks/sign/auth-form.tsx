'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient, signIn, signUp } from '@/core/auth/client';
import {
  parseSocialProviders,
  SOCIAL_PROVIDERS_PUBLIC_KEY,
} from '@/core/auth/social-providers';
import { useRouter } from '@/core/i18n/navigation';
import { defaultLocale } from '@/config/locale';
import { useAppContext } from '@/shared/contexts/app';
import { cn } from '@/shared/lib/utils';

import { OAuthButtons } from './social-providers';

/**
 * 统一认证表单。
 *   sign-in  两步式(邮箱 → Continue → 密码展开 + Forgot password)
 *   sign-up  一步三字段(Email/Password/Confirm,无 Name,name 从邮箱前缀派生)
 *   reset    ← 返回 + 预填邮箱 + 发送重置邮件(better-auth 链接式,差异已登记)
 * 弹窗与独立页共用本组件:variant=modal 成功后原地刷新;variant=page 交给
 * better-auth callbackURL 整页跳转(e2e signInViaUi 依赖该跳转行为)。
 */

type AuthView = 'sign-in' | 'sign-up' | 'reset';

export const authInputClassName =
  'h-11 w-full rounded-xl border border-white/10 bg-[#141518] px-3.5 text-sm text-[#edeef0] outline-none transition-colors placeholder:text-[#6d6e73] focus:border-white/25';

export const authPrimaryButtonClassName =
  'flex h-11 w-full items-center justify-center rounded-xl bg-[#fb23c2] text-sm font-semibold text-white transition-colors hover:bg-[#ff3bcd] disabled:pointer-events-none disabled:opacity-60';

export const authCardClassName =
  'mx-auto w-full max-w-[425px] rounded-[20px] border border-white/[0.06] bg-[#1c1d21] p-6';

const inputClassName = authInputClassName;
const primaryButtonClassName = authPrimaryButtonClassName;

function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className="text-xs text-[#9b9c9e]">
      {children}
    </label>
  );
}

function EmailDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="h-px flex-1 bg-white/[0.08]" />
      <span className="text-xs text-[#7c7d82]">{label}</span>
      <div className="h-px flex-1 bg-white/[0.08]" />
    </div>
  );
}

export function AuthForm({
  initialMode = 'sign-in',
  callbackUrl = '/',
  configs: configsProp,
  variant = 'page',
  defaultEmail = '',
}: {
  initialMode?: 'sign-in' | 'sign-up';
  callbackUrl?: string;
  /** 页面载体由 server 传 getPublicConfigs();缺省回落 AppContext(弹窗载体)。 */
  configs?: Record<string, string>;
  variant?: 'modal' | 'page';
  defaultEmail?: string;
}) {
  const t = useTranslations('common.sign');
  const router = useRouter();
  const locale = useLocale();
  const appContext = useAppContext();
  const configs = configsProp ?? appContext.configs;
  const { setIsShowSignModal, setUser, fetchUserInfo } = appContext;

  const [view, setView] = useState<AuthView>(initialMode);
  const [signInStep, setSignInStep] = useState<'email' | 'password'>('email');
  const [email, setEmail] = useState(defaultEmail || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const socialProviders = parseSocialProviders(
    configs[SOCIAL_PROVIDERS_PUBLIC_KEY]
  );
  const isEmailAuthEnabled =
    configs.email_auth_enabled !== 'false' || socialProviders.size === 0; // no social providers configured, auto enable email auth
  // 邮件服务没配时「忘记密码」不再假装已发送(见 getPublicConfigs 的派生键);
  // 弹窗首帧 configs 还没拉到时按可用处理,不闪空态。
  const isPasswordResetAvailable =
    configs.password_reset_available !== 'false';
  const emailVerificationEnabled =
    configs.email_verification_enabled === 'true';

  const localizedCallbackUrl = useMemo(() => {
    if (
      callbackUrl &&
      locale !== defaultLocale &&
      callbackUrl.startsWith('/') &&
      !callbackUrl.startsWith(`/${locale}`)
    ) {
      return `/${locale}${callbackUrl}`;
    }
    return callbackUrl || '/';
  }, [callbackUrl, locale]);

  const base = locale !== defaultLocale ? `/${locale}` : '';
  const stripLocalePrefix = (path: string) => {
    if (!path?.startsWith('/')) return '/';
    if (locale === defaultLocale) return path;
    if (path === `/${locale}`) return '/';
    if (path.startsWith(`/${locale}/`))
      return path.slice(locale.length + 1) || '/';
    return path;
  };

  const settleModalSession = async () => {
    try {
      const res = await authClient.getSession();
      const freshUser = res?.data?.user;
      if (freshUser) {
        setUser(freshUser as unknown as Parameters<typeof setUser>[0]);
        fetchUserInfo();
      }
    } catch {}
    setIsShowSignModal(false);
    setLoading(false);
    router.refresh();
  };

  // 403(未验证邮箱)分支:统一取「验证后回用户原目标页」语义
  //(合并前两套组件行为不一致,裁决记录于 PR)。
  const redirectToVerifyEmail = () => {
    const normalizedCallbackUrl = stripLocalePrefix(localizedCallbackUrl);
    const verifyPath = `/verify-email?sent=1&email=${encodeURIComponent(
      email
    )}&callbackUrl=${encodeURIComponent(normalizedCallbackUrl)}`;

    // better-auth 生成验证链接时不会对 callbackURL 做 URL 编码,
    // 因此这里的 callbackURL 不能携带自己的 query 参数。
    void authClient.sendVerificationEmail({
      email,
      callbackURL: `${base}${normalizedCallbackUrl || '/'}`,
    });

    if (variant === 'modal') {
      setIsShowSignModal(false);
    }
    router.push(verifyPath);
  };

  const handleSignInEmailStep = () => {
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      toast.error(t('email_invalid'));
      return;
    }
    setEmail(trimmed);
    setSignInStep('password');
  };

  const handleSignIn = async () => {
    if (loading) return;
    if (!email || !password) {
      toast.error(t('email_password_required'));
      return;
    }
    setLoading(true);
    try {
      await signIn.email(
        { email, password, callbackURL: localizedCallbackUrl },
        {
          onSuccess: async () => {
            if (variant === 'modal') {
              await settleModalSession();
            }
            // variant=page:保持 loading,等 better-auth 按 callbackURL 整页跳转。
          },
          onError: (e) => {
            if (e?.error?.status === 403) {
              redirectToVerifyEmail();
              return;
            }
            toast.error(e?.error?.message || t('sign_in_failed'));
            setLoading(false);
          },
        }
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('sign_in_failed'));
      setLoading(false);
    }
  };

  const handleSignUp = async () => {
    if (loading) return;
    if (!email || !password) {
      toast.error(t('email_password_required'));
      return;
    }
    if (password.length < 8) {
      toast.error(t('password_too_short'));
      return;
    }
    if (password !== confirmPassword) {
      toast.error(t('password_mismatch'));
      return;
    }
    setLoading(true);
    // 注册无 Name 字段(实测),better-auth 需要 name → 从邮箱前缀派生。
    const derivedName = email.split('@')[0]?.slice(0, 50) || 'user';
    try {
      await signUp.email(
        { email, password, name: derivedName },
        {
          onSuccess: async () => {
            if (emailVerificationEnabled) {
              redirectToVerifyEmail();
              return;
            }
            if (variant === 'modal') {
              await settleModalSession();
              return;
            }
            setLoading(false);
            router.push(stripLocalePrefix(localizedCallbackUrl) || '/');
            router.refresh();
          },
          onError: (e) => {
            toast.error(e?.error?.message || t('sign_up_failed'));
            setLoading(false);
          },
        }
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('sign_up_failed'));
      setLoading(false);
    }
  };

  const handleRequestReset = async () => {
    if (loading) return;
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      toast.error(t('email_invalid'));
      return;
    }
    setLoading(true);
    try {
      const { error } = await authClient.requestPasswordReset({
        email: trimmed,
        redirectTo: `${base}/reset-password`,
      });
      // better-auth 对未注册邮箱照样回 200,所以只有真错(限流 / 5xx)才到这里,
      // 如实报;成功提示对「有没有这个账号」不泄露。
      if (error) {
        throw new Error(error.message || t('reset_request_failed'));
      }
      toast.success(t('reset_email_sent'));
      setView('sign-in');
      setSignInStep('password');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('reset_request_failed'));
    } finally {
      setLoading(false);
    }
  };

  const switchView = (next: AuthView) => {
    setView(next);
    setPassword('');
    setConfirmPassword('');
    if (next === 'sign-in') {
      setSignInStep('email');
    }
  };

  const heading =
    view === 'sign-in'
      ? t('welcome_title')
      : view === 'sign-up'
        ? t('create_account_title')
        : t('reset_password_title');

  const content = (
    <div className="flex flex-col gap-4">
      {/* 标题区:reset 视图带 ← 返回;登录/注册带切换副行 */}
      {view === 'reset' ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label={t('back_to_sign_in')}
            className="flex size-8 items-center justify-center rounded-full bg-white/[0.07] text-[#edeef0] transition-colors hover:bg-white/[0.12]"
            onClick={() => switchView('sign-in')}
          >
            <ArrowLeft size={16} />
          </button>
          <h2 className="text-lg font-semibold text-[#edeef0]">{heading}</h2>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold text-[#edeef0]">{heading}</h2>
          <p className="text-xs text-[#9b9c9e]">
            {view === 'sign-in' ? t('no_account') : t('already_have_account')}{' '}
            <button
              type="button"
              className="font-medium text-[#fb23c2] transition-colors hover:text-[#ff3bcd]"
              onClick={() =>
                switchView(view === 'sign-in' ? 'sign-up' : 'sign-in')
              }
            >
              {view === 'sign-in' ? t('sign_up_free') : t('sign_in_title')}
            </button>
          </p>
        </div>
      )}

      {view !== 'reset' && (
        <>
          <OAuthButtons
            configs={configs}
            callbackUrl={localizedCallbackUrl}
            loading={loading}
            setLoading={setLoading}
          />
          {isEmailAuthEnabled && (
            <EmailDivider
              label={
                view === 'sign-in'
                  ? t('or_email_sign_in')
                  : t('or_email_sign_up')
              }
            />
          )}
        </>
      )}

      {/* 登录:两步式 */}
      {view === 'sign-in' && isEmailAuthEnabled && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (signInStep === 'email') {
              handleSignInEmailStep();
            } else {
              void handleSignIn();
            }
          }}
        >
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="email">{t('email_title')}</FieldLabel>
            {signInStep === 'email' ? (
              <input
                id="email"
                type="email"
                className={inputClassName}
                placeholder={t('email_example_placeholder')}
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            ) : (
              <div className="flex h-11 w-full items-center justify-between rounded-xl border border-white/10 bg-[#141518] px-3.5">
                <span className="truncate text-sm text-[#edeef0]">{email}</span>
                <button
                  type="button"
                  className="ml-3 shrink-0 text-xs font-medium text-[#fb23c2] transition-colors hover:text-[#ff3bcd]"
                  onClick={() => {
                    setSignInStep('email');
                    setPassword('');
                  }}
                >
                  {t('change_email')}
                </button>
              </div>
            )}
          </div>

          {signInStep === 'password' && (
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="password">{t('password_title')}</FieldLabel>
              <input
                id="password"
                type="password"
                className={inputClassName}
                placeholder={t('password_enter_placeholder')}
                autoComplete="current-password"
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  className="text-xs text-[#9b9c9e] underline underline-offset-2 transition-colors hover:text-[#edeef0]"
                  onClick={() => switchView('reset')}
                >
                  {t('forgot_password')}
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            className={primaryButtonClassName}
            disabled={loading}
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : signInStep === 'email' ? (
              t('continue')
            ) : (
              t('log_in')
            )}
          </button>
        </form>
      )}

      {/* 注册:一步三字段(无 Name) */}
      {view === 'sign-up' && isEmailAuthEnabled && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSignUp();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="email">{t('email_title')}</FieldLabel>
            <input
              id="email"
              type="email"
              className={inputClassName}
              placeholder={t('email_example_placeholder')}
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {emailVerificationEnabled && (
              <p className="text-xs text-[#7c7d82]">
                {t('email_verification_hint')}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="password">{t('password_title')}</FieldLabel>
            <input
              id="password"
              type="password"
              className={inputClassName}
              placeholder={t('password_min_placeholder')}
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="confirm-password">
              {t('confirm_password_title')}
            </FieldLabel>
            <input
              id="confirm-password"
              type="password"
              className={inputClassName}
              placeholder={t('confirm_password_placeholder')}
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className={primaryButtonClassName}
            disabled={loading}
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              t('continue')
            )}
          </button>
        </form>
      )}

      {/* 重置密码:邮件服务没配就直说,别让用户等一封永远不来的邮件 */}
      {view === 'reset' && !isPasswordResetAvailable && (
        <p className="rounded-xl border border-white/[0.06] bg-white/[0.04] px-4 py-3 text-[13px] leading-5 text-[#b0b4ba]">
          {t('reset_unavailable')}
        </p>
      )}

      {/* 重置密码:预填邮箱 + 发送重置邮件 */}
      {view === 'reset' && isPasswordResetAvailable && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleRequestReset();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor="email">{t('email_title')}</FieldLabel>
            <input
              id="email"
              type="email"
              className={inputClassName}
              placeholder={t('email_example_placeholder')}
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className={primaryButtonClassName}
            disabled={loading}
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              t('send_reset_link')
            )}
          </button>
        </form>
      )}
    </div>
  );

  if (variant === 'modal') {
    return content;
  }

  return <div className={cn(authCardClassName)}>{content}</div>;
}
