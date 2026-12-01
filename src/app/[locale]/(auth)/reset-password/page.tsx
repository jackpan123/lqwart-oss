import { Suspense } from 'react';

import { authPageMetadata } from '@/shared/lib/auth-pages';
import { ResetPasswordForm } from '@/shared/blocks/sign/reset-password-form';

export function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  return authPageMetadata(params, 'reset-password', 'sign.reset_password_title');
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
