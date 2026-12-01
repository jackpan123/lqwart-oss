'use client';

import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { OaFolder, OaLabel } from '@/shared/blocks/icons/oa';
import type { Taxon } from '@/shared/contracts/asset-mutations';
import type {
  AssetCollectionKind,
  AssetCollectionView as TaxonCollection,
} from '@/shared/hooks/use-asset-collections';

import {
  AssetCollectionDialog,
  COLLECTION_FAILURE_COPY,
  COLLECTION_NOUNS,
} from './asset-collection-dialog';

/**
 * Labels / Folders 视图 —— 点胶囊后**整个右面板换成这个**,不是下拉菜单
 * 。两族逐像素同构,所以只有这一个组件、由 `kind` 决定
 * 名词与图标;拆成两份的失败形态在 hook 头注里已经写过一次:标签那份修了、
 * 文件夹那份忘了跟。
 *
 * ## 布局契约:必须能在「没有工具条右簇」的壳里正常占位
 *
 * 实测切到这两个视图时工具条右侧那一整簇控件全部消失,隐藏由
 * 装配层做。这里对应的要求是本组件**自带有界高度与自己的滚动区**:根节点
 * `flex min-h-0 flex-1 flex-col`、卡片区 `min-h-0 flex-1 overflow-y-auto`。
 * 少了 `min-h-0`,flex 子项的最小尺寸是内容高度,面板会被卡片撑破、滚动条
 * 跑到整页去 —— 与 `asset-library.tsx:99` 那条注释同源,是同一个坑。
 *
 * ## 卡片为什么不是一个 <button>
 *
 * 卡片本身要能点开(进去筛资产),同时卡上还有改名与删除两个钮。按钮套按钮
 * 是无效 HTML 且键盘不可达。照 `asset-card.tsx` 的既定解法(方案 §3.5 / fe-M2):
 * 铺满卡片的打开钮**不给 z-index** 且 DOM 排在覆盖层之前,覆盖层显式 `z-10`,
 * 于是覆盖层里的改名/删除天然压在打开钮上面。
 *
 * ## 删除一定走二次确认
 *
 * 删标签/文件夹是**不可撤销**的(资产一行不动,但那批归属关系没了),与单卡
 * Delete 的软隐藏不是一回事,后者能 Undo。确认弹窗本身由 `asset-confirm-dialog`
 * 提供,这里只按约定形状调用 —— 见 `AssetConfirmDialogProps` 上的说明。
 */

/**
 * 二次确认弹窗的 props 形状。
 *
 * **这是本地声明的最小类型,不是第二份定义**:`asset-confirm-dialog.tsx` 由
 * 并行工单交付,写这个文件时还 import 不到。装配层(第三批)把真组件塞进
 * `renderConfirm` 即可,形状对不上会在装配点当场 tsc 红 —— 那正是我们要的
 * 报错位置(离病灶一行远),而不是让本文件先猜一个 import 路径然后整仓编译不过。
 */
export interface AssetConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}

const KIND_ICON: Record<
  AssetCollectionKind,
  (props: { size?: number; className?: string }) => React.ReactElement
> = {
  label: OaLabel,
  folder: OaFolder,
};

/**
 * 之前唯一能读到的东西,而两族的后果并不相同(hook 的 `remove` 头注)。
 */
const DELETE_EFFECT: Record<AssetCollectionKind, string> = {
  label: 'The assets keep everything else — they just lose this label.',
  folder:
    'The assets inside stay in your library — they move back to Unsorted.',
};

