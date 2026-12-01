import { getTranslations, setRequestLocale } from 'next-intl/server';

import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { IMAGE_TOOLS } from '@/shared/blocks/image-suite/data';
import { getProvidersStatus } from '@/shared/lib/platform-client';
import { listRegistryAdmin } from '@/shared/models/provider-admin';
import { Crumb, Tab } from '@/shared/types/blocks/common';
import { type Table } from '@/shared/types/blocks/table';

import { OverrideDelete, OverrideForm } from '../override-form';

export default async function ToolOverridesPage({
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
    { title: t('list.crumbs.providers'), url: '/admin/providers' },
    { title: t('overrides.title'), is_active: true },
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
    },
    {
      name: 'overrides',
      title: t('list.tabs.overrides'),
      url: '/admin/providers/overrides',
      is_active: true,
    },
  ];

  const [registry, status] = await Promise.all([
    listRegistryAdmin(),
    getProvidersStatus(),
  ]);

  const modelName = new Map(
    registry.models.map((m) => [m.id, m.displayName])
  );

  const table: Table = {
    emptyMessage: t('overrides.no_overrides'),
    columns: [
      {
        name: 'toolSlug',
        title: t('fields.tool'),
        callback: (item) => (
          <div className="font-medium">{item.toolSlug}</div>
        ),
      },
      {
        name: 'canonicalModelId',
        title: t('fields.model'),
        callback: (item) => (
          <div>
            <div className="font-medium">
              {modelName.get(item.canonicalModelId) ?? item.canonicalModelId}
            </div>
            <div className="text-muted-foreground text-xs">
              {item.canonicalModelId}
            </div>
          </div>
        ),
      },
      {
        name: 'providerSlug',
        title: t('fields.provider_slug'),
        callback: (item) => {
          const entry = status.providers.find(
            (p) => p.slug === item.providerSlug
          );
          return (
            <div className="font-medium">
              {entry?.label ?? item.providerSlug}
            </div>
          );
        },
      },
      {
        name: 'action',
        title: t('fields.action'),
        callback: (item) => <OverrideDelete id={item.id} />,
      },
    ],
    data: registry.overrides,
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={t('overrides.title')} tabs={tabs} />
        <div className="text-muted-foreground mb-4 text-sm">
          {t('overrides.description')}
        </div>
        <OverrideForm
          data={{
            toolSlugs: IMAGE_TOOLS.map((tool) => tool.slug),
            models: registry.models.map((m) => ({
              id: m.id,
              displayName: m.displayName,
            })),
            providers: status.providers.map((p) => ({
              slug: p.slug,
              label: p.label,
            })),
          }}
        />
        <TableCard table={table} />
      </Main>
    </>
  );
}
