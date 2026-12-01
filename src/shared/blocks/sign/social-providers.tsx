'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { RiAppleFill, RiDiscordFill, RiGithubFill, RiTwitterXFill } from 'react-icons/ri';
import { toast } from 'sonner';

import { signIn } from '@/core/auth/client';
import { parseSocialProviders, SOCIAL_PROVIDERS_PUBLIC_KEY, type SocialProviderName } from '@/core/auth/social-providers';
import { defaultLocale } from '@/config/locale';
import { useAppContext } from '@/shared/contexts/app';
import { OAUTH_DONE_KEY, openCenteredPopup } from '@/shared/lib/oauth-popup';

/** Google's multi-colour "G", as its sign-in branding guidelines require. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-4.5" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

const PROVIDERS: { id: SocialProviderName; label: string; icon: ReactNode }[] = [
  { id: 'google', label: 'google_sign_in_title', icon: <GoogleMark /> },
  { id: 'apple', label: 'apple_sign_in_title', icon: <RiAppleFill className="size-4.5" /> },
  { id: 'discord', label: 'discord_sign_in_title', icon: <RiDiscordFill className="size-4.5 text-[#5865f2]" /> },
  { id: 'twitter', label: 'twitter_sign_in_title', icon: <RiTwitterXFill className="size-4.5" /> },
  { id: 'github', label: 'github_sign_in_title', icon: <RiGithubFill className="size-4.5" /> },
];

const BUTTON_CLASS =
  'flex h-11 w-full items-center gap-3 rounded-xl border border-white/[0.04] bg-[#27282d] px-4 text-sm font-medium text-[#edeef0] transition-colors hover:bg-[#2f3037] disabled:pointer-events-none disabled:opacity-60';

/**
 * One button per social provider the admin fully configured (switch, client id
 * and secret — the same rule the server uses to register it). Sign-in opens a
 * popup; the page reloads once the popup reports success.
 */
export function OAuthButtons({
  configs,
  callbackUrl,
  loading,
  setLoading,
}: {
  configs: Record<string, string>;
  callbackUrl: string;
  loading: boolean;
  setLoading: (loading: boolean) => void;
}) {
  const t = useTranslations('common.sign');
  const locale = useLocale();
  const { setIsShowSignModal } = useAppContext();
  const watcher = useRef<ReturnType<typeof setInterval> | null>(null);

  const prefix = locale === defaultLocale ? '' : `/${locale}`;
  const redirectTarget =
    prefix && callbackUrl.startsWith('/') && !callbackUrl.startsWith(prefix) ? `${prefix}${callbackUrl}` : callbackUrl;

  const stopWatching = useCallback(() => {
    if (watcher.current) clearInterval(watcher.current);
    watcher.current = null;
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== OAUTH_DONE_KEY) return;
      stopWatching();
      setIsShowSignModal(false);
      // A full reload makes every component pick up the new session cookie.
      window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      stopWatching();
    };
  }, [setIsShowSignModal, stopWatching]);

  const start = async (provider: SocialProviderName) => {
    setLoading(true);
    const popup = openCenteredPopup(`${window.location.origin}${prefix}/auth-popup?provider=${provider}`);
    if (!popup) {
      toast.message(t('popup_blocked'));
      await signIn.social(
        { provider, callbackURL: redirectTarget },
        {
          onError: (ctx: { error?: { message?: string } }) => {
            toast.error(ctx?.error?.message || t('oauth_failed'));
            setLoading(false);
          },
        }
      );
      return;
    }
    // Closed without finishing: re-enable the buttons. (COOP may hide `closed`; keep polling then.)
    watcher.current = setInterval(() => {
      try {
        if (popup.closed) {
          stopWatching();
          setLoading(false);
        }
      } catch {
        // ignore
      }
    }, 500);
  };

  const configured = parseSocialProviders(configs[SOCIAL_PROVIDERS_PUBLIC_KEY]);
  const visible = PROVIDERS.filter((p) => configured.has(p.id));
  if (visible.length === 0) return null;

  return (
    <div className="flex w-full flex-col gap-2.5">
      {visible.map((p) => (
        <button key={p.id} type="button" className={BUTTON_CLASS} disabled={loading} onClick={() => void start(p.id)}>
          {p.icon}
          <span>{t(p.label)}</span>
        </button>
      ))}
    </div>
  );
}
