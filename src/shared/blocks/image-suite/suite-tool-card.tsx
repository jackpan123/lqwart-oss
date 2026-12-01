'use client';

import { useState } from 'react';
import Image from 'next/image';

import { Link } from '@/core/i18n/navigation';
import {
  suiteToolMedia,
  type ToolCardMedia,
} from '@/shared/blocks/ai-tools/assets';
import {
  CARD_EDGE_HOVER,
  CARD_EDGE_IDLE,
} from '@/shared/blocks/characters-worlds/edge-gradients';
import { OaPin, OaUnpin } from '@/shared/blocks/icons/oa';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';

/**
 * 现役调用方:/suite/image、/suite/video 两个域首页,以及 /suite/ai-tools
 * `MediaHome`、`CharacterHome`、`WorldHome`、`AudioHome` 与 ai-tools 页的
 * Pinned tab 全都渲染 `HomeCard`),所以这里必须只有一份。
 *
 * 旧版是「`p-[1.5px]` 外框套 `#1a1a1a` 卡面」,没有渐变细边、封面 hover 会
 * `HomeCard` 原始 DOM)是:
 *
 * ```
 * relative group flex flex-col gap-[6px] items-start overflow-clip
 * p-[6px] rounded-[16px] w-full cursor-pointer text-left
 * active:opacity-82 transition-opacity duration-200
 *   ├ GradientBorder(两层渐变 + inset:1.5px 的 #1a1a1a 遮罩,hover 换品牌粉)
 *   ├ div.relative.aspect-square.bg-[#16181a].rounded-[10px]  ← 封面(无缩放)
 *   │   └ div.absolute.inset-0.flex.items-start.justify-end.p-[4px] → 钉选钮
 *   ├ New 角标(absolute top-0 left-0,贴卡角)
 *   └ p.font-bricolage-grotesque.font-semibold.text-[13px].leading-[20px]
 *       .group-hover:text-text-icon-brand-default-2                ← 标题
 * ```
 *
 * 这个形态在仓库里其实已经对过三次(audio-suite/suite-tool-card、
 * characters-worlds/quick-start-card),只有这份现役卡一直是老形态 —— 正是
 * owner 点名的「同一形态各写一份就会长歪」。audio 域那份的头注说「改共用那份
 * = 顺手动了两个已上线域的视觉,回归风险摆在那」,所以当时另起了一份;这一轮
 * 把风险直接兑现掉:共用这份改对,audio 域那份可以并进来(它是 `<Link>`,与
 * 本文件同构,只差 `sizes`)。
 *
 * 1. 外框 `rounded-[16px] overflow-clip` —— 只负责裁剪
 * 2. 静态描边层:三段 linear-gradient(底 `rgba(214,225,255,0.02)` + 135°/315°
 *    两道白高光),hover 时整层 opacity → 0
 * 3. hover 描边层:同角度同色标,高光换品牌粉 `rgb(251,35,194)`
 * 4. **不透明**内遮罩 `#1a1a1a`,四边各内缩 1.5px、radius 14.5px
 *
 * 第 4 层必须不透明:它是把 2/3 层的渐变「削成 1.5px 细边」的那把刀。做成半透明
 * 就糊成一整片,细边直接消失。两串渐变收在
 * `characters-worlds/edge-gradients.ts`(135°/315° 这一档的公共家),本文件不再
 * 抄一份;入口卡那档是 150°/340°,见 suite-entry-card.tsx 头注,两组数字不通用。
 *
 * ## 媒体
 *
 * `{posterUrl, mediaUrl}` 一对,且 `MediaPlaceholder` 的 `videoPlayback` 就是
 * `"lazy-hover"`)。不预挂 —— 目录页一屏 30+ 张,全量自动播会在进页那一刻抢光
 * 带宽。缺素材时整块退化成纯色块,**不拼 URL 不猜文件名**(#102 教训)。
 */

type SuiteToolCardProps = {
  /** 卡片跳转目标(图像域可能带模型段,视频域一律裸路由)。 */
  href: string;
  /** 钉选键。域页传 tool slug,目录页传 href 尾段 —— 两处落同一个键空间。 */
  slug: string;
  /** 卡名。过长按 CSS 截断(`Replace Backgro...`),**不改文案**。 */
  label: string;
  /**
   * 封面/演示片。不传就按 `slug` 走域页那张反查表 —— 目录页的派生卡
   * (Character Image / Talking Video …)的素材键与 suite slug 不是一对一,
   * 只能由调用方直接把查好的一对递进来。
   */
  media?: ToolCardMedia | null;
  isNew?: boolean;
};

