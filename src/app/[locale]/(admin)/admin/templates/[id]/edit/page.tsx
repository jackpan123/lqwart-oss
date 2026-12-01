import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import {
  getTemplate,
  TEMPLATE_STATUSES,
  TEMPLATE_TOOLS,
  updateTemplate,
  type TemplateStatus,
} from '@/shared/models/template';
import { Crumb } from '@/shared/types/blocks/common';
import { Form } from '@/shared/types/blocks/form';

export default async function TemplateEditPage({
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
    { title: t('edit.crumbs.admin'), url: '/admin' },
    { title: t('edit.crumbs.templates'), url: '/admin/templates' },
    { title: t('edit.crumbs.edit'), is_active: true },
  ];

  const form: Form = {
    fields: [
      { name: 'name', type: 'text', title: t('fields.name') },
      { name: 'prompt', type: 'textarea', title: t('fields.prompt') },
      {
        name: 'tool',
        type: 'select',
        title: t('fields.tool'),
        options: TEMPLATE_TOOLS.map((value) => ({ title: value, value })),
        validation: { required: true },
      },
      { name: 'sortOrder', type: 'number', title: t('fields.sort_order') },
      {
        name: 'status',
        type: 'select',
        title: t('fields.status'),
        options: TEMPLATE_STATUSES.map((value) => ({ title: value, value })),
        validation: { required: true },
      },
    ],
    data: {
      name: row.name,
      prompt: row.prompt,
      tool: row.tool,
      sortOrder: row.sortOrder,
      status: row.status,
    },
    passby: { id },
    submit: {
      button: { title: t('edit.buttons.submit') },
      handler: async (data, passby) => {
        'use server';
        // 表单页 requirePermission 只在渲染路径生效;这条 server action 是
        // 独立可 POST 的端点,passby 又是客户端可控数据,鉴权必须在处理器
        // 自己里面再做一遍(同 users/[id]/grant-credits 的写法)。
        await requirePermission({ code: PERMISSIONS.TEMPLATES_WRITE, locale });
        const tool = String(data.get('tool') ?? '');
        const status = String(data.get('status') ?? '') as TemplateStatus;
        if (!(TEMPLATE_TOOLS as readonly string[]).includes(tool)) throw new Error('invalid tool');
        if (!(TEMPLATE_STATUSES as readonly string[]).includes(status)) throw new Error('invalid status');
        const sortOrder = Number(data.get('sortOrder') ?? 0);
        const updated = await updateTemplate(String(passby.id), {
          name: String(data.get('name') ?? '').trim(),
          prompt: String(data.get('prompt') ?? ''),
          tool,
          sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
          status,
        });
        if (!updated) throw new Error('template not found');
        return { status: 'success', message: 'template updated', redirect_url: '/admin/templates' };
      },
    },
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={t('edit.title')} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
