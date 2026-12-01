import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { TableCard } from '@/shared/blocks/table';
import { crumbsOf, openAdminPage, readPaging, type PageQuery } from '@/shared/lib/admin-page';
import { CreditStatus, CreditTransactionType, getCredits, getCreditsCount } from '@/shared/models/credit';
import type { Tab } from '@/shared/types/blocks/common';
import type { Table } from '@/shared/types/blocks/table';

const KINDS = ['all', CreditTransactionType.GRANT, CreditTransactionType.CONSUME] as const;

export default async function AdminCredits({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<PageQuery & { type?: string }>;
}) {
  await openAdminPage(params, PERMISSIONS.CREDITS_READ);
  const t = await getTranslations('admin');
  const query = await searchParams;
  const { page, limit } = readPaging(query);
  const kind = (KINDS as readonly string[]).includes(query.type ?? '') ? query.type! : 'all';
  const transactionType = kind === 'all' ? undefined : (kind as CreditTransactionType);

  const filter = { transactionType, status: CreditStatus.ACTIVE };
  const [total, rows] = await Promise.all([
    getCreditsCount(filter),
    getCredits({ ...filter, getUser: true, page, limit }),
  ]);

  const tabs: Tab[] = KINDS.map((name) => ({
    name,
    title: t(`credits.tabs.${name}`),
    url: name === 'all' ? '/admin/credits' : `/admin/credits?type=${name}`,
    is_active: name === kind,
  }));

  const table: Table = {
    columns: [
      { name: 'transactionNo', title: t('credits.columns.transaction'), type: 'copy' },
      { name: 'user', title: t('credits.columns.user'), type: 'user' },
      {
        name: 'credits',
        title: t('credits.columns.amount'),
        callback: (row) => (
          <span className={row.credits > 0 ? 'text-emerald-500' : 'text-rose-500'}>
            {row.credits > 0 ? `+${row.credits}` : row.credits}
          </span>
        ),
      },
      { name: 'remainingCredits', title: t('credits.columns.remaining'), type: 'label', placeholder: '–' },
      { name: 'transactionType', title: t('credits.columns.type') },
      { name: 'transactionScene', title: t('credits.columns.scene'), placeholder: '–' },
      { name: 'description', title: t('credits.columns.note'), placeholder: '–' },
      { name: 'createdAt', title: t('credits.columns.created'), type: 'time' },
      {
        name: 'expiresAt',
        title: t('credits.columns.expires'),
        type: 'time',
        placeholder: '–',
        metadata: { format: 'YYYY-MM-DD HH:mm' },
      },
      { name: 'metadata', title: t('credits.columns.metadata'), type: 'json_preview', placeholder: '–' },
    ],
    data: rows,
    pagination: { total, page, limit },
  };

  return (
    <>
      <Header crumbs={crumbsOf({ title: t('nav.console'), url: '/admin' }, { title: t('credits.title') })} />
      <Main>
        <MainHeader title={t('credits.title')} tabs={tabs} />
        <TableCard table={table} />
      </Main>
    </>
  );
}
