'use client';

/**
 * `/suite/director/feed/{slug}` 单品类全量页 + `/suite/director/feed/p/{id}`
 * 帖子详情页（0075）。
 *
 * 从左到右的黑纱、返回键 32×32 圆角 8、`Director Inspiration` 12px 大写
 * 0.6px 字距的眉题、24/28 两档 h1、680px 收窄的副标）；返回落点是
 * `/suite/director#inspirations` —— 首页那一段带这个 id，回得去原位。
 *
 * 墙与首页九段共用同一套件（`director-category-section.tsx`），差别只有两处：
 * 不限行数、翻到底继续拉。
 *
 * 「Direct this」在这两页上跨页生效：种子放进 sessionStorage 再跳首页
 * （提示词太长，塞 URL 会被截断）。首页取走即用 —— 那一步在装配层接线，
 * 没接线时用户仍会落到 Director 首页，只是没预填，不会坏。
 */
import type { ReactNode } from 'react';

import { Link, useRouter } from '@/core/i18n/navigation';
import type {
  CommunityCategory,
  CommunityPost,
} from '@/shared/contracts/community';
import { cn } from '@/shared/lib/utils';

import {
  BENTO_MAX_COLUMNS,
  CategoryCover,
  CommunityPostCard,
  JustifiedBentoGrid,
  useInfiniteSentinel,
} from './director-category-section';
import {
  stashDirectorFeedSeed,
  useCommunityFeed,
} from './use-category-feed';

import { ArrowLeft } from 'lucide-react';
const FEED_PAGE_SIZE = 30;

/* ── 共用头部 ────────────────────────────────────────────────────────── */

function IconArrowLeft() {
  return (
    <ArrowLeft size={16} aria-hidden="true" />
  );
}

