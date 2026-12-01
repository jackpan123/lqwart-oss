'use client';

/**
 * 地方,以这里的注释为准:
 *
 * ```
 * 面板  w-full max-w-1800 · r24 · 顶边 1px rgba(214,225,255,.1)
 *       · 底色 180° 渐变 rgba(214,225,255,.06) → 0 @75.48%(不是「无底色」,只是很淡)
 *       · md:px-6 md:py-8 · 子项间距 md:32
 *   ├ tab 行  gap-12 居中;钮 px-4 py-2 = 36 高
 *   │         字 14/500/20 #edeef0(悬停白 + 幽灵底 rgba(221,234,248,.08))
 *   │         选中 = **浅底** #edeef0 + 顶部 1px 高光 + 字 14/700 #111113
 *   └ 两列网格  列距 24 · 行距 8 · 每行 836×88(内距 8·24·8·8,r20;
 *               悬停 = 顶部 1px 高光 + 25.321%→100% 的渐变亮底;按下 = 实底 .12)
 *        行 = 72×72 r12 海报
 *            | 文字块 px-4 py-2:名 16/700/24 Bricolage 白(字距 -.12)
 *                             + 描述 14/400/20 rgba(214,225,255,.4)(字距 -.03)
 *            | 右端 34 圆钮(rgba(216,244,246,.04) + 两道内阴影)里 16px 的**域图标**
 *              (视频机 / 图片 / 音波 / 音符 / 角色 / 世界,不是箭头)
 * ```
 *
 * 数据只有一处来源:`TOOL_CATALOG`(/suite/ai-tools 目录页那份)。
 *   `/suite/{slug}` 段在目录里反查**同一张卡**;描述不另写,改目录自动跟。
 *   这里叫「Create Video」、在它的 Video tab 里才叫「Text to Video」,所以
 *   Popular 允许按 slug 覆盖标题(见 POPULAR,只这一条),不为此改目录卡;
 * - Video / Image / Audio / World = 目录分区 cards 原样;
 *   4 张派生卡不在这里);
 *   R2 显式映射,缺键退化成纯色块,不拼 URL 不猜文件名(#102 教训);
 *
 * `TOOL_CATALOG` 的分区顺序(video / image / character / world / audio)不同,
 * 所以这里显式列而不是 map 目录。
 */
import { useMemo, useState, type ComponentType } from 'react';
import Image from 'next/image';

