import { redirect } from '@/core/i18n/navigation';
import { authPageMetadata } from '@/shared/lib/auth-pages';
import { VerifyEmailPage } from '@/shared/blocks/sign/verify-email';

type Params = Promise<{ locale: string }>;

export function generateMetadata({ params }: { params: Params }) {
  return authPageMetadata(params, 'verify-email', 'sign.verify_email_page_title');
}

export default async function VerifyEmailRoute({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ email?: string; callbackUrl?: string; sent?: string }>;
}) {
  const [{ locale }, { email, callbackUrl, sent }] = await Promise.all([params, searchParams]);
  // Opened without context (no address, nowhere to continue): start from sign-in.
  if (!email && !callbackUrl) redirect({ href: '/sign-in', locale });
  return <VerifyEmailPage email={email} callbackUrl={callbackUrl} sent={sent} />;
}
