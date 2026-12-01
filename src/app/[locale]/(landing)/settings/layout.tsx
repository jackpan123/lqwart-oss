import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';

import { ConsoleLayout } from '@/shared/blocks/console/layout';
import type { Nav } from '@/shared/types/blocks/common';

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('settings.nav');
  const nav: Nav = {
    items: [
      { title: t('profile'), url: '/settings/profile', icon: 'User' },
      { title: t('credits'), url: '/settings/credits', icon: 'Coins' },
      { title: t('workspace'), url: '/settings/workspace', icon: 'Users' },
      { title: t('security'), url: '/settings/security', icon: 'ShieldCheck' },
    ],
  };
  return (
    <ConsoleLayout title={t('title')} nav={nav} className="py-16 md:py-20">
      {children}
    </ConsoleLayout>
  );
}
