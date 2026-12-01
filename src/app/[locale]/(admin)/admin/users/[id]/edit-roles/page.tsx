import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Empty } from '@/shared/blocks/common/empty';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { assertAdminAction, crumbsOf, openAdminPage, readIdList } from '@/shared/lib/admin-page';
import { findUserById } from '@/shared/models/user';
import { getRoles, getUserRoles, replaceUserRoles } from '@/shared/services/rbac';
import type { Form } from '@/shared/types/blocks/form';

export default async function AdminUserRoles({ params }: { params: Promise<{ locale: string; id: string }> }) {
  await openAdminPage(params, PERMISSIONS.USERS_WRITE, PERMISSIONS.ROLES_WRITE);
  const { id } = await params;
  const t = await getTranslations('admin');
  const account = await findUserById(id);
  if (!account) return <Empty message={t('users.not_found')} />;

  const [roles, current] = await Promise.all([getRoles(), getUserRoles(id)]);
  const messages = { saved: t('users.roles_form.saved'), invalid: t('users.roles_form.invalid') };

  const form: Form = {
    fields: [
      { name: 'email', type: 'email', title: t('users.columns.email'), attributes: { disabled: true } },
      {
        name: 'roles',
        type: 'checkbox',
        title: t('users.roles_form.field'),
        options: roles.map((r) => ({ title: r.title, value: r.id, description: r.description })),
      },
    ],
    data: { email: account.email, roles: current.map((r) => r.id) },
    submit: {
      button: { title: t('users.roles_form.submit') },
      handler: async (data) => {
        'use server';
        await assertAdminAction(PERMISSIONS.USERS_WRITE, PERMISSIONS.ROLES_WRITE);
        const chosen = readIdList(data, 'roles');
        const known = new Set((await getRoles()).map((r) => r.id));
        if (chosen.some((roleId) => !known.has(roleId))) return { status: 'error', message: messages.invalid };
        if (!(await findUserById(id))) return { status: 'error', message: messages.invalid };
        await replaceUserRoles(id, chosen);
        return { status: 'success', message: messages.saved, redirect_url: '/admin/users' };
      },
    },
  };

  return (
    <>
      <Header
        crumbs={crumbsOf(
          { title: t('nav.console'), url: '/admin' },
          { title: t('users.title'), url: '/admin/users' },
          { title: t('users.roles_form.title') }
        )}
      />
      <Main>
        <MainHeader title={t('users.roles_form.title')} description={account.email} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
