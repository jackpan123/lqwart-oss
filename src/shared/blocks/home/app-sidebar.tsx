'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Image from 'next/image';

import { Link, usePathname } from '@/core/i18n/navigation';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import {
  OaAllTools,
  OaAllToolsFill,
  OaAssetsFill,
  OaAssetsIcon,
  OaChevronRight,
  OaChevronRightThin,
  OaCreateVariant,
  OaDirectorFill,
  OaDockChat,
  OaHome,
  OaHomeFill,
  OaInspireBold,
  OaInspireFill,
  OaSidebarToggle,
} from '@/shared/blocks/icons/oa';
import { suiteToolSegment } from '@/shared/blocks/image-suite/routes';
import { useAppContext } from '@/shared/contexts/app';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';
import { cn } from '@/shared/lib/utils';

import { AllToolsPanel } from './all-tools-popover';
import { SIDEBAR_GROUPS, TOOL_GROUPS } from './data';
import { resolvePinnedEntries, type PinnedToolEntry } from './pinned-tools';
import { ScrollFade } from './scroll-fade';
import { Flyout, GroupFlyoutPanel } from './sidebar-flyout';
import type { SidebarGroup, SidebarItem } from './types';

/* ------------------------------------------------------------------ */
/*   ghost-hover #ddeaf814、divider #d6e1ff1f……),项目惯例直接写 hex。 */
/* ------------------------------------------------------------------ */

const ALL_TOOLS_LABEL = 'All Tools';

/**
 * var(--background-brand-solid-hover),lqwart 换成自家品牌粉 —— 品牌色是唯一
 */
const GLOW_SHADOW =
  'shadow-[inset_0px_-3px_6px_0px_#fb23c2,inset_0px_2px_6px_0px_rgba(255,255,255,0.4)]';
const GLOW_8 = `pointer-events-none absolute -inset-px rounded-[8px] ${GLOW_SHADOW}`;
const GLOW_10 = `pointer-events-none absolute -inset-px rounded-[10px] ${GLOW_SHADOW}`;
const GLOW_12 = `pointer-events-none absolute -inset-px rounded-[12px] ${GLOW_SHADOW}`;
const GLOW_LG = `pointer-events-none absolute -inset-px rounded-lg ${GLOW_SHADOW}`;

/** 工作区切换器共用的「P」渐变头像(项目系统未建,保持现有假数据形态)。 */
const AVATAR_GRADIENT = 'bg-[linear-gradient(135deg,#ff3bcd,#a855f7)]';

/* ------------------------------------------------------------------ */
/* active 判定                                                         */
/* ------------------------------------------------------------------ */

const matches = (pathname: string, href: string) => {
  if (href === '#') return false;
  if (pathname === href || pathname.startsWith(`${href}/`)) return true;
  /*
   * `/suite/{tool}[/{model}]` 按**工具段**认,不按路径前缀 —— 目录 href 可能
   * 反之亦然;只比前缀会让侧栏在其中一头整个不高亮。
   */
  const here = suiteToolSegment(pathname);
  return here !== undefined && here === suiteToolSegment(href);
};

type SidebarNav = {
  pathname: string;
  isActive: (item: SidebarItem) => boolean;
  /** 用户当前钉选序列(已解析成可渲染条目;未登录 = 默认四件套)。 */
  pinnedEntries: PinnedToolEntry[];
  pinnedLoading: boolean;
  activePinned: PinnedToolEntry | null;
  allTools: boolean;
  toolsSection: boolean;
  assetsSection: boolean;
  inspireSection: boolean;
};

/**
 * 只有表里列的域会点亮格子;edit-image / lip-sync 等其他工具页不点亮 TOOLS,
 * 归 pinned / All Tools 行管。World / Character 不在表里,沿用 href 段比对。
 */
const TILE_SEGMENTS: Record<string, string[]> = {
  Video: ['create-video', 'animate-video', 'video'],
  Image: ['create-image', 'image'],
  Audio: ['audio', 'create-voice-over'],
};

