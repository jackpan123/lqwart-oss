import {
  RiClaudeFill,
  RiGeminiFill,
  RiOpenaiFill,
  RiPerplexityFill,
  RiSparklingFill,
} from 'react-icons/ri';

import { Link } from '@/core/i18n/navigation';
import type { Post as BlogPostType } from '@/shared/types/blocks/blog';

import { BlogBreadcrumb } from './blog-breadcrumb';
import { BLOG_CONTAINER } from './categories';

export type SummarizeLabels = {
  summarizeWith: string;
  /** 预填给 AI 的提示词(已把文章 URL 插好) */
  prompt: string;
};

/** 「Summarize with」五个目标:各家的 URL 预填参数,新开标签。 */
export function summarizeTargets(prompt: string) {
  const q = encodeURIComponent(prompt);
  return [
    {
      name: 'ChatGPT',
      href: `https://chat.openai.com/?q=${q}`,
      Icon: RiOpenaiFill,
    },
    {
      name: 'Perplexity',
      href: `https://www.perplexity.ai/search/new/?q=${q}`,
      Icon: RiPerplexityFill,
    },
    {
      name: 'Claude',
      href: `https://claude.ai/new?q=${q}`,
      Icon: RiClaudeFill,
    },
    {
      name: 'Gemini',
      href: `https://www.google.com/search?udm=50&aep=11&q=${q}`,
      Icon: RiGeminiFill,
    },
    // Remix 图标包没有 Grok 标,用「闪光」占位(与仓库其余处同一图标包,不再多引一份 .d.ts)。
    { name: 'Grok', href: `https://grok.com/?q=${q}`, Icon: RiSparklingFill },
  ];
}

/**
 * 文章页头:面包屑 → 分类眉题 → h1(左对齐 max-w 800)→
 * 作者行(首字母圆头像 + 名字 · 日期 · N min read)+ 右侧 Summarize with 胶囊。
 */
export function BlogPostHeader({
  post,
  crumbs,
  categoryTitle,
  categoryHref,
  readLabel,
  summarize,
}: {
  post: BlogPostType;
  crumbs: { label: string; href?: string }[];
  categoryTitle: string;
  categoryHref?: string;
  readLabel: string;
  summarize: SummarizeLabels;
}) {
  const initial = (post.author_name || 'L').trim().charAt(0).toUpperCase();
  const targets = summarizeTargets(summarize.prompt);

  return (
    <section className="pt-[48px] pb-[40px] md:pt-[64px] lg:pt-[80px]">
      <div className={BLOG_CONTAINER}>
        <BlogBreadcrumb items={crumbs} className="mb-[32px]" />
        <div>
          {categoryHref ? (
            <Link
              href={categoryHref}
              className="mb-[12px] block text-[11px] font-bold tracking-[0.08em] text-[#ff82db] uppercase hover:text-[#ffc0eb]"
            >
              {categoryTitle}
            </Link>
          ) : (
            <span className="mb-[12px] block text-[11px] font-bold tracking-[0.08em] text-[#ff82db] uppercase">
              {categoryTitle}
            </span>
          )}
          <h1 className="font-display mb-[20px] max-w-[800px] text-[32px] leading-[40px] font-bold tracking-[-0.03em] md:text-[44px] md:leading-[52px] lg:text-[52px] lg:leading-[60px]">
            {post.title}
          </h1>
          <div className="flex flex-col gap-[16px] md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-[16px] text-[14px] text-[rgba(255,255,255,0.45)]">
              <div className="flex items-center gap-[8px]">
                {post.author_image ? (
                  <img
                    src={post.author_image}
                    alt=""
                    className="h-[32px] w-[32px] rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-[32px] w-[32px] items-center justify-center rounded-full bg-[rgba(255,255,255,0.08)] text-[12px] font-bold text-[rgba(255,255,255,0.5)]">
                    {initial}
                  </div>
                )}
                {post.author_name && <span>{post.author_name}</span>}
              </div>
              {post.created_at && <span>{post.created_at}</span>}
              {post.created_at && readLabel && <span>·</span>}
              {readLabel && <span>{readLabel}</span>}
            </div>
            <div
              className="blog-no-scrollbar flex h-[40px] max-w-full items-center gap-[16px] overflow-x-auto rounded-[12px] border border-[rgba(255,255,255,0.12)] bg-[rgba(34,197,94,0.08)] px-[20px]"
              data-testid="blog-summarize"
            >
              <span className="text-[12px] whitespace-nowrap text-white">
                {summarize.summarizeWith}
              </span>
              {targets.map(({ name, href, Icon }) => (
                <a
                  key={name}
                  href={href}
                  target="_blank"
                  rel="noopener"
                  className="flex items-center gap-[5px] text-[12px] font-medium whitespace-nowrap text-white transition-colors hover:text-[#ff82db]"
                >
                  <Icon size={16} className="opacity-90" aria-hidden="true" />
                  {name}
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
