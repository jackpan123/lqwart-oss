import { getTranslations, setRequestLocale } from 'next-intl/server';

import { Link } from '@/core/i18n/navigation';
import { PERMISSIONS, requirePermission } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { TableCard } from '@/shared/blocks/table';
import {
  listTemplatesAdmin,
  TEMPLATE_RESOURCE_TYPES,
  TEMPLATE_STATUSES,
  TEMPLATE_TOOLS,
  type TemplateContent,
  type TemplateResourceType,
  type TemplateRow,
  type TemplateStatus,
} from '@/shared/models/template';
import { Button, Crumb } from '@/shared/types/blocks/common';
import { type Table } from '@/shared/types/blocks/table';

export default async function TemplatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    resourceType?: string;
    tool?: string;
    status?: string;
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requirePermission({
    code: PERMISSIONS.TEMPLATES_READ,
    redirectUrl: '/admin/no-permission',
    locale,
  });
  const t = await getTranslations('admin.templates');
  const sp = await searchParams;
  const page = Number(sp.page) || 1;
  const limit = Math.min(Number(sp.pageSize) || 30, 100);
  const resourceType = (TEMPLATE_RESOURCE_TYPES as readonly string[]).includes(sp.resourceType ?? '')
    ? (sp.resourceType as TemplateResourceType)
    : undefined;
  const tool = (TEMPLATE_TOOLS as readonly string[]).includes(sp.tool ?? '') ? sp.tool : undefined;
  const status = (TEMPLATE_STATUSES as readonly string[]).includes(sp.status ?? '')
    ? (sp.status as TemplateStatus)
    : undefined;

  const { items, total } = await listTemplatesAdmin({ resourceType, tool, status, page, limit });

  const crumbs: Crumb[] = [
    { title: t('list.crumbs.admin'), url: '/admin' },
    { title: t('list.crumbs.templates'), is_active: true },
  ];

  const coverOf = (item: TemplateRow) => {
    const content = item.content as TemplateContent;
    const key = content.cover?.r2Key ?? content.pano?.r2Key;
    return key ? (assetUrl(key) ?? '') : '';
  };

  const table: Table = {
    columns: [
      { name: 'coverUrl', title: t('fields.cover'), type: 'image', metadata: { width: 56, height: 40 } },
      {
        name: 'name',
        title: t('fields.name'),
        callback: (item: TemplateRow) => (
          <div>
            <div className="font-medium">{item.name || '—'}</div>
            <div className="text-muted-foreground max-w-[360px] truncate text-xs">{item.prompt}</div>
          </div>
        ),
      },
      { name: 'resourceType', title: t('fields.resource_type') },
      { name: 'tool', title: t('fields.tool') },
      { name: 'status', title: t('fields.status'), type: 'label', metadata: { variant: 'outline' } },
      { name: 'sortOrder', title: t('fields.sort_order') },
      { name: 'source', title: t('fields.source') },
      { name: 'updatedAt', title: t('fields.updated_at'), type: 'time' },
      {
        name: 'action',
        title: '',
        type: 'dropdown',
        callback: (item: TemplateRow) => [
          { id: 'edit', title: t('list.buttons.edit'), icon: 'RiEditLine', url: `/admin/templates/${item.id}/edit` },
          { id: 'delete', title: t('list.buttons.delete'), icon: 'RiDeleteBinLine', url: `/admin/templates/${item.id}/delete` },
        ],
      },
    ],
    data: items.map((item) => ({ ...item, coverUrl: coverOf(item) })),
    pagination: { total, page, limit },
  };

  const actions: Button[] = [
    { id: 'add', title: t('list.buttons.add'), icon: 'RiAddLine', url: '/admin/templates/add' },
  ];

  // 筛选条:纯链接(server component 不带客户端状态),与 searchParams 往返。
  const filterLink = (key: string, value?: string) => {
    const next = new URLSearchParams({
      ...(resourceType ? { resourceType } : {}),
      ...(tool ? { tool } : {}),
      ...(status ? { status } : {}),
    });
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    return `/admin/templates${qs ? `?${qs}` : ''}`;
  };

  return (
    <>
      <Header crumbs={crumbs} />
      <Main>
        <MainHeader title={t('list.title')} actions={actions} />
        <div className="mb-3 flex flex-wrap gap-2 text-sm">
          {[undefined, ...TEMPLATE_RESOURCE_TYPES].map((value) => (
            <Link key={value ?? 'all'} href={filterLink('resourceType', value)} className={value === resourceType ? 'font-semibold underline' : 'text-muted-foreground'}>
              {value ?? t('list.filters.all')}
            </Link>
          ))}
          <span className="mx-2">|</span>
          {[undefined, ...TEMPLATE_TOOLS].map((value) => (
            <Link key={value ?? 'all'} href={filterLink('tool', value)} className={value === tool ? 'font-semibold underline' : 'text-muted-foreground'}>
              {value ?? t('list.filters.all')}
            </Link>
          ))}
          <span className="mx-2">|</span>
          {[undefined, ...TEMPLATE_STATUSES].map((value) => (
            <Link key={value ?? 'all'} href={filterLink('status', value)} className={value === status ? 'font-semibold underline' : 'text-muted-foreground'}>
              {value ?? t('list.filters.all')}
            </Link>
          ))}
        </div>
        <TableCard table={table} />
      </Main>
    </>
  );
}
