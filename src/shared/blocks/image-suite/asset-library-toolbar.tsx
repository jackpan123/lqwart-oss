'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import { Box, Check, Clock, Upload } from 'lucide-react';

import {
  OaChevronDownBold,
  OaDockChat,
  OaFilter,
  OaFolder,
  OaGrid,
  OaLabel,
  OaMore,
  OaScale,
  OaSearch,
  OaShapes,
  OaStar,
  OaTemplate,
  OaTypeAudio,
  OaTypeImage,
  OaTypeVideo,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import type {
  AssetKind,
  AssetLibraryFilter,
} from '@/shared/contracts/asset-library';
import type { AssetFacetsView } from '@/shared/hooks/use-asset-collections';
import { cn } from '@/shared/lib/utils';

import { AssetAnchoredPopover } from './asset-anchored-popover';
import { handleMenuArrowKeys } from './asset-collection-picker';
import type { AssetPreviewLayout } from './asset-grid-layout';
import { AssetFiltersPopover, hasAssetFilters } from './asset-filters-popover';
import {
  ASSET_SCOPE_LABEL,
  AssetScopeMenu,
  type AssetScopeValue,
} from './asset-scope-menu';
import { AssetSearchField } from './asset-search-field';
import { AssetZoomSlider } from './asset-zoom-slider';

/**
 * ## 左侧胶囊不是同一类控件
 *
 * | 胶囊 | 类型 |
 * |---|---|
 * | `Unsorted ⌄` | **范围切换下拉**(切数据范围,见 `asset-scope-menu.tsx`) |
 * | `Labels` / `Folders` | **整面板视图切换**(换掉网格,见 `asset-collection-view.tsx`) |
 * | `Templates` | 视图切换,但不属个人资产 ⇒ `aria-disabled` + title(方案 §7.1) |
 *
 * 前者出 `scope`(进筛选态、要重取),后两者出 `view`(纯视图态、不碰数据)。
 * 混成一个状态的后果是:切到 Labels 视图会白发一次 `/api/assets`,而切范围又
 * 不会把网格换回来。
 *
 * ## 同一组能力有三套形态,靠断点互斥,不是三份实现
 *
 * 三次外形:宽的时候摊开成滑杆 + 分段器,窄了折成两颗下拉,再窄(md 以下)整簇
 * 换成一条触屏友好的行。所以本文件里出现的 `hidden @[920px]/assets:flex`、
 * `@max-[439px]/assets:` 这些包装**不是可有可无的排版糖**:它们是「同一个控件的
 * 哪一张脸此刻露出来」的开关,漏一个断点就会同时出现两张脸(或一张都不剩)。
 *
 * `@container/panel`,同名会让「最近的具名祖先是谁」变成一道谜题。声明落在
 * `asset-library.tsx` 的根上;**漏了不报错**,只是所有 `@[...]` 类静默失效、
 * 工具条永远停在最窄那套。
 *
 * 缩放滑块、类型筛选、All、☆、View Mode、Filters、Search 一个都不剩 ——
 * 因为它们筛的是资产网格,而那时屏幕上根本没有网格。这也说明右簇在语义上
 * 属于「网格视图」而不属于工具条本身。移动端簇同理。
 *
 * ## 搜索是「盖住」而不是「换掉」(REF:361/433)
 *
 * 右簇其余控件在搜索展开时**留在 DOM 里**,只是整行淡掉并 `inert`;搜索覆盖层
 * 绝对定位横跨整条右簇盖在上面。以前这里写的是 `{!searchOpen && <>…</>}`(整簇
 * 卸载),那样覆盖层的 `w-0 → w-full` 过渡没有底可盖(它只有边框、没有底色),
 * 而且 Tab 序会在每次开合时跳变。
 *
 * 代价是 `<AssetSearchField>` **必须挂在淡出行之外**、直接做右簇容器的子节点:
 * opacity 落在祖先上以后后代无论写什么都追不回来,塞进淡出行的表现是「点了
 * 放大镜,搜索框整个不可见」且不报任何错。右簇容器的 `relative` 也正是覆盖层
 * 的定位基准。
 *
 * 淡出行里 —— 于是我们的顺序反过来了。后来把 More filters 也提到了行外、排在
 * 搜索之后,顺序就对上了;它因此得自己跟着 `searchOpen` 淡(见那一段的注释)。
 * 只有 `@[440px]–@[539px]` 这一档看得出差别,因为别的档它本就不出场。
 *
 * ## 状态在谁手里
 *
 * `filter`(11 维)与 `view` / `scope` / zoom 档位都由装配层持有:它们要么进
 * 查询串、要么决定渲染哪个视图,工具条只是它们的一个编辑器。真正属于工具条
 * 自己的只有两样纯视图态 —— 搜索展开与否、以及哪个浮层开着(连同它的锚点元素)。
 *
 * 锚点存的是**元素**而不是 ref:同一个逻辑钮现在有多份(移动端一份、桌面一份、
 * 440–539 档还有 More filters 那份),它们靠断点互斥、但全都在 DOM 里。共用一个
 * ref 只会指到最后挂载的那个,而那个多半正 `display:none` —— 浮层会贴着视口
 * 左上角弹出来。点击时从 `event.currentTarget` 取,拿到的必然是用户真按下的那颗。
 */

type ToolbarIcon = (props: OaIconProps) => React.ReactElement;

/** 网格 = 资产本体;labels / folders 是集合管理视图;templates 是模板库视图。 */
export type AssetLibraryViewMode = 'grid' | 'labels' | 'folders' | 'templates';

/** 同一时刻只开一个浮层 —— 两个都开时点哪儿关哪个会变成一道谜题。 */
type ToolbarMenu = 'scope' | 'filters' | 'thumbnail' | 'types' | 'viewmode';

/**
 * 3D —— 契约 `AssetKind` 与后端 `kindPredicate` 早就支持 '3d',库里也真有
 * meta.kind='3d' 的资产(3D World),缺一档筛选等于让用户永远筛不到它们。
 */
const TYPE_FILTERS: { label: string; kind: AssetKind; icon: ToolbarIcon }[] = [
  { label: 'Images', kind: 'image', icon: OaTypeImage },
  { label: 'Videos', kind: 'video', icon: OaTypeVideo },
  { label: 'Audio', kind: 'audio', icon: OaTypeAudio },
  { label: '3D', kind: '3d', icon: Type3dIcon },
];

/**
 * All Creations 时钟 / Upload 上传 / Current chat 聊天)—— 与菜单里各行的图标
 * 同一颗,胶囊就是「菜单里选中的那一行」的投影。`Record` 而不是 switch:
 * 契约再加一个范围而这里漏画,编译期就红,不会安静地画成网格图标。
 */
const SCOPE_PILL_ICON: Record<AssetScopeValue, ToolbarIcon> = {
  unsorted: OaGrid,
  all: ScopeAllIcon,
  upload: ScopeUploadIcon,
  chat: OaDockChat,
};

const VIEW_PILLS: {
  view: Exclude<AssetLibraryViewMode, 'grid' | 'templates'>;
  label: string;
  icon: ToolbarIcon;
  testId: string;
}[] = [
  {
    view: 'labels',
    label: 'Labels',
    icon: OaLabel,
    testId: 'asset-lib-view-labels',
  },
  {
    view: 'folders',
    label: 'Folders',
    icon: OaFolder,
    testId: 'asset-lib-view-folders',
  },
];

/**
 * Overlays 组(IP Safety 开关,控制已扫描资产卡上的标记)—— 我们的资产卡
 * 没有 IP 扫描结果的呈现(数据链就没投影这个字段),按「能力如实呈现」
 * 纪律整组不渲染,不做假开关。
 */
const PREVIEW_LAYOUT_OPTIONS: {
  value: AssetPreviewLayout;
  label: string;
}[] = [
  { value: 'original-ratio', label: 'Original Ratio' },
  { value: 'crop-to-fill', label: 'Crop to Fill' },
  { value: 'mixed-grid', label: 'Mixed Grid' },
];

/** 胶囊几何三处共用(实测:高 32、radius-full、px-2.5、gap-1、彼此间隔 2)。 */
const PILL_BASE =
  'flex h-8 shrink-0 items-center justify-center gap-1 rounded-full px-2.5 text-[12px] transition-colors [&_svg]:size-4 [&_svg]:transition-colors';

/**
 * Labels / Folders / Templates 的文字(REF:321/325)。窄容器下只剩图标 ——
 * 所以这几颗钮的 `aria-label` 是必需的,不是补充:文字一藏,它们就没名字了。
 */
const PILL_TEXT =
  'hidden text-xs leading-4 whitespace-nowrap @[748px]/assets:inline';

/**
 * 边框化图标钮的基础串(REF:344/348/352/405/411/417/427 七处共用)。
 *
 * `border-…!` 的 `!` 不是手滑:`global.css:44` 的裸 `button{…border-border}`
 * 编译后不带 layer,压过 `@layer utilities` 里的 Tailwind 类 —— 不加的表现是
 * 边框粗细对、颜色被 `var(--border)` 顶掉。同理下面 `cursor-not-allowed!`。
 *
 * 让 CSS 直接读它,底色就只有一处定义,不会出现「data 说选中、class 说没选」。
 */
const ICON_BUTTON_BASE =
  'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#d3edf8]/[0.11]! bg-transparent text-[#edeef0] transition-colors hover:bg-[#ddeaf8]/[0.08] focus-visible:outline-none active:bg-[rgba(214,235,253,0.19)] data-[active=true]:bg-[rgba(214,235,253,0.19)] data-[state=open]:bg-[#d3edf8]/[0.11] [&_svg]:size-4';

/**
 * 「能力未实现」态。走 `aria-disabled` 而不是原生 `disabled`,所以这里不能用
 * `disabled:` 变体 —— 原生禁用的元素在多数浏览器上不派发鼠标事件,`title` 那句
 * 解释因此永远浮不出来,用户只看到一个点不动的灰钮。
 */
const ICON_BUTTON_DISABLED =
  'cursor-not-allowed! text-[#5c6166] hover:bg-transparent active:bg-transparent';

/** Thumbnail size / Type and marker filters 两颗下拉触发钮(REF:378/400)。 */
const MENU_TRIGGER_BASE =
  'flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#d3edf8]/[0.11]! bg-transparent pr-1.5 pl-2 text-white transition-colors hover:bg-[#ddeaf8]/[0.08] data-[state=open]:bg-[#d3edf8]/[0.11]';

/** 桌面类型分段器的一格(REF:385/394)。高度靠 py-1.5 + 16px 图标凑,不设固定值。 */
const TYPE_SEGMENT_BASE =
  'flex h-auto w-auto cursor-pointer items-center justify-center rounded-[6px] px-2 py-1.5 transition-colors focus-visible:outline-none [&_svg]:size-4';

/**
 * 移动端分段器的一格(REF:331/340)。与桌面那套的差别不只是尺寸:选中态**只换
 * 字色、不换底色** —— 它靠外框那圈边界表达分组,再加一块底会挤成两层框。
 */
const MOBILE_SEGMENT_BASE =
  'flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] p-2 transition-colors';

/** 两颗新下拉的一行。 */
const MENU_ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.06]';