export function isSidebarItemActive(pathname: string, item: SidebarItem) {
  if (matches(pathname, item.href)) return true;
  const segments = item.href.startsWith('/suite/')
    ? TILE_SEGMENTS[item.label]
    : undefined;
  if (!segments) return false;
  const here = suiteToolSegment(pathname);
  return here !== undefined && segments.includes(here);
}

function useSidebarNav(): SidebarNav {
  const pathname = usePathname();
  const { pinnedKeys, loading: pinnedLoading } = usePinnedTools();

  const groupOf = (label: string): SidebarGroup =>
    SIDEBAR_GROUPS.find((group) => group.label === label)!;
  const pinnedEntries = resolvePinnedEntries(pinnedKeys);
  const activePinned =
    pinnedEntries.find((entry) => matches(pathname, entry.href)) ?? null;

  const isActive = (item: SidebarItem) => isSidebarItemActive(pathname, item);

  const toolHit = TOOL_GROUPS.flatMap((group) => group.items).some((tool) =>
    matches(pathname, tool.href)
  );
  const sectionActive = (label: string) =>
    groupOf(label).items.some((item) => isActive(item));

  const allTools =
    matches(pathname, '/suite/ai-tools') ||
    (!activePinned && toolHit && !sectionActive('Tools'));

  return {
    pathname,
    isActive,
    pinnedEntries,
    pinnedLoading,
    activePinned,
    allTools,
    toolsSection: sectionActive('Tools'),
    assetsSection: sectionActive('Assets'),
    inspireSection: sectionActive('Inspire'),
  };
}

/* ------------------------------------------------------------------ */
/* 展开态行组件                                                        */
/* ------------------------------------------------------------------ */

type GroupName = 'Agents' | 'Tools' | 'Assets' | 'Inspire' | 'Pinned Tools';
type OpenGroups = Record<GroupName, boolean>;

const DEFAULT_OPEN_GROUPS: OpenGroups = {
  Agents: true,
  Tools: true,
  Assets: true,
  Inspire: true,
  'Pinned Tools': false,
};

/**
 * 收起向右且文字提亮)。px-3 py-2,12px 大写 #43484e。
 */
export function GroupToggle({
  children,
  open,
  onToggle,
}: {
  children: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="group flex w-full cursor-pointer items-center gap-1 px-3 py-2 text-left"
    >
      <OaChevronRight
        size={12}
        aria-hidden
        className={cn(
          'shrink-0 transition-transform',
          open ? 'rotate-90 text-[#43484e]' : 'text-[#b0b4ba]'
        )}
      />
      <span
        className={cn(
          'text-xs font-normal tracking-[0.05px] uppercase',
          open ? 'text-[#43484e]' : 'text-[#b0b4ba]'
        )}
      >
        {children}
      </span>
    </button>
  );
}

/**
 * hover 提亮),文字恒白。选中 = 白描边 + 面板底 + 光晕,并切 fill 图标。
 */
function NavRow({ item, active }: { item: SidebarItem; active: boolean }) {
  const Icon = active && item.iconActive ? item.iconActive : item.icon;
  return (
    <Link
      href={item.href}
      className={cn(
        'relative mx-2 flex h-8 items-center gap-2 rounded-[10px] px-2 transition-colors',
        active
          ? 'border border-[#ffffff] bg-[#121314] text-white'
          : 'text-[#b0b4ba] hover:bg-[#ddeaf814] hover:text-white'
      )}
    >
      {Icon ? <Icon size={16} className="shrink-0" /> : null}
      <span className="flex-1 truncate text-xs leading-4 font-normal tracking-[0.05px] text-white">
        {item.label}
      </span>
      {active ? <div aria-hidden className={GLOW_10} /> : null}
    </Link>
  );
}

/**
 * CHAT 组两张卡共用的装饰渐变(原 Director 独占行的那层:贴底的椭圆径向
 * 后,两张卡本来就长一个样,这层跟着从 Director 专属升为组内共用。
 */