export function SuiteToolCard({
  href,
  slug,
  label,
  media,
  isNew = false,
}: SuiteToolCardProps) {
  const { isPinned, togglePin } = usePinnedTools();
  const [hovering, setHovering] = useState(false);
  const cover = media === undefined ? suiteToolMedia(slug) : media;
  const pinned = isPinned(slug);

  return (
    // group/relative 在 wrapper 上而不是 Link 上:钉选按钮是真按钮,必须在 <a>
    // 外(嵌套交互元素的可访问名会串,e2e 曾为此红过),但 hover 浮现仍要跟整卡
    // 联动。hover 态也挂这一层 —— 与 CSS 的 group-hover 覆盖范围对齐。
    <div
      className="group relative w-full overflow-clip rounded-[16px] transition-opacity duration-200 active:opacity-[0.82]"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] group-hover:opacity-0"
        style={{ backgroundImage: CARD_EDGE_IDLE }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ backgroundImage: CARD_EDGE_HOVER }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#1a1a1a]"
      />

      <Link
        href={href}
        className="relative flex w-full flex-col items-start gap-[6px] p-[6px] text-left"
      >
        <span className="relative block aspect-square w-full shrink-0 overflow-hidden rounded-[10px] bg-[#16181a]">
          {cover ? (
            <>
              <Image
                src={cover.poster}
                alt=""
                fill
                sizes="180px"
                unoptimized
                className="object-cover"
              />
              {hovering ? (
                <video
                  src={cover.video}
                  poster={cover.poster}
                  muted
                  loop
                  playsInline
                  /*
                   * autoPlay 属性靠不住(2026-08-19 生产实锤:三个域的卡
                   * hover 后 video 挂载、readyState=4、却恒 paused):React
                   * 只把 muted 写成 property 不落 DOM 属性,浏览器 autoplay
                   * 策略检查的时序里可能按「非静音」拦掉,且拦掉后不重试。
                   * ref 里显式置 muted 再手动 play —— 拒绝时静默,poster
                   * 仍在,只是不动。
                   */
                  ref={(el) => {
                    if (!el) return;
                    el.muted = true;
                    void el.play().catch(() => undefined);
                  }}
                  className="absolute inset-0 size-full object-cover"
                />
              ) : null}
            </>
          ) : null}
        </span>
        <span className="relative flex w-full shrink-0 flex-col items-start px-[8px] py-[4px]">
          {/* 卡名 13/600/20,hover 直接换品牌粉且**没有 transition-colors** ——
              `font-bricolage-grotesque`)。 */}
          <span className="font-display w-full truncate text-[13px] leading-[20px] font-semibold text-white group-hover:text-[#fb23c2]">
            {label}
          </span>
        </span>
      </Link>

      {/* New 角标贴**卡的左上角**(top-0 left-0),不是内缩的小圆角块:左上跟卡同
          radius 16、右下也 16、其余直角,外加白 30% 描边 + 内发光,字是 12px 粗*/}
      {isNew ? (
        <span className="pointer-events-none absolute top-0 left-0 z-10 flex items-center justify-center rounded-tl-[16px] rounded-br-[16px] border border-white/30 bg-[#ffc53d] px-2 py-1 shadow-[inset_0px_0px_10px_0px_white] backdrop-blur-[6px]">
          <span className="text-xs leading-4 font-bold text-[#111113] italic">
            New
          </span>
        </span>
      ) : null}

      {/* 32×32 黑底钉选钮:已钉选常驻(实心图钉 + **品牌粉**),未钉选平时透明、
          hover / 聚焦才浮出(线性图钉)。未登录点它弹登录框(togglePin 内建语义)。

          `isPinned ? "text-text-icon-brand-default-2" : "text-text-icon-fixed-white-high-contrast"`
          (token 值 #fb23c2 / #ffffff),而默认钉选是四件套,目录页一进去就有四张
          卡带角标 —— 白粉之差是并排一眼能看见的。

          `absolute inset-0 flex items-start justify-end p-[4px]` 落点等价。

          三个 `bg-*` 都得带 `!`:global.css 的 `button{...}` 是未分层规则,不加
          会被它压掉;hover/active 变体自带更高特异性,能盖住常态的 `!bg-black/95`。 */}
      <button
        type="button"
        aria-label={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
        aria-pressed={pinned}
        onClick={() => togglePin(slug)}
        className={`absolute top-[10px] right-[10px] z-10 flex size-8 cursor-pointer items-center justify-center rounded-[8px] !border-0 !bg-black/95 p-[8px] transition-opacity duration-150 hover:!bg-black/60 focus-visible:opacity-100 active:!bg-black/70 ${
          pinned
            ? 'text-[#fb23c2] opacity-100'
            : 'text-white/95 opacity-100 md:opacity-0 md:group-hover:opacity-100'
        }`}
      >
        {pinned ? <OaUnpin size={16} /> : <OaPin size={16} />}
      </button>
    </div>
  );
}
