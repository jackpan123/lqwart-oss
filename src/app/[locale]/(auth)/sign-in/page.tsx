import { redirect } from '@/core/i18n/navigation';
import { authPageMetadata, safeCallbackPath, withoutLocalePrefix } from '@/shared/lib/auth-pages';
import { AuthForm } from '@/shared/blocks/sign/auth-form';
import { getPublicConfigs } from '@/shared/models/config';
import { getSignUser } from '@/shared/models/user';

type Params = Promise<{ locale: string }>;

export function generateMetadata({ params }: { params: Params }) {
  return authPageMetadata(params, 'sign-in', 'sign.sign_in_title');
}

export default async function SignInPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ callbackUrl?: string; email?: string }>;
}) {
  const [{ locale }, { callbackUrl, email }] = await Promise.all([params, searchParams]);
  const next = safeCallbackPath(callbackUrl);

  // Already signed in: continue where they were going.
  if (await getSignUser()) redirect({ href: withoutLocalePrefix(next, locale), locale });

  // Only public settings may reach the client component (never keys or secrets).
  const configs = await getPublicConfigs();
  return <AuthForm variant="page" initialMode="sign-in" configs={configs} callbackUrl={next} defaultEmail={email ?? ''} />;
}
