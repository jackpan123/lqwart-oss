import { BLOG_ASSETS, BLOG_CONTAINER } from './categories';

/**
 * 博客首页 hero:背景图 + 55% 黑遮罩 + 底部 40% 渐变到 #0B090C;
 * 眉题 16px 斜体 60% 白;h1 两行 48/64/80 渐变字色;副标 15px 65% 白。
 * `id="hero"` 是吸顶胶囊「All」的锚点(scroll-margin 只留顶栏高度)。
 */
export function BlogHero({
  eyebrow,
  titleLine1,
  titleLine2,
  subtitle,
}: {
  eyebrow: string;
  titleLine1: string;
  titleLine2: string;
  subtitle: string;
}) {
  return (
    <section
      id="hero"
      className="relative overflow-hidden pt-[60px] pb-[60px] md:pt-[80px] md:pb-[80px]"
      style={{ scrollMarginTop: 80 }}
    >
      <div className="absolute inset-0">
        <img
          src={BLOG_ASSETS.heroBg}
          alt=""
          className="h-full w-full object-cover"
          loading="eager"
          decoding="async"
        />
      </div>
      <div className="absolute inset-0 bg-[rgba(0,0,0,0.55)]" />
      <div
        className="absolute inset-x-0 bottom-0 h-[40%]"
        style={{
          background: 'linear-gradient(0deg, #0B090C 0%, transparent 100%)',
        }}
      />
      <div className={`${BLOG_CONTAINER} relative z-10 text-center`}>
        <span className="mb-[12px] block text-[16px] font-medium text-[rgba(255,255,255,0.6)] italic">
          {eyebrow}
        </span>
        <h1 className="blog-hero-title font-display mb-[16px] text-[48px] leading-[52px] font-bold tracking-[-0.03em] md:text-[64px] md:leading-[68px] lg:text-[80px] lg:leading-[84px]">
          {titleLine1}
          <br />
          {titleLine2}
        </h1>
        <p className="text-[15px] text-[rgba(255,255,255,0.65)]">{subtitle}</p>
      </div>
    </section>
  );
}
