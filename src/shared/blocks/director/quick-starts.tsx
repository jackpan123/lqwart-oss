'use client';

/**
 * 三处形态错误一并改掉:
 *  1. **卡不是「海报满铺 + 底部黑条压标题」**,是毛玻璃卡:同一张图当底 →
 *     `bg-[rgba(0,0,0,0.45)] backdrop-blur-[10px]` 的 4px 玻璃壳 → 壳内
 *     4:3 圆角缩略图 → 缩略图**下方**同级的标题行。高度由 4:3 比例撑出来,
 *     所以壳外还有一层 `aria-hidden invisible` 的镜像块占位;
 *  2. **网格不是两行 flex + 写死 h-[186px]**,是 12 列 2 行 CSS Grid:
 *     大卡 `lg:col-span-6` + 三张 `lg:col-span-2` = 12,次行 6×2 = 12;
 *     我们之前把桌面两行原样塞给手机,390px 下六张卡各约 50px 宽。
 *
 * 列表页(`More →` 打开的覆盖层内容)也在本文件导出 —— 它铺的就是同一只
 * 小卡,拆成两个文件反而要把卡再导一次。
 */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { cn } from '@/shared/lib/utils';

import { CardBadge } from './card-badge';
import { CardCarousel } from './card-carousel';
import { CardRim } from './card-rim';
import { HoverMedia } from './hover-media';
import { QUICK_START_CARDS, type QuickStartCardDef } from './quick-start-cards';
import { useOptionalOpenQuickStartDialog } from './quick-start-dialog-provider';
import {
  QUICK_START_EXPOSE_SOURCE,
  type QuickStartSource,
} from './quick-start-source';
import {
  IconArrowLeftBold,
  IconArrowOutwardBold,
} from './story-type-icons';
import { STORY_TYPES, type StoryType } from './story-types';

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export function QuickStartSmallCard({
  card,
  className,
  useMobilePoster = false,
  onPick,
}: {
  card: QuickStartCardDef;
  className?: string;
  useMobilePoster?: boolean;
  onPick: () => void;
}) {
  const [hovering, setHovering] = useState(false);
  const meta = STORY_TYPES[card.type];
  const Icon = meta.icon;
  const posterKey =
    useMobilePoster && card.posterMobileKey ? card.posterMobileKey : card.posterKey;
  const poster = assetUrl(posterKey);
  const video = assetUrl(card.videoKey);

  return (
    <button
      type="button"
      data-name="Card / Quick Start"
      onClick={onPick}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={() => setHovering(false)}
      className={cn(
        'group/card relative isolate flex w-full cursor-pointer flex-col rounded-[16px] text-left focus-visible:outline-none',
        className
      )}
    >
      {/* 层1:同一张海报当毛玻璃的底。 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[16px]"
      >
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={poster} alt="" className="absolute inset-0 size-full object-cover" />
        ) : null}
      </div>

      {/* 层2:玻璃壳(4px 内边距)。 */}
      <div className="absolute inset-0 flex flex-col gap-[4px] rounded-[16px] bg-[rgba(0,0,0,0.45)] p-[4px] backdrop-blur-[10px]">
        <div
          style={{ aspectRatio: '4 / 3' }}
          className="relative grid w-full min-h-0 shrink-0 overflow-hidden rounded-[12px]"
        >
          <div className="relative col-start-1 row-start-1 size-full min-h-0 overflow-hidden">
            <HoverMedia poster={poster} video={video} hovering={hovering} alt={meta.label} />
          </div>

          {/* hover 才浮出的右上角白色圆形箭头钮。 */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[4px] right-[4px] z-10 flex size-[32px] scale-90 items-center justify-center rounded-full bg-[rgba(255,255,255,0.85)] text-black opacity-0 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.4)] transition-[opacity,scale] duration-200 ease-out group-hover/card:scale-100 group-hover/card:opacity-100 group-focus-visible/card:scale-100 group-focus-visible/card:opacity-100"
          >
            <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0px_1px_0px_0px_white]" />
            <IconArrowOutwardBold className="size-[16px]" />
          </span>

          {card.badge ? (
            <CardBadge className="pointer-events-none absolute right-0 bottom-0 z-10 rounded-tl-[12px] rounded-tr-[2px] rounded-br-[12px] rounded-bl-[2px]">
              {card.badge}
            </CardBadge>
          ) : null}
        </div>

        {/* 标题行在缩略图「下方」,不是压在图上。 */}
        <div className="flex items-center gap-[6px] px-[8px] py-[5px]">
          <span className="size-[18px] shrink-0 text-white [&_svg]:size-full">
            <Icon />
          </span>
          <span className="font-display truncate text-[15px] leading-[20px] font-semibold text-white">
            {meta.label}
          </span>
        </div>
      </div>

      {/* 层3:不可见镜像块 —— 玻璃壳是 absolute,靠它撑出卡高。 */}
      <div
        aria-hidden="true"
        className="pointer-events-none invisible flex w-full flex-col gap-[4px] p-[4px]"
      >
        <div className="w-full shrink-0" style={{ aspectRatio: '4 / 3' }} />
        <div className="flex items-center gap-[6px] px-[8px] py-[5px]">
          <span className="size-[18px] shrink-0" />
          <span className="font-display truncate text-[15px] leading-[20px] font-semibold">
            {meta.label}
          </span>
        </div>
      </div>

      <CardRim />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

