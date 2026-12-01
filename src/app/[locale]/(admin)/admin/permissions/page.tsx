import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { crumbsOf, openAdminPage } from '@/shared/lib/admin-page';
import { getPermissions } from '@/shared/services/rbac';
import type { Table } from '@/shared/types/blocks/table';

export default async function AdminPermissions({ params }: { params: Promise<{ locale: string }> }) {
  await openAdminPage(params, PERMISSIONS.PERMISSIONS_READ);
  const t = await getTranslations('admin');

  const table: Table = {
    columns: [
      { name: 'code', title: t('permissions.columns.code'), className: 'font-mono text-xs' },
      { name: 'title', title: t('permissions.columns.title') },
      { name: 'resource', title: t('permissions.columns.resource') },
      { name: 'action', title: t('permissions.columns.action') },
      { name: 'createdAt', title: t('permissions.columns.created'), type: 'time' },
    ],
    data: await getPermissions(),
  };

  return (
    <>
      <Header crumbs={crumbsOf({ title: t('nav.console'), url: '/admin' }, { title: t('permissions.title') })} />
      <Main>
        <MainHeader title={t('permissions.title')} description={t('permissions.description')} />
        <TableCard table={table} />
      </Main>
    </>
  );
}
