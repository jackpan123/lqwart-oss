'use client';

/**
 * One category of the inspiration wall plus its justified "bento" grid.
 *
 * The Director home shows a few rows per category; the full feed page at
 * /suite/director/feed/{slug} uses the same parts without a row limit.
 *
 * Packing: tiles fill rows of up to `columns` items. Each full row is scaled
 * so its tiles (image aspect ratio × row height, plus frame padding) exactly
 * span the width. A trailing row with fewer tiles never grows taller than the
 * rows above it, so a lone last image does not balloon.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import Image from 'next/image';

import { Link } from '@/core/i18n/navigation';
import { PreviewVideo } from '@/shared/blocks/home-landing/preview-video';
import { OaSparkles } from '@/shared/blocks/icons/oa';
import type {
  CommunityCategory,
  CommunityPost,
} from '@/shared/contracts/community';
import { cn } from '@/shared/lib/utils';

import { HOVER_GRADIENT_BORDER_STYLE } from './card-rim';
import type { StoryTypeIcon } from './story-type-icons';
import { STORY_TYPES, toStoryType } from './story-types';
import {
  categorySectionId,
  findScrollRoot,
  useCommunityFeed,
  useInViewport,
} from './use-category-feed';

import { ChevronRight } from 'lucide-react';
/* ── 装箱：纯函数，与 React 无关 ────────────────────────────────────── */

export const BENTO_GAP_PX = 6;
export const BENTO_FRAME_PADDING_PX = 6;
export const BENTO_MIN_COLUMN_WIDTH = 300;
export const BENTO_MAX_COLUMNS = 5;
export const SKELETON_ASPECTS = [1.5, 0.66, 1, 1.33, 0.8];
/** 一段 = 2 行 × 最多 5 列。 */
export const BENTO_SECTION_ROWS = 2;

export function deriveColumns(
  width: number,
  minColumnWidth = BENTO_MIN_COLUMN_WIDTH,
  maxColumns = BENTO_MAX_COLUMNS
): number {
  return Math.max(1, Math.min(maxColumns, Math.floor(width / minColumnWidth) || 1));
}

export type BentoTile =
  | { kind: 'post'; postIndex: number }
  | { kind: 'skeleton'; key: string };

export function planTiles({
  postCount,
  columns,
  maxRows,
  loading = false,
  skeletonKeys = [],
}: {
  postCount: number;
  columns: number;
  maxRows?: number;
  loading?: boolean;
  skeletonKeys?: string[];
}): BentoTile[] {
  const capacity = maxRows ? columns * maxRows : Infinity;
  const tiles: BentoTile[] = Array.from({ length: Math.min(postCount, capacity) }, (_, postIndex) => ({
    kind: 'post',
    postIndex,
  }));
  // While a limited section loads, placeholders hold its final height so the page does not jump.
  const placeholders =
    maxRows && loading
      ? Array.from({ length: Math.max(0, capacity - tiles.length) }, (_, i) => `sk-fill-${i}`)
      : skeletonKeys;
  for (const key of placeholders) {
    if (tiles.length >= capacity) break;
    tiles.push({ kind: 'skeleton', key });
  }
  return tiles;
}

export interface BentoBox {
  index: number;
  width: number;
  height: number;
}

/** Height that makes `aspects` (plus padding and gaps) exactly fill `width`. */
function fittingHeight(aspects: number[], width: number, gap: number, framePadding: number): number {
  const fixed = aspects.length * 2 * framePadding + Math.max(0, aspects.length - 1) * gap;
  const ratio = aspects.reduce((sum, a) => sum + a, 0);
  return ratio > 0 ? Math.max(0, (width - fixed) / ratio) : 0;
}

/** Justified rows. Returned sizes include the frame padding on both sides. */
export function buildRows(
  aspects: number[],
  width: number,
  columns: number,
  { gap, framePadding }: { gap: number; framePadding: number }
): BentoBox[][] {
  const rows: BentoBox[][] = [];
  // A full row of square tiles: the cap for rows that cannot fill the width.
  const squareRowHeight = fittingHeight(Array(columns).fill(1), width, gap, framePadding);
  let previous = squareRowHeight;
  for (let first = 0; first < aspects.length; first += columns) {
    const row = aspects.slice(first, first + columns);
    const fitted = fittingHeight(row, width, gap, framePadding);
    const height = row.length < columns ? Math.min(fitted, previous, squareRowHeight) : fitted;
    previous = height;
    rows.push(
      row.map((aspect, i) => ({
        index: first + i,
        width: aspect * height + 2 * framePadding,
        height: height + 2 * framePadding,
      }))
    );
  }
  return rows;
}

