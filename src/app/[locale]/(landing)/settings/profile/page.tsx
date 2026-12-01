import { getTranslations } from 'next-intl/server';

import { Empty } from '@/shared/blocks/common/empty';
import { FormCard } from '@/shared/blocks/form';
import { getSignUser, updateUser } from '@/shared/models/user';
import type { Form } from '@/shared/types/blocks/form';

export default async function ProfilePage() {
  const t = await getTranslations('settings.profile');
  const me = await getSignUser();
  if (!me) return <Empty message={t('signed_out')} />;

  const messages = { saved: t('saved'), nameRequired: t('name_required'), signedOut: t('signed_out') };
  const form: Form = {
    fields: [
      { name: 'email', type: 'email', title: t('email'), attributes: { disabled: true } },
      { name: 'name', type: 'text', title: t('name'), validation: { required: true, max: 100 } },
      { name: 'image', type: 'upload_image', title: t('avatar'), metadata: { max: 1 } },
    ],
    data: me,
    submit: {
      button: { title: t('save') },
      handler: async (data) => {
        'use server';
        // Always act on the session's own user, never on an id sent by the browser.
        const current = await getSignUser();
        if (!current) return { status: 'error', message: messages.signedOut };
        const name = String(data.get('name') ?? '').trim();
        if (!name) return { status: 'error', message: messages.nameRequired };
        await updateUser(current.id, { name, image: String(data.get('image') ?? '') });
        return { status: 'success', message: messages.saved, redirect_url: '/settings/profile' };
      },
    },
  };

  return <FormCard title={t('title')} description={t('description')} form={form} />;
}
