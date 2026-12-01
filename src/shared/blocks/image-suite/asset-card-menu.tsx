'use client';

import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';

import {
  OaDownload,
  OaFolder,
  OaLabel,
  OaTypeImage,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import type {
  AssetCollectionKind,
  AssetCollectionView as TaxonCollection,
} from '@/shared/hooks/use-asset-collections';

import {
  AssetAnchoredPopover,
  type AssetPopoverAnchor,
} from './asset-anchored-popover';
import {
  ASSET_MENU_ITEM_SELECTOR,
  AssetCollectionPicker,
  handleMenuArrowKeys,
} from './asset-collection-picker';

/**
 * `Download` · `Add Label` · `Move to Folder` · `Save to Brand Kit` · `Delete`(红)。
 *
 * 没有 `Rename`,没有 `Info` / `Details` —— 详情走「点卡片打开弹层」那条路。
 * 补一个我们自己想出来的 `Info` 会造出第二条通往同一屏的入口,而两条入口迟早
 * 打开的是两个不一样的东西。
 *
 * ## `Save to Brand Kit`

与详情弹框工具栏那颗做同一件事(`saveAssetToBrandKit`:POST /api/brand-kit
只送 assetId,成功 / 失败 toast 都在那里)。点完菜单即收,同 Download / Delete。

## 单卡 `Delete` 不二次确认(方案 §3.9 / §7.2 第 7 条)
 *
 * wire 上它是**按用户软隐藏**(`POST /api/assets/batch {action:'hide'}`),撤销
 * 只是同一条端点的 `value:false`。所以正确的形态是「先删掉,再给一条带 Undo 的
 * toast」,而不是先弹一个确认框拦住用户 —— 后者对每一次删除都收税,而误删的代价
 * 一次点击就能还原。批量删除是另一回事(代价按选中数放大),那条路径在
 * `asset-bulk-bar.tsx` 里走 `AssetConfirmDialog`。
 *
 * toast 与 Undo 都由调用方给:只有它拿得到 `applied` / `skipped`,也只有它能在
 * Undo 之后刷新列表。本组件只把 `onDelete` 交出去。
 *
 * ## `Add Label` / `Move to Folder` 是**菜单内联**的二级视图
 *
 * 理由与实现细节写在那个文件的头注里。返回钮的 testid 由这里给
 * (`asset-card-menu-back`,testid: ),因为「返回」只在卡片菜单这一处存在。
 *
 * ## 键盘
 *
 * 物理上是同一个函数);二级视图里 `←` 退回一级(菜单的惯例);`Esc` 与点外部
 * 关闭、关闭后焦点回到 `⋮` 都由 `AssetAnchoredPopover` 底座负责 —— 注意 Esc 一
 * 次退到底(关整个菜单)而不是退一级:底座的 Esc 监听在 document 上,让它区分
 * 层级要把菜单的内部状态漏给底座,而 `‹` 已经是退一级的明路。
 */

/** 每次渲染 `new Set()` 会让子组件的 props 每帧变新。 */
const NO_IDS: ReadonlySet<string> = new Set<string>();

/** 一级菜单 or 某一族的二级选择器。 */
type MenuView = 'root' | AssetCollectionKind;

/** 从二级退回一级时,焦点要回到刚才点进去的那一项,而不是跳回第一项。 */
const BACK_FOCUS_TESTID: Record<AssetCollectionKind, string> = {
  label: 'asset-card-menu-add-label',
  folder: 'asset-card-menu-move-folder',
};

export interface AssetCardMenuProps {
  /**
   * `⋮` 按钮本身。卡片从 `event.currentTarget` 把它交上来(方案 §3.5),浮层
   * 靠它的 `getBoundingClientRect()` 定位 —— 祖先的 `overflow` 会裁掉 absolute
   * 浮层,所以底座是 fixed,而 fixed 必须有锚点元素。
   */
  anchor: AssetPopoverAnchor;
  onClose: () => void;
  /** 直接来自 `useAssetCollections()`;二级视图两族都可能用到,所以都要。 */
  labels: TaxonCollection;
  folders: TaxonCollection;
  /** 这张资产当前的标签(多属)与所在文件夹(单属),用来给二级视图打勾。 */
  labelIds: readonly string[];
  folderId: string | null;
  onDownload: () => void | Promise<unknown>;
  onToggleLabel: (labelId: string, next: boolean) => void | Promise<unknown>;
  /** `null` = 移出文件夹(点已勾选的那个即是此意)。 */
  onMoveToFolder: (folderId: string | null) => void | Promise<unknown>;
  /** **已经删了**才叫的回调:无二次确认,toast + Undo 由调用方给。 */
  onDelete: () => void | Promise<unknown>;
  /** 请求与 toast 由调用方给(brand-kit-client);菜单只负责先收再交。 */
  onSaveToBrandKit: () => void | Promise<unknown>;
  /** 非图片资产存不进 Brand Kit(图片槽):置灰并写明原因;缺省可点。 */
  brandKitDisabled?: boolean;
  /** `＋ New Label` / `＋ New Folder`:装配层收掉菜单再开建集合弹窗。 */
  onCreateCollection: (kind: AssetCollectionKind) => void;
}

export function AssetCardMenu({
  anchor,
  onClose,
  labels,
  folders,
  labelIds,
  folderId,
  onDownload,
  onToggleLabel,
  onMoveToFolder,
  onDelete,
  onSaveToBrandKit,
  brandKitDisabled = false,
  onCreateCollection,
}: AssetCardMenuProps) {
  const [view, setView] = useState<MenuView>('root');
  const containerRef = useRef<HTMLDivElement>(null);
  /** 下一次换屏后要落焦的 testid;为空则落在第一项。 */
  const focusTargetRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // 换屏之后原来那一项已经被卸载,焦点会掉回 body —— 不主动接住的话,用户
    // 按下上下键时浏览器滚的是背后的资产网格。
    const wanted = focusTargetRef.current;
    focusTargetRef.current = null;
    const target = wanted
      ? container.querySelector<HTMLElement>(`[data-testid="${wanted}"]`)
      : container.querySelector<HTMLElement>(ASSET_MENU_ITEM_SELECTOR);
    target?.focus({ preventScroll: true });
  }, [view]);

  const goBack = useCallback(() => {
    setView((current) => {
      if (current === 'root') return current;
      focusTargetRef.current = BACK_FOCUS_TESTID[current];
      return 'root';
    });
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      // `←` 退一级是菜单的通行惯例;二级视图里没有任何输入框,不会抢走文本
      // 光标的左移。
      if (view !== 'root' && event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
        return;
      }
      handleMenuArrowKeys(event);
    },
    [goBack, view]
  );

  /**
   * 下面那张刚变化的卡片(星星亮起 / 卡片消失),而这两处正是用户要看的反馈。
   * 成功与失败的话都由调用方 toast,这里 catch 只为不留下无人接手的 rejection。
   */
  const fireAndClose = useCallback(
    (handler: () => void | Promise<unknown>) => {
      onClose();
      const result = handler();
      if (result instanceof Promise) void result.catch(() => undefined);
    },
    [onClose]
  );

  const openSub = useCallback((kind: AssetCollectionKind) => {
    focusTargetRef.current = null;
    setView(kind);
  }, []);

  const labelIdSet = useMemo(() => new Set(labelIds), [labelIds]);
  const folderIdSet = useMemo(
    () => (folderId === null ? NO_IDS : new Set([folderId])),
    [folderId]
  );

  return (
    <AssetAnchoredPopover
      anchor={anchor}
      onClose={onClose}
      testId="asset-card-menu"
      side="bottom"
      align="end"
      role="menu"
      ariaLabel="Asset actions"
      className="w-[212px]"
    >
      <div ref={containerRef} onKeyDown={handleKeyDown}>
        {view === 'root' ? (
          <div className="flex flex-col py-1">
            <CardMenuItem
              testId="asset-card-menu-download"
              label="Download"
              icon={OaDownload}
              onClick={() => fireAndClose(onDownload)}
            />
            <CardMenuItem
              testId="asset-card-menu-add-label"
              label="Add Label"
              icon={OaLabel}
              hasSubmenu
              onClick={() => openSub('label')}
            />
            <CardMenuItem
              testId="asset-card-menu-move-folder"
              label="Move to Folder"
              icon={OaFolder}
              hasSubmenu
              onClick={() => openSub('folder')}
            />
            <CardMenuItem
              testId="asset-card-menu-brand-kit"
              label="Save to Brand Kit"
              icon={OaTypeImage}
              disabled={brandKitDisabled}
              title={brandKitDisabled ? 'Only images can be saved to Brand Kit.' : undefined}
              onClick={() => fireAndClose(onSaveToBrandKit)}
            />
            <CardMenuItem
              testId="asset-card-menu-delete"
              label="Delete"
              icon={MenuTrashIcon}
              tone="danger"
              onClick={() => fireAndClose(onDelete)}
            />
          </div>
        ) : (
          <AssetCollectionPicker
            testId="asset-collection-picker"
            backTestId="asset-card-menu-back"
            collection={view === 'label' ? labels : folders}
            checkedIds={view === 'label' ? labelIdSet : folderIdSet}
            onToggle={
              view === 'label'
                ? (taxon, next) => onToggleLabel(taxon.id, next)
                : // 单属:点掉已勾选的那个就是移出文件夹。
                  (taxon, next) => onMoveToFolder(next ? taxon.id : null)
            }
            onCreateNew={() => onCreateCollection(view)}
            onBack={goBack}
          />
        )}
      </div>
    </AssetAnchoredPopover>
  );
}