function FeedBanner({
  eyebrow,
  title,
  subtitle,
  coverUrl,
  backHref,
  backLabel,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  coverUrl?: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="relative w-full rounded-[20px] border border-[rgba(211,237,248,0.11)] bg-[#090a0a] shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]">
      <CategoryCover coverUrl={coverUrl} scrim="gradient" />
      <div className="relative flex items-start gap-3 px-5 py-6 md:gap-4 md:px-7 md:py-7">
        <Link
          href={backHref}
          aria-label={backLabel}
          className="flex size-[32px] shrink-0 items-center justify-center rounded-[8px] text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-[#FB23C2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#090a0a] focus-visible:outline-none"
        >
          <IconArrowLeft />
        </Link>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[12px] leading-4 font-semibold tracking-[0.6px] text-white/70 uppercase">
            {eyebrow}
          </span>
          <h1 className="m-0 min-w-0 text-[24px] leading-8 font-semibold tracking-[-0.48px] text-white md:text-[28px] md:leading-9 md:tracking-[-0.56px]">
            {title}
          </h1>
          {subtitle ? (
            <p className="m-0 max-w-[680px] text-[14px] leading-5 font-medium tracking-[-0.03px] text-white/70">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PageShell({ children }: { children: ReactNode }) {
  /* 滚动条在 app-shell 那层（home/app-shell.tsx），这里再来一个就会套两层。 */
  return (
    <div className="w-full bg-[#090a0a]">
      <div className="mx-auto flex w-full max-w-[1800px] flex-col gap-5 px-4 py-8 md:px-8 md:py-12">
        {children}
      </div>
    </div>
  );
}

/** 跳回首页 composer 并带上种子。 */
function useDirectFromFeed() {
  const router = useRouter();
  return (post: CommunityPost) => {
    stashDirectorFeedSeed(post.seed);
    router.push('/suite/director');
  };
}

/* ── 单品类全量页 ────────────────────────────────────────────────────── */

export function DirectorCategoryFeedPage({
  category,
}: {
  category: CommunityCategory;
}) {
  const { items, isPending, isSuccess, isError, hasMore, isLoadingMore, loadMore } =
    useCommunityFeed({
      surface: 'director',
      categoryId: category.id,
      pageSize: FEED_PAGE_SIZE,
    });
  const directFromFeed = useDirectFromFeed();
  const sentinelRef = useInfiniteSentinel(loadMore, hasMore && !isLoadingMore);

  return (
    <PageShell>
      <div className="flex w-full flex-col gap-6">
        <FeedBanner
          eyebrow="Director Inspiration"
          title={category.label}
          subtitle={category.blurb || undefined}
          coverUrl={items[0]?.thumbnail.url}
          backHref="/suite/director#inspirations"
          backLabel="Back to Director Inspiration"
        />

        {isError ? (
          <p className="px-1 py-4 text-[13px] text-white/70">
            Failed to load this feed.
          </p>
        ) : (
          <JustifiedBentoGrid
            posts={items}
            loading={isPending}
            skeletonKeys={
              isPending
                ? Array.from(
                    { length: BENTO_MAX_COLUMNS * 3 },
                    (_, index) => `feed-skeleton-${index + 1}`
                  )
                : []
            }
            renderItem={(post) => (
              <CommunityPostCard post={post} onDirect={directFromFeed} />
            )}
          />
        )}

        {isSuccess && items.length === 0 ? (
          <p className="px-1 py-8 text-center text-[13px] text-white/70">
            Nothing published in this category yet.
          </p>
        ) : null}

        <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
        {isLoadingMore ? (
          <p className="py-4 text-center text-[13px] text-white/60">Loading…</p>
        ) : null}
      </div>
    </PageShell>
  );
}

/* ── 帖子详情页 ──────────────────────────────────────────────────────── */

/**
 * 点不进去），所以这里是我们自己的形态，只保证与横幅/卡片同一套语言：
 * 媒体主体 + 提示词 + 一个真能用的 `Direct this`，以及同品类的下一批。
 */
export function DirectorFeedPostPage({
  post,
  category,
}: {
  post: CommunityPost;
  category: CommunityCategory | null;
}) {
  const directFromFeed = useDirectFromFeed();
  const { items } = useCommunityFeed({
    surface: post.surface,
    categoryId: post.categoryId,
    pageSize: 10,
  });
  const more = items.filter((item) => item.id !== post.id).slice(0, 5);
  const aspect = `${post.thumbnail.width} / ${post.thumbnail.height}`;
  const title = post.title || category?.label || 'Director inspiration';

  return (
    <PageShell>
      <div className="flex w-full flex-col gap-6">
        <FeedBanner
          eyebrow={category?.label ?? 'Director Inspiration'}
          title={title}
          subtitle={post.description || category?.blurb || undefined}
          coverUrl={post.thumbnail.url}
          backHref={
            category
              ? `/suite/director/feed/${category.slug}`
              : '/suite/director#inspirations'
          }
          backLabel={
            category ? `Back to ${category.label}` : 'Back to Director Inspiration'
          }
        />

        <div className="flex w-full flex-col gap-6 lg:flex-row">
          <div className="min-w-0 flex-1">
            <div
              className="relative w-full overflow-hidden rounded-[16px] bg-[#17181a]"
              style={{ aspectRatio: aspect }}
            >
              {post.contentType === 'video' && post.previewMedia ? (
                <video
                  src={post.previewMedia.url}
                  poster={post.thumbnail.url}
                  controls
                  loop
                  playsInline
                  preload="metadata"
                  className="absolute inset-0 size-full object-contain"
                />
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element -- 媒体域已在 R2，交给浏览器直连 */
                <img
                  src={post.thumbnail.url}
                  alt={title}
                  className="absolute inset-0 size-full object-contain"
                />
              )}
            </div>
          </div>

          <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-[360px]">
            <button
              type="button"
              onClick={() => directFromFeed(post)}
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-linear-to-b from-[#ff8cdc] to-[#ff1ac2] text-[15px] font-bold text-white shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)]"
            >
              Direct this
            </button>

            {post.seed.prompt ? (
              <div className="rounded-[16px] border border-[rgba(211,237,248,0.11)] bg-[#0f1011] p-4">
                <p className="m-0 text-[12px] leading-4 font-semibold tracking-[0.6px] text-white/60 uppercase">
                  Prompt
                </p>
                <p className="m-0 mt-2 text-[13px] leading-5 whitespace-pre-wrap text-white/80">
                  {post.seed.prompt}
                </p>
              </div>
            ) : null}

            {post.creator ? (
              <div className="flex items-center gap-2.5">
                {post.creator.avatarUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- 头像是任意外域 */
                  <img
                    src={post.creator.avatarUrl}
                    alt=""
                    className="size-[30px] rounded-full object-cover"
                  />
                ) : null}
                <span className="text-[13px] font-bold text-white">
                  {post.creator.displayName}
                </span>
              </div>
            ) : null}
          </aside>
        </div>

        {more.length > 0 && category ? (
          <div className={cn('flex w-full flex-col gap-3')}>
            <h2 className="text-[18px] leading-7 font-semibold tracking-[-0.36px] text-white">
              More in {category.label}
            </h2>
            <JustifiedBentoGrid
              posts={more}
              maxRows={1}
              renderItem={(item) => (
                <CommunityPostCard post={item} onDirect={directFromFeed} />
              )}
            />
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