export interface AssetLibraryToolbarProps {
  /**
   * 汇总页 4 胶囊 / 工具面 3 胶囊 —— 既有 prop,语义一字不改
   * (`image-suite-spec.md §二/§三` 的实测差异)。
   */
  showTemplates?: boolean;
  view: AssetLibraryViewMode;
  onViewChange: (view: AssetLibraryViewMode) => void;
  scope: AssetScopeValue;
  onScopeChange: (scope: AssetScopeValue) => void;
  /** `Create New Folder`:装配层先收菜单再开建集合弹窗。 */
  onCreateFolder: () => void;
  /** 范围菜单里 `Current chat` 行的 NEW 徽标;工具条只透传,判据在装配层。 */
  chatScopeNew?: boolean;
  /** 整份筛选态;工具条只读它关心的那几维。 */
  filter: AssetLibraryFilter;
  /** 部分补丁,交给装配层的 reducer。 */
  onFilterChange: (patch: Partial<AssetLibraryFilter>) => void;
  /** 直接来自 `useAssetCollections().facets`(Filters 的真实档位)。 */
  facets: AssetFacetsView;
  /** 缩放档位下标 + 各档目标**列数**(2026-08-20 起换列数语义,见 VARIANT 表)。
   *  工具条只用它数档数;持久化归装配层(它按 variant 分 key)。 */
  zoomIndex: number;
  zoomSteps: readonly number[];
  onZoomChange: (index: number) => void;
  /** View Mode 的三档排布。状态归装配层(它要传给网格),这里只是编辑器。 */
  previewLayout: AssetPreviewLayout;
  onPreviewLayoutChange: (layout: AssetPreviewLayout) => void;
  /**
   * 移动端 `Select` 钮(REF:327)。触屏上卡片的勾选框只在 hover / 已选中时才
   * 显形,这颗钮是那条路上唯一的入口 —— 装配层收到后把网格切进「勾选框恒显」
   *
   * **不传就不渲染这颗钮**:渲一颗点了没反应的钮比缺一颗更糟 —— 用户会以为
   * 多选坏了,而不是这一版还没有。
   */
  onSelectMode?: () => void;
  className?: string;
}

