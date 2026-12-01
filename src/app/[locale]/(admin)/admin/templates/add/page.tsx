import { getTranslations, setRequestLocale } from 'next-intl/server';

import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { getUuid } from '@/shared/lib/hash';
import {
  createTemplate,
  TEMPLATE_TOOLS,
  type TemplateContent,
  type TemplateResourceType,
} from '@/shared/models/template';
import { Crumb } from '@/shared/types/blocks/common';
import { Form } from '@/shared/types/blocks/form';

const MEDIA_BASE = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/+$/, '');

/** R2 key of a URL on the public media domain, or null for any other URL. */
function r2KeyFromMediaUrl(url: string): string | null {
  if (!MEDIA_BASE || !url.startsWith(`${MEDIA_BASE}/`)) return null;
  const key = url.slice(MEDIA_BASE.length + 1).split('?')[0];
  return key.length > 0 ? key : null;
}

export default async function TemplateAddPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requirePermission({
    code: PERMISSIONS.TEMPLATES_WRITE,
    redirectUrl: '/admin/no-permission',
    locale,
  });
  const t = await getTranslations('admin.templates');

  const crumbs: Crumb[] = [
    { title: t('add.crumbs.admin'), url: '/admin' },
    { title: t('add.crumbs.templates'), url: '/admin/templates' },
    { title: t('add.crumbs.add'), is_active: true },
  ];

  const form: Form = {
    fields: [
      {
        name: 'resourceType',
        type: 'select',
        title: t('fields.resource_type'),
        options: [
          { title: 'image', value: 'image' },
          { title: 'video', value: 'video' },
        ],
        validation: { required: true },
      },
      {
        name: 'tool',
        type: 'select',
        title: t('fields.tool'),
        options: TEMPLATE_TOOLS.map((value) => ({ title: value, value })),
        validation: { required: true },
      },
      { name: 'name', type: 'text', title: t('fields.name') },
      { name: 'prompt', type: 'textarea', title: t('fields.prompt'), validation: { required: true } },
      { name: 'sortOrder', type: 'number', title: t('fields.sort_order'), value: 0 },
      { name: 'cover', type: 'upload_image', title: t('fields.cover'), validation: { required: true }, metadata: { max: 1, maxSizeMB: 10 } },
      { name: 'videoUrl', type: 'url', title: t('fields.video_url'), tip: t('add.tip') },
    ],
    data: {},
    passby: {},
    submit: {
      button: { title: t('add.buttons.submit') },
      handler: async (data) => {
        'use server';
        // 同 edit/delete 页:server action 独立可 POST,鉴权必须在处理器里再做一遍。
        await requirePermission({ code: PERMISSIONS.TEMPLATES_WRITE, locale });
        const resourceType = String(data.get('resourceType') ?? '') as TemplateResourceType;
        const tool = String(data.get('tool') ?? '');
        if (resourceType !== 'image' && resourceType !== 'video') throw new Error('invalid type');
        if (!(TEMPLATE_TOOLS as readonly string[]).includes(tool)) throw new Error('invalid tool');
        const coverKey = r2KeyFromMediaUrl(String(data.get('cover') ?? ''));
        if (!coverKey) throw new Error('The cover must be a URL under NEXT_PUBLIC_MEDIA_BASE_URL');
        const videoUrl = String(data.get('videoUrl') ?? '').trim();
        const videoKey = videoUrl ? r2KeyFromMediaUrl(videoUrl) : null;
        if (resourceType === 'video' && !videoKey) throw new Error('Video templates need a video URL under NEXT_PUBLIC_MEDIA_BASE_URL');
        const content: TemplateContent = {
          cover: { r2Key: coverKey },
          ...(videoKey ? { video: { r2Key: videoKey } } : {}),
        };
        const sortOrder = Number(data.get('sortOrder') ?? 0);
        await createTemplate({
          id: getUuid(),
          resourceType,
          tool,
          name: String(data.get('name') ?? '').trim(),
          prompt: String(data.get('prompt') ?? ''),
          content: content as unknown as Record<string, unknown>,
          sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
          source: 'manual',
        });
        return { status: 'success', message: 'template created', redirect_url: '/admin/templates' };
      },
    },
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={t('add.title')} />
        <FormCard form={form} className="md:max-w-xl" />
      </Main>
    </>
  );
}
