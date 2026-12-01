'use client';

import { Suspense, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { signIn } from '@/core/auth/client';

function StartProviderSignIn() {
  const t = useTranslations('common.sign');
  const provider = useSearchParams().get('provider') ?? '';
  const started = useRef(false);

  useEffect(() => {
    if (!provider || started.current) return;
    started.current = true;
    void signIn.social({ provider, callbackURL: '/auth-callback' });
  }, [provider]);

  return <p className="text-muted-foreground text-sm">{t('oauth_redirecting', { provider })}</p>;
}

/** First page inside the popup: hands over to the provider's consent screen. */
export default function AuthPopupPage() {
  return (
    <div className="flex flex-col items-center gap-4">
      <Loader2 className="text-primary size-8 animate-spin" />
      <Suspense>
        <StartProviderSignIn />
      </Suspense>
    </div>
  );
}
