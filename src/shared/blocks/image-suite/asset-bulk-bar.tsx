/**
 * 底部批量操作条 —— 选中若干资产后浮在资产库最下方的那一条。
 *
 * selected`,右边 `Download` · `Move to Folder` · `Add Label` ·
 * `Add to favorites` · `Check IP Safety` · `Delete`。Download 与旁边六颗共用
 * 同一个软底 —— 它不再是粉色主按钮:这一条上没有主次之分,七个动作对选中集合
 * 的破坏力不是按「谁最常用」排的,给其中一个上主色会诱导误点。
 *
 * ## 两种形态:`floating` 决定的是「怎么挂」,不是「长什么样」
 *
 * - **inline**(工作台右面板):文档流内 `mt-auto`,`count===0` 整条卸载。
 * - **floating**(`/suite/media` 全宽页):`absolute bottom-4` 浮在网格之上,且
 *   **常驻 DOM** —— 卸载重挂拿不到离场动画,滑出/滑入只能靠 `translate-y` +
 *   `opacity` + `pointer-events-none` 三件套在同一个节点上切。代价是
 *   `count===0` 时它仍在树里,所以每一处「只有选中了才成立」的东西(提示行、
 *   翻页边界行、以及键盘可达性)都要自己再判一次 `count>0`,不能再指望早退。
 *   定位基准是 `AssetLibrary` 根节点上的 `relative`,不是页面那层 absolute 盒。
 *
 * ## 那两处偏离已经补齐(2026-08-15)
 *
 * 1. 🛡 `Check IP Safety` 补上了,且是**真的会扫**(视觉模型比对已知 IP,按
 *    图幅计费),不是占位钮。
 * 2. `Holding shift key or select area to select multiple assets` 也回来了:
 *    shift 连选(`useAssetSelection.selectRange`)与框选(`asset-marquee`)
 *    都已接上,这句话现在说的是实话。它讲的是「怎么选」,与下面那句讲
 *    「选到哪为止」的 `Selection covers the N items loaded so far.` 并存 ——
 *    翻页边界那件事没有因为多了两种选法而消失。
 *
 * ## 计数的语义:只覆盖**已加载**的条目
 *
 * 月份组头那个复选框勾的是「本组**已加载**的 N 条」(它的可访问名因此写成
 * `Select N loaded in July`,由装配层实现),批量条上的 `N items selected`
 * 端点只认显式 id,绝不把「当前筛选下的全部」隐式展开。所以还没翻到的那些
 * 条目一定不在选中集合里,`hasMore` 时上方那行灰字说的正是这件事,
 * `Load the rest to select` 是它唯一的出口(方案 §3.4)。
 *
 * ## 为什么四个动作全是回调,这个文件里一次 fetch 都不发
 *
 * 下载走 `asset-download`、打标/归档要先弹 `AssetCollectionPicker` 拿目标 id、
 * 收藏与删除走 `useAssetLibrary().mutations` —— 三个落点分散在三个文件里。
 * 把它们收进这条 bar 会让它成为写面的第二处真相源(单卡 ⋮ 菜单是第一处),
 * 两处早晚漂移。这里只负责三件事:按规格摆位、**批量删除的二次确认**、
 * 以及一个动作在飞时把整条锁住。
 */
'use client';

import { useCallback, useState, type ComponentType } from 'react';
import { PROMPT_ASSISTANCE_AVAILABLE } from '@/platform/registry/provider-policy';
import { Info, ShieldCheck, Trash2 } from 'lucide-react';

import {
  OaCloseBold,
  OaDownload,
  OaLabel,
  OaMoveToFolder,
  OaStar,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import type { AssetCollectionKind } from '@/shared/hooks/use-asset-collections';

/**
 * `AssetConfirmDialog` 的**最小 props 约定**。
 *
 * 那个组件由并行工单交付,本文件写作时它还不在仓库里 —— 直接 import 会让
 * `tsc --noEmit` 红,所以这里声明形状、由装配层把真组件注入进来(必填 prop:
 * 忘传是编译错误,批量删除因此在类型上就不可能失去二次确认)。真组件若多要
 * 了别的必填 prop,装配层包一层三行的适配器即可。
 */
export interface AssetBulkConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  /** 危险动作:确认钮走红色。 */
  destructive?: boolean;
  onConfirm: () => void;
}

