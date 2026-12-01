'use client';

import { useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { OAUTH_DONE_KEY } from '@/shared/lib/oauth-popup';

/** Last page inside the popup: tells the opener that sign-in finished, then closes. */
export default function AuthCallbackPage() {
  const t = useTranslations('common.sign');

  useEffect(() => {
    // Give the session cookie a moment to settle before the opener reloads.
    const notify = window.setTimeout(() => {
      localStorage.setItem(OAUTH_DONE_KEY, String(Date.now()));
      localStorage.removeItem(OAUTH_DONE_KEY);
      window.close();
      // Still open (not a popup, or the browser refused): continue in this tab.
      window.setTimeout(() => window.location.assign('/'), 500);
    }, 500);
    return () => window.clearTimeout(notify);
  }, []);

  return (
    <div className="flex flex-col items-center gap-4">
      <Loader2 className="text-primary size-8 animate-spin" />
      <p className="text-muted-foreground text-sm">{t('oauth_finishing')}</p>
    </div>
  );
}
