import type { ReactNode } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { requireAdminAccess } from '@/core/rbac/permission';
import { LocaleDetector } from '@/shared/blocks/common/locale-detector';
import { DashboardLayout } from '@/shared/blocks/dashboard/layout';
import { getAllConfigs } from '@/shared/models/config';

import { buildAdminSidebar } from './admin-sidebar';

export default async function AdminLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Signed-out visitors go to sign-in; signed-in users without admin.access see the notice page.
  await requireAdminAccess({ redirectUrl: '/no-permission', locale });

  const [t, settings] = await Promise.all([getTranslations('admin.nav'), getAllConfigs()]);

  return (
    <DashboardLayout sidebar={buildAdminSidebar(t, settings)}>
      <LocaleDetector />
      {children}
    </DashboardLayout>
  );
}
