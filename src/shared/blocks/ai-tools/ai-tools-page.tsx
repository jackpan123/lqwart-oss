'use client';

/**
 * 源码**重对了一遍(此前是照 2026-08-12 的截图搭的,形态整体是错的)。
 *
 * ```
 * div.flex.h-full.w-full.flex-col.overflow-hidden          ← 面板(px-2 pb-2 在外)
 *   ├ div.flex.h-14.shrink-0.items-center.gap-6.px-3       ← 头一行
 *   │    ├ TabRow(7 颗胶囊 + 一条会滑动的白色指示块)
 *   │    └ TutorialsLink —— `!TABS_WITHOUT_TUTORIALS.has(tab)` 才渲染
 *   └ div.min-h-0.flex-1.overflow-y-auto.px-2.pb-2         ← 内容区
 *        └ "all" → div.flex.flex-col.gap-4,五个分区各
 *             div.flex.flex-col
 *               ├ div.flex.h-12.items-center.px-5.py-3 > h2(16/600/24,-0.32px)
 *               └ 该域的网格
 * ```
 *
 * 我们此前与它的差:
 * 1. 卡片是本文件自己画的一版(标题在卡外、无渐变细边、钉选粉底);现在统一用
 *    **这正是 owner 点名的「同一形态各写一份就会长歪」。**
 * 3. tab 图标 7 颗里 6 颗拿错了 glyph —— 详见 TAB_ICONS 上面那段。
 * 4. Character/World/Audio 三区的两颗入口卡被我们做成了「标题旁的小胶囊」;
 *    和工具卡放进同一个 grid)。
 *    (后者多 `px-[8px]` 且窄屏是硬两列)。
 *
 * 钉选与侧栏/All Tools 弹层同一份 usePinnedTools 状态,key = href 尾段 ——
 * 目录页点 pin,侧栏立刻多一行。Character 区的派生卡与基础工具同 key
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';

import { Link } from '@/core/i18n/navigation';
import {
  TOOL_CATALOG,
  TOOL_CATALOG_TABS,
  type ToolCard,
  type ToolCatalogSection,
  type ToolQuickLink,
} from '@/config/tools/catalog';
import { VOICE_LIBRARY_ENTRY_IMAGE } from '@/shared/blocks/audio-suite/assets';
import { CreateVoiceIcon } from '@/shared/blocks/audio-suite/icons';
import { BROWSE_LIBRARY_STRIP } from '@/shared/blocks/character-suite/data';
import { toolKeyFromHref } from '@/shared/blocks/home/pinned-tools';
import {
  OaAllTools,
  OaBookOpen,
  OaChevronCircleRightFill,
  OaDockAudio,
  OaDockCharacter,
  OaDockImage,
  OaDockVideo,
  OaDockWorld,
  OaFace,
  OaPlusCircleFill,
  OaUnpin,
  OaWorld,
} from '@/shared/blocks/icons/oa';
import { SuiteEntryCard } from '@/shared/blocks/image-suite/suite-entry-card';
import { SuiteToolCard } from '@/shared/blocks/image-suite/suite-tool-card';
import { WORLD_BROWSE_LIBRARY_STRIP } from '@/shared/blocks/world-suite/data';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';
import { cn } from '@/shared/lib/utils';

import { toolCardMedia } from './assets';

type TabKey = (typeof TOOL_CATALOG_TABS)[number]['key'];

/**
 * tab 小图标。**这七颗以前有六颗是错的 glyph**,不是「差不多的同款」——
 * `icons/oa` 的 107 个组件做全量比对,得到一一对应:
 *
 * |---|---|---|---|
 * | All | IconWidgets | OaAllTools(18 视框重绘的同一枚) | ✓ |
 * | Pinned | IconPinFill | **OaUnpin** | OaPin(= PinBold,线性) |
 * | Video | IconVideoFill | **OaDockVideo** | OaVideo(侧栏那枚,另一枚) |
 * | Image | IconGalleryFill | **OaDockImage** | OaImage(= AiImageFill) |
 * | Character | IconHappyemojiFill | **OaDockCharacter** | OaCharacter(线性) |
 * | World | IconAiWorldFill | **OaDockWorld** | OaWorld(= AiWorld,线性) |
 * | Audio | IconVoiceSquareFill | **OaDockAudio** | OaAudio(侧栏那枚) |
 *
 * 两个坑值得记住:
 * - **别按名字猜**。看着该用 `OaVideoFill` / `OaImageFill` / `OaAudioFill`,
 *   `AiVoiceNoteFill` —— 是侧栏那套,不是这里这套。对得上的是 `OaDock*` 一家。
 * - `OaUnpin` 的名字讲的是**按钮语义**(已钉选 → 点它取消钉选),形状其实就是
 */
