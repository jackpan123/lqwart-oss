import { ArrowUpRight } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import type { Post as BlogPostType } from '@/shared/types/blocks/blog';

export type BlogCardLabels = {
  /** 「By {name}」已插好名字的整句 */
  by: (name: string) => string;
  preview: string;
};

/** 卡片媒体区:视频 > 图 > 「Preview」占位。 */
export function BlogCardMedia({
  post,
  previewLabel,
  className,
  sizes,
}: {
  post: BlogPostType;
  previewLabel: string;
  className?: string;
  sizes?: string;
}) {
  if (post.hero_video) {
    return (
      <video
        className={className}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        poster={post.image || undefined}
        aria-label={post.title}
      >
        <source src={post.hero_video} type="video/mp4" />
      </video>
    );
  }
  if (post.image) {
    return (
      <img
        src={post.image}
        alt={post.title || ''}
        className={className}
        loading="lazy"
        decoding="async"
        sizes={sizes}
      />
    );
  }
  return (
    <div className="flex h-full w-full items-center justify-center text-[12px] text-[rgba(255,255,255,0.15)]">
      {previewLabel}
    </div>
  );
}

/**
 * 网格卡:首页分类区块与分类页共用。
 * 圆角 clamp(8px,1.8vw,18px)、底 rgba(214,225,255,.04) hover .15、hover 右下粉色箭头;
 * 日期 11px 35% → 标题 18/24 heading(hover 粉)→ 底行分类芯片 + By 作者。
 */
export function BlogPostCard({
  post,
  categoryTitle,
  labels,
}: {
  post: BlogPostType;
  categoryTitle: string;
  labels: BlogCardLabels;
}) {
  return (
    <Link
      href={post.url || '#'}
      className="blog-card group relative flex h-full cursor-pointer flex-col overflow-hidden bg-[rgba(214,225,255,0.04)] hover:bg-[rgba(214,225,255,0.15)]"
      data-testid="blog-post-card"
    >
      <div className="blog-card-media relative aspect-video w-full overflow-hidden">
        <BlogCardMedia
          post={post}
          previewLabel={labels.preview}
          className="absolute inset-0 h-full w-full object-cover"
          sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
        />
        <div className="blog-card-arrow" aria-hidden="true">
          <ArrowUpRight size={16} />
        </div>
      </div>
      <div className="blog-card-content flex flex-1 flex-col">
        {post.created_at && (
          <span className="mb-[4px] block text-[11px] text-[rgba(255,255,255,0.35)]">
            {post.created_at}
          </span>
        )}
        <div className="mb-[8px]">
          <h3 className="font-display text-[18px] leading-[24px] font-bold text-white transition-colors group-hover:text-[#ff82db]">
            {post.title}
          </h3>
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-x-[10px] gap-y-[6px] pt-[12px]">
          <span className="blog-chip">{categoryTitle}</span>
          {post.author_name && (
            <span className="text-[13px] text-[rgba(255,255,255,0.5)]">
              {labels.by(post.author_name)}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
