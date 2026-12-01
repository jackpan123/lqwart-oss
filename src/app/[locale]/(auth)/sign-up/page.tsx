import { redirect } from '@/core/i18n/navigation';
import { authPageMetadata, safeCallbackPath, withoutLocalePrefix } from '@/shared/lib/auth-pages';
import { AuthForm } from '@/shared/blocks/sign/auth-form';
import { getPublicConfigs } from '@/shared/models/config';
import { getSignUser } from '@/shared/models/user';

type Params = Promise<{ locale: string }>;

export function generateMetadata({ params }: { params: Params }) {
  return authPageMetadata(params, 'sign-up', 'sign.sign_up_title');
}

export default async function SignUpPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const [{ locale }, { callbackUrl }] = await Promise.all([params, searchParams]);
  const next = safeCallbackPath(callbackUrl);

  if (await getSignUser()) redirect({ href: withoutLocalePrefix(next, locale), locale });

  const configs = await getPublicConfigs();
  return <AuthForm variant="page" initialMode="sign-up" configs={configs} callbackUrl={next} />;
}
