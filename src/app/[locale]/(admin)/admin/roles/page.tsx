import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { crumbsOf, openAdminPage } from '@/shared/lib/admin-page';
import { getRoles, type Role } from '@/shared/services/rbac';
import type { Table } from '@/shared/types/blocks/table';

export default async function AdminRoles({ params }: { params: Promise<{ locale: string }> }) {
  await openAdminPage(params, PERMISSIONS.ROLES_READ);
  const t = await getTranslations('admin');

  const table: Table = {
    columns: [
      { name: 'name', title: t('roles.columns.name'), className: 'font-mono text-xs' },
      { name: 'title', title: t('roles.columns.title') },
      { name: 'description', title: t('roles.columns.description'), placeholder: '–' },
      { name: 'status', title: t('roles.columns.status'), type: 'label' },
      { name: 'createdAt', title: t('roles.columns.created'), type: 'time' },
      {
        name: 'actions',
        title: t('roles.columns.actions'),
        type: 'dropdown',
        callback: (row: Role) => [
          { title: t('roles.actions.edit'), icon: 'Pencil', url: `/admin/roles/${row.id}/edit` },
          { title: t('roles.actions.permissions'), icon: 'ShieldCheck', url: `/admin/roles/${row.id}/edit-permissions` },
        ],
      },
    ],
    data: await getRoles(),
  };

  return (
    <>
      <Header crumbs={crumbsOf({ title: t('nav.console'), url: '/admin' }, { title: t('roles.title') })} />
      <Main>
        <MainHeader title={t('roles.title')} />
        <TableCard table={table} />
      </Main>
    </>
  );
}
