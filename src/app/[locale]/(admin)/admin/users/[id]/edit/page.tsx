import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Empty } from '@/shared/blocks/common/empty';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { assertAdminAction, crumbsOf, openAdminPage } from '@/shared/lib/admin-page';
import { findUserById, updateUser } from '@/shared/models/user';
import type { Form } from '@/shared/types/blocks/form';

export default async function AdminUserEdit({ params }: { params: Promise<{ locale: string; id: string }> }) {
  await openAdminPage(params, PERMISSIONS.USERS_WRITE);
  const { id } = await params;
  const t = await getTranslations('admin');
  const account = await findUserById(id);
  if (!account) return <Empty message={t('users.not_found')} />;

  const saved = t('users.edit.saved');
  const form: Form = {
    fields: [
      { name: 'email', type: 'email', title: t('users.columns.email'), attributes: { disabled: true } },
      { name: 'name', type: 'text', title: t('users.columns.name'), validation: { required: true, max: 100 } },
      { name: 'image', type: 'upload_image', title: t('users.columns.avatar') },
    ],
    data: account,
    submit: {
      button: { title: t('users.edit.submit') },
      handler: async (data) => {
        'use server';
        await assertAdminAction(PERMISSIONS.USERS_WRITE);
        const name = String(data.get('name') ?? '').trim();
        if (!name) return { status: 'error', message: 'Name is required' };
        await updateUser(id, { name, image: String(data.get('image') ?? '') });
        return { status: 'success', message: saved, redirect_url: '/admin/users' };
      },
    },
  };

  return (
    <>
      <Header
        crumbs={crumbsOf(
          { title: t('nav.console'), url: '/admin' },
          { title: t('users.title'), url: '/admin/users' },
          { title: t('users.edit.title') }
        )}
      />
      <Main>
        <MainHeader title={t('users.edit.title')} description={account.email} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
