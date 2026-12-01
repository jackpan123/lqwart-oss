import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { Badge } from '@/shared/components/ui/badge';
import { crumbsOf, openAdminPage, readPaging, type PageQuery } from '@/shared/lib/admin-page';
import { getRemainingCredits } from '@/shared/models/credit';
import { getUsers, getUsersCount, type User } from '@/shared/models/user';
import { getRolesForUsers } from '@/shared/services/rbac';
import type { Table } from '@/shared/types/blocks/table';

export default async function AdminUsers({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<PageQuery & { email?: string }>;
}) {
  await openAdminPage(params, PERMISSIONS.USERS_READ);
  const t = await getTranslations('admin');
  const query = await searchParams;
  const { page, limit } = readPaging(query);
  const email = query.email?.trim() || undefined;

  const [total, users] = await Promise.all([getUsersCount({ email }), getUsers({ email, page, limit })]);
  const ids = users.map((u: User) => u.id);
  const [roles, balances] = await Promise.all([
    getRolesForUsers(ids),
    Promise.all(ids.map((id: string) => getRemainingCredits(id))),
  ]);
  const balanceOf = new Map(ids.map((id: string, i: number) => [id, balances[i]]));

  const table: Table = {
    columns: [
      { name: 'id', title: t('users.columns.id'), type: 'copy', className: 'max-w-28 truncate font-mono text-xs' },
      { name: 'name', title: t('users.columns.name') },
      { name: 'image', title: t('users.columns.avatar'), type: 'image', placeholder: '–' },
      { name: 'email', title: t('users.columns.email'), type: 'copy' },
      {
        name: 'roles',
        title: t('users.columns.roles'),
        callback: (row: User) => (
          <div className="flex flex-wrap gap-1">
            {(roles.get(row.id) ?? []).map((r) => (
              <Badge key={r.id} variant="outline">
                {r.title}
              </Badge>
            ))}
          </div>
        ),
      },
      { name: 'emailVerified', title: t('users.columns.verified'), type: 'label', placeholder: '–' },
      {
        name: 'credits',
        title: t('users.columns.credits'),
        callback: (row: User) => <span className="tabular-nums">{balanceOf.get(row.id) ?? 0}</span>,
      },
      { name: 'createdAt', title: t('users.columns.created'), type: 'time' },
      { name: 'ip', title: t('users.columns.ip'), type: 'copy', placeholder: '–' },
      { name: 'locale', title: t('users.columns.locale'), placeholder: '–' },
      { name: 'utmSource', title: t('users.columns.source'), placeholder: '–' },
      {
        name: 'actions',
        title: t('users.columns.actions'),
        type: 'dropdown',
        callback: (row: User) => [
          { title: t('users.actions.edit'), icon: 'Pencil', url: `/admin/users/${row.id}/edit` },
          { title: t('users.actions.roles'), icon: 'Users', url: `/admin/users/${row.id}/edit-roles` },
          { title: t('users.actions.credits'), icon: 'Coins', url: `/admin/users/${row.id}/grant-credits` },
        ],
      },
    ],
    data: users,
    pagination: { total, page, limit },
  };

  return (
    <>
      <Header crumbs={crumbsOf({ title: t('nav.console'), url: '/admin' }, { title: t('users.title') })} />
      <Main>
        <MainHeader
          title={t('users.title')}
          search={{ name: 'email', title: t('users.search.label'), placeholder: t('users.search.placeholder'), value: email }}
        />
        <TableCard table={table} />
      </Main>
    </>
  );
}