function FeaturedCard({
  card,
  onPick,
}: {
  card: QuickStartCardDef;
  onPick: () => void;
}) {
  // onMouseEnter/Leave/Focus/Blur 四个钩子驱动 —— 视频常驻但默认 opacity-0,
  // 不跟着播就只是一片静止的海报。
  const [hovering, setHovering] = useState(false);
  const meta = STORY_TYPES[card.type];
  const poster = assetUrl(card.posterKey);
  const video = assetUrl(card.videoKey);

  return (
    <div
      data-name="Task card"
      role="button"
      tabIndex={0}
      onClick={onPick}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={() => setHovering(false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onPick();
        }
      }}
      className="group/card relative isolate flex w-full cursor-pointer flex-col rounded-[16px] text-left col-span-2 min-h-[220px] sm:col-span-3 lg:col-span-6 lg:min-h-0"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[16px]"
      >
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={poster} alt="" className="absolute inset-0 size-full object-cover" />
        ) : null}
      </div>

      <div className="relative flex flex-1 flex-col rounded-[16px] bg-[rgba(0,0,0,0.45)] p-[4px] backdrop-blur-[10px]">
        <div className="relative flex flex-1 flex-col justify-end overflow-hidden rounded-[12px] p-[12px]">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[12px]">
            <HoverMedia
              poster={poster}
              video={video}
              hovering={hovering}
              variant="crossfade"
              alt={meta.label}
            />
            <div className="absolute inset-0 rounded-[12px] bg-linear-to-b from-[rgba(0,0,0,0)] from-[50%] to-[rgba(0,0,0,0.65)]" />
          </div>

          <div className="relative flex w-full items-end gap-[16px]">
            <div className="flex min-w-0 flex-1 flex-col gap-[2px] px-[4px]">
              <div className="flex items-center gap-[8px]">
                <h3 className="font-display truncate text-[24px] leading-[1.2] font-bold tracking-[-0.48px] text-white">
                  {meta.label}
                </h3>
                <CardBadge className="relative">Featured</CardBadge>
              </div>
              <p className="w-full truncate text-[13px] leading-[20px] font-medium text-white/70">
                {card.description}
              </p>
            </div>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onPick();
              }}
              className="relative flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-white px-3 py-[10px] text-[13px] font-semibold text-black transition-colors hover:bg-white/90"
            >
              <span className="shrink-0 text-center">Try Now</span>
              <span className="flex size-[18px] shrink-0 items-center justify-center">
                <IconArrowOutwardBold className="size-full" />
              </span>
            </button>
          </div>
        </div>
      </div>

      <CardRim hoverTarget="focus-within" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 区块                                                                */
/* ------------------------------------------------------------------ */

