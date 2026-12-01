'use client';

import { useCallback, useState, type KeyboardEvent } from 'react';
import { Check, ChevronLeft, Minus, Plus } from 'lucide-react';

import type { Taxon } from '@/shared/contracts/asset-mutations';
import type {
  AssetCollectionKind,
  AssetCollectionView as TaxonCollection,
} from '@/shared/hooks/use-asset-collections';
import { cn } from '@/shared/lib/utils';

import {
  AssetAnchoredPopover,
  type AssetPopoverAlign,
  type AssetPopoverAnchor,
  type AssetPopoverSide,
} from './asset-anchored-popover';
import { COLLECTION_NOUNS } from './asset-collection-dialog';

/**
 * 「挑一个标签 / 挑一个文件夹」的那一屏 —— 卡片 ⋮ 菜单与批量条**共用同一个**。
 *
 * 之后菜单**原地换成**这一屏 —— 顶部 `‹ Add Label`(点回一级)、空态
 * `No labels yet.`、底部一个整宽的 `＋ New Label`;有标签时列出来逐个可勾。
 * `Move to Folder` 同构。
 *
 * ## 为什么不是「再叠一层模态」
 *
 * 弹层。照着叠一层的代价很具体 —— 卡片 ⋮ 菜单是 `position:fixed` 的浮层,在它
 * 上面再开一层浮层就有两套 Esc / 点外关闭 / 焦点归还要互相让路,而用户实际得到
 * 的只是同样五行内容。
 *
 * ## 为什么一个组件要出两种形态(内联 + 自带浮层)
 *
 * 两个调用点的**锚点不同**:卡片菜单里它就长在已有的浮层内部(锚点是 ⋮),批量条
 * 里它得自己锚在 📁/🏷 那个钮上。内容、勾选语义、失败态、空态四件事完全一样,
 * 拆两份的失败形态在 `use-asset-collections.ts` 头注里已经写过一次(标签那份修了、
 * 文件夹那份忘了跟)。所以这里内容是一份,`AssetCollectionPickerPopover` 只是把它
 * 塞进 `AssetAnchoredPopover` 的三行包装。
 *
 * ## 勾选语义按族分叉,而且**必须**分叉
 *
 * - 标签是多属:`role="menuitemcheckbox"`,可以同时勾好几个;批量选区里只有一部分
 *   资产带这个标签时是 `aria-checked="mixed"`(checkbox 的合法取值,radio 没有)。
 * - 文件夹是**单属**(`asset_folder_item` 的主键就是 `(user_id, asset_id)`):
 *   `role="menuitemradio"`,点已选中的那个 = 取消归档,`onToggle(taxon, false)`,
 *   调用方据此发 `folderId: null`。
 *
 * 零 `role="option"` 是硬要求:`edit-image-live.spec.ts:107` 有一条**未 scope**
 * 的 `getByRole('option')`,多出一个就把那条 spec 打红(方案 fe-m11)。
 *
 * ## 建新集合为什么只给回调,不自己开弹窗
 *
 * `＋ New Label` 要开的是 Radix Dialog,它**portal 到 body**;而托着本组件的
 * `AssetAnchoredPopover` 是「点浮层外部就关」的。于是弹窗一开,用户在弹窗里的第一
 * 次点击就落在浮层外部 → 浮层关闭 → 挂在浮层里的弹窗跟着被卸载。这不是能靠调
 * 顺序绕过去的,是两种关闭语义的结构性冲突。所以这里只把意图交出去
 * (`onCreateNew`),由装配层先收浮层、再开弹窗;建完之后要不要顺手把新集合应用到
 * 当前选区,也由它决定(这一屏拿不到「当前选区是谁」)。
 */

const PICKER_TITLE: Record<AssetCollectionKind, string> = {
  label: 'Add Label',
  folder: 'Move to Folder',
};

/** 空态实测原文(§3.3)。文件夹那句按同构。 */
const PICKER_EMPTY: Record<AssetCollectionKind, string> = {
  label: 'No labels yet.',
  folder: 'No folders yet.',
};

const OPTION_ROLE: Record<
  AssetCollectionKind,
  'menuitemcheckbox' | 'menuitemradio'
> = {
  label: 'menuitemcheckbox',
  folder: 'menuitemradio',
};

/**
 * 菜单项的选择器。三种 role 一并收在这里,是因为上下键要在**混着**
 * `menuitem`(返回、＋ 新建)与 `menuitemcheckbox`(标签行)的一列里走。
 */
export const ASSET_MENU_ITEM_SELECTOR =
  '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]';

/** 每次渲染 `new Set()` 会让下游 memo 每帧失效;空集合只留这一个。 */
const NO_IDS: ReadonlySet<string> = new Set<string>();

