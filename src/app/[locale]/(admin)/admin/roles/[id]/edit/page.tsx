import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Empty } from '@/shared/blocks/common/empty';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { assertAdminAction, crumbsOf, openAdminPage } from '@/shared/lib/admin-page';
import { getRoleById, updateRole } from '@/shared/services/rbac';
import type { Form } from '@/shared/types/blocks/form';

export default async function AdminRoleEdit({ params }: { params: Promise<{ locale: string; id: string }> }) {
  await openAdminPage(params, PERMISSIONS.ROLES_WRITE);
  const { id } = await params;
  const t = await getTranslations('admin');
  const current = await getRoleById(id);
  if (!current) return <Empty message={t('roles.not_found')} />;

  const saved = t('roles.edit.saved');
  const form: Form = {
    fields: [
      { name: 'name', type: 'text', title: t('roles.columns.name'), attributes: { disabled: true } },
      { name: 'title', type: 'text', title: t('roles.columns.title'), validation: { required: true, max: 60 } },
      { name: 'description', type: 'textarea', title: t('roles.columns.description'), validation: { max: 300 } },
    ],
    data: current,
    submit: {
      button: { title: t('roles.edit.submit') },
      handler: async (data) => {
        'use server';
        await assertAdminAction(PERMISSIONS.ROLES_WRITE);
        const title = String(data.get('title') ?? '').trim();
        if (!title) return { status: 'error', message: 'Name is required' };
        const updated = await updateRole(id, { title, description: String(data.get('description') ?? '').trim() });
        if (!updated) return { status: 'error', message: 'Role not found' };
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
          { title: t('roles.edit.title') }
        )}
      />
      <Main>
        <MainHeader title={t('roles.edit.title')} description={current.name} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