export function QuickStarts({
  onMoreClick,
  onPick,
}: {
  onMoreClick?: () => void;
  /**
   * 过渡期回调:装配阶段把首页包进 QuickStartDialogProvider 之后就可以
   */
  onPick?: (type: StoryType, source: QuickStartSource) => void;
}) {
  const openFromContext = useOptionalOpenQuickStartDialog();
  const [featured, ...rest] = QUICK_START_CARDS;
  /**
   * 没人接管 `More →` 时区块自己托管列表覆盖层 —— 否则移动端那颗钮
   */
  const [listOpen, setListOpen] = useState(false);
  const controlled = Boolean(onMoreClick);
  const openList = onMoreClick ?? (() => setListOpen(true));

  useEffect(() => {
    if (controlled) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('quickStartList') == null) return;
    setListOpen(true);
    params.delete('quickStartList');
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}`
    );
    // 只在首载消费一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (card: QuickStartCardDef) => {
    const handler = onPick ?? openFromContext;
    handler?.(card.type, QUICK_START_EXPOSE_SOURCE.director_page);
  };

  return (
    <section
      data-testid="story-page-quick-start"
      className="flex w-full flex-col items-center px-[16px] sm:px-[24px] lg:px-[32px]"
    >
      {/* 桌面:12 列 2 行网格。 */}
      <div className="hidden w-full flex-col gap-[12px] md:flex">
        <h2 className="font-display px-[12px] text-[26px] leading-[40px] font-semibold tracking-[-0.52px] text-white">
          Quick Starts
        </h2>
        <div className="grid w-full grid-cols-2 gap-[12px] sm:grid-cols-3 lg:grid-cols-12 lg:grid-rows-2">
          {featured ? <FeaturedCard card={featured} onPick={() => open(featured)} /> : null}
          {rest.map((card) => (
            <QuickStartSmallCard
              key={card.id}
              card={card}
              className="lg:col-span-2"
              onPick={() => open(card)}
            />
          ))}
        </div>
      </div>

      {/* 移动:标题 + More → + 横向 carousel(卡宽 160)。 */}
      <div className="flex w-full flex-col gap-[16px] md:hidden">
        <div className="flex w-full items-center justify-between gap-[8px] px-[8px]">
          <div className="flex min-w-0 items-center gap-[8px]">
            <h2 className="font-display truncate text-[20px] leading-[22px] font-semibold tracking-[-0.12px] text-white">
              Quick Start
            </h2>
          </div>
          <button
            type="button"
            onClick={openList}
            className="font-display shrink-0 cursor-pointer text-[12px] leading-[16px] font-semibold tracking-[-0.12px] whitespace-nowrap text-white/70 transition-colors hover:text-white"
          >
            More <span className="font-sans">→</span>
          </button>
        </div>
        <CardCarousel>
          {QUICK_START_CARDS.map((card) => (
            <QuickStartSmallCard
              key={card.id}
              card={card}
              className="w-[160px] shrink-0"
              useMobilePoster
              onPick={() => open(card)}
            />
          ))}
        </CardCarousel>
      </div>

      <AnimatePresence>
        {!controlled && listOpen ? (
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-30"
          >
            <QuickStartListPage onBack={() => setListOpen(false)} onPick={onPick} />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 全量列表页(`More →` / `?quickStartList` 打开的覆盖层内容)           */
/* ------------------------------------------------------------------ */

export function QuickStartListPage({
  onBack,
  onPick,
}: {
  onBack: () => void;
  onPick?: (type: StoryType, source: QuickStartSource) => void;
}) {
  const openFromContext = useOptionalOpenQuickStartDialog();
  const openQuickStart = onPick ?? openFromContext;

  return (
    <div
      data-testid="quick-start-list-page"
      className="flex h-full w-full flex-col overflow-y-auto bg-[#090a0a]"
    >
      <div className="mx-auto flex w-full max-w-[1800px] flex-col gap-[12px] px-[16px] pb-[80px] sm:px-[24px] lg:px-[32px]">
        <div className="sticky top-0 z-10 flex items-center gap-[8px] bg-[#090a0a] pt-[12px] pb-[8px] md:pt-[24px]">
          <button
            type="button"
            aria-label="Back"
            onClick={onBack}
            className="flex size-[40px] cursor-pointer items-center justify-center rounded-[8px] text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:outline-none"
          >
            <IconArrowLeftBold className="size-[20px]" />
          </button>
          <h1 className="min-w-0 truncate text-[16px] leading-[24px] font-semibold tracking-[-0.12px] text-white">
            Quick Start
          </h1>
        </div>
        <div className="grid grid-cols-2 gap-[16px] md:grid-cols-3 lg:grid-cols-4">
          {QUICK_START_CARDS.map((card) => (
            <QuickStartSmallCard
              key={card.id}
              card={card}
              useMobilePoster
              onPick={() =>
                openQuickStart?.(card.type, QUICK_START_EXPOSE_SOURCE.director_page)
              }
            />
          ))}
        </div>
      </div>
    </div>
  );
}