/** 卡的宽高比：缩略图的真值，缺了退 1（正方）。 */
export function postAspectRatio(post: CommunityPost): number {
  const { width, height } = post.thumbnail;
  return width > 0 && height > 0 ? width / height : 1;
}

/* ── 相框 ────────────────────────────────────────────────────────────── */

/** 每格外面那层 6px 内距的玻璃相框：渐变底 + 双 inset 高光 + 悬停粉描边。 */
export function BentoFrame({ children }: { children: ReactNode }) {
  return (
    <div className="group/bento relative size-full overflow-hidden rounded-[16px] bg-linear-to-b from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0.08)] p-[6px] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.25)]">
      {children}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[16px] shadow-[inset_0px_-1px_0px_0px_rgba(255,255,255,0.15),inset_0px_1px_0px_0px_rgba(255,255,255,0.25)]"
      />
      <div
        aria-hidden="true"
        style={HOVER_GRADIENT_BORDER_STYLE}
        className="pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-200 ease-out group-hover/bento:opacity-100"
      />
    </div>
  );
}

/* ── justified bento ─────────────────────────────────────────────────── */

export function JustifiedBentoGrid({
  posts,
  maxRows,
  loading = false,
  skeletonKeys = [],
  renderItem,
}: {
  posts: CommunityPost[];
  maxRows?: number;
  loading?: boolean;
  skeletonKeys?: string[];
  renderItem: (post: CommunityPost) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  /* useEffect 而非 useLayoutEffect:这棵树在服务端也渲染，layout effect 会警告。
     首帧 width=0 → 不画行，量到宽度后一次画好，不会闪一版错列数的墙。 */
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    setWidth(node.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const columns = useMemo(() => (width ? deriveColumns(width) : 1), [width]);
  const tiles = useMemo(
    () =>
      planTiles({
        postCount: posts.length,
        columns,
        maxRows,
        loading,
        skeletonKeys,
      }),
    [posts.length, columns, maxRows, loading, skeletonKeys]
  );
  const aspects = useMemo(
    () =>
      tiles.map((tile, index) => {
        const post = tile.kind === 'post' ? posts[tile.postIndex] : undefined;
        return post
          ? postAspectRatio(post)
          : (SKELETON_ASPECTS[index % SKELETON_ASPECTS.length] ?? 1.5);
      }),
    [tiles, posts]
  );
  const rows = useMemo(
    () =>
      width
        ? buildRows(aspects, width, columns, {
            gap: BENTO_GAP_PX,
            framePadding: BENTO_FRAME_PADDING_PX,
          })
        : [],
    [aspects, width, columns]
  );

  return (
    <div
      ref={containerRef}
      data-testid="community-bento"
      data-column-count={columns}
      className="flex w-full flex-col"
      style={{ gap: BENTO_GAP_PX }}
    >
      {rows.map((row) => (
        <div
          key={row.map((box) => tileKey(tiles[box.index], posts)).join(':')}
          className="flex"
          style={{ gap: BENTO_GAP_PX }}
        >
          {row.map((box) => {
            const tile = tiles[box.index];
            return (
              <div
                key={tileKey(tile, posts)}
                className="@container/tile"
                style={{ width: box.width, height: box.height, flexShrink: 0 }}
              >
                {tile.kind === 'post' && posts[tile.postIndex] ? (
                  renderItem(posts[tile.postIndex])
                ) : (
                  <BentoFrame>
                    <div className="size-full animate-pulse rounded-[10px] bg-white/[0.06]" />
                  </BentoFrame>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function tileKey(tile: BentoTile, posts: CommunityPost[]): string {
  return tile.kind === 'post'
    ? (posts[tile.postIndex]?.id ?? `post-${tile.postIndex}`)
    : tile.key;
}

/* ── 卡片 ────────────────────────────────────────────────────────────── */

/**
 * 一张帖子卡。**每张卡带自己的 id**（`/suite/director/feed/p/{id}`）——
 * 点第 3 张和点第 7 张必须落到不同的地方，这是「墙是不是装饰」的判据。
 *
 * 底部那行：有作者放作者，没有作者（编辑部选入的展示位）放标题。不伪造作者。
 */
export function CommunityPostCard({
  post,
  onDirect,
  hideMetaOnMobile = false,
}: {
  post: CommunityPost;
  onDirect?: (post: CommunityPost) => void;
  hideMetaOnMobile?: boolean;
}) {
  const href = `/suite/director/feed/p/${post.id}`;
  const label = post.title || post.description || 'Director inspiration';
  const metaLabel = post.creator?.displayName || post.title;

  return (
    <BentoFrame>
      <div className="group relative size-full rounded-[14px] transition-transform duration-150 hover:-translate-y-0.5">
        <Link
          href={href}
          aria-label={label}
          className="block size-full cursor-pointer rounded-[14px] focus-visible:ring-2 focus-visible:ring-[#FB23C2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#090a0a] focus-visible:outline-none"
        >
          <div className="relative size-full overflow-hidden rounded-[14px] bg-[#17181a]">
            <Image
              src={post.thumbnail.url}
              alt=""
              fill
              unoptimized
              sizes="(max-width: 768px) 50vw, 25vw"
              className="object-cover"
            />
            {post.contentType === 'video' && post.previewMedia ? (
              <PreviewVideo
                src={post.previewMedia.url}
                poster={post.thumbnail.url}
                label={label}
                className="absolute inset-0 size-full object-cover"
              />
            ) : null}
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/65 via-black/25 to-transparent',
                'transition-opacity duration-200 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100',
                hideMetaOnMobile && 'hidden md:block'
              )}
            />
          </div>
        </Link>

        {metaLabel ? (
          <div
            className={cn(
              'pointer-events-none absolute right-2 bottom-2 left-2 items-center gap-2.5',
              hideMetaOnMobile ? 'hidden md:flex' : 'flex',
              'pr-20 md:pr-0 md:group-hover:pr-20',
              '@max-[239px]/tile:hidden',
              'transition-opacity duration-200 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
            )}
          >
            {post.creator?.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element -- 头像是任意外域，交给浏览器直连 */
              <img
                src={post.creator.avatarUrl}
                alt=""
                className="size-[30px] shrink-0 rounded-full object-cover ring-1 ring-black/40"
              />
            ) : null}
            <span className="min-w-0 truncate text-[13px] font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">
              {metaLabel}
            </span>
          </div>
        ) : null}

        {onDirect ? (
          <DirectThisPill
            hideMetaOnMobile={hideMetaOnMobile}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onDirect(post);
            }}
          />
        ) : null}
      </div>
    </BentoFrame>
  );
}

/** 卡右下角的粉丸：把这条帖子的提示词灌进 composer。桌面悬停才现身。 */
export function DirectThisPill({
  onClick,
  hideMetaOnMobile = false,
}: {
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  hideMetaOnMobile?: boolean;
}) {
  return (
    <div
      className={cn(
        'absolute right-2.5 bottom-2.5 z-10',
        '@max-[149px]/tile:right-1/2 @max-[149px]/tile:translate-x-1/2',
        'transition-opacity duration-200',
        'md:pointer-events-none md:opacity-0',
        'md:group-hover:pointer-events-auto md:group-hover:opacity-100',
        'md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100',
        hideMetaOnMobile && 'hidden md:block'
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-9 max-w-[calc(100cqw-1.25rem)] min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-linear-to-b from-[#ff8cdc] to-[#ff1ac2] pr-4 pl-3.5 text-[13px] font-bold text-white shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)] drop-shadow-[0px_4px_16px_rgba(0,0,0,0.45)]"
      >
        <OaSparkles className="size-4 shrink-0" />
        <span className="min-w-0 shrink truncate">Direct this</span>
      </button>
    </div>
  );
}

/* ── 段壳 ────────────────────────────────────────────────────────────── */

/**
 * 段的底纹：首帖缩略图放大 1.1 倍 + 24px 高斯模糊 + 55% 黑纱。
 * 九个品类因此各有各的底色，而不是九张一模一样的空壳。
 */
export function CategoryCover({
  coverUrl,
  scrim = 'solid',
}: {
  coverUrl?: string;
  scrim?: 'solid' | 'gradient';
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const shown = Boolean(coverUrl) && loadedUrl === coverUrl;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      {coverUrl ? (
        <Image
          key={coverUrl}
          src={coverUrl}
          alt=""
          fill
          unoptimized
          sizes="100vw"
          onLoad={() => setLoadedUrl(coverUrl)}
          className={cn(
            'scale-110 object-cover blur-2xl',
            'transition-opacity duration-500 ease-out',
            shown ? 'opacity-100' : 'opacity-0'
          )}
        />
      ) : null}
      <div
        className={cn(
          'absolute inset-0',
          scrim === 'solid'
            ? 'bg-black/55'
            : 'bg-gradient-to-r from-black/70 via-black/45 to-black/25'
        )}
      />
    </div>
  );
}

/** See all 药丸（soft / neutral / 32），落点是本品类的全量 feed。 */
export function SeeAllPill({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="relative inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-full bg-[rgba(221,234,248,0.08)] py-2 pr-[10px] pl-[15px] text-[12px] font-medium whitespace-nowrap text-[#edeef0] shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)] transition-colors hover:bg-[rgba(221,234,248,0.14)] focus-visible:ring-2 focus-visible:ring-[#FB23C2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#090a0a] focus-visible:outline-none"
    >
      <span className="shrink-0 text-center">See all</span>
      <span className="flex size-4 shrink-0 items-center justify-center">
        <IconArrowRight />
      </span>
    </Link>
  );
}

function IconArrowRight() {
  return (
    <ChevronRight size={16} aria-hidden="true" />
  );
}

/**
 * 段外壳：模糊封面 + 标题行 + 内容区。feed 全量页的头部横幅也是这一层的
 * 变体（圆角 20、gradient 黑纱），所以标题/副标/动作都做成插槽。
 */
export function CategoryShell({
  title,
  subtitle,
  action,
  coverUrl,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  coverUrl?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative w-full rounded-[24px] border border-[rgba(211,237,248,0.11)] bg-[#090a0a] shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]">
      <CategoryCover coverUrl={coverUrl} scrim="solid" />
      <div className="relative flex w-full flex-col">
        <div className="flex w-full items-center gap-4 px-4 py-4 md:gap-12 md:px-6 md:py-5">
          <div className="flex min-w-0 flex-1 flex-col">
            <h3 className="m-0 truncate text-[18px] leading-7 font-semibold tracking-[-0.36px] text-white md:text-[20px] md:leading-8 md:tracking-[-0.4px]">
              {title}
            </h3>
            {subtitle ? (
              <p className="m-0 truncate text-[14px] leading-5 font-medium tracking-[-0.03px] text-white/70">
                {subtitle}
              </p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
        <div className="flex w-full flex-col px-3 pb-3">{children}</div>
      </div>
    </div>
  );
}

/* ── 一段 ────────────────────────────────────────────────────────────── */

/**
 * 一个品类一段。数据在**段进视口前 240px** 才拉（九段一次拉完 = 九条并发请求
 * + 九段媒体齐抢带宽，首屏那两段反而最晚到）。
 *
 * 三态：加载中画骨架格（页面高度不跳，锚点跳转才有得可滚）、出错画一行提示、
 * 已成功且零条则整段不画。
 */
export function DirectorCategorySection({
  category,
  onDirect,
}: {
  category: CommunityCategory;
  onDirect?: (post: CommunityPost) => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const hasBeenVisible = useInViewport(sectionRef, {
    rootMargin: '240px 0px',
    once: true,
  });
  const { items, isPending, isSuccess, isError } = useCommunityFeed({
    surface: category.surface,
    categoryId: category.id,
    pageSize: BENTO_SECTION_ROWS * BENTO_MAX_COLUMNS,
    enabled: hasBeenVisible,
  });
  const posts = items.slice(0, BENTO_SECTION_ROWS * BENTO_MAX_COLUMNS);

  if (isSuccess && posts.length === 0) return null;

  return (
    <section
      ref={sectionRef}
      id={categorySectionId(category.id)}
      data-testid="community-category-section"
      className="w-full scroll-mt-32"
    >
      <CategoryShell
        title={category.label}
        subtitle={category.blurb || undefined}
        coverUrl={posts[0]?.thumbnail.url}
        action={<SeeAllPill href={`/suite/director/feed/${category.slug}`} />}
      >
        {isError ? (
          <p className="px-1 py-4 text-[13px] text-white/70">
            Failed to load this section.
          </p>
        ) : (
          <JustifiedBentoGrid
            posts={posts}
            maxRows={BENTO_SECTION_ROWS}
            loading={isPending}
            renderItem={(post) => (
              <CommunityPostCard
                post={post}
                onDirect={onDirect}
                hideMetaOnMobile
              />
            )}
          />
        )}
      </CategoryShell>
    </section>
  );
}

/* ── 胶囊图标 ────────────────────────────────────────────────────────── */

/**
 * 品类 slug → 图标。词表与字形都走 `story-types.ts`（全站唯一真相源，path
 **/
export function categoryIcon(slug: string | null): StoryTypeIcon {
  const type = toStoryType(slug);
  return type ? STORY_TYPES[type].icon : SparklesGlyph;
}

function SparklesGlyph({ className }: { className?: string }) {
  return <OaSparkles className={className} />;
}

/* ── 触底哨兵（全量 feed 页翻页用） ─────────────────────────────────── */

export function useInfiniteSentinel(
  onReach: () => void,
  enabled: boolean
): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  /* 回调放 ref:哨兵不该因为父层每次渲染换了个新函数就重挂观察器。 */
  const onReachRef = useRef(onReach);
  onReachRef.current = onReach;

  useEffect(() => {
    const node = ref.current;
    if (!node || !enabled || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onReachRef.current();
      },
      { root: findScrollRoot(node), rootMargin: '400px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled]);
  return ref;
}
