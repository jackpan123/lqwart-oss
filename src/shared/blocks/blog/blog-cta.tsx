import { Link } from '@/core/i18n/navigation';

import { BLOG_ASSETS, BLOG_CONTAINER } from './categories';

/**
 * 三种页页脚前的 CTA:圆角 24 背景图卡,h2 32/48/56,副文 18/28 75% 白,
 * 白钮 h48 → /home。
 */
export function BlogCta({
  title,
  body,
  button,
}: {
  title: string;
  body: string;
  button: string;
}) {
  return (
    <section
      id="cta"
      className="py-[48px] md:py-[72px] lg:py-[88px]"
      data-testid="blog-cta"
    >
      <div className={BLOG_CONTAINER}>
        <div
          className="relative overflow-hidden rounded-[24px] border border-[rgba(255,255,255,0.12)] px-[32px] py-[80px] text-center md:px-[80px] md:py-[120px] lg:py-[140px]"
          style={{
            background: `url('${BLOG_ASSETS.ctaBg}') center/cover no-repeat`,
          }}
        >
          <h2 className="font-display mb-[20px] text-[32px] leading-[40px] font-bold tracking-[-0.03em] text-white md:text-[48px] md:leading-[56px] lg:text-[56px] lg:leading-[64px]">
            {title}
          </h2>
          <p className="mx-auto mb-[40px] max-w-[560px] text-[18px] leading-[28px] text-[rgba(255,255,255,0.75)]">
            {body}
          </p>
          <Link
            href="/home"
            className="inline-flex h-[48px] items-center justify-center rounded-[12px] bg-white px-[32px] text-[15px] font-semibold text-[#0a0a0a] transition-colors hover:bg-[rgba(255,255,255,0.9)]"
          >
            {button}
          </Link>
        </div>
      </div>
    </section>
  );
}