/**
 * OA 图标集里没有垃圾桶(`icons/oa/library.tsx` 只扒到了实测用到的那批),借
 * lucide 的补上 —— 与 `asset-card.tsx` / `asset-bulk-bar.tsx` 混用两套图标是同
 * 一条既定规则。包一层是因为 lucide 的组件是 `ForwardRefExoticComponent`,与
 * `Oa*` 这种朴素函数不同形,直接传会把 `icon` prop 的类型撑成一个联合。
 */
function MenuTrashIcon({ size = 16, className }: OaIconProps) {
  return <Trash2 size={size} className={className} />;
}

function CardMenuItem({
  testId,
  label,
  icon: Icon,
  tone = 'default',
  disabled = false,
  hasSubmenu = false,
  title,
  onClick,
}: {
  testId: string;
  label: string;
  icon: (props: OaIconProps) => React.ReactElement;
  tone?: 'default' | 'danger';
  /** `aria-disabled` 而不是原生 `disabled`,理由见文件头注。 */
  disabled?: boolean;
  /** 点开的是同一张菜单里的二级视图 —— 尾部给一个 `›` 作为可供性提示。 */
  hasSubmenu?: boolean;
  title?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      aria-disabled={disabled || undefined}
      aria-haspopup={hasSubmenu ? 'menu' : undefined}
      title={title}
      onClick={disabled ? undefined : onClick}
      className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] transition-colors ${
        disabled
          ? 'cursor-not-allowed text-[#5c6166]'
          : tone === 'danger'
            ? 'cursor-pointer text-[#ff6b81] hover:bg-[#ff6b81]/10'
            : 'cursor-pointer text-[#edeef0] hover:bg-white/[0.06]'
      }`}
    >
      <Icon size={16} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hasSubmenu && (
        <ChevronRight
          size={14}
          aria-hidden="true"
          className="shrink-0 text-[#5c6166]"
        />
      )}
    </button>
  );
}