/** 会「在飞」的动作。同一时刻只允许一个,连点不会发出两次批量请求。 */
type BulkAction = 'download' | 'favorite' | 'delete' | 'load-rest';

/**
 * 条上七颗按钮共用的软底三态。
 *
 * 抽成常量而不是各写各的:Download 那颗几何完全不同(带文字、不是 32 方),
 * 而「其中一颗底色差一档」恰好是最不容易被眼睛抓到的那类漂移。
 */
const BULK_SOFT_SURFACE =
  'bg-[#ddeaf8]/[0.08] hover:bg-[#d3edf8]/[0.11] active:bg-[rgba(217,237,254,0.15)]';

/**
 * 同上,disabled 三连也共用。
 *
 * `disabled:cursor-not-allowed` 必须带 `!`:`global.css:44` 那条
 * `button { … cursor-pointer }` 编译后不带 layer,压得过 `@layer utilities` 里
 * 的任何 Tailwind 类 —— 不加 `!` 的话按钮锁住了、光标还在说「可以点」。
 */
const BULK_SOFT_DISABLED =
  'disabled:pointer-events-none disabled:cursor-not-allowed! disabled:opacity-50';

/**
 * OA 图标集没有垃圾桶(`icons/oa/library.tsx` 只扒到了实测用到的那批),借
 * lucide 的补上 —— 与 `asset-card.tsx` 混用两套图标是同一条既定规则。
 *
 * 包一层而不是直接把 `Trash2` 塞进 `icon` prop:lucide 的组件是
 * `ForwardRefExoticComponent`,签名与 `Oa*` 那种朴素函数并不同形,直接传会让
 * 图标 prop 的类型被迫放宽成 any 级别的联合。包完之后两套图标同签名。
 */
function BulkTrashIcon({ size = 16, className }: OaIconProps) {
  return <Trash2 size={size} className={className} />;
}

/** 同上,🛡 也不在 OA 图标集里(那批只扒了当时用到的)。 */
function BulkShieldIcon({ size = 16, className }: OaIconProps) {
  return <ShieldCheck size={size} className={className} />;
}

export interface AssetBulkBarProps {
  count: number;
  /**
   * 当前已加载的条目数(= 渲染投影 `items.length`)。它进的是上方那行灰字,
   * 说的是「选择的边界在哪」,不是「选了几个」——所以不能用 `count` 顶替。
   */
  loadedCount: number;
  /** 服务端还有没翻到的条目。为 true 才出那行诚实提示。 */
  hasMore?: boolean;
  /** 已加载条目是否已被全选。全选完了才有必要提「继续加载再选」。 */
  allLoadedSelected?: boolean;
  /** 集合选择器当前开在哪个族上 —— 只为让 `aria-expanded` 说真话。 */
  openPicker?: AssetCollectionKind | null;
  confirmDialog: ComponentType<AssetBulkConfirmProps>;
  /** ✕:清空选择。 */
  onClear: () => void;
  onDownload: () => void | Promise<void>;
  /**
   * 📁/🏷:打开锚定在该按钮上的集合选择器。传 `anchor` 是因为浮层必须
   * `position:fixed` 定位(祖先的 `overflow` 会裁掉 absolute 浮层),它需要
   * 按钮的 `getBoundingClientRect()`。
   */
  onPickCollection: (kind: AssetCollectionKind, anchor: HTMLElement) => void;
  onFavorite: () => void | Promise<void>;
  /**
   * 🛡:版权/IP 安全扫描。收费动作,所以这里只负责**打开确认框**(报价与
   * 扫描结果都归调用方)——按下即扣分的按钮不该长得和收藏一样。
   * 不传则整个按钮不渲染:没接上的能力宁可缺一个钮,也不摆一个点了没反应的。
   */
  onCheckIpSafety?: () => void;
  /** 🗑:**已经过二次确认**之后才会被调用。撤销 toast 由调用方给。 */
  onDelete: () => void | Promise<void>;
  /** 继续翻页并把新到的 id 一起选上;到顶的说明由调用方 toast。 */
  onLoadRest?: () => void | Promise<void>;
  /**
   * 浮动形态(`/suite/media` 全宽页)。默认 `false` = 文档流内的老样子,工作台
   * 右面板还在用那一种。
   *
   * 打开它会改变**挂载契约**:本组件从此常驻 DOM(见文件头「两种形态」),
   * `count===0` 时靠隐藏三件套而不是返回 `null` 消失。所以装配层既不能再靠
   * 「它自己会 return null」来省事,也**不要**顺手在外面补一个
   * `selected.size > 0 &&` —— 补了就等于把节点又卸载了,动画一起没。
   */
  floating?: boolean;
}