import { Link } from '@/core/i18n/navigation';
import {
  TOOL_CATALOG,
  type ToolCard,
  type ToolCatalogSection,
} from '@/config/tools/catalog';
import {
  suiteSlugFromHref,
  toolCardMedia,
} from '@/shared/blocks/ai-tools/assets';
import {
  OaAudioFill,
  OaCharacterFill,
  OaImageFill,
  OaVideoFill,
  OaWorldFill,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import { cn } from '@/shared/lib/utils';


export type HomeToolsTabKey = 'popular' | ToolCatalogSection['key'];

export const HOME_TOOLS_TABS: ReadonlyArray<{
  key: HomeToolsTabKey;
  label: string;
}> = [
  { key: 'popular', label: 'Popular' },
  { key: 'video', label: 'Video' },
  { key: 'image', label: 'Image' },
  { key: 'audio', label: 'Audio' },
  { key: 'character', label: 'Character' },
  { key: 'world', label: 'World' },
];

/**
 * 我们的角色域页认 `?create=1`,见 CREATE_CHARACTER_HREF。
 */
const POPULAR: ReadonlyArray<{ slug: string; title?: string }> = [
  { slug: 'create-video', title: 'Create Video' },
  { slug: 'animate-video' },
  { slug: 'create-image' },
  { slug: 'edit-image' },
  { slug: 'smart-shot' },
  { slug: 'create-voice-over' },
  { slug: 'create-music' },
  { slug: 'character' },
];

/**
 * `?create_character=true`;我们的角色域页认的是 `?create=1`
 * (suite/character/page.tsx 的 `initialCreate`),同一个行为、换成我们的 query。
 */
const CREATE_CHARACTER_HREF = '/suite/character?create=1';

export type HomeToolGlyph = ToolCatalogSection['key'] | 'music';

type IndexedCard = { card: ToolCard; section: ToolCatalogSection['key'] };

/**
 * suite slug → 目录卡。**首张同 slug 的卡赢**:Character 区的派生卡
 * (Character Image → /suite/create-image、Character Video → /suite/animate-video)
 * 与 video / image 两区的基础卡同 href,目录顺序里基础卡在前,反查落到的就是
 * 基础卡 —— Popular 列要的正是「Create Image」而不是「Character Image」。
 */
const CARD_BY_SLUG: ReadonlyMap<string, IndexedCard> = (() => {
  const map = new Map<string, IndexedCard>();
  for (const section of TOOL_CATALOG) {
    for (const card of section.cards) {
      const slug = suiteSlugFromHref(card.href);
      if (slug && !map.has(slug)) map.set(slug, { card, section: section.key });
    }
  }
  return map;
})();

/**
 * Video / Motion Sync)不在这个视图里;其余分区 = 目录分区全量。
 */
const sectionCards = (section: ToolCatalogSection): ToolCard[] =>
  section.key === 'character'
    ? section.cards.filter((card) => card.key === 'create-character')
    : section.cards;

export type HomeToolRow = {
  key: string;
  title: string;
  description: string;
  href: string;
  /** R2 海报;目录没登记素材的卡为 null,行里退化成纯色块。 */
  poster: string | null;
  glyph: HomeToolGlyph;
};

/** `title` 缺省 = 目录卡标题;只有 Popular 首行传覆盖值(见 POPULAR)。 */
const rowFromCard = (
  { card, section }: IndexedCard,
  title: string = card.title
): HomeToolRow => ({
  key: card.key,
  title,
  description: card.description,
  href: card.key === 'create-character' ? CREATE_CHARACTER_HREF : card.href,
  poster: toolCardMedia(card.mediaKey ?? card.key)?.poster ?? null,
  glyph: card.key === 'create-music' ? 'music' : section,
});

/** 某个 tab 下要画的行(纯函数,测试直接断言它的输出)。 */
export function homeToolRows(tab: HomeToolsTabKey): HomeToolRow[] {
  if (tab === 'popular') {
    return POPULAR.flatMap(({ slug, title }) => {
      const hit = CARD_BY_SLUG.get(slug);
      return hit ? [rowFromCard(hit, title)] : [];
    });
  }
  const section = TOOL_CATALOG.find((entry) => entry.key === tab);
  return section
    ? sectionCards(section).map((card) =>
        rowFromCard({ card, section: section.key })
      )
    : [];
}

export function HomeToolsView({ className }: { className?: string }) {
  const [tab, setTab] = useState<HomeToolsTabKey>('popular');
  const rows = useMemo(() => homeToolRows(tab), [tab]);

  return (
    <div className={cn('flex w-full flex-col items-center', className)}>
      <div
        data-testid="home-tools-panel"
        className="flex w-full max-w-[1800px] flex-col items-center gap-3 overflow-clip rounded-[24px] border-t border-[rgba(214,225,255,0.1)] bg-[linear-gradient(180deg,rgba(214,225,255,0.06)_0%,rgba(214,225,255,0)_75.48%)] py-4 md:gap-8 md:px-6 md:py-8"
      >
        <div className="relative w-full px-3 md:px-0">
          <div
            role="tablist"
            aria-label="Tool categories"
            className="scrollbar-hide flex h-full w-full items-center gap-3 overflow-x-auto md:justify-center"
          >
            {HOME_TOOLS_TABS.map((entry) => (
              <CategoryTab
                key={entry.key}
                tabKey={entry.key}
                label={entry.label}
                active={entry.key === tab}
                onSelect={() => setTab(entry.key)}
              />
            ))}
          </div>
        </div>

        <div
          role="tabpanel"
          data-tab={tab}
          className="flex w-full flex-col px-4 md:px-0"
        >
          <div className="grid w-full grid-cols-1 gap-y-1 md:grid-cols-2 md:gap-x-6 md:gap-y-2">
            {rows.map((row) => (
              <ToolRow key={row.key} row={row} />
            ))}
          </div>
        </div>
      </div>

    </div>
  );
}

/**
 * 顶部 1px 高光,未选中是 opacity-0 的幽灵底、悬停淡入;文字 14/20,选中 700
 * 未选中 500 #edeef0、悬停提到白。
 */
function CategoryTab({
  tabKey,
  label,
  active,
  onSelect,
}: {
  tabKey: HomeToolsTabKey;
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-tab-id={tabKey}
      onClick={onSelect}
      className="group relative flex max-w-40 cursor-pointer items-center justify-center rounded-full px-4 py-2"
    >
      {active ? (
        <span
          aria-hidden
          data-slot="tab-fill"
          className="pointer-events-none absolute inset-0 rounded-full bg-[#edeef0] shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]"
        />
      ) : (
        <span
          aria-hidden
          data-slot="tab-fill"
          className="pointer-events-none absolute inset-0 rounded-full bg-[rgba(221,234,248,0.08)] opacity-0 shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)] transition-opacity duration-100 ease-out group-hover:opacity-100"
        />
      )}
      <span
        data-slot="tab-label"
        className={cn(
          'relative text-center text-[14px] leading-5 tracking-[-0.03px] whitespace-nowrap transition-colors duration-100 ease-out',
          active
            ? 'font-bold text-[#111113]'
            : 'font-medium text-[#edeef0] group-hover:text-white'
        )}
      >
        {label}
      </span>
    </button>
  );
}

/**
 * (AiVideocameraFill / AiImageFill / AiVoiceNoteFill / AiWorldFill,与 icons/oa
 * 没有,取最近的 OaCharacterFill(实心圆脸);音符是原创的一枚。
 */
const TOOL_GLYPHS: Record<HomeToolGlyph, ComponentType<OaIconProps>> = {
  video: OaVideoFill,
  image: OaImageFill,
  audio: OaAudioFill,
  music: MusicNoteFill,
  character: OaCharacterFill,
  world: OaWorldFill,
};

function MusicNoteFill({ size = 16, className }: OaIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden
    >
      <path d="M11.25 3h1.75c1.1 2.9 5 3.4 5 7.6 0 1.05-.3 2-.85 2.8l-1.9-.7c.4-.65.55-1.3.55-2.05 0-2.6-2.1-3.3-2.8-5.15v10.38a3.75 3.75 0 1 1-1.75-1.57Z" />
    </svg>
  );
}

