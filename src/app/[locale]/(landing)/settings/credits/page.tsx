import { getTranslations } from 'next-intl/server';

import { Link } from '@/core/i18n/navigation';
import { Empty } from '@/shared/blocks/common';
import { PanelCard } from '@/shared/blocks/panel';
import { TableCard } from '@/shared/blocks/table';
import { creditLedgerEntryTitle } from '@/shared/lib/credit-ledger-title';
import {
  getCreditLedger,
  getCreditSummary,
  getRecentReservations,
} from '@/shared/models/credit';
import { getActiveOwner, getUserInfo } from '@/shared/models/user';
import { Tab } from '@/shared/types/blocks/common';
import { type Table } from '@/shared/types/blocks/table';

const PAGE_SIZE = 20;
const LEDGER_TABS = ['all', 'spent', 'granted', 'refunded'] as const;
type LedgerTab = (typeof LEDGER_TABS)[number];

// 旧链接 ?type=grant / ?type=consume(读 credit 表时代)映射到流水页签。
function ledgerTabOf(type?: string): LedgerTab {
  if (type === 'grant') return 'granted';
  if (type === 'consume') return 'spent';
  return (LEDGER_TABS as readonly string[]).includes(type ?? '')
    ? (type as LedgerTab)
    : 'all';
}

function ledgerUrl(tab: LedgerTab, before?: string): string {
  const params = new URLSearchParams();
  if (tab !== 'all') params.set('type', tab);
  if (before) params.set('before', before);
  const query = params.toString();
  return query ? `/settings/credits?${query}` : '/settings/credits';
}

export default async function CreditsPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; before?: string }>;
}) {
  const { type, before } = await searchParams;
  const tab = ledgerTabOf(type);
  const beforeDate = before ? new Date(before) : undefined;
  const cursor =
    beforeDate && !Number.isNaN(beforeDate.getTime()) ? beforeDate : undefined;

  const user = await getUserInfo();
  if (!user) {
    return <Empty message="no auth" />;
  }

  const t = await getTranslations('settings.credits');
  // 账本按当前主体(团队工作区第二期):Personal = 本人,工作区 = 组织池。
  const owner = (await getActiveOwner()) ?? {
    ownerType: 'user' as const,
    ownerId: user.id,
  };

  // Credits Records 与头像菜单 Credits History 弹框同一个流水源(LQW-200):
  // `credit` 表里没有内核结算的消费行,读它会漏掉所有工具生成扣费。
  // 多取一行判断还有没有更早的;游标 = 本页末行 createdAt,与弹框一致。
  const ledger = await getCreditLedger({
    owner,
    kind: tab === 'all' ? undefined : tab,
    before: cursor,
    limit: PAGE_SIZE + 1,
  });
  const rows = ledger.slice(0, PAGE_SIZE);
  const olderCursor =
    ledger.length > PAGE_SIZE
      ? rows[rows.length - 1].createdAt.toISOString()
      : null;

  const table: Table = {
    columns: [
      {
        name: 'createdAt',
        title: t('list.fields.time'),
        type: 'time',
        metadata: { format: 'YYYY-MM-DD HH:mm:ss' },
      },
      {
        name: 'kindLabel',
        title: t('list.fields.type'),
        type: 'label',
        metadata: { variant: 'outline' },
      },
      { name: 'title', title: t('list.fields.name') },
      { name: 'amount', title: t('list.fields.credits') },
    ],
    data: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      kindLabel: t(`list.kinds.${row.kind}`),
      title: creditLedgerEntryTitle(row),
      // 弹框同口径:Spent 负号,授予 / 退款正号。
      amount: `${row.kind === 'spent' ? '-' : '+'}${row.credits.toLocaleString('en-US')}`,
    })),
    emptyMessage: t('list.empty'),
  };

  // 三口径 + 近期 reservation：
  // server component 直调模型层（走 db()，随 DATABASE_PROVIDER 切方言），
  // 不 fetch 自己的 API。H-day 前 D1 无 reservation 写入方：held 恒 0、列表空态。
  const summary = await getCreditSummary(owner);
  const reservations = await getRecentReservations(owner, 20);

  const reservationTable: Table = {
    columns: [
      {
        name: 'id',
        title: t('reservations.fields.id'),
        type: 'copy',
      },
      {
        name: 'jobId',
        title: t('reservations.fields.job'),
        type: 'copy',
        placeholder: '-',
      },
      {
        name: 'credits',
        title: t('reservations.fields.credits'),
        type: 'label',
        metadata: { variant: 'outline' },
      },
      {
        name: 'state',
        title: t('reservations.fields.state'),
        type: 'label',
        metadata: { variant: 'outline' },
      },
      {
        name: 'createdAt',
        title: t('reservations.fields.created_at'),
        type: 'time',
        metadata: { format: 'YYYY-MM-DD HH:mm:ss' },
      },
    ],
    data: reservations,
    emptyMessage: t('reservations.empty'),
  };

  const tabs: Tab[] = LEDGER_TABS.map((key) => ({
    title: t(`list.tabs.${key}`),
    name: key,
    url: ledgerUrl(key),
    is_active: key === tab,
  }));

  return (
    <div className="space-y-8">
      {/* 三口径卡：available 视觉上为主口径（spec：所有「能否发起生成」判断以 available 为准）。 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <PanelCard
          title={t('summary.available.title')}
          description={t('summary.available.description')}
          buttons={[
            {
              title: t('view.buttons.purchase'),
              url: '/pricing',
              target: '_blank',
              icon: 'Coins',
            },
          ]}
        >
          <div className="text-primary text-3xl font-bold">
            {summary.availableCredits}
          </div>
        </PanelCard>
        <PanelCard
          title={t('summary.balance.title')}
          description={t('summary.balance.description')}
        >
          <div className="text-3xl font-bold">{summary.balanceCredits}</div>
        </PanelCard>
        <PanelCard
          title={t('summary.held.title')}
          description={t('summary.held.description')}
        >
          <div className="text-3xl font-bold">{summary.heldCredits}</div>
        </PanelCard>
      </div>
      {/* 近期 reservation：只读账目视图，不提供任何取消/重试入口。 */}
      <TableCard title={t('reservations.title')} table={reservationTable} />
      <div className="space-y-3">
        <TableCard title={t('list.title')} tabs={tabs} table={table} />
        {olderCursor && (
          <div className="flex justify-end">
            <Link
              href={ledgerUrl(tab, olderCursor)}
              className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
            >
              {t('list.older')}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