export function AssetLibraryToolbar({
  showTemplates = false,
  view,
  onViewChange,
  scope,
  onScopeChange,
  onCreateFolder,
  chatScopeNew,
  filter,
  onFilterChange,
  facets,
  zoomIndex,
  zoomSteps,
  onZoomChange,
  previewLayout,
  onPreviewLayoutChange,
  onSelectMode,
  className,
}: AssetLibraryToolbarProps) {
  /** 开着的浮层 + 它的锚点元素。锚点为什么存元素而不是 ref,见文件头注。 */
  const [menu, setMenu] = useState<{
    kind: ToolbarMenu;
    anchor: HTMLElement;
  } | null>(null);
  /*
   * 深链带 `?q=cat` 进来时搜索**以展开态挂载**:否则用户看到的是一个被筛过的
   * 网格,却找不到那个词在哪儿、更改不掉它。只取初值,之后由用户开合。
   */
  const [searchOpen, setSearchOpen] = useState(() => (filter.q ?? '') !== '');

  const favoriteOnly = filter.favorite === true;
  const filtersActive = hasAssetFilters(filter);
  const zoomMax = Math.max(0, zoomSteps.length - 1);
  /** 档位越界时下拉里没有一行被勾上,而滑杆会把把手夹回去 —— 两处口径要一致。 */
  const zoomCurrent = Math.min(Math.max(Math.round(zoomIndex), 0), zoomMax);

  const closeMenu = () => setMenu(null);
  const ScopePillIcon = SCOPE_PILL_ICON[scope];

  /** 同一颗钮再点一次收起;锚点必须在进 updater 之前取,否则事件已经走完。 */
  const toggleMenu =
    (kind: ToolbarMenu) => (event: MouseEvent<HTMLButtonElement>) => {
      const anchor = event.currentTarget;
      setMenu((current) => (current?.kind === kind ? null : { kind, anchor }));
    };

  const selectScope = (next: AssetScopeValue) => {
    closeMenu();
    onScopeChange(next);
    // 而范围下拉是 Labels / Folders 视图下唯一还能点的东西,它必须是那条出路。
    if (view !== 'grid') onViewChange('grid');
  };

  const selectView = (next: AssetLibraryViewMode) => {
    closeMenu();
    onViewChange(next);
  };

  const toggleSearch = (next: boolean) => {
    // 搜索一展开,Filters 钮就跟着淡掉了;它的浮层还挂着的话就成了一个锚点
    // 已经看不见的浮层(用户会对着一块浮在半空的面板找不到它是谁开的)。
    if (next) closeMenu();
    setSearchOpen(next);
  };

  // 空串 ≡ 没筛(契约 `parseAssetLibraryQuery` 同此口径);折回 undefined 才能让
  // `EMPTY_FILTER` 与「清空搜索」产出同一个查询串。桌面覆盖层与移动端那条共用。
  const setQuery = (next: string) =>
    onFilterChange({ q: next === '' ? undefined : next });

  const toggleKind = (kind: AssetKind) =>
    onFilterChange({ kind: filter.kind === kind ? undefined : kind });

  /*
   * 取消收藏筛选要回到 `undefined` 而**不是** `false`:读面把 `favorite=false`
   * 解释成「只看**没**收藏的」,正好是用户意图的反面(契约 `QueryBool` 的头注
   * 记着同一个坑)。
   */
  const toggleFavorite = () =>
    onFilterChange({ favorite: favoriteOnly ? undefined : true });

  return (
    /*
     * stretch(移动端那条搜索框靠它铺满),到 `@[440px]` 才 `items-center`。把
     * `items-center` 焊在这里会让装配层传进来的 `@[440px]/assets:items-center`
     * 变成一个盖不掉的兄弟变体(twMerge 只消同名变体),窄档下两簇会缩成内容宽。
     */
    <div className={cn('flex shrink-0 justify-between', className)}>
      {/* 左簇(REF:311)。`flex-1 min-w-0 overflow-x-auto` 是功能性的:胶囊放不下
          时在簇内横滚,而不是把右簇挤出工具条。 */}
      <div className="scrollbar-hide flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
        {/* 选中是纯白底 + #111113(font-semibold),未选中是透明底 + #b0b4ba(500)。 */}
        <button
          type="button"
          data-testid="asset-lib-scope-trigger"
          aria-haspopup="menu"
          aria-expanded={menu?.kind === 'scope'}
          onClick={toggleMenu('scope')}
          className={cn(PILL_BASE, pillTone(view === 'grid'))}
        >
          <ScopePillIcon size={16} />
          <span className="max-w-[120px] truncate text-xs leading-4 whitespace-nowrap md:max-w-[240px]">
            {ASSET_SCOPE_LABEL[scope]}
          </span>
          <span className="inline-flex shrink-0">
            <OaChevronDownBold size={16} />
          </span>
        </button>

        {VIEW_PILLS.map((pill) => {
          const Icon = pill.icon;
          return (
            <button
              key={pill.view}
              type="button"
              data-testid={pill.testId}
              // 文字在 748px 以下是藏起来的 —— 名字只能靠这里给。
              aria-label={pill.label}
              aria-pressed={view === pill.view}
              onClick={() => selectView(pill.view)}
              className={cn(PILL_BASE, pillTone(view === pill.view))}
            >
              <Icon size={16} />
              <span className={PILL_TEXT}>{pill.label}</span>
            </button>
          );
        })}

        {/* Templates 不进 VIEW_PILLS:它受 showTemplates 门控,VIEW_PILLS 恒显。
            做成了永久禁用占位。 */}
        {showTemplates && (
          <button
            type="button"
            data-testid="asset-lib-view-templates"
            aria-label="Templates"
            aria-pressed={view === 'templates'}
            onClick={() => selectView('templates')}
            className={cn(PILL_BASE, pillTone(view === 'templates'))}
          >
            <OaTemplate size={16} />
            <span className={PILL_TEXT}>Templates</span>
          </button>
        )}

        {onSelectMode && view === 'grid' && (
          <button
            type="button"
            data-testid="asset-lib-select-mode"
            onClick={onSelectMode}
            className="ml-auto shrink-0 px-2 py-1.5 text-xs font-medium text-[#696e77] md:hidden"
          >
            Select
          </button>
        )}
      </div>

      {view === 'grid' && (
        <div className="flex shrink-0 items-center gap-1.5 md:hidden">
          <div className="flex h-8 items-center justify-center rounded-lg border border-[#d3edf8]/[0.11]! px-[3px]">
            {TYPE_FILTERS.map((type) => {
              const Icon = type.icon;
              const active = filter.kind === type.kind;
              return (
                <button
                  key={type.kind}
                  type="button"
                  aria-label={type.label}
                  aria-pressed={active}
                  onClick={() => toggleKind(type.kind)}
                  className={cn(
                    MOBILE_SEGMENT_BASE,
                    active ? 'text-[#edeef0]' : 'text-[#696e77]'
                  )}
                >
                  <Icon size={16} />
                </button>
              );
            })}
            <button
              type="button"
              aria-label="All"
              aria-pressed={filter.kind === undefined}
              onClick={() => onFilterChange({ kind: undefined })}
              className={cn(
                MOBILE_SEGMENT_BASE,
                filter.kind === undefined ? 'text-[#edeef0]' : 'text-[#696e77]'
              )}
            >
              <span className="text-center text-xs leading-4 font-semibold whitespace-nowrap">
                All
              </span>
            </button>
          </div>

          <ToolbarIconButton
            icon={OaStar}
            label="Favorites"
            active={favoriteOnly}
            onClick={toggleFavorite}
          />
          <div className="relative shrink-0">
            <ToolbarIconButton
              testId="asset-lib-filters-trigger-compact"
              icon={OaFilter}
              label="Filters"
              active={filtersActive}
              expanded={menu?.kind === 'filters'}
              onClick={toggleMenu('filters')}
            />
          </div>
          <ToolbarIconButton
            testId="asset-lib-view-mode-trigger-compact"
            icon={OaGrid}
            label="View Mode"
            expanded={menu?.kind === 'viewmode'}
            onClick={toggleMenu('viewmode')}
          />

          {/*
            放进同一副几何里:触屏上少一次跳转,而桌面那套覆盖层是 `md:` 以上才
            挂的,移动端如果只给一个占位框,搜索在小屏上就彻底没有入口。
          */}
          <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#d3edf8]/[0.11]! p-2">
            <OaSearch size={16} className="shrink-0 text-[#edeef0]" />
            <input
              type="text"
              data-testid="asset-lib-search-input-compact"
              aria-label="Search assets"
              placeholder="Search"
              autoComplete="off"
              spellCheck={false}
              value={filter.q ?? ''}
              onChange={(event) => setQuery(event.target.value)}
              // `bg-transparent!`:`global.css:38` 的裸 `input{…bg-background}`
              // 不带 layer,不加会在框里嵌一块 #090a0a 深底。
              className="min-w-0 flex-1 truncate bg-transparent! text-xs text-[#edeef0] outline-none placeholder:text-[#696e77]"
            />
          </div>
        </div>
      )}

      {/* 桌面右簇(REF:360)。`relative` 是搜索覆盖层的定位基准,缺了它覆盖层会
          贴到更外面的定位祖先上(表现:搜索框飞出工具条)。`gap-1.5` 落在这层而
          不只在淡出行上 —— 放大镜钮住在行外(见头注),否则它会紧贴上一颗控件。 */}
      {view === 'grid' && (
        <div className="relative hidden h-8 min-w-0 shrink-0 items-center gap-1.5 md:flex @[440px]/assets:ml-auto">
          <div
            className={cn(
              'flex h-8 flex-nowrap items-center gap-1.5 transition-opacity duration-150',
              searchOpen ? 'pointer-events-none opacity-0' : 'opacity-100'
            )}
            /*
             * `inert` 而不是 `aria-hidden`:后者只把这一行从读屏里摘掉,Tab 仍然
             * 走得进来 —— 键盘用户会停在一颗看不见的滑杆上。`inert` 两件事一起做。
             */
            inert={searchOpen}
          >
            {/* ① 滑杆:只有最宽那档摊得开(REF:362)。 */}
            <div className="hidden @[920px]/assets:flex">
              <AssetZoomSlider
                value={zoomIndex}
                steps={zoomSteps}
                onChange={onZoomChange}
              />
            </div>

            {/* ② 滑杆的退化态(REF:377)。断点与 ① 互补,两者永不同时在场。 */}
            <div className="hidden @max-[439px]/assets:flex @[540px]/assets:flex @[920px]/assets:hidden">
              <button
                type="button"
                data-testid="asset-lib-thumbnail-size-trigger"
                aria-label="Thumbnail size"
                aria-haspopup="menu"
                aria-expanded={menu?.kind === 'thumbnail'}
                data-state={menu?.kind === 'thumbnail' ? 'open' : 'closed'}
                onClick={toggleMenu('thumbnail')}
                className={MENU_TRIGGER_BASE}
              >
                <OaScale size={16} />
                <OaChevronDownBold size={12} className="text-[#696e77]" />
              </button>
            </div>

            {/* ③ 类型分段器:只有最宽那档摊得开(REF:383)。 */}
            <div className="hidden @[920px]/assets:block">
              <div className="flex shrink-0 items-center gap-px rounded-lg border border-[#d3edf8]/[0.11]! p-0.5">
                {TYPE_FILTERS.map((type) => {
                  const Icon = type.icon;
                  const active = filter.kind === type.kind;
                  return (
                    <button
                      key={type.kind}
                      type="button"
                      aria-label={type.label}
                      aria-pressed={active}
                      onClick={() => toggleKind(type.kind)}
                      className={cn(
                        TYPE_SEGMENT_BASE,
                        active
                          ? 'bg-[rgba(217,237,254,0.15)] text-[#edeef0]'
                          : 'bg-transparent text-[#696e77] hover:bg-[#d3edf8]/[0.11] hover:text-[#edeef0]'
                      )}
                    >
                      <Icon size={16} />
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={filter.kind === undefined}
                  onClick={() => onFilterChange({ kind: undefined })}
                  // 选中态是半透明浅蓝底 + 浅字,不是实心白底 + 深字。
                  className={cn(
                    TYPE_SEGMENT_BASE,
                    filter.kind === undefined
                      ? 'bg-[rgba(217,237,254,0.15)] text-[#edeef0]'
                      : 'bg-transparent text-[#696e77] hover:bg-[#d3edf8]/[0.11] hover:text-[#edeef0]'
                  )}
                >
                  <span className="text-center text-xs leading-4 font-medium">
                    All
                  </span>
                </button>
              </div>
            </div>

            {/* ④ 类型分段器的退化态(REF:399)。 */}
            <div className="flex @[920px]/assets:hidden">
              <button
                type="button"
                data-testid="asset-lib-type-marker-trigger"
                aria-label="Type and marker filters"
                aria-haspopup="menu"
                aria-expanded={menu?.kind === 'types'}
                data-state={menu?.kind === 'types' ? 'open' : 'closed'}
                onClick={toggleMenu('types')}
                className={cn(MENU_TRIGGER_BASE, 'relative')}
              >
                <OaShapes size={16} />
                <OaChevronDownBold size={12} className="text-[#696e77]" />
              </button>
            </div>

            {/* ⑤ 收藏星恒显(REF:405)—— 它是唯一一个所有档位都在的筛选。 */}
            <ToolbarIconButton
              icon={OaStar}
              label="Favorites"
              active={favoriteOnly}
              onClick={toggleFavorite}
            />

            {/*
              ⑥ REF:408 的空占位。它不是残留:父级 `gap-1.5` 会在这个零宽子节点
              两侧各加 6px,于是最宽档在收藏星后多出 12px 的分组间隙。删掉的表现
              是那一档右簇整体紧一格。
            */}
            <div className="hidden @[920px]/assets:flex" />

            {/* ⑦ REF:410 那一位:View Mode(Preview Layout 三档切换)。
                2026-08-20 起通电,不再是禁用占位。 */}
            <div className="hidden @max-[439px]/assets:flex @[540px]/assets:flex">
              <ToolbarIconButton
                testId="asset-lib-view-mode-trigger"
                icon={OaGrid}
                label="View Mode"
                expanded={menu?.kind === 'viewmode'}
                onClick={toggleMenu('viewmode')}
              />
            </div>

            {/* ⑧ Filters(REF:415)。440–539 那一档它让位给 ⑩。 */}
            <div className="hidden @max-[439px]/assets:flex @[540px]/assets:flex">
              <div className="relative shrink-0">
                <ToolbarIconButton
                  testId="asset-lib-filters-trigger"
                  icon={OaFilter}
                  label="Filters"
                  active={filtersActive}
                  expanded={menu?.kind === 'filters'}
                  onClick={toggleMenu('filters')}
                />
              </div>
            </div>
          </div>

          {/* ⑨ 搜索。必须是这一层的直接子节点、排在淡出行**之后** —— 理由见头注。 */}
          <AssetSearchField
            open={searchOpen}
            value={filter.q ?? ''}
            onChange={setQuery}
            onOpenChange={toggleSearch}
          />

          {/* ⑩ More filters(REF:425)——**只在** 440–539 这一档露面,开的就是
              ⑧ 那张面板:那一档 Filters 钮不在场,它是筛选唯一的入口。

              (`… ☆ · Filters · Search · More filters`)。线上同宽对量过:留在行内
              因为别的档它本就不出场。
              代价是它逃出了那一行的 `opacity`,得自己跟着 `searchOpen` 淡:少这一句
              的话搜索展开时旁边会孤零零剩一颗按钮,而它右边正在铺开搜索框。 */}
          <div
            className={cn(
              'flex transition-opacity duration-150 @max-[439px]/assets:hidden @[540px]/assets:hidden',
              searchOpen ? 'pointer-events-none opacity-0' : 'opacity-100'
            )}
            inert={searchOpen}
          >
            <div className="relative shrink-0">
              <ToolbarIconButton
                testId="asset-lib-more-filters-trigger"
                icon={OaMore}
                label="More filters"
                active={filtersActive}
                expanded={menu?.kind === 'filters'}
                onClick={toggleMenu('filters')}
              />
            </div>
          </div>
        </div>
      )}

      {menu?.kind === 'scope' && (
        <AssetScopeMenu
          anchor={menu.anchor}
          onClose={closeMenu}
          value={scope}
          onSelect={selectScope}
          chatScopeNew={chatScopeNew}
          onCreateFolder={() => {
            // 先收菜单再开弹窗:弹窗 portal 到 body,而浮层是「点外部就关」的,
            // 用户在弹窗里的第一次点击会把托着它的浮层连同弹窗一起收掉。
            closeMenu();
            onCreateFolder();
          }}
        />
      )}

      {menu?.kind === 'filters' && (
        <AssetFiltersPopover
          anchor={menu.anchor}
          onClose={closeMenu}
          // 整份 filter 结构上就是 `AssetFilterDimensions` 的超集,不必再拆一层
          // 新对象(每帧新建的对象只会让下游的 memo 失效)。
          value={filter}
          facets={facets}
          onChange={onFilterChange}
          onClear={() =>
            onFilterChange({
              dateFrom: undefined,
              dateTo: undefined,
              tool: undefined,
              model: undefined,
            })
          }
        />
      )}

      {menu?.kind === 'thumbnail' && (
        <AssetAnchoredPopover
          anchor={menu.anchor}
          onClose={closeMenu}
          testId="asset-lib-thumbnail-size-menu"
          side="bottom"
          align="end"
          role="menu"
          ariaLabel="Thumbnail size"
          className="w-[168px]"
        >
          <div onKeyDown={handleMenuArrowKeys} className="flex flex-col py-1">
            {zoomSteps.map((_, index) => (
              <ToolbarMenuItem
                key={index}
                testId={`asset-lib-thumbnail-size-${index}`}
                role="menuitemradio"
                /*
                 * 与滑杆的 `aria-valuetext`(`Size 4 of 5`)共用一套说法。写成
                 * 「Small / Medium / Large」会让同一个控件的两张脸对同一档位
                 * 各有各的叫法,用户在两个断点之间来回时对不上。
                 */
                label={`Size ${index + 1}`}
                checked={index === zoomCurrent}
                onClick={() => {
                  closeMenu();
                  onZoomChange(index);
                }}
              />
            ))}
          </div>
        </AssetAnchoredPopover>
      )}

      {menu?.kind === 'viewmode' && (
        <AssetAnchoredPopover
          anchor={menu.anchor}
          onClose={closeMenu}
          testId="asset-lib-view-mode-menu"
          side="bottom"
          align="end"
          // 面板不是菜单:里面是一组 radio,不是 menuitem —— 与 Filters 同款用 group。
          role="group"
          ariaLabel="View Mode"
          className="w-[280px]"
        >
          <div className="flex flex-col p-3">
            <p className="text-[13px] font-medium text-[#edeef0]">View Mode</p>
            <p className="mt-3 text-[12px] text-[#696e77]">Preview Layout</p>
            <div
              role="radiogroup"
              aria-label="Preview layout"
              className="mt-1.5 flex items-center gap-1"
            >
              {PREVIEW_LAYOUT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={previewLayout === option.value}
                  data-testid={`asset-lib-preview-${option.value}`}
                  onClick={() => onPreviewLayoutChange(option.value)}
                  className={cn(
                    'h-8 flex-1 cursor-pointer rounded-[8px] px-1 text-center text-[12px] whitespace-nowrap transition-colors focus-visible:outline-none',
                    previewLayout === option.value
                      ? 'bg-[rgba(217,237,254,0.15)] font-medium text-[#edeef0]'
                      : 'bg-transparent text-[#696e77] hover:bg-[#d3edf8]/[0.11] hover:text-[#edeef0]'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </AssetAnchoredPopover>
      )}

      {menu?.kind === 'types' && (
        <AssetAnchoredPopover
          anchor={menu.anchor}
          onClose={closeMenu}
          testId="asset-lib-type-marker-menu"
          side="bottom"
          align="end"
          role="menu"
          ariaLabel="Type and marker filters"
          className="w-[196px]"
        >
          <div onKeyDown={handleMenuArrowKeys} className="flex flex-col py-1">
            {/* `All` 恒在最前 —— 它是取消类型筛选的唯一出口(与 Filters 面板同款)。 */}
            <ToolbarMenuItem
              testId="asset-lib-type-option-all"
              role="menuitemradio"
              label="All"
              checked={filter.kind === undefined}
              onClick={() => {
                closeMenu();
                onFilterChange({ kind: undefined });
              }}
            />
            {TYPE_FILTERS.map((type) => {
              const Icon = type.icon;
              return (
                <ToolbarMenuItem
                  key={type.kind}
                  testId={`asset-lib-type-option-${type.kind}`}
                  role="menuitemradio"
                  icon={<Icon size={16} />}
                  label={type.label}
                  checked={filter.kind === type.kind}
                  onClick={() => {
                    closeMenu();
                    toggleKind(type.kind);
                  }}
                />
              );
            })}
            {/*
              marker 与 type 是两维,不是同一组的第六项:类型三选一(radio),收藏
              是叠加开关(checkbox)。role 混用会让读屏把「只看收藏」念成又一个
              类型,用户以为选了它就不看图片了。
            */}
            <div
              role="separator"
              aria-orientation="horizontal"
              className="my-1 h-px bg-white/[0.06]"
            />
            <ToolbarMenuItem
              testId="asset-lib-type-option-favorite"
              role="menuitemcheckbox"
              icon={<OaStar size={16} />}
              label="Favorites"
              checked={favoriteOnly}
              onClick={() => {
                closeMenu();
                toggleFavorite();
              }}
            />
          </div>
        </AssetAnchoredPopover>
      )}
    </div>
  );
}

/** 胶囊的选中/未选中两档。选中那档带 `font-semibold`,是实测差异不是手滑。 */
function pillTone(active: boolean): string {
  return active
    ? 'cursor-pointer bg-white font-semibold text-[#111113]'
    : 'cursor-pointer bg-transparent font-medium text-[#b0b4ba] hover:bg-white/10 hover:text-[#edeef0]';
}

/**
 * 边框化图标钮(收藏 / Filters / More filters / View Mode)。
 *
 * 选中与展开两态交给 `data-active` / `aria-expanded` + CSS(见 `ICON_BUTTON_BASE`),
 * 这里只留「未实现」那一档要额外压掉 hover 的分支。
 */
function ToolbarIconButton({
  icon: Icon,
  label,
  active = false,
  disabled = false,
  title,
  testId,
  expanded,
  onClick,
}: {
  icon: ToolbarIcon;
  label: string;
  active?: boolean;
  /** `aria-disabled`,理由同 `ICON_BUTTON_DISABLED` 的头注(原生 disabled 吞 title)。 */
  disabled?: boolean;
  title?: string;
  testId?: string;
  /** 给了才出 `aria-expanded` —— 只有开浮层的钮才有「展开」这个状态。 */
  expanded?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      aria-pressed={onClick && expanded === undefined ? active : undefined}
      /*
       * 开浮层的钮只出 `aria-expanded`,不出 `aria-haspopup`:Filters 那个浮层
       * 是 `role="group"` 的面板,既不是 menu 也不是 dialog,标任何一个都是在
       * 对读屏描述一个不存在的结构。`aria-expanded` 单独用就是标准的展开式披露。
       */
      aria-expanded={expanded}
      aria-disabled={disabled || undefined}
      // 点亮的判据:筛选生效 or 浮层开着。CSS 读它,JS 不再算一遍底色。
      data-active={active || expanded === true}
      title={title}
      onClick={disabled ? undefined : onClick}
      className={cn(ICON_BUTTON_BASE, disabled && ICON_BUTTON_DISABLED)}
    >
      <Icon size={16} />
    </button>
  );
}

/**
 * Thumbnail size / Type and marker filters 两张菜单共用的一行。
 *
 * `role` 由调用方给:类型是三选一(`menuitemradio`),收藏是叠加开关
 * (`menuitemcheckbox`)。图标槽**恒占位**,没图标的行也留 16px —— 少了它,
 * 同一张菜单里带图标与不带图标的行文字会错开一格。
 */
function ToolbarMenuItem({
  testId,
  role,
  icon = null,
  label,
  checked,
  onClick,
}: {
  testId: string;
  role: 'menuitemradio' | 'menuitemcheckbox';
  icon?: ReactNode;
  label: string;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      data-testid={testId}
      onClick={onClick}
      className={MENU_ITEM_CLASS}
    >
      <span
        aria-hidden="true"
        className="flex size-4 shrink-0 items-center justify-center"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {/* 勾恒占位(不是条件渲染),否则选中的那一行会比别的行窄一截。 */}
      <span
        aria-hidden="true"
        className="flex size-4 shrink-0 items-center justify-center text-[#fb23c2]"
      >
        {checked ? <Check size={14} /> : null}
      </span>
    </button>
  );
}

/**
 * OA 图标集没有 3D 型,借 lucide 的 `Box`(卡片上 3D World 角标用的同一颗,
 * 视觉自洽)。包一层的理由与 `MenuTrashIcon` 同款:lucide 组件是
 * `ForwardRefExoticComponent`,直接进 `TYPE_FILTERS` 会把 icon 的类型撑成联合。
 */
function Type3dIcon({ size = 16, className }: OaIconProps) {
  return <Box size={size} className={className} />;
}

/** 范围胶囊的 All Creations / Upload 两颗:与菜单同款 lucide 图标,包一层理由同上。 */
function ScopeAllIcon({ size = 16, className }: OaIconProps) {
  return <Clock size={size} className={className} />;
}

function ScopeUploadIcon({ size = 16, className }: OaIconProps) {
  return <Upload size={size} className={className} />;
}