/**
 * 菜单的上下键漫游。**挂在容器上**(一个 `onKeyDown` 管一整列),而不是每个
 * 菜单项各挂一份 —— 项是动态的(标签列表会变长),挂在项上就得让每一项都知道
 * 自己的序号。
 *
 * 放在本文件而不是 `asset-card-menu.tsx`:模块依赖是「卡片菜单 → 本文件」
 * 所以它只能有一份。
 *
 * `preventDefault()` 是必须的:不拦住上下键,浏览器会同时滚动浮层背后的资产
 * 网格,焦点在菜单里走、页面在后面动。
 */
export function handleMenuArrowKeys(event: KeyboardEvent<HTMLElement>) {
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return;
  }

  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(ASSET_MENU_ITEM_SELECTOR)
  );
  if (items.length === 0) return;
  event.preventDefault();

  const current = items.indexOf(document.activeElement as HTMLElement);
  const last = items.length - 1;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? last
        : event.key === 'ArrowDown'
          ? current < 0 || current === last
            ? 0
            : current + 1
          : current <= 0
            ? last
            : current - 1;

  items[next]?.focus({ preventScroll: true });
}

export interface AssetCollectionPickerProps {
  /** 直接来自 `useAssetCollections().labels` / `.folders`;族由它自带。 */
  collection: TaxonCollection;
  /** 已勾选的 id。文件夹族最多一个(单属)。 */
  checkedIds?: ReadonlySet<string>;
  /**
   * 半选:批量选区里**只有一部分**资产带这个标签。只对标签族生效 ——
   * `aria-checked="mixed"` 不是 radio 的合法取值,给了会被读屏当成未选中。
   */
  mixedIds?: ReadonlySet<string>;
  /**
   * 勾/取消勾。写请求由调用方发(它才知道要作用在哪些资产上),这里只负责在
   * 它飞的时候把这一行标成 `aria-busy` 并挡住连点。
   */
  onToggle: (taxon: Taxon, next: boolean) => void | Promise<unknown>;
  /** `＋ New …`:只交出意图,理由见文件头注。 */
  onCreateNew: () => void;
  /** 给了才渲染顶部的 `‹` 返回钮 —— 批量条那边没有上一级可回。 */
  onBack?: () => void;
  /**
   * 返回钮的 testid。命名表里「返回」只有 `asset-card-menu-back` 这一处
   * (§3.7),所以它由调用方给,本组件不猜。
   */
  backTestId?: string;
  /**
   * 根节点的 testid。**同一棵树上只能有一个 `asset-collection-picker`**,
   * 否则 Playwright 严格模式当场报错:浮层形态把它挂在浮层壳上(见下面的
   * `AssetCollectionPickerPopover`),内联形态才挂在这个 group 上。
   */
  testId?: string;
  className?: string;
}

