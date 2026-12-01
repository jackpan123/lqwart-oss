import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Empty } from '@/shared/blocks/common/empty';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { assertAdminAction, crumbsOf, openAdminPage, readIdList } from '@/shared/lib/admin-page';
import { getPermissions, getRoleById, getRolePermissions, replaceRolePermissions } from '@/shared/services/rbac';
import type { Form } from '@/shared/types/blocks/form';

export default async function AdminRolePermissions({ params }: { params: Promise<{ locale: string; id: string }> }) {
  await openAdminPage(params, PERMISSIONS.ROLES_WRITE);
  const { id } = await params;
  const t = await getTranslations('admin');
  const current = await getRoleById(id);
  if (!current) return <Empty message={t('roles.not_found')} />;

  const [all, granted] = await Promise.all([getPermissions(), getRolePermissions(id)]);
  const saved = t('roles.permissions_form.saved');

  const form: Form = {
    fields: [
      { name: 'title', type: 'text', title: t('roles.columns.title'), attributes: { disabled: true } },
      {
        name: 'permissions',
        type: 'checkbox',
        title: t('roles.permissions_form.field'),
        options: all.map((p) => ({ title: p.title, value: p.id, description: p.code })),
      },
    ],
    data: { title: current.title, permissions: granted.map((p) => p.id) },
    submit: {
      button: { title: t('roles.permissions_form.submit') },
      handler: async (data) => {
        'use server';
        await assertAdminAction(PERMISSIONS.ROLES_WRITE);
        if (!(await getRoleById(id))) return { status: 'error', message: 'Role not found' };
        const known = new Set((await getPermissions()).map((p) => p.id));
        await replaceRolePermissions(
          id,
          readIdList(data, 'permissions').filter((permissionId) => known.has(permissionId))
        );
        return { status: 'success', message: saved, redirect_url: '/admin/roles' };
      },
    },
  };

  return (
    <>
      <Header
        crumbs={crumbsOf(
          { title: t('nav.console'), url: '/admin' },
          { title: t('roles.title'), url: '/admin/roles' },
          { title: t('roles.permissions_form.title') }
        )}
      />
      <Main>
        <MainHeader title={t('roles.permissions_form.title')} description={current.name} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