const AGENT_CARD_GRADIENT = cn(
  'before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:content-[""]',
  'before:bg-[radial-gradient(ellipse_50%_120%_at_50%_100%,rgba(105,110,119,0.9)_0%,rgba(79,83,89,0.675)_25%,rgba(53,55,60,0.45)_50%,rgba(26,28,30,0.225)_75%,transparent_100%)]',
  'before:mix-blend-exclusion before:opacity-100 before:transition-opacity before:duration-150 before:ease-out group-hover:before:opacity-90'
);

/**
 * 圆角 12、内距 8、图标格与文字间距 10;左边 34 见方的图标格自带一层
 * br 方向的浅渐变底,右边是个 32 高的**窗口**。
 *
 * 副标题不是常显的第二行,而是压在同一个窗口里的第二层:标题常态
 * `translate-y-2`(在 32 高的窗口里正好居中),hover 时上移到 `translate-y-0`
 * 让位,副标题同时从 y=8 滑到 y=16 并淡入。两条都绝对定位 + 外层
 * `overflow-hidden`,所以**卡高不会因为有没有副标题而跳**,也不需要给没有
 */
function AgentCard({ item, active }: { item: SidebarItem; active: boolean }) {
  const Icon = active && item.iconActive ? item.iconActive : item.icon;
  return (
    <Link
      href={item.href}
      className={cn(
        'group relative mx-2 flex h-[50px] items-center gap-2.5 rounded-[12px] p-2 transition-colors',
        active
          ? 'border border-[#ffffff] bg-[#121314] text-white'
          : cn(
              'text-[#edeef0] hover:text-white',
              'bg-[rgba(255,255,255,0.02)]',
              'shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
              AGENT_CARD_GRADIENT
            )
      )}
    >
      {/* hover 提亮层单独一张:装饰渐变走的是 before,再叠 hover 底色只会跟
          exclusion 混色混出脏色,所以提亮改成一层可淡入淡出的兄弟层。 */}
      {!active ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[12px] bg-[rgba(214,225,255,0.12)] opacity-0 shadow-[inset_0_1px_0_0_rgba(214,225,255,0.12)] transition-opacity duration-150 group-hover:opacity-100"
        />
      ) : null}
      <span className="relative z-10 flex size-[34px] shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-[rgba(214,225,255,0.16)] to-[rgba(214,225,255,0.08)]">
        {Icon ? <Icon size={16} /> : null}
      </span>
      <span className="relative z-10 h-8 min-w-0 flex-1 overflow-hidden">
        <span
          className={cn(
            'absolute top-0 right-0 left-0 translate-y-2 truncate text-xs leading-4 font-semibold tracking-[0.05px] text-white transition-transform duration-150',
            // 没有副标题就别上移 —— 上去了下面是空的,只会看着往上蹦一下。
            item.subtitle ? 'group-hover:translate-y-0' : null
          )}
        >
          {item.label}
        </span>
        {item.subtitle ? (
          <span className="absolute top-0 right-0 left-0 translate-y-2 truncate text-[11px] leading-4 font-normal tracking-[0.1px] text-[rgba(214,225,255,0.5)] opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-y-4 group-hover:opacity-100">
            {item.subtitle}
          </span>
        ) : null}
      </span>
      {active ? <div aria-hidden className={GLOW_12} /> : null}
    </Link>
  );
}

/**
 * #d8f4f60a 底、hover 直接盖白 20%。
 */