export function AssetCollectionPicker({
  collection,
  checkedIds = NO_IDS,
  mixedIds = NO_IDS,
  onToggle,
  onCreateNew,
  onBack,
  backTestId,
  testId,
  className,
}: AssetCollectionPickerProps) {
  const kind = collection.kind;
  const nouns = COLLECTION_NOUNS[kind];
  const title = PICKER_TITLE[kind];
  const optionRole = OPTION_ROLE[kind];

  /** 同一时刻只放一条写请求出去 —— 连点同一行会发出两条互相抵消的目标态。 */
  const [pendingId, setPendingId] = useState<string | null>(null);

  const handleToggle = useCallback(
    (taxon: Taxon, next: boolean) => {
      if (pendingId !== null) return;
      const result = onToggle(taxon, next);
      // 同步回调不进 pending,否则一次纯本地的勾选会把整屏锁死。
      if (!(result instanceof Promise)) return;
      setPendingId(taxon.id);
      // 失败文案归调用方(只有它拿得到 applied / skipped),这里只负责解锁;
      // 不 catch 的话 `.finally` 会把 rejection 原样再抛成无人接手的
      // unhandled rejection。
      void result.catch(() => undefined).finally(() => setPendingId(null));
    },
    [onToggle, pendingId]
  );

  const items = collection.items;
  // 「一条都还没到手」才出骨架;有旧数据时重取不该把列表抽走换成灰条
  // (方案 §3.2 第 4 条,与网格、集合视图同一口径)。
  const showSkeleton = collection.loading && items.length === 0;

  return (
    <div
      data-testid={testId}
      data-collection-kind={kind}
      role="group"
      aria-label={title}
      className={cn('flex min-w-0 flex-col py-1', className)}
    >
      {onBack ? (
        <button
          type="button"
          role="menuitem"
          data-testid={backTestId}
          onClick={onBack}
          className="flex w-full cursor-pointer items-center gap-1.5 px-2.5 py-1.5 text-left text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/[0.06]"
        >
          <ChevronLeft size={14} className="shrink-0 text-[#b0b4ba]" />
          <span className="truncate">{title}</span>
        </button>
      ) : (
        // 批量条那边没有上一级,标题只是标题:做成钮的话用户会去点一个
        // 什么都不会发生的东西。
        <p className="px-3 py-1.5 text-[12px] font-medium text-[#5c6166]">
          {title}
        </p>
      )}

      {/*
        四态互斥,一次只显示一个 —— 同时挂空态与错误会给出两条互相矛盾的信息
        ("你还没建过" + "读取失败"),用户不知道该信哪条。
      */}
      {showSkeleton ? (
        <div aria-hidden="true" className="flex flex-col gap-1 px-3 py-1.5">
          {[0, 1].map((slot) => (
            <span
              key={slot}
              className="h-4 w-full animate-pulse rounded bg-white/[0.06]"
            />
          ))}
        </div>
      ) : collection.unauthenticated ? (
        <p className="px-3 py-1.5 text-[12px] text-[#5c6166]">
          Sign in to organize what you&apos;ve made.
        </p>
      ) : collection.error ? (
        // 不用 role="alert":库里已有三处,e2e 里没 scope 的 getByRole('alert')
        // 会互撞(方案 §3.7)。polite 播报同样到得了读屏。
        <p
          aria-live="polite"
          className="px-3 py-1.5 text-[12px] text-[#ff6b81]"
        >
          {collection.error}
        </p>
      ) : items.length === 0 ? (
        <p className="px-3 py-1.5 text-[12px] text-[#5c6166]">
          {PICKER_EMPTY[kind]}
        </p>
      ) : (
        <div
          className={cn(
            'flex flex-col transition-opacity',
            collection.loading && 'opacity-60'
          )}
        >
          {items.map((taxon) => {
            const checked = checkedIds.has(taxon.id);
            // radio 没有半选态,所以只在标签族上认 mixed。
            const mixed =
              !checked &&
              optionRole === 'menuitemcheckbox' &&
              mixedIds.has(taxon.id);

            return (
              <button
                key={taxon.id}
                type="button"
                role={optionRole}
                aria-checked={mixed ? 'mixed' : checked}
                aria-busy={pendingId === taxon.id || undefined}
                data-testid={`asset-collection-option-${taxon.id}`}
                onClick={() => handleToggle(taxon, !checked)}
                className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.06]"
              >
                <span
                  aria-hidden="true"
                  className="flex size-4 shrink-0 items-center justify-center text-[#fb23c2]"
                >
                  {checked ? (
                    <Check size={14} />
                  ) : mixed ? (
                    <Minus size={14} />
                  ) : null}
                </span>
                <span className="truncate">{taxon.name}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-1 border-t border-white/[0.06] px-1 pt-1">
        <button
          type="button"
          role="menuitem"
          data-testid="asset-collection-new"
          onClick={onCreateNew}
          className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-[8px] bg-white/[0.06] px-3 py-1.5 text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/[0.12]"
        >
          <Plus size={14} />
          {`New ${nouns.singular}`}
        </button>
      </div>
    </div>
  );
}

/**
 * 自带浮层的形态 —— 批量条的 📁/🏷 用这个:它给的是按钮元素,浮层要锚在上面。
 *
 * `side` 默认 `top`:批量条贴在资产库最下方,朝下开必然出视口(底座会翻,但
 * 首选朝上少一次翻转)。
 */
export function AssetCollectionPickerPopover({
  anchor,
  onClose,
  side = 'top',
  align = 'end',
  panelClassName,
  ...picker
}: AssetCollectionPickerProps & {
  anchor: AssetPopoverAnchor;
  onClose: () => void;
  side?: AssetPopoverSide;
  align?: AssetPopoverAlign;
  /** 覆盖浮层壳的尺寸/层级(例如开在 Radix Dialog 里要 `z-[60]`)。 */
  panelClassName?: string;
}) {
  return (
    <AssetAnchoredPopover
      anchor={anchor}
      onClose={onClose}
      testId="asset-collection-picker"
      side={side}
      align={align}
      role="menu"
      ariaLabel={PICKER_TITLE[picker.collection.kind]}
      className={cn('w-[212px]', panelClassName)}
    >
      {/* 上下键漫游挂在容器上;`testId={undefined}` 见 props 上的说明。 */}
      <div onKeyDown={handleMenuArrowKeys}>
        <AssetCollectionPicker {...picker} testId={undefined} />
      </div>
    </AssetAnchoredPopover>
  );
}
