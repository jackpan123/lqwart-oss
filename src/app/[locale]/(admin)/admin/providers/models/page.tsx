import { getTranslations, setRequestLocale } from 'next-intl/server';

import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { getProvidersStatus } from '@/shared/lib/platform-client';
import { listRegistryAdmin } from '@/shared/models/provider-admin';
import { Crumb, Tab } from '@/shared/types/blocks/common';
import { type Table } from '@/shared/types/blocks/table';

import { AddRouteForm } from '../route-add-form';
import { PriorityEditor, RouteActions } from '../route-actions';

export default async function ModelRoutesPage({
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
  const [registry, status] = await Promise.all([
    listRegistryAdmin(),
    getProvidersStatus(),
  ]);

  const crumbs: Crumb[] = [
    { title: t('list.crumbs.admin'), url: '/admin' },
    { title: t('list.crumbs.providers'), url: '/admin/providers' },
    { title: t('models.title'), is_active: true },
  ];

  const tabs: Tab[] = [
    {
      name: 'providers',
      title: t('list.tabs.providers'),
      url: '/admin/providers',
    },
    {
      name: 'models',
      title: t('list.tabs.models'),
      url: '/admin/providers/models',
      is_active: true,
    },
    {
      name: 'overrides',
      title: t('list.tabs.overrides'),
      url: '/admin/providers/overrides',
    },
  ];

  const rows = registry.models.flatMap((model) =>
    model.routes.map((route) => ({
      modelId: model.id,
      modelDisplay: model.displayName,
      family: model.family,
      mediaType: model.mediaType,
      status: model.status,
      activeCredits: model.activeCredits,
      ...route,
    }))
  );

  const table: Table = {
    emptyMessage: t('models.no_routes'),
    columns: [
      {
        name: 'modelDisplay',
        title: t('fields.model'),
        callback: (item) => (
          <div>
            <div className="font-medium">{item.modelDisplay}</div>
            <div className="text-muted-foreground text-xs">
              {item.modelId} · {item.mediaType}
              {item.status !== 'live' ? ` · ${item.status}` : ''}
            </div>
          </div>
        ),
      },
      {
        name: 'providerSlug',
        title: t('fields.provider_slug'),
        callback: (item) => (
          <div>
            <div className="font-medium">{item.providerSlug}</div>
            <div className="text-muted-foreground text-xs">
              {item.providerModelId}
            </div>
          </div>
        ),
      },
      {
        name: 'constraints',
        title: t('fields.constraints'),
        placeholder: 'any',
      },
      {
        name: 'priority',
        title: t('fields.priority'),
        callback: (item) => <PriorityEditor route={item} />,
      },
      {
        name: 'enabled',
        title: t('fields.enabled'),
        callback: (item) => <RouteActions route={item} />,
      },
      {
        name: 'activeCredits',
        title: t('fields.credits'),
        placeholder: '—',
      },
    ],
    data: rows,
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={t('models.title')} tabs={tabs} />
        <div className="text-muted-foreground mb-4 text-sm">
          {t('models.description')}
        </div>
        <AddRouteForm
          data={{
            models: registry.models.map((m) => ({
              id: m.id,
              displayName: m.displayName,
            })),
            providers: status.providers
              .filter((p) => p.adapterRegistered)
              .map((p) => ({ slug: p.slug, label: p.label })),
          }}
        />
        <TableCard table={table} />
      </Main>
    </>
  );
}
