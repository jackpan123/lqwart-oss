'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { authClient, useSession } from '@/core/auth/client';
import { useRouter } from '@/core/i18n/navigation';
import { defaultLocale } from '@/config/locale';
import { safeCallbackPath, withoutLocalePrefix } from '@/shared/lib/callback-path';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/shared/components/ui/card';

const RESEND_WAIT_SECONDS = 60;
const POLL_ATTEMPTS = 12;

/** Resend cooldown, remembered per address so a refresh or language switch does not reset it. */
const cooldown = {
  key: (email: string) => `verify-email:sent-at:${email.toLowerCase()}`,
  remaining(email?: string): number {
    if (!email || typeof window === 'undefined') return 0;
    const sentAt = Number(window.localStorage.getItem(this.key(email)) ?? 0);
    if (!sentAt) return 0;
    return Math.max(0, RESEND_WAIT_SECONDS - Math.floor((Date.now() - sentAt) / 1000));
  },
  start(email?: string) {
    if (!email) return;
    try {
      window.localStorage.setItem(this.key(email), String(Date.now()));
    } catch {
      // storage unavailable: the button simply has no cooldown
    }
  },
};

function decodedCallback(raw?: string): string {
  try {
    return safeCallbackPath(raw ? decodeURIComponent(raw) : undefined);
  } catch {
    return '/';
  }
}

/**
 * "Check your inbox" screen. Moves on by itself once the verification link
 * signs the user in — in this tab or another one.
 */
export function VerifyEmailPage({ email, callbackUrl, sent }: { email?: string; callbackUrl?: string; sent?: string }) {
  const t = useTranslations('common.sign');
  const router = useRouter();
  const locale = useLocale();
  const { data: session, isPending } = useSession();
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const lastCheck = useRef(0);

  const next = useMemo(() => withoutLocalePrefix(decodedCallback(callbackUrl), locale), [callbackUrl, locale]);
  const prefix = locale === defaultLocale ? '' : `/${locale}`;

  // Full navigations, so server components read the fresh session cookie.
  const goNext = useCallback(() => window.location.assign(`${prefix}${next}`), [prefix, next]);
  const goSignIn = (prefill?: string) => {
    const query = new URLSearchParams({ callbackUrl: next });
    if (prefill) query.set('email', prefill);
    window.location.assign(`${prefix}/sign-in?${query}`);
  };

  const signedIn = useCallback(async (): Promise<boolean> => {
    try {
      const { data } = await authClient.getSession();
      return Boolean(data?.user);
    } catch {
      return false;
    }
  }, []);

  const checkAndContinue = useCallback(async () => {
    const now = Date.now();
    if (now - lastCheck.current < 800) return;
    lastCheck.current = now;
    if (await signedIn()) goNext();
  }, [signedIn, goNext]);

  // Cooldown ticker.
  useEffect(() => {
    setWait(cooldown.remaining(email));
    const timer = window.setInterval(() => setWait(cooldown.remaining(email)), 1000);
    return () => window.clearInterval(timer);
  }, [email]);

  // Arrived with `sent=1`: start the cooldown once, then drop the flag from the URL.
  useEffect(() => {
    if (sent !== '1') return;
    if (cooldown.remaining(email) === 0) cooldown.start(email);
    setWait(cooldown.remaining(email));
    const url = new URL(window.location.href);
    url.searchParams.delete('sent');
    window.history.replaceState({}, '', url.toString());
  }, [sent, email]);

  useEffect(() => {
    if (!isPending && session?.user) goNext();
  }, [isPending, session?.user, goNext]);

  // Poll briefly after load (the link may have just set the cookie), and re-check when the tab regains focus.
  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    const poll = async () => {
      if (stopped || ++attempt > POLL_ATTEMPTS) return;
      await checkAndContinue();
      if (!stopped && !(await signedIn())) window.setTimeout(poll, 1000);
    };
    void poll();

    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkAndContinue();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkAndContinue, signedIn]);

  const resend = async () => {
    if (!email || sending || cooldown.remaining(email) > 0) return;
    setSending(true);
    try {
      // The callback URL must not carry its own query string.
      const result = await authClient.sendVerificationEmail({ email, callbackURL: `${prefix}${next}` });
      if (result?.error) {
        toast.error(result.error.message || t('verify_email_send_failed'));
        return;
      }
      cooldown.start(email);
      setWait(cooldown.remaining(email));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('verify_email_send_failed'));
    } finally {
      setSending(false);
    }
  };

  const continueAfterVerifying = async () => {
    if (session?.user || (await signedIn())) return goNext();
    // Verified in another browser: this one has no session yet, so ask them to sign in.
    const address = email?.trim().toLowerCase();
    if (address) {
      try {
        const res = await fetch('/api/user/is-email-verified', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: address }),
        });
        const body = await res.json().catch(() => null);
        if (body?.data?.emailVerified) return goSignIn(address);
      } catch {
        // fall through to the hint
      }
    }
    toast.error(t('verify_email_not_verified_yet'));
  };

  return (
    <Card className="bg-card mx-auto w-full rounded-[20px] border-white/[0.06] md:max-w-md">
      <CardHeader>
        <CardTitle className="text-lg md:text-xl">
          <h1>{t('verify_email_page_title')}</h1>
        </CardTitle>
        <CardDescription className="text-xs md:text-sm">
          {t('verify_email_page_description')}
          {email ? <strong className="text-foreground"> {email}</strong> : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Button type="button" variant="outline" disabled={sending || wait > 0} onClick={resend}>
          {sending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : wait > 0 ? (
            t('resend_verification_countdown', { seconds: wait })
          ) : (
            t('resend_verification')
          )}
        </Button>
        <Button type="button" disabled={isPending} onClick={continueAfterVerifying}>
          {isPending ? <Loader2 className="size-4 animate-spin" /> : t('verify_email_continue')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => router.push(`/sign-in?${new URLSearchParams({ callbackUrl: next })}`)}
        >
          {t('back_to_sign_in')}
        </Button>
      </CardContent>
      <CardFooter>
        <p className="text-muted-foreground w-full text-center text-xs">{t('verify_email_tip')}</p>
      </CardFooter>
    </Card>
  );
}
