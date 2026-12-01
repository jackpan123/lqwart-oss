import { ArrowUpRight } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import type { Post as BlogPostType } from '@/shared/types/blocks/blog';

import { BlogCardMedia, type BlogCardLabels } from './blog-post-card';
import { BLOG_CONTAINER } from './categories';

/**
 * Featured 区:左一张 16:9 大卡(视频 / 图 + 底部渐变覆盖层),
 */
export function BlogFeatured({
  posts,
  heading,
  featuredTag,
  labels,
}: {
  posts: BlogPostType[];
  heading: string;
  featuredTag: string;
  labels: BlogCardLabels;
}) {
  const [big, ...side] = posts;
  if (!big) return null;

  return (
    <section
      id="featured"
      className="pt-[32px] pb-[64px] md:pb-[88px]"
      style={{ scrollMarginTop: 180 }}
      data-testid="blog-featured"
    >
      <div className={BLOG_CONTAINER}>
        <h2 className="font-display mb-[24px] text-[22px] font-bold tracking-[-0.02em] md:text-[28px]">
          {heading}
        </h2>
        <div className="flex flex-col gap-[20px] md:flex-row">
          <Link
            href={`${big.url}?ref=featured`}
            className="group relative block aspect-video shrink-0 overflow-hidden rounded-[clamp(8px,1.8vw,18px)] md:flex-1"
          >
            <BlogCardMedia
              post={big}
              previewLabel={labels.preview}
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
              sizes="(min-width: 768px) 50vw, 100vw"
            />
            <div className="blog-card-arrow" aria-hidden="true">
              <ArrowUpRight size={16} />
            </div>
            <div
              className="absolute right-0 bottom-0 left-0 flex flex-col gap-[6px] p-[20px] md:p-[24px]"
              style={{
                background:
                  'linear-gradient(0deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.4) 60%, transparent 100%)',
              }}
            >
              {big.created_at && (
                <span className="text-[11px] text-[rgba(255,255,255,0.5)]">
                  {big.created_at}
                </span>
              )}
              <h3 className="font-display text-[20px] leading-[26px] font-bold tracking-[-0.02em] text-white transition-colors group-hover:text-[#ff82db] md:text-[24px] md:leading-[30px]">
                {big.title}
              </h3>
              {big.description && (
                <p className="line-clamp-2 text-[14px] leading-[22px] text-[rgba(255,255,255,0.65)]">
                  {big.description}
                </p>
              )}
              <div className="mt-[4px] flex flex-wrap items-center gap-x-[10px] gap-y-[6px]">
                <span className="blog-chip">{featuredTag}</span>
                {big.author_name && (
                  <span className="text-[13px] text-[rgba(255,255,255,0.4)]">
                    {labels.by(big.author_name)}
                  </span>
                )}
              </div>
            </div>
          </Link>

          {side.length > 0 && (
            <div className="flex flex-1 flex-col gap-[20px]">
              {side.map((post) => (
                <Link
                  key={post.slug}
                  href={`${post.url}?ref=featured`}
                  className="group relative flex flex-row overflow-hidden rounded-[16px] bg-[rgba(214,225,255,0.04)] transition-colors hover:bg-[rgba(214,225,255,0.15)]"
                >
                  <div className="blog-card-arrow" aria-hidden="true">
                    <ArrowUpRight size={16} />
                  </div>
                  <div className="relative aspect-video w-[45%] shrink-0 overflow-hidden rounded-[12px]">
                    <BlogCardMedia
                      post={post}
                      previewLabel={labels.preview}
                      className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                      sizes="(min-width: 768px) 25vw, 45vw"
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col p-[16px] md:p-[20px]">
                    {post.created_at && (
                      <span className="mb-[4px] text-[11px] text-[rgba(255,255,255,0.35)]">
                        {post.created_at}
                      </span>
                    )}
                    <h3 className="font-display mb-[6px] line-clamp-2 text-[15px] leading-[20px] font-bold tracking-[-0.01em] text-white transition-colors group-hover:text-[#ff82db] md:text-[17px] md:leading-[23px]">
                      {post.title}
                    </h3>
                    {post.description && (
                      <p className="line-clamp-2 text-[13px] leading-[20px] text-[rgba(255,255,255,0.45)]">
                        {post.description}
                      </p>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-x-[10px] gap-y-[6px] pt-[10px]">
                      <span className="blog-chip">{featuredTag}</span>
                      {post.author_name && (
                        <span className="text-[13px] text-[rgba(255,255,255,0.4)]">
                          {labels.by(post.author_name)}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
