'use client';

import { useState } from 'react';
import Image from 'next/image';

import { Link } from '@/core/i18n/navigation';
import { suiteToolMedia } from '@/shared/blocks/ai-tools/assets';
import { OaPin, OaUnpin } from '@/shared/blocks/icons/oa';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';

/**
 * /suite/audio 的 Quick Starts 工具卡(面板 527 宽时 161×195)。
 *
 * ## 为什么 audio 域自带一份,而不是用 image-suite/suite-tool-card
 *
 * 的卡其实是「三层渐变细边 + 不透明内遮罩」的四层叠放。改共用那份 = 顺手动了两个
 *
 * 1. 外框 `rounded-[16px] overflow-clip` —— 只负责裁剪
 * 2. 静态描边层:三段 linear-gradient(底 `rgba(214,225,255,0.02)` + 135°/315°
 *    两道白高光),hover 时整层 opacity → 0
 * 3. hover 描边层:同样三段,高光换成品牌粉 `rgb(251,35,194)`
 * 4. **不透明**内遮罩 `#1a1a1a`,四边各内缩 1.5px、radius 14.5px
 *
 * 第 4 层必须不透明:它是把 2/3 层的渐变「削成 1.5px 细边」的那把刀。做成半透明
 * 高光就会糊成一整片,细边这个效果直接消失(渐变细边三层法踩过的坑)。
 *
 * ## 媒体
 *
 * `{posterUrl, mediaUrl}` 一对)。不预挂 —— 一页 5 张全自动播会在进页那一刻抢
 * 带宽。缺素材时整块退化成纯色块,**不拼 URL 不猜文件名**。
 */

const EDGE_IDLE =
  'linear-gradient(0deg, rgba(214, 225, 255, 0.02), rgba(214, 225, 255, 0.02)), ' +
  'linear-gradient(135deg, rgba(211, 237, 248, 0.11) 0%, rgba(255, 255, 255, 0.1) 6.15%, rgba(255, 255, 255, 0) 20.09%), ' +
  'linear-gradient(315deg, rgba(211, 237, 248, 0.11) 0%, rgba(255, 255, 255, 0.1) 6.82%, rgba(255, 255, 255, 0) 18.46%)';

/** hover 态细边:同角度、同色标,高光换品牌粉。 */
const EDGE_HOVER =
  'linear-gradient(0deg, rgba(214, 225, 255, 0.02), rgba(214, 225, 255, 0.02)), ' +
  'linear-gradient(135deg, rgb(251, 35, 194) 0%, rgba(251, 35, 194, 0.3) 6.15%, rgba(251, 35, 194, 0) 20.09%), ' +
  'linear-gradient(315deg, rgb(251, 35, 194) 0%, rgba(251, 35, 194, 0.3) 6.82%, rgba(251, 35, 194, 0) 18.46%)';

type AudioToolCardProps = {
  /** 卡片跳转目标(audio 域一律带模型段,见 data.ts 的 audioToolHref)。 */
  href: string;
  /** 域页 tool slug —— 同时是钉选键与素材查表键。 */
  slug: string;
  /** 卡名。过长按 CSS 截断,**不改文案**。 */
  label: string;
};

export function AudioToolCard({ href, slug, label }: AudioToolCardProps) {
  const { isPinned, togglePin } = usePinnedTools();
  const [hovering, setHovering] = useState(false);
  const media = suiteToolMedia(slug);
  const pinned = isPinned(slug);

  return (
    // group 挂在 wrapper 而不是 Link 上:钉选按钮是真按钮,必须在 <a> 外面
    // (嵌套交互元素的可访问名会串,e2e 曾为此红过),但 hover 浮现仍要跟整卡联动。
    <div
      className="group relative w-full overflow-clip rounded-[16px] transition-opacity duration-200 active:opacity-[0.82]"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] group-hover:opacity-0"
        style={{ backgroundImage: EDGE_IDLE }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ backgroundImage: EDGE_HOVER }}
      />
      {/* 内遮罩:每边内缩 1.5px、radius 14.5px。数值直接来自实测 rect 差
          (161×195 的卡,遮罩 158×192 且左上各偏 2px)。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#1a1a1a]"
      />

      <Link
        href={href}
        className="relative flex w-full flex-col items-start gap-[6px] p-[6px] text-left"
      >
        <span className="relative block aspect-square w-full shrink-0 overflow-hidden rounded-[10px] bg-[#16181a]">
          {media ? (
            <>
              <Image
                src={media.poster}
                alt=""
                fill
                sizes="161px"
                unoptimized
                className="object-cover"
              />
              {hovering ? (
                <video
                  src={media.video}
                  poster={media.poster}
                  autoPlay
                  muted
                  loop
                  playsInline
                  className="absolute inset-0 size-full object-cover"
                />
              ) : null}
            </>
          ) : null}
        </span>
        <span className="relative flex w-full shrink-0 flex-col items-start px-[8px] py-[4px]">
          {/* 卡名:13/600/20,hover 直接换成品牌粉 —— **没有 transition-colors**。
              规格那串就是硬切,和描边层的淡入不同步是
              卡名 computed fontFamily 就是它(规格里的 font-bricolage-grotesque),
              这是本页少数几处真该用展示体的地方,别当成 base 规则误伤删掉。 */}
          <span className="font-display w-full truncate text-[13px] leading-[20px] font-semibold text-white group-hover:text-[#fb23c2]">
            {label}
          </span>
        </span>
      </Link>

      {/* 32×32 黑底钉选钮:已钉选常驻(实心图钉),未钉选平时透明、hover / 聚焦
          才浮出(线性图钉)。未登录点它弹登录框(togglePin 内建语义)。

          `absolute inset-0 flex items-start justify-end p-[4px]` 落点等价。

          键空间与 image/video 两域**共用**(键 = tool slug):同一个
          PinnedToolsProvider,这里点一下,侧栏与 All Tools 面板同步变。

          常态 .95 → hover .6 → 按下 .7,也就是**指上去反而变透**、底图透出来。
          只有 opacity 有 150ms 过渡,底色是硬切(规格那串只写了
          `transition-opacity duration-150`),别顺手加 transition-colors。
          三个 `bg-*` 都得带 `!`:global.css:44-46 的 `button{...}` 是**未分层**
          规则,不加就被它压掉;而 hover/active 变体自带更高特异性,能盖住常态的
          `!bg-black/95`(已用 tailwind v4.1 实编译核过)。 */}
      <button
        type="button"
        aria-label={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
        aria-pressed={pinned}
        onClick={() => togglePin(slug)}
        className={`absolute top-[10px] right-[10px] z-10 flex size-8 cursor-pointer items-center justify-center rounded-[8px] !border-0 !bg-black/95 p-[8px] text-white/95 transition-opacity duration-150 hover:!bg-black/60 focus-visible:opacity-100 active:!bg-black/70 ${
          pinned
            ? 'opacity-100'
            : 'opacity-100 md:opacity-0 md:group-hover:opacity-100'
        }`}
      >
        {pinned ? <OaUnpin size={16} /> : <OaPin size={16} />}
      </button>
    </div>
  );
}
