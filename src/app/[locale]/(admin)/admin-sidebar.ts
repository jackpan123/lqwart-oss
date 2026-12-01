import { envConfigs } from '@/config';
import type { Configs } from '@/shared/models/config';
import type { Sidebar } from '@/shared/types/blocks/dashboard';

type Translate = (key: string) => string;

/** Admin navigation. Only routes that exist under /admin are listed. */
export function buildAdminSidebar(t: Translate, settings: Configs): Sidebar {
  const appName = settings.app_name || envConfigs.app_name;
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;

  return {
    variant: 'sidebar',
    header: {
      brand: {
        title: appName,
        url: '/admin',
        logo: { src: settings.app_logo || envConfigs.app_logo, alt: appName },
      },
      version: envConfigs.version,
    },
    main_navs: [
      {
        title: t('people'),
        items: [
          { title: t('users'), url: '/admin/users', icon: 'User' },
          { title: t('roles'), url: '/admin/roles', icon: 'Users' },
          { title: t('permissions'), url: '/admin/permissions', icon: 'ShieldCheck' },
          { title: t('credits'), url: '/admin/credits', icon: 'Coins' },
        ],
      },
      {
        title: t('catalog'),
        items: [
          { title: t('providers'), url: '/admin/providers', icon: 'Layers' },
          { title: t('templates'), url: '/admin/templates', icon: 'LayoutTemplate' },
        ],
      },
    ],
    bottom_nav: {
      items: [
        { title: t('settings'), url: '/admin/settings/general', icon: 'Settings' },
      ],
    },
    user: {
      nav: { items: [{ title: t('profile'), url: '/settings/profile', icon: 'User', target: '_blank' }] },
      signout_callback: '/',
    },
    footer: {
      nav: {
        items: [
          { title: t('home'), url: '/', icon: 'Home', target: '_blank' },
          ...(supportEmail ? [{ title: t('support'), url: `mailto:${supportEmail}`, icon: 'Mail' }] : []),
        ],
      },
    },
  };
}
