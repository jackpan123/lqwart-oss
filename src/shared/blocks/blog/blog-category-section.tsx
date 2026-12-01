import { ChevronRight } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import type { Post as BlogPostType } from '@/shared/types/blocks/blog';

import { BlogPostCard, type BlogCardLabels } from './blog-post-card';
import { BLOG_CONTAINER } from './categories';

/** 首页分类区块 / 分类页网格共用的 4 列网格。 */
export function BlogPostGrid({
  posts,
  categoryTitleOf,
  labels,
}: {
  posts: BlogPostType[];
  categoryTitleOf: (post: BlogPostType) => string;
  labels: BlogCardLabels;
}) {
  return (
    <div
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
      data-testid="blog-post-grid"
    >
      {posts.map((post) => (
        <BlogPostCard
          key={post.slug}
          post={post}
          categoryTitle={categoryTitleOf(post)}
          labels={labels}
        />
      ))}
    </div>
  );
}

/**
 * 首页分类区块:h2 + 「View All ›」胶囊 + 最新 4 篇的 4 列网格。
 * 「未分类」区没有分类页,不带 View All。
 */
export function BlogCategorySection({
  anchor,
  title,
  viewAllHref,
  viewAllLabel,
  posts,
  categoryTitle,
  labels,
}: {
  anchor: string;
  title: string;
  viewAllHref?: string;
  viewAllLabel: string;
  posts: BlogPostType[];
  categoryTitle: string;
  labels: BlogCardLabels;
}) {
  if (posts.length === 0) return null;
  return (
    <section
      id={anchor}
      className="py-[32px] md:py-[40px]"
      style={{ scrollMarginTop: 180 }}
      data-testid={`blog-section-${anchor}`}
    >
      <div className={BLOG_CONTAINER}>
        <div className="mb-[24px] flex items-center justify-between gap-[16px]">
          <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] md:text-[28px]">
            {title}
          </h2>
          {viewAllHref && (
            <Link
              href={viewAllHref}
              className="inline-flex h-[30px] shrink-0 items-center gap-[4px] rounded-full border border-[rgba(255,255,255,0.15)] px-[14px] text-[12px] font-medium text-[rgba(255,255,255,0.45)] transition-colors hover:border-[rgba(255,255,255,0.35)] hover:text-white"
            >
              {viewAllLabel}
              <ChevronRight size={12} />
            </Link>
          )}
        </div>
        <BlogPostGrid
          posts={posts}
          categoryTitleOf={() => categoryTitle}
          labels={labels}
        />
      </div>
    </section>
  );
}
