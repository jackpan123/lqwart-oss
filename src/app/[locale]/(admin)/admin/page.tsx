import { redirect } from '@/core/i18n/navigation';

/** The console opens on the user list. */
export default async function AdminIndex({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: '/admin/users', locale });
}