function ToolTile({ item, active }: { item: SidebarItem; active: boolean }) {
  const Icon = active && item.iconActive ? item.iconActive : item.icon;
  return (
    <Link
      href={item.href}
      className={cn(
        'group relative flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[8px] px-2 transition-colors',
        active
          ? 'border border-[#ffffff] bg-[#121314] text-white'
          : 'bg-[#d8f4f60a] text-[#b0b4ba] hover:bg-[rgba(255,255,255,0.2)] hover:text-white'
      )}
    >
      {Icon ? <Icon size={16} className="relative z-10 shrink-0" /> : null}
      <span className="relative z-10 truncate text-xs leading-4 font-normal tracking-[0.05px] text-white">
        {item.label}
      </span>
      {active ? <div aria-hidden className={GLOW_8} /> : null}
    </Link>
  );
}

/**
 * 干净的两列网格了;别再按「首项整行」读这个组件。
 */
function ToolsGroup({
  items,
  isActive,
}: {
  items: SidebarItem[];
  isActive: (item: SidebarItem) => boolean;
}) {
  const rows: SidebarItem[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return (
    <div className="flex flex-col gap-0.5">
      {rows.map((row) => (
        <div key={row[0].label} className="mx-2 flex gap-1">
          {row.map((item) => (
            <ToolTile key={item.label} item={item} active={isActive(item)} />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * 图上压一层黑 40%(hover 撤掉);文字 12px medium。无图工具(目录 34 项里
 */
function PinnedRow({
  item,
  active,
}: {
  item: PinnedToolEntry;
  active: boolean;
}) {
  return (
    <Link
      href={item.href}
      className={cn(
        'group relative mx-2 flex h-8 items-center rounded-[10px] pr-[4px] pl-px transition-colors',
        active
          ? 'border border-[#ffffff] bg-[#121314] text-white'
          : 'text-[#b0b4ba] hover:bg-[#ddeaf814]'
      )}
    >
      <span className="relative flex size-8 shrink-0 items-center justify-center">
        {item.thumb ? (
          <>
            <Image
              src={item.thumb}
              alt=""
              aria-hidden
              width={18}
              height={18}
              unoptimized
              className="size-[18px] rounded-[4px] object-cover"
            />
            {!active ? (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-[7px] rounded-[4px] bg-[rgba(0,0,0,0.4)] transition-opacity group-hover:opacity-0"
              />
            ) : null}
          </>
        ) : (
          <span className="size-[18px] rounded-[4px] bg-[#ddeaf814]" />
        )}
      </span>
      <span className="flex-1 truncate text-xs leading-4 font-medium tracking-[0.05px]">
        {item.label}
      </span>
      {active ? <div aria-hidden className={GLOW_10} /> : null}
    </Link>
  );
}

const PINNED_SKELETON_KEYS = [
  'pinned-sk-0',
  'pinned-sk-1',
  'pinned-sk-2',
  'pinned-sk-3',
  'pinned-sk-4',
];

function PinnedRowsSkeleton() {
  return (
    <div className="flex flex-col gap-0.5">
      {PINNED_SKELETON_KEYS.map((key) => (
        <div key={key} className="mx-2 flex h-8 items-center gap-2 px-2">
          <span className="flex size-8 shrink-0 items-center justify-center">
            <span className="size-[18px] animate-pulse rounded-md bg-[#d8f4f60a]" />
          </span>
          <span className="h-3 max-w-[120px] flex-1 animate-pulse rounded-[4px] bg-[#d8f4f60a]" />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 展开态                                                              */
/* ------------------------------------------------------------------ */

function ExpandedSidebar({
  onToggle,
  openGroups,
  onToggleGroup,
}: {
  onToggle: () => void;
  openGroups: OpenGroups;
  onToggleGroup: (name: GroupName) => void;
}) {
  const { user } = useAppContext();
  const nav = useSidebarNav();
  const label = (name: GroupName, text: string = name) => (
    <GroupToggle open={openGroups[name]} onToggle={() => onToggleGroup(name)}>
      {text}
    </GroupToggle>
  );

  const chatGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Agents')!;
  const toolsGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Tools')!;
  const assetsGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Assets')!;
  const inspireGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Inspire')!;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 头部:品牌标 + 订阅徽标(登录时)/ 折叠按钮 */}
      <div className="flex shrink-0 items-center justify-between px-[10px] pb-[14px]">
        <div className="flex items-center gap-1">
          <Link
            href="/home"
            aria-label="Go to home"
            className="flex cursor-pointer items-center gap-1.5"
          >
            <BrandMark size={22} className="text-white" />
            <span className="font-display text-[17px] font-bold text-white">
              lqwart
            </span>
          </Link>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-label="Collapse sidebar"
          className="flex size-8 cursor-pointer items-center justify-center rounded-[45px] text-[#b0b4ba] transition-colors hover:text-white"
        >
          <OaSidebarToggle size={16} />
        </button>
      </div>

      {user ? (
        <div className="mx-2 mb-2 shrink-0">
          <button
            type="button"
            className="flex h-[38px] w-full cursor-pointer items-center gap-2 rounded-lg border border-[#d3edf81c] bg-[#ddeaf814] pr-2 pl-[5px] text-[13px] leading-5 font-medium text-white transition-colors duration-150 outline-none hover:border-[#d9edff5c] hover:bg-[#d3edf81c]"
          >
            <span
              aria-hidden
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white',
                AVATAR_GRADIENT
              )}
            >
              P
            </span>
            <span className="flex-1 truncate text-left">Personal Project</span>
            <OaChevronRight size={16} className="shrink-0 text-[#696e77]" />
          </button>
        </div>
      ) : null}

      <NavRow
        item={{
          label: 'Home',
          href: '/home',
          icon: OaHome,
          iconActive: OaHomeFill,
        }}
        active={nav.pathname === '/home'}
      />

      {/* 分组滚动区:滚动条隐藏,顶 / 底浮出 12px 箭头指示 */}
      <ScrollFade className="min-h-0 flex-1" scrollClassName="flex flex-col">
        <div>
          <div className="mt-2">
            {label('Agents')}
            {openGroups.Agents ? (
            <div className="flex flex-col gap-[3px]">
              {chatGroup.items.map((item) => (
                <AgentCard
                  key={item.label}
                  item={item}
                  active={nav.isActive(item)}
                />
              ))}
            </div>
            ) : null}
          </div>
          <div className="mt-2">
            {label('Tools')}
            {openGroups.Tools ? (
              <ToolsGroup items={toolsGroup.items} isActive={nav.isActive} />
            ) : null}
          </div>
          <div className="mt-2">
            {label('Assets')}
            {openGroups.Assets ? (
            <div className="flex flex-col gap-0.5">
              {assetsGroup.items.map((item) => (
                <NavRow
                  key={item.label}
                  item={item}
                  active={nav.isActive(item)}
                />
              ))}
            </div>
            ) : null}
          </div>
          <div className="mt-1">
            {label('Inspire')}
            {openGroups.Inspire ? (
            <div className="flex flex-col gap-0.5">
              {inspireGroup.items.map((item) => (
                <NavRow
                  key={item.label}
                  item={item}
                  active={nav.isActive(item)}
                />
              ))}
            </div>
            ) : null}
          </div>
        </div>

        <div className="mt-1">
          {label('Pinned Tools')}
          {openGroups['Pinned Tools'] ? (
            <>
          {/* All Tools:hover 弹全工具面板,点击进 /suite/ai-tools 目录页*/}
          <Flyout panel={(close) => <AllToolsPanel onClose={close} />}>
            <Link
              href="/suite/ai-tools"
              className={cn(
                'relative mx-2 flex h-8 cursor-pointer items-center gap-2 rounded-[10px] px-2 text-white transition-colors',
                nav.allTools
                  ? 'border border-[#ffffff] bg-[#121314]'
                  : 'hover:bg-[#ddeaf814]'
              )}
            >
              {nav.allTools ? (
                <OaAllToolsFill size={16} className="shrink-0" />
              ) : (
                <OaAllTools size={16} className="shrink-0" />
              )}
              <span className="flex-1 truncate text-xs leading-4 font-medium tracking-[0.05px]">
                All Tools
              </span>
              <OaChevronRightThin
                size={16}
                className={cn(
                  'shrink-0',
                  nav.allTools ? 'text-[#43484e]' : 'text-[#696e77]'
                )}
              />
              {nav.allTools ? <div aria-hidden className={GLOW_10} /> : null}
            </Link>
          </Flyout>
          {nav.pinnedLoading ? (
            <PinnedRowsSkeleton />
          ) : (
            <div className="flex flex-col gap-0.5">
              {nav.pinnedEntries.map((entry) => (
                <PinnedRow
                  key={entry.key}
                  item={entry}
                  active={nav.activePinned?.key === entry.key}
                />
              ))}
            </div>
          )}
            </>
          ) : null}
        </div>
      </ScrollFade>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 折叠态                                                              */
/* ------------------------------------------------------------------ */

function CollapsedDivider({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('h-px w-[29px] shrink-0 bg-[#d6e1ff1f]', className)}
    />
  );
}

/**
 * cardStyle(Direct / Create)常态是彩色小图 + 双层渐变描边卡片,hover 时
 * 卡片装饰撤掉换 ghost 底;选中态与展开行同一套白描边 + 光晕,并切回
 * 单色 fill 图标。
 */
function CollapsedItem({
  href,
  label,
  icon,
  active,
  cardStyle,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  cardStyle?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'flex w-[46px] flex-col items-center gap-1 transition-colors',
        active ? 'text-white' : 'text-[#b0b4ba] hover:text-white'
      )}
    >
      <div
        className={cn(
          'group/icon relative flex size-8 items-center justify-center rounded-lg transition-colors',
          active
            ? 'border border-[#ffffff] bg-[#121314]'
            : 'hover:bg-[#ddeaf814]'
        )}
      >
        {cardStyle && !active ? (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-[8px] transition-opacity group-hover/icon:opacity-0"
              style={{
                background:
                  'linear-gradient(135deg, rgba(211,237,248,0.18) 0%, rgba(211,237,248,0.00) 40%, rgba(211,237,248,0.00) 70%, rgba(211,237,248,0.08) 100%)',
              }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-[1.5px] rounded-[6.5px] bg-[#121314] transition-opacity group-hover/icon:opacity-0"
            />
          </>
        ) : null}
        <span className="relative z-10 flex items-center justify-center">
          {icon}
        </span>
        {active ? <div aria-hidden className={GLOW_LG} /> : null}
      </div>
      <span className="w-full truncate text-center text-xs leading-4 font-normal tracking-[0.05px]">
        {label}
      </span>
    </Link>
  );
}

function CollapsedSidebar({ onToggle }: { onToggle: () => void }) {
  const { user } = useAppContext();
  const nav = useSidebarNav();

  const chatGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Agents')!;
  const toolsGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Tools')!;
  const assetsGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Assets')!;
  const inspireGroup = SIDEBAR_GROUPS.find((g) => g.label === 'Inspire')!;
  /*
   * AGENTS 组两项在折叠列里各占一格(展开态是两张卡)。原来这里是
   * `createGroup.items.slice(1)` —— 靠「Director 恰好是 Create 组第一项」
   * 这个位置约定切出 flyout 名单;Director 迁走后那条 slice 会把 Video
   * 悄悄吃掉,所以改成按组直接取。
   */
  const [oriItem, directorItem] = chatGroup.items;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center">
      <div className="flex shrink-0 items-center justify-center">
        <button
          type="button"
          onClick={onToggle}
          aria-label="Expand sidebar"
          className="flex size-8 cursor-pointer items-center justify-center rounded-[45px] text-[#b0b4ba] transition-colors hover:text-white"
        >
          <OaSidebarToggle size={16} />
        </button>
      </div>

      {user ? (
        <div className="shrink-0 pt-2 pb-0">
          <button
            type="button"
            aria-label="Project: Personal Project"
            className="flex w-full cursor-pointer items-center justify-center py-1 outline-none"
          >
            <span
              aria-hidden
              className={cn(
                'flex size-10 items-center justify-center rounded-full text-[14px] font-semibold text-white',
                AVATAR_GRADIENT
              )}
            >
              P
            </span>
          </button>
        </div>
      ) : null}

      <div className="shrink-0 pt-2 pb-0">
        <CollapsedItem
          href="/home"
          label="Home"
          active={nav.pathname === '/home'}
          icon={
            nav.pathname === '/home' ? (
              <OaHomeFill size={18} />
            ) : (
              <OaHome size={18} />
            )
          }
        />
      </div>

      <nav className="scrollbar-hide flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col items-center gap-2">
          <CollapsedDivider className="mt-3" />

          {/* Agent Ori:折叠列里没有卡的位置,退成与其它格同构的图标格
              (图标与 dock 第六格同一颗)。 */}
          <CollapsedItem
            href={oriItem.href}
            label="Chat"
            active={nav.isActive(oriItem)}
            icon={<OaDockChat size={18} />}
          />

          <CollapsedItem
            href={directorItem.href}
            label="Direct"
            active={nav.isActive(directorItem)}
            cardStyle
            icon={
              nav.isActive(directorItem) ? (
                <OaDirectorFill size={18} />
              ) : (
                <Image
                  src="/imgs/sidebar/direct-3d.webp"
                  alt=""
                  aria-hidden
                  width={24}
                  height={24}
                  unoptimized
                  className="size-6"
                />
              )
            }
          />

          <Flyout
            panel={(close) => (
              <GroupFlyoutPanel
                title="Tools"
                items={toolsGroup.items}
                paired
                isActive={nav.isActive}
                close={close}
              />
            )}
          >
            <CollapsedItem
              href="/suite/image"
              label="Tools"
              active={nav.toolsSection}
              cardStyle
              icon={
                nav.toolsSection ? (
                  <OaCreateVariant size={18} />
                ) : (
                  <Image
                    src="/imgs/sidebar/create-spark.webp"
                    alt=""
                    aria-hidden
                    width={24}
                    height={24}
                    unoptimized
                    className="size-6"
                  />
                )
              }
            />
          </Flyout>

          <Flyout
            panel={(close) => (
              <GroupFlyoutPanel
                title="Assets"
                items={assetsGroup.items}
                isActive={nav.isActive}
                close={close}
              />
            )}
          >
            <CollapsedItem
              href="/suite/characters-and-worlds"
              label="Assets"
              active={nav.assetsSection}
              icon={
                nav.assetsSection ? (
                  <OaAssetsFill size={18} />
                ) : (
                  <OaAssetsIcon size={18} />
                )
              }
            />
          </Flyout>

          <Flyout
            panel={(close) => (
              <GroupFlyoutPanel
                title="Inspire"
                items={inspireGroup.items}
                isActive={nav.isActive}
                close={close}
              />
            )}
          >
            <CollapsedItem
              href="/blog"
              label="Inspire"
              active={nav.inspireSection}
              icon={
                nav.inspireSection ? (
                  <OaInspireFill size={18} />
                ) : (
                  <OaInspireBold size={18} />
                )
              }
            />
          </Flyout>

          <CollapsedDivider />

          <Flyout panel={(close) => <AllToolsPanel onClose={close} />}>
            <Link
              href="/suite/ai-tools"
              className={cn(
                'relative flex size-8 cursor-pointer items-center justify-center rounded-lg transition-colors',
                nav.allTools
                  ? 'border border-[#ffffff] bg-[#121314] text-white'
                  : 'text-[#b0b4ba] hover:bg-[#ddeaf814]'
              )}
            >
              {nav.allTools ? (
                <OaAllToolsFill size={16} />
              ) : (
                <OaAllTools size={16} />
              )}
              {nav.allTools ? <div aria-hidden className={GLOW_LG} /> : null}
            </Link>
          </Flyout>
        </div>

        {/* 迷你钉选列表:独立滚动,只剩 18px 缩略图 */}
        <div className="mt-1 flex min-h-0 flex-1 flex-col items-center">
          <div className="scrollbar-hide flex min-h-24 w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
            {nav.pinnedLoading
              ? PINNED_SKELETON_KEYS.map((key) => (
                  <span
                    key={key}
                    className="h-8 w-8 shrink-0 animate-pulse rounded-lg bg-[#d8f4f60a]"
                  />
                ))
              : null}
            {!nav.pinnedLoading &&
              nav.pinnedEntries.map((item) => {
                const active = nav.activePinned?.key === item.key;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-label={item.label}
                    className={cn(
                      'group relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                      active
                        ? 'border border-[#ffffff] bg-[#121314]'
                        : 'hover:bg-[#ddeaf814]'
                    )}
                  >
                    {item.thumb ? (
                      <Image
                        src={item.thumb}
                        alt=""
                        aria-hidden
                        width={18}
                        height={18}
                        unoptimized
                        className="size-[18px] rounded-[4px] object-cover"
                      />
                    ) : (
                      <span className="size-[18px] rounded-[4px] bg-[#ddeaf814]" />
                    )}
                    {!active ? (
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-[7px] rounded-[4px] bg-[rgba(0,0,0,0.4)] transition-opacity group-hover:opacity-0"
                      />
                    ) : (
                      <span aria-hidden className={GLOW_LG} />
                    )}
                  </Link>
                );
              })}
          </div>
        </div>
      </nav>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 容器:浮动卡片 + 宽度动画 + 两态淡切                                 */
/* ------------------------------------------------------------------ */

/**
 * 半透明描边、五层递进投影、毛玻璃,与页面四周留 12px 缝。展开 232 /
 * 折叠 56 直接内联在 aside 上,transition-[width] 做 300ms 动画;内容树
 * 延迟 50ms 跟随切换(AnimatePresence 淡出旧态、淡入新态),宽度先动、
 */
export function AppSidebar({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const [rendered, setRendered] = useState(collapsed);
  // 分组开合提到这一层:折叠整条侧栏会卸载 ExpandedSidebar,再展开要保持。
  const [openGroups, setOpenGroups] = useState<OpenGroups>(DEFAULT_OPEN_GROUPS);
  const toggleGroup = (name: GroupName) =>
    setOpenGroups((prev) => ({ ...prev, [name]: !prev[name] }));
  useEffect(() => {
    const timer = setTimeout(() => setRendered(collapsed), 50);
    return () => clearTimeout(timer);
  }, [collapsed]);

  return (
    <div className="hidden h-full shrink-0 flex-col overflow-hidden pt-3 pb-3 pl-3 lg:flex">
      <aside
        style={{ width: collapsed ? 56 : 232 }}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[rgba(64,64,64,0.5)] bg-[#121314] px-1 py-3 shadow-[-20px_68px_20px_0px_rgba(0,0,0,0),-13px_43px_18px_0px_rgba(0,0,0,0.01),-7px_24px_15px_0px_rgba(0,0,0,0.04),-3px_11px_11px_0px_rgba(0,0,0,0.07),-1px_3px_6px_0px_rgba(0,0,0,0.08)] backdrop-blur-[7.5px] transition-[width] duration-300"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[19px]"
          style={{
            background:
              'linear-gradient(135deg, rgba(255,255,255,0.5) 0%, rgba(255,255,255,0.1) 12%, transparent 25%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-px rounded-[18px] bg-[#121314]"
        />
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            key={rendered ? 'collapsed' : 'expanded'}
            className="animate-in fade-in flex min-h-0 flex-1 flex-col duration-150"
          >
            {rendered ? (
              <CollapsedSidebar onToggle={onToggle} />
            ) : (
              <ExpandedSidebar
                onToggle={onToggle}
                openGroups={openGroups}
                onToggleGroup={toggleGroup}
              />
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
