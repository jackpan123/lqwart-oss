import { getTranslations, setRequestLocale } from 'next-intl/server';

import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { getProvidersStatus } from '@/shared/lib/platform-client';
import { listRegistryAdmin } from '@/shared/models/provider-admin';
import { Crumb, Tab } from '@/shared/types/blocks/common';
import { type Table } from '@/shared/types/blocks/table';

export default async function ProvidersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  await requirePermission({
    code: PERMISSIONS.PROVIDERS_READ,
    redirectUrl: '/admin/no-permission',
    locale,
  });

  const t = await getTranslations('admin.providers');

  const crumbs: Crumb[] = [
    { title: t('list.crumbs.admin'), url: '/admin' },
    { title: t('list.crumbs.providers'), is_active: true },
  ];

  const tabs: Tab[] = [
    {
      name: 'providers',
      title: t('list.tabs.providers'),
      url: '/admin/providers',
      is_active: true,
    },
    {
      name: 'models',
      title: t('list.tabs.models'),
      url: '/admin/providers/models',
    },
    {
      name: 'overrides',
      title: t('list.tabs.overrides'),
      url: '/admin/providers/overrides',
    },
  ];

  // 凭据状态只来自 platform-api 探针(布尔,永不含值);路由数来自注册表。
  const [status, registry] = await Promise.all([
    getProvidersStatus(),
    listRegistryAdmin(),
  ]);

  const routeCountByProvider = new Map<string, number>();
  for (const model of registry.models) {
    for (const route of model.routes) {
      routeCountByProvider.set(
        route.providerSlug,
        (routeCountByProvider.get(route.providerSlug) ?? 0) + 1
      );
    }
  }

  const table: Table = {
    columns: [
      {
        name: 'label',
        title: t('fields.provider'),
        callback: (item) => (
          <div>
            <div className="font-medium">{item.label}</div>
            <div className="text-muted-foreground text-xs">{item.slug}</div>
          </div>
        ),
      },
      {
        name: 'lanes',
        title: t('fields.lanes'),
        callback: (item) => (item.lanes ?? []).join(' + '),
      },
      {
        name: 'mediaTypes',
        title: t('fields.media_types'),
        callback: (item) => (item.mediaTypes ?? []).join(', '),
      },
      {
        name: 'credentials',
        title: t('fields.credentials'),
        callback: (item) => (
          <div className="flex flex-col gap-1">
            {(item.credentials ?? []).map((cred: any) => (
              <div key={cred.env} className="flex items-center gap-2">
                <span
                  className={`inline-flex h-2 w-2 rounded-full ${
                    cred.configured ? 'bg-green-500' : 'bg-red-500'
                  }`}
                />
                <code className="text-xs">{cred.env}</code>
                <span className="text-muted-foreground text-xs">
                  {cred.configured
                    ? t('fields.configured')
                    : cred.required
                      ? t('fields.missing')
                      : 'optional'}
                </span>
              </div>
            ))}
            {item.baseUrlEnv && (
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex h-2 w-2 rounded-full ${
                    item.baseUrlConfigured ? 'bg-green-500' : 'bg-red-500'
                  }`}
                />
                <code className="text-xs">{item.baseUrlEnv}</code>
                <span className="text-muted-foreground text-xs">
                  {item.baseUrlConfigured ? t('fields.configured') : t('fields.missing')}
                </span>
              </div>
            )}
          </div>
        ),
      },
      {
        name: 'adapterRegistered',
        title: t('fields.adapter'),
        callback: (item) =>
          item.adapterRegistered ? (
            <span className="text-green-600">✓</span>
          ) : (
            <span className="text-red-600" title="manifest declared but no adapter registered">
              ✗ no-adapter
            </span>
          ),
      },
      {
        name: 'routes',
        title: t('fields.route_count'),
        callback: (item) => routeCountByProvider.get(item.slug) ?? 0,
      },
      {
        name: 'drift',
        title: t('fields.drift'),
        placeholder: '—',
        callback: (item) =>
          item.drift?.length ? (
            <div className="flex flex-col gap-1 text-amber-600">
              {item.drift.map((line: string) => (
                <span key={line} className="text-xs">{line}</span>
              ))}
            </div>
          ) : null,
      },
    ],
    data: status.providers,
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={t('list.title')} tabs={tabs} />
        <div className="text-muted-foreground mb-4 text-sm">
          <span className="font-medium text-foreground">
            {t('secrets.title')} ——
          </span>{' '}
          {t('secrets.description')}
        </div>
        <TableCard table={table} />
      </Main>
    </>
  );
}