/**
 * 一个动作,再做成按钮就是 <a> 里套 <button>,可访问名会串。
 */
function ToolRow({ row }: { row: HomeToolRow }) {
  const Glyph = TOOL_GLYPHS[row.glyph];
  return (
    <Link
      href={row.href}
      data-tool-row={row.key}
      className="group relative flex cursor-pointer items-center overflow-clip rounded-[20px] py-2.5 transition-[background,box-shadow] duration-100 ease-out hover:bg-[linear-gradient(180deg,rgba(214,225,255,0.04)_25.321%,rgba(214,225,255,0.08)_100%)] hover:shadow-[inset_0px_1px_0px_0px_rgba(214,225,255,0.1)] active:bg-[rgba(214,225,255,0.12)] active:bg-none active:shadow-[inset_0px_1px_0px_0px_rgba(214,225,255,0.16)] md:py-2 md:pr-6 md:pl-2"
    >
      <span
        data-slot="poster"
        className="relative block size-[72px] shrink-0 overflow-hidden rounded-[12px] bg-[#16181a]"
      >
        {row.poster ? (
          <Image
            src={row.poster}
            alt=""
            width={72}
            height={72}
            unoptimized
            className="size-full object-cover"
          />
        ) : null}
      </span>

      <div className="flex min-w-px flex-1 flex-col justify-center self-stretch px-2 md:gap-0.5 md:px-4 md:py-2">
        <div className="flex w-full items-center gap-1.5 pr-10">
          <span
            data-slot="title"
            className="md:font-display truncate text-[13px] leading-5 font-semibold text-white md:text-[16px] md:leading-6 md:font-bold md:tracking-[-0.12px]"
          >
            {row.title}
          </span>
        </div>
        <span
          data-slot="description"
          className="w-full truncate text-[12px] leading-4 tracking-[0.05px] text-[rgba(214,225,255,0.4)] md:text-[14px] md:leading-5 md:tracking-[-0.03px]"
        >
          {row.description}
        </span>
      </div>

      <span
        data-slot="glyph"
        data-glyph={row.glyph}
        aria-hidden
        className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-[rgba(216,244,246,0.04)] p-2.5 shadow-[inset_0px_-2px_8px_0px_rgba(214,225,255,0.12),inset_0px_2px_6px_0px_rgba(214,225,255,0.12)] md:size-[34px]"
      >
        <Glyph size={16} className="shrink-0 text-[#b0b4ba]" />
      </span>
    </Link>
  );
}
