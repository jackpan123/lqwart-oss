import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { deleteTemplate, getTemplate } from '@/shared/models/template';
import { Crumb } from '@/shared/types/blocks/common';
import { Form } from '@/shared/types/blocks/form';

export default async function TemplateDeletePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  await requirePermission({
    code: PERMISSIONS.TEMPLATES_WRITE,
    redirectUrl: '/admin/no-permission',
    locale,
  });
  const t = await getTranslations('admin.templates');
  const row = await getTemplate(id);
  if (!row) notFound();

  const crumbs: Crumb[] = [
    { title: t('delete.crumbs.admin'), url: '/admin' },
    { title: t('delete.crumbs.templates'), url: '/admin/templates' },
    { title: t('delete.crumbs.delete'), is_active: true },
  ];

  const form: Form = {
    fields: [
      { name: 'confirm', type: 'text', title: t('fields.confirm'), tip: t('delete.tip'), validation: { required: true } },
    ],
    data: {},
    passby: { id },
    submit: {
      button: { title: t('delete.buttons.submit') },
      handler: async (data, passby) => {
        'use server';
        // 同 edit 页:server action 独立可 POST,鉴权必须在处理器里再做一遍。
        await requirePermission({ code: PERMISSIONS.TEMPLATES_WRITE, locale });
        if (String(data.get('confirm') ?? '').trim() !== 'DELETE') throw new Error('type DELETE to confirm');
        await deleteTemplate(String(passby.id));
        return { status: 'success', message: 'template deleted', redirect_url: '/admin/templates' };
      },
    },
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={`${t('delete.title')} · ${row.name || row.id}`} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
