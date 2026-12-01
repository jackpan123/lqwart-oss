import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Empty } from '@/shared/blocks/common/empty';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { assertAdminAction, crumbsOf, openAdminPage } from '@/shared/lib/admin-page';
import { grantCreditsForUser } from '@/shared/models/credit';
import { findUserById } from '@/shared/models/user';
import type { Form } from '@/shared/types/blocks/form';

const wholeNumber = (value: FormDataEntryValue | null) => {
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
};

export default async function AdminGrantCredits({ params }: { params: Promise<{ locale: string; id: string }> }) {
  await openAdminPage(params, PERMISSIONS.CREDITS_WRITE);
  const { id } = await params;
  const t = await getTranslations('admin');
  const account = await findUserById(id);
  if (!account) return <Empty message={t('users.not_found')} />;

  const messages = { granted: t('users.grant.granted'), positive: t('users.grant.positive') };
  const form: Form = {
    fields: [
      { name: 'email', type: 'email', title: t('users.columns.email'), attributes: { disabled: true } },
      {
        name: 'credits',
        type: 'number',
        title: t('users.grant.amount'),
        placeholder: '100',
        validation: { required: true, min: 1 },
        attributes: { step: 1, min: 1 },
      },
      {
        name: 'valid_days',
        type: 'number',
        title: t('users.grant.days'),
        tip: t('users.grant.days_hint'),
        value: 0,
        validation: { min: 0 },
        attributes: { step: 1, min: 0 },
      },
      { name: 'description', type: 'textarea', title: t('users.grant.note'), placeholder: t('users.grant.note_placeholder') },
    ],
    data: { email: account.email },
    submit: {
      button: { title: t('users.grant.submit'), icon: 'Coins' },
      handler: async (data) => {
        'use server';
        await assertAdminAction(PERMISSIONS.CREDITS_WRITE);
        const credits = wholeNumber(data.get('credits'));
        const validDays = wholeNumber(data.get('valid_days') || '0');
        if (!(credits > 0) || !(validDays >= 0)) return { status: 'error', message: messages.positive };
        const recipient = await findUserById(id);
        if (!recipient) return { status: 'error', message: 'User not found' };
        await grantCreditsForUser({
          user: recipient,
          credits,
          validDays,
          description: String(data.get('description') ?? '').trim() || undefined,
        });
        return {
          status: 'success',
          message: messages.granted,
          redirect_url: `/admin/users?email=${encodeURIComponent(recipient.email)}`,
        };
      },
    },
  };

  return (
    <>
      <Header
        crumbs={crumbsOf(
          { title: t('nav.console'), url: '/admin' },
          { title: t('users.title'), url: '/admin/users' },
          { title: t('users.grant.title') }
        )}
      />
      <Main>
        <MainHeader title={t('users.grant.title')} description={account.email} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