export function AssetBulkBar({
  count,
  loadedCount,
  hasMore = false,
  allLoadedSelected = false,
  openPicker = null,
  confirmDialog: ConfirmDialog,
  onClear,
  onDownload,
  onPickCollection,
  onFavorite,
  onCheckIpSafety,
  onDelete,
  onLoadRest,
  floating = false,
}: AssetBulkBarProps) {
  const [pending, setPending] = useState<BulkAction | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [hintOpen, setHintOpen] = useState(true);

  const run = useCallback(
    (action: BulkAction, handler: () => void | Promise<void>) => {
      if (pending !== null) return;
      const result = handler();
      // 同步回调不进 pending —— 否则一次纯 UI 动作就把整条锁死。
      if (!(result instanceof Promise)) return;
      setPending(action);
      void result
        // 失败提示归调用方(只有它拿得到 applied / skipped),这里只负责解锁。
        // 不 catch 的话 `.finally` 会把 rejection 原样再抛,变成一条无人接手
        // 的 unhandled rejection。
        .catch(() => undefined)
        .finally(() => setPending(null));
    },
    [pending]
  );

  const busy = pending !== null;
  const noun = count === 1 ? 'item' : 'items';
  /**
   * 「有选中」= 显示态。floating 下它不再是「渲不渲染」的开关,而是下面每一处
   * 只在选中时才成立的东西各自的门 —— 少判一处,就会在未选中的页面底部浮出
   * 一条内容为空的玻璃壳。
   */
  const selecting = count > 0;

  // 装配层因此可以无条件挂载它。floating 不能这么做:节点卸掉就没有东西可以
  // 承载离场过渡了,那边改用下面的隐藏三件套。
  if (!floating && !selecting) return null;

  return (
    <div
      data-testid="asset-bulk-bar"
      /*
       * `inert` 而不是只写 `aria-hidden`:隐藏态是 `opacity-0` 不是
       * `display:none`,里面七颗按钮仍在 Tab 序里。单写 `aria-hidden` 会更糟 ——
       * 读屏当它不存在,键盘却还能聚焦到一颗看不见的按钮上。`inert` 把「读得到」
       * 和「聚焦得到」一起关掉。
       */
      inert={floating && !selecting}
      className={
        floating
          ?
            `absolute bottom-4 left-1/2 z-50 w-[calc(100%-16px)] max-w-[600px] -translate-x-1/2 transition-all duration-300 ease-in-out ${
              selecting
                ? 'translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-20 opacity-0'
            }`
          : 'mt-auto shrink-0 pt-3'
      }
    >
      {/*
        `--popover: #17181a` 差一档 —— 别顺手换成 `bg-popover`,那会让这一条
        与页面上别的浮层「几乎一样但不一样」。

        `flex flex-col gap-2` —— 一个竖排多行容器,它自己那版只有动作行一行,
        而我们多两行正好放进来。第一版把它们挂在了根节点下、玻璃层之上:那里
        没有 `backdrop-blur` 也没有底色,两行半透明文字直接压在网格的图片上,
        线上截图里几乎读不出字。行距也随之从 `mb-1.5` 交回这层的 `gap-2`。
      */}
      <div className="flex flex-col gap-2 rounded-2xl border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)] backdrop-blur-xl">
        {/*
          选法提示。关掉之后本次会话不再出现 —— 它是一次性的教学,不是状态,
          学会了还天天挡在批量条上就成了噪音。
        */}
        {selecting && hintOpen && (
          <div className="flex items-center gap-2 rounded-[10px] border border-[#fb23c2]/30 bg-[#fb23c2]/[0.12] px-3 py-1.5">
            <Info size={14} className="shrink-0 text-[#fb23c2]" />
            <p className="text-[12px] text-[#edeef0]">
              Holding <span className="font-semibold">shift</span> key or{' '}
              <span className="font-semibold">select area</span> to select
              multiple assets
            </p>
            <button
              type="button"
              data-testid="asset-bulk-hint-dismiss"
              aria-label="Dismiss selection hint"
              onClick={() => setHintOpen(false)}
              className="ml-auto flex size-5 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-[#edeef0]"
            >
              <OaCloseBold size={12} />
            </button>
          </div>
        )}

        {/*
          `hasMore` 与选择无关(没选东西时它照样为真),所以这里必须再叠一层
          `selecting` —— 否则未选中时玻璃层里会独自躺着一行「选择覆盖了已加载的
          N 条」,说的是一件当时并不存在的事。
        */}
        {selecting && hasMore && (
          <div className="flex items-center justify-end gap-2 px-1">
            {/* 上面那句讲「怎么选」,这句讲「选到哪为止」——翻页边界(方案 §3.4)。 */}
            <p className="text-[12px] text-[#5c6166]">
              Selection covers the {loadedCount}{' '}
              {loadedCount === 1 ? 'item' : 'items'} loaded so far.
            </p>
            {allLoadedSelected && onLoadRest && (
              <button
                type="button"
                data-testid="asset-bulk-load-rest"
                disabled={busy}
                aria-busy={pending === 'load-rest'}
                onClick={() => run('load-rest', onLoadRest)}
                className="cursor-pointer rounded-full px-2 py-0.5 text-[12px] font-medium text-[#b0b4ba] transition-colors hover:bg-white/10 hover:text-[#edeef0] disabled:cursor-default disabled:opacity-50"
              >
                Load the rest to select
              </button>
            )}
          </div>
        )}

        {/*
          `aria-label` 必须与 edit-image-workbench 那两条 toolbar 区分开:e2e 里
          三处 `getByRole('toolbar')` 全带 name 过滤(Canvas actions / Drawing
          tools),名字不同就不会互撞。
        */}
        <div
          role="toolbar"
          aria-label="Bulk actions"
          aria-busy={busy}
          className="flex items-center justify-between"
        >
          {/* 左组:退出选择 + 计数。它俩说的是「选了什么」,不是动作。 */}
          <div className="flex items-center gap-2">
            <BulkIconButton
              testId="asset-bulk-clear"
              label="Clear selection"
              icon={OaCloseBold}
              disabled={busy}
              onClick={onClear}
            />

            {/*
              钮要横向滚,左组能省一个词就少挤它们一格。单复数仍按 `count` 走,
            */}
            <p
              data-testid="asset-bulk-count"
              aria-live="polite"
              className="text-xs leading-4 font-medium tracking-[0.05px] whitespace-nowrap text-[#edeef0]"
            >
              {count} <span className="hidden md:inline">{noun} </span>selected
            </p>
          </div>

          {/*
            右组:七个动作。`overflow-x-auto` + 钮上的 `shrink-0` 是一对 ——
            少了 `shrink-0` 按钮会先被压扁,横向滚动永远轮不到触发。
          */}
          <div className="scrollbar-hide flex items-center gap-1 overflow-x-auto">
            {/*
              带文字。同一个动作两个节点,testid 必须分开 —— 同名会让 e2e 的
              strict locator 一次撞上两个,哪怕其中一个是隐藏的。
            */}
            <BulkIconButton
              testId="asset-bulk-download-compact"
              label="Download"
              icon={OaDownload}
              className="md:hidden"
              disabled={busy}
              busy={pending === 'download'}
              onClick={() => run('download', onDownload)}
            />
            <button
              type="button"
              data-testid="asset-bulk-download"
              disabled={busy}
              aria-busy={pending === 'download'}
              onClick={() => run('download', onDownload)}
              className={`relative hidden h-8 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-[10px] py-2 text-[12px] font-medium whitespace-nowrap text-[#b0b4ba] transition-colors md:flex ${BULK_SOFT_SURFACE} ${BULK_SOFT_DISABLED}`}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                <OaDownload size={16} />
              </span>
              <span className="shrink-0 text-center">Download</span>
            </button>

            <BulkIconButton
              testId="asset-bulk-folder"
              label="Move to Folder"
              // 工具条左簇那颗纯 Folder —— 同一条选择条里两个动作共用一个形状,
              // 用户看不出「归档到文件夹」和「按文件夹筛选」的区别。
              icon={OaMoveToFolder}
              disabled={busy}
              expanded={openPicker === 'folder'}
              onClick={(event) =>
                onPickCollection('folder', event.currentTarget)
              }
            />
            <BulkIconButton
              testId="asset-bulk-label"
              label="Add Label"
              icon={OaLabel}
              disabled={busy}
              expanded={openPicker === 'label'}
              onClick={(event) =>
                onPickCollection('label', event.currentTarget)
              }
            />
            <BulkIconButton
              testId="asset-bulk-favorite"
              label="Add to favorites"
              icon={OaStar}
              disabled={busy}
              busy={pending === 'favorite'}
              onClick={() => run('favorite', onFavorite)}
            />
            {/*
              `opacity-50 cursor-not-allowed` 的死钮 —— 因为它自己没接这条能力;
              lqwart 接了(真扫、按图幅计费),所以这里如实呈现成可点,不抄禁用态。
            */}
            {PROMPT_ASSISTANCE_AVAILABLE && onCheckIpSafety && (
              <BulkIconButton
                testId="asset-bulk-ip-safety"
                label="Check IP Safety"
                icon={BulkShieldIcon}
                disabled={busy}
                hasDialog
                onClick={onCheckIpSafety}
              />
            )}
            {/*
              删除永远先问一次。方案 §3.9 把免确认留给了单卡 ⋮ 菜单(那里一次只
              动一条,且有 Undo toast 兜底);批量条动的是一整批,误点的代价按选中
              数放大,所以这条路径无论选了几个都走确认。
            */}
            <BulkIconButton
              testId="asset-bulk-delete"
              label="Delete"
              icon={BulkTrashIcon}
              tone="danger"
              disabled={busy}
              busy={pending === 'delete'}
              hasDialog
              expanded={confirmOpen}
              onClick={() => setConfirmOpen(true)}
            />
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete ${count} ${noun}?`}
        // 文案说「从你的资产库消失」而不是「永久删除」:wire 上这是按用户
        description="They disappear from your library. You can undo this right after."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          setConfirmOpen(false);
          run('delete', onDelete);
        }}
      />
    </div>
  );
}

/**
 * 条上的图标钮。与工具条的 `ToolbarIconButton` 分开写而不是抽公共件:
 * 那个吃 `active`(筛选的开关态)、这个吃 `busy` 与 `tone='danger'`,合成一个
 * 就得同时背两套状态机。两处各二十行,重复的成本低于耦合的成本。
 *
 * 把同一句话给到鼠标用户。
 */
function BulkIconButton({
  testId,
  label,
  icon: Icon,
  tone = 'default',
  className,
  disabled = false,
  busy = false,
  hasDialog = false,
  expanded,
  onClick,
}: {
  testId: string;
  label: string;
  icon: (props: OaIconProps) => React.ReactElement;
  tone?: 'default' | 'danger';
  /**
   * 只用来接响应式显隐(今天唯一的用户是 Download 的窄屏对偶)。**不要**拿它
   * 改底色或几何:那七颗必须始终看起来是同一颗钮的七个副本。
   */
  className?: string;
  disabled?: boolean;
  busy?: boolean;
  /** 打开的是模态确认框而不是浮层菜单 —— `aria-haspopup` 的取值不同。 */
  hasDialog?: boolean;
  /** 只在这个钮真的会打开东西时传,否则不渲染 `aria-expanded`。 */
  expanded?: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      aria-haspopup={
        expanded === undefined ? undefined : hasDialog ? 'dialog' : 'menu'
      }
      aria-expanded={expanded}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] transition-colors [&_svg]:size-4 ${BULK_SOFT_SURFACE} ${BULK_SOFT_DISABLED} ${
        // danger 只换字色:底色三态与旁边六颗完全一致。给删除单独配一套红底会
        // 让它看起来像个「主按钮」,而它恰恰是最不该被顺手点到的那一颗。
        tone === 'danger' ? 'text-[#ff9592]' : 'text-[#b0b4ba]'
      }${className ? ` ${className}` : ''}`}
    >
      <Icon size={16} />
    </button>
  );
}