const TAB_ICONS: Record<
  TabKey,
  React.ComponentType<{ size?: number; className?: string }>
> = {
  all: OaAllTools,
  pinned: OaUnpin,
  video: OaDockVideo,
  image: OaDockImage,
  character: OaDockCharacter,
  world: OaDockWorld,
  audio: OaDockAudio,
};

/**
 * Pinned tab 也用这一条。
 */
const MEDIA_GRID =
  'grid gap-[6px] grid-cols-[repeat(auto-fill,minmax(160px,1fr))]';

/**
 * Character / World / Audio 三区的网格(`CharacterHome`/`WorldHome`/`AudioHome`
 * 而不是 auto-fill —— 因为这三区头两格是入口卡,窄屏塞不下 auto-fill 的最小宽。
 */
const ENTRY_GRID =
  'grid gap-[6px] px-[8px] grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(160px,1fr))]';

const TABS_WITHOUT_TUTORIALS = new Set<TabKey>(['world', 'audio']);

export function AiToolsPage() {
  const [tab, setTab] = useState<TabKey>('all');
  const { pinnedKeys } = usePinnedTools();

  const sections = useMemo<ToolCatalogSection[]>(() => {
    if (tab === 'all') return TOOL_CATALOG;
    if (tab === 'pinned') {
      const byKey = new Map<string, ToolCard>();
      for (const section of TOOL_CATALOG) {
        for (const card of section.cards) {
          const key = toolKeyFromHref(card.href);
          if (!byKey.has(key)) byKey.set(key, card);
        }
      }
      const cards = pinnedKeys
        .map((key) => byKey.get(key))
        .filter((card): card is ToolCard => card != null);
      return [{ key: 'video', label: 'Pinned', cards }];
    }
    return TOOL_CATALOG.filter((section) => section.key === tab);
  }, [tab, pinnedKeys]);

  const pinnedEmpty = tab === 'pinned' && sections[0]?.cards.length === 0;

  return (
    // 我们此前是「贴在页面底色上的一列内容」,连边框都没有。
    <div className="flex h-full min-h-0 flex-col px-2 pb-2">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[rgba(214,225,255,0.02)] bg-[#121314]">
        <div className="flex h-14 shrink-0 items-center gap-6 px-3">
          <TabRow active={tab} onSelect={setTab} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {pinnedEmpty ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-16 text-center">
              <p className="text-[14px] font-medium text-white">
                You don&apos;t have any tool pinned now
              </p>
              <p className="text-[12px] text-[#43484e]">
                Pin your favorite tools and you&apos;ll see them here.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {sections.map((section) => (
                <CatalogSection
                  key={`${tab}:${section.key}`}
                  section={section}
                  showHeader={tab !== 'pinned'}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 指示块靠测量当前 tab 的 rect 定位,`transition-all duration-300 ease-out`
 * useLayoutEffect 在服务端渲染时 React 会告警;首帧指示块本来就是 opacity-0,
 * 晚一帧量到不会闪。
 */
function TabRow({
  active,
  onSelect,
}: {
  active: TabKey;
  onSelect: (key: TabKey) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{
    width?: number;
    transform?: string;
    opacity: number;
  }>({ opacity: 0 });

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const current = row.querySelector<HTMLElement>('[data-tab-active="true"]');
    if (!current) return;
    const rowRect = row.getBoundingClientRect();
    const tabRect = current.getBoundingClientRect();
    setPill({
      width: tabRect.width,
      transform: `translateX(${tabRect.left - rowRect.left + row.scrollLeft}px)`,
      opacity: 1,
    });
  }, [active]);

  return (
    <div
      ref={rowRef}
      className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 rounded-full bg-white transition-all duration-300 ease-out"
        style={{ height: 'calc(100% - 4px)', ...pill }}
      />
      {TOOL_CATALOG_TABS.map((entry) => {
        const Icon = TAB_ICONS[entry.key];
        const isActive = active === entry.key;
        return (
          <button
            key={entry.key}
            type="button"
            data-tab-active={isActive}
            onClick={() => onSelect(entry.key)}
            className={cn(
              'relative z-[1] flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 py-2 text-[12px] leading-4 tracking-[0.05px] transition-colors duration-200',
              // text-icon-neutral-solid-high-contrast 的 .dark 值),不是纯黑;
              // 未选中 #b0b4ba,hover 才提到白。
              isActive
                ? 'font-semibold text-[#111113]'
                : 'font-medium text-[#b0b4ba] hover:text-white'
            )}
          >
            <Icon size={16} className="shrink-0" />
            <span>{entry.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function CatalogSection({
  section,
  showHeader,
}: {
  section: ToolCatalogSection;
  showHeader: boolean;
}) {
  const entries = section.quickLinks ?? [];
  return (
    <section className="flex flex-col">
      {showHeader ? (
        // 分区头:h-12 的行 + 16/600/24、字距 -0.32px 的展示体标题。
        // 入口卡**不在这里** —— 它们是网格的头两格(见下面 entries)。
        <div className="flex h-12 items-center px-5 py-3">
          <h2 className="font-display text-[16px] leading-[24px] font-semibold tracking-[-0.32px] text-white">
            {section.label}
          </h2>
        </div>
      ) : null}
      <div className={entries.length > 0 ? ENTRY_GRID : MEDIA_GRID}>
        {entries.map((link) => (
          <QuickLinkCell key={link.label} section={section.key} link={link} />
        ))}
        {section.cards.map((card) => (
          <SuiteToolCard
            key={card.key}
            href={card.href}
            slug={toolKeyFromHref(card.href)}
            label={card.title}
            media={toolCardMedia(card.mediaKey ?? card.key)}
            isNew={card.isNew}
          />
        ))}
      </div>
    </section>
  );
}

/** 入口卡中部那 40px 的图标(create)/ 96×40 的缩略图条(library)。 */
function entryIcon(
  sectionKey: ToolCatalogSection['key'],
  variant: ToolQuickLink['variant']
): ReactNode {
  if (variant === 'create') {
    // Create World 用 `OaWorld` 而不是 world 域首页那枚手绘 GlobeSketchIcon:
    // 不是。域首页那处是另一个组的文件,这里先用对的。
    if (sectionKey === 'character') return <OaFace size={40} />;
    if (sectionKey === 'world') return <OaWorld size={40} />;
    return <CreateVoiceIcon size={40} />;
  }
  // 三条 96×40 的位图都已镜像进我们自己的 R2,常量分别住在三个域自己的模块里
  // —— 直接引用而不是在这里再写一遍键,目录页与域首页因此不可能贴错图。
  const strip =
    sectionKey === 'character'
      ? BROWSE_LIBRARY_STRIP
      : sectionKey === 'world'
        ? WORLD_BROWSE_LIBRARY_STRIP
        : VOICE_LIBRARY_ENTRY_IMAGE;
  return (
    <Image
      src={strip}
      alt=""
      width={96}
      height={40}
      unoptimized
      className="h-10 w-24 object-contain"
    />
  );
}

function QuickLinkCell({
  section,
  link,
}: {
  section: ToolCatalogSection['key'];
  link: ToolQuickLink;
}) {
  return (
    // `[&>*]:!h-full` 把那条高度顶掉(tailwind v4.1 两种 important 写法都收,
    // 见 dist/lib.js 的 `e[0]==="!"` 分支)。不改 SuiteEntryCard 本身:那份是
    // audio / character 两个域首页的现役卡,不属于这一批。
    <div className="flex [&>*]:!h-full">
      <SuiteEntryCard
        label={link.label}
        icon={entryIcon(section, link.variant)}
        trailingIcon={
          link.variant === 'create' ? (
            <OaPlusCircleFill size={16} />
          ) : (
            <OaChevronCircleRightFill size={16} />
          )
        }
        href={link.href}
        // create 那格没有(按下只压暗整卡)。
        pressGlow={link.variant === 'library'}
      />
    </div>
  );
}
