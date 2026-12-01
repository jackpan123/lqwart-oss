import { Link } from '@/core/i18n/navigation';
import { cn } from '@/shared/lib/utils';

/**
 * `Get Started with Tools` / `Latest AI Models` / `Inspirations`)是**同一个号**:
 * 外壳 48 高、左右各 4 内距、两端对齐;标题 h2 24/700/28、字距 -0.48px;
 * 右侧 `More →` 15px #b0b4ba、悬停转白。`What's New?` 与 `Inspirations` 两行没有 More。
 *
 * 这套数是 2026-09-04 在 `Direct Your Video` / `Viral Seedance 2.5 Presets` 两行上逐层量
 * 出来的,这里只是把那两行各自写死的 class 串原样搬上来 —— 那两行改用本件后**零像素差**;
 * 另外四行(此前 30/600/48、字距 -0.6、外壳 `px-2 md:px-5`,`What's New?` 干脆没有标题)
 * 才是这一批真正的改动。
 *
 * ## 为什么删掉了窄屏那一档
 *
 * 旧版这里挂着 `text-[18px]/22/-0.12` + `px-2 md:px-5` 的窄屏档 —— 那是我们自己编的,
 * viral-presets.tsx 的头注也专门写过「标题行再挂 `md:` 就是两套坐标」。若把断点留在共享件里,
 *
 * 上排不进一行,会折行、把 48 高的外壳撑破一点。这是 2026-09-04 那两行上线时就有的现状,
 */
export function SectionHeading({
  title,
  more,
  onMoreClick,
  className,
}: {
  title: string;
  more?: string;
  /**
   * 点 More 时先做的事(Viral 那行要在导航前 stash 一个 handoff)。
   * 与 `more` 并存而不是二选一:onClick 只管「带什么过去」,href 照常导航,
   * 中键/新标签页才仍落在一个真页面上(handoff.ts 头注的同一条取舍)。
   */
  onMoreClick?: () => void;
  className?: string;
}) {
  return (
    <div
      /* 六行同号的挂钩:测试靠它逐行取到这一行,别拿它当样式钩子。 */
      data-home-section-heading=""
      className={cn(
        'flex h-[48px] w-full items-center justify-between px-[4px]',
        className
      )}
    >
      <h2 className="font-display text-[24px] leading-[28px] font-bold tracking-[-0.48px] text-white">
        {title}
      </h2>
      {more ? (
        <Link
          href={more}
          onClick={onMoreClick}
          className="shrink-0 cursor-pointer text-[15px] leading-5 font-medium whitespace-nowrap text-[#b0b4ba] transition-colors hover:text-white"
        >
          More <span className="font-sans">→</span>
        </Link>
      ) : null}
    </div>
  );
}

/**
 * Title that fades between a white→green gradient and solid green on hover.
 * One element cannot transition from a clipped gradient to a flat colour, so
 * the two states are stacked and cross-faded (the reference does the same).
 */
export function GradientTitle({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <span className={cn('relative block', className)}>
      <span
        className="bg-clip-text text-transparent transition-opacity duration-300 group-hover:opacity-0"
        style={{
          backgroundImage: 'linear-gradient(90deg,#ffffff 0%,#16d866 100%)',
        }}
      >
        {text}
      </span>
      <span
        aria-hidden="true"
        className="absolute inset-0 text-[#16d866] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

/**
 * The reference's green-cornered card border: a gradient sheet that glows at
 * two opposite corners, revealed as a 1.5px rim by an inset cover painted in
 * the card's own background.
 */
export function CornerGlowBorder({
  angles = [135, 315],
  insetBg = '#090a0a',
  className,
}: {
  /** directions of the two corner gradients, in degrees */
  angles?: [number, number];
  /** colour of the cover that masks everything but the rim */
  insetBg?: string;
  className?: string;
}) {
  const [a, b] = angles;
  return (
    <div className={cn('pointer-events-none absolute inset-0', className)}>
      <div
        className="absolute inset-0 rounded-[20px]"
        style={{
          background: [
            'linear-gradient(0deg,rgba(214,225,255,0.02),rgba(214,225,255,0.02))',
            `linear-gradient(${a}deg,rgba(22,216,102,1) 0%,rgba(255,255,255,0.1) 12.15%,rgba(255,255,255,0) 24.09%)`,
            `linear-gradient(${b}deg,rgba(22,216,102,1) 0%,rgba(255,255,255,0.1) 10.82%,rgba(255,255,255,0) 21.46%)`,
          ].join(','),
        }}
      />
      <div
        className="absolute rounded-[18.5px]"
        style={{ inset: '1.5px', background: insetBg }}
      />
    </div>
  );
}