export function AssetCollectionView({
  collection,
  counts,
  onOpenCollection,
  onDeleted,
  renderConfirm,
}: {
  /** 直接来自 `useAssetCollections().labels` / `.folders`。 */
  collection: TaxonCollection;
  /**
   * 每个条目的资产数。**拿不到就不显示**(不是显示 0):列表端点只回
   * `{id, name, createdAt}`,没有计数字段;用「已加载的那几页」现算出来的数
   * 会随滚动位置变化,那是个会骗人的数字。装配层将来有权威计数再传进来。
   */
  counts?: ReadonlyMap<string, number>;
  /** 点卡片 = 用这个标签/文件夹筛资产并切回网格视图(装配层决定怎么落 filter)。 */
  onOpenCollection: (taxon: Taxon) => void;
  /**
   * 删成功后回调。**装配层必须在这里 `library.refresh()`,并且当前筛选正好是
   * 这个 id 时把筛选清掉** —— 否则用户停在一个永远空的视图上(hook 头注)。
   */
  onDeleted: (taxon: Taxon) => void;
  /** 见 `AssetConfirmDialogProps`:装配层把 `asset-confirm-dialog` 接进来。 */
  renderConfirm: (props: AssetConfirmDialogProps) => React.ReactNode;
}) {
  const kind = collection.kind;
  const nouns = COLLECTION_NOUNS[kind];
  const Icon = KIND_ICON[kind];

  // 关弹窗时 target 不清空,标题才不会在退场动画里闪回 "Create New Label"。
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTarget, setDialogTarget] = useState<Taxon | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<Taxon | null>(null);

  const handleSubmit = (name: string) =>
    dialogTarget
      ? collection.rename(dialogTarget.id, name)
      : collection.create(name);

  const runDelete = async (taxon: Taxon) => {
    setConfirmOpen(false);
    const result = await collection.remove(taxon.id);
    /*
     * `not_found` 也算删掉了:目标态已达成(hook 已把本地那行摘掉),资产侧
     * 同样是脏的,所以照样得让装配层去 refresh。只是话要说得不一样 —— 假装
     * 「刚删成功」会让用户以为是自己这一下生效的。
     */
    if (result.ok || result.reason === 'not_found') onDeleted(taxon);
    if (result.ok) toast.success(`${nouns.singular} deleted`);
    else toast.error(COLLECTION_FAILURE_COPY[result.reason](kind));
  };

  const items = collection.items;
  // 只有「一条都还没到手」才出骨架;有旧数据时重取不该把整片卡片抽走换成
  // 灰块(方案 §3.2 第 4 条,与网格那边同一口径)。
  const showSkeleton = collection.loading && items.length === 0;

  return (
    <section
      data-testid="asset-collection-view"
      data-collection-kind={kind}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-busy={collection.loading && items.length > 0 ? true : undefined}
    >
      <h2 className="mt-3 text-[15px] leading-6 font-semibold text-[#edeef0]">
        {nouns.plural}
      </h2>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {/*
          四态互斥,一次只显示一个 —— 同时挂空态和错误会给出两条互相矛盾的
          信息("这里还没东西" + "读取失败"),用户不知道该信哪条。
        */}
        {showSkeleton ? (
          <div aria-hidden="true" className="flex flex-wrap gap-3">
            {[0, 1, 2].map((slot) => (
              <span
                key={slot}
                className="size-[230px] max-w-full animate-pulse rounded-[16px] bg-white/[0.03]"
              />
            ))}
          </div>
        ) : collection.unauthenticated ? (
          <p className="py-12 text-center text-[13px] text-[#5c6166]">
            Sign in to organize what you&apos;ve made.
          </p>
        ) : collection.error ? (
          // 不用 role="alert":库里已有三处,e2e 里没 scope 的 getByRole('alert')
          // 会互撞(方案 §3.7)。polite 播报同样到得了读屏。
          <p
            aria-live="polite"
            className="py-12 text-center text-[13px] text-[#ff6b81]"
          >
            {collection.error}
          </p>
        ) : (
          <div
            className={`flex flex-wrap gap-3 transition-opacity ${
              collection.loading ? 'opacity-60' : ''
            }`}
          >
            {/* 空态实测就是这么一张卡片,别的什么都没有。 */}
            <button
              type="button"
              data-testid="asset-collection-create"
              onClick={() => {
                setDialogTarget(null);
                setDialogOpen(true);
              }}
              className="flex size-[230px] max-w-full shrink-0 cursor-pointer flex-col items-center justify-center gap-3 rounded-[16px] border border-dashed border-white/15 bg-[#101112] transition-colors hover:border-white/30 hover:bg-white/[0.04]"
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-white/10 text-[#edeef0]">
                <Plus size={20} />
              </span>
              <span className="text-[13px] font-medium text-[#b0b4ba]">
                {`Create New ${nouns.singular}`}
              </span>
            </button>

            {items.map((taxon) => {
              const itemCount = formatItemCount(counts?.get(taxon.id));
              return (
                <div
                  key={taxon.id}
                  data-testid={`asset-collection-card-${taxon.id}`}
                  className="group relative size-[230px] max-w-full shrink-0 overflow-hidden rounded-[16px] border border-white/[0.06] bg-[#101112]"
                >
                  {/*
                  铺满卡片的打开钮:DOM 排在覆盖层之前且**不给 z-index**,于是
                  下面 z-10 的改名/删除天然压在它上面(fe-M2 的既定解法)。
                */}
                  <button
                    type="button"
                    onClick={() => onOpenCollection(taxon)}
                    aria-label={`Open ${taxon.name}`}
                    className="absolute inset-0 flex cursor-pointer flex-col items-start p-4 text-left"
                  >
                    <span className="flex size-11 items-center justify-center rounded-[12px] bg-white/[0.06] text-[#b0b4ba]">
                      <Icon size={20} />
                    </span>
                    {/* mt-auto 把名字压到卡底,与实测卡片的重心一致。 */}
                    <span className="mt-auto line-clamp-2 text-[14px] leading-5 font-medium break-words text-[#edeef0]">
                      {taxon.name}
                    </span>
                    {itemCount !== null && (
                      <span className="mt-1 text-[12px] leading-4 text-[#696e77]">
                        {itemCount}
                      </span>
                    )}
                  </button>

                  <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-end gap-1 p-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                    <CardIconButton
                      testId={`asset-collection-rename-${taxon.id}`}
                      label={`Rename ${taxon.name}`}
                      onClick={() => {
                        setDialogTarget(taxon);
                        setDialogOpen(true);
                      }}
                    >
                      <Pencil size={13} />
                    </CardIconButton>
                    <CardIconButton
                      testId={`asset-collection-delete-${taxon.id}`}
                      label={`Delete ${taxon.name}`}
                      tone="danger"
                      onClick={() => {
                        setConfirmTarget(taxon);
                        setConfirmOpen(true);
                      }}
                    >
                      <Trash2 size={13} />
                    </CardIconButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <AssetCollectionDialog
        kind={kind}
        mode={dialogTarget ? 'rename' : 'create'}
        open={dialogOpen}
        initialName={dialogTarget?.name ?? ''}
        onOpenChange={setDialogOpen}
        onSubmit={handleSubmit}
      />

      {confirmTarget &&
        renderConfirm({
          open: confirmOpen,
          onOpenChange: setConfirmOpen,
          title: `Delete ${nouns.lower} “${confirmTarget.name}”?`,
          description: DELETE_EFFECT[kind],
          confirmLabel: 'Delete',
          onConfirm: () => {
            void runDelete(confirmTarget);
          },
        })}
    </section>
  );
}

/**
 * 未知就整行不渲染(返回 null),而不是显示 `0 items` —— 一个编出来的零比
 * 空着伤害大得多:用户会以为这个标签是空的,然后把它删掉。
 */
function formatItemCount(count: number | undefined): string | null {
  if (count === undefined) return null;
  return count === 1 ? '1 item' : `${count} items`;
}

/** 卡片右上角的小圆钮。整层 pointer-events-none,靠这里各自恢复可点。 */
function CardIconButton({
  testId,
  label,
  tone = 'neutral',
  onClick,
  children,
}: {
  testId: string;
  label: string;
  tone?: 'neutral' | 'danger';
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      onClick={onClick}
      className={`pointer-events-auto flex size-6 cursor-pointer items-center justify-center rounded-[6px] bg-black/70 transition-colors hover:bg-black/90 ${
        tone === 'danger' ? 'text-[#ff6b81]' : 'text-white'
      }`}
    >
      {children}
    </button>
  );
}
