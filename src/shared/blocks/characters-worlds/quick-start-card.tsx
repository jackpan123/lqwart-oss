'use client';

import { useState } from 'react';
import Image from 'next/image';

import { OaPin, OaUnpin } from '@/shared/blocks/icons/oa';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';

import { CARD_EDGE_HOVER, CARD_EDGE_IDLE } from './edge-gradients';

/**
 * Character / World 两个域首页左面板 Quick Starts 的**同一张卡**。
 *
 * ## 为什么收在 characters-worlds/ 而不是各写各的
 *
 * (`relative group flex flex-col gap-[6px] items-start overflow-clip p-[6px]
 * rounded-[16px] w-full cursor-pointer text-left active:opacity-82
 * transition-opacity duration-200`)、三层渐变描边的角度与色标、`#1a1a1a` 内遮罩
 * 的 `inset:1.5px` / `calc(16px - 1.5px)`、正方图区 `aspect-square bg-[#16181a]
 * rounded-[10px]`、图内右上角那颗 `Pin to sidebar` 钮、图下方那行标题 ——
 * **一个字节都不差**。
 *
 * (`aspect-[3/4]` 整图 + `bg-black/70` 半透明标题条压在图上、没有描边层、
 * 没有钉选钮),两个域并排一看就不是一套东西。这正是 owner 点名的「同一形态
 * 在不同域各写一份就会长歪」——audio 域参考图条与 image/video 分叉是同一个病。
 * 所以卡本体收在这里一份,两个域各自只提供数据。
 *
 * 1. 外框 `rounded-[16px] overflow-clip` —— 只负责裁剪
 * 2. 静态描边层:三段 linear-gradient(底 `rgba(214,225,255,0.02)` + 135°/315°
 *    两道白高光),hover 时整层 opacity → 0
 * 3. hover 描边层:同样三段,高光换品牌粉 `rgb(251,35,194)`
 * 4. **不透明**内遮罩 `#1a1a1a`,四边各内缩 1.5px、radius 14.5px
 *
 * 第 4 层必须不透明:它是把 2/3 层的渐变「削成 1.5px 细边」的那把刀。做成半透明
 * 就糊成一整片,细边直接消失。角度是 135°/315°(入口卡是 150°/340°,两者不通用,
 * 见 image-suite/suite-entry-card.tsx 头注)。
 *
 * ## 与 audio 域工具卡的唯一结构差异
 *
 * 弹「Choose a character」/「Choose a world」/ 三路径选择,选完才带参跳走。
 */

export type SuiteQuickStartCardProps = {
  /** 卡名(图下方那一行,13/600/20,hover 硬切品牌粉)。 */
  title: string;
  /** 正方图区常驻的静态首屏。缺素材时图区留空色块 —— 不拼 URL 不猜文件名。 */
  poster?: string | null;
  /** hover 才挂载的演示片;没有就只留 poster。 */
  video?: string | null;
  badge?: 'new';
  /**
   * 钉选键(= 这张卡真正带你去的那个工具页 href 尾段)。传 null 就不长钉选钮
   * —— 与 pinned-tools 读面「未知 key 静默过滤」同一条纪律:宁可少一颗按钮,
   * 不要钉一个不存在的键。
   */
  pinKey?: string | null;
  /** e2e / 单测选择器,落在**可点的卡面按钮**上。 */
  testId?: string;
  onSelect: () => void;
};

export function SuiteQuickStartCard({
  title,
  poster = null,
  video = null,
  badge,
  pinKey = null,
  testId,
  onSelect,
}: SuiteQuickStartCardProps) {
  const { isPinned, togglePin } = usePinnedTools();
  const [hovering, setHovering] = useState(false);
  const pinned = pinKey ? isPinned(pinKey) : false;

  return (
    // group 挂在 wrapper 而不是可点卡面上:钉选钮是**卡内的第二个按钮**,不能嵌在
    // 第一个按钮里(嵌套交互元素的可访问名会串),但 hover 浮现仍要跟整卡联动。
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

      <button
        type="button"
        data-testid={testId}
        onClick={onSelect}
        className="relative flex w-full cursor-pointer flex-col items-start gap-[6px] !border-0 !bg-transparent p-[6px] text-left"
      >
        <span className="relative block aspect-square w-full shrink-0 overflow-hidden rounded-[10px] bg-[#16181a]">
          {poster && (
            <Image
              src={poster}
              alt=""
              fill
              sizes="180px"
              unoptimized
              className="object-cover"
            />
          )}
          {hovering && video && (
            <video
              src={video}
              poster={poster ?? undefined}
              muted
              loop
              playsInline
              // autoPlay 属性靠不住(见 suite-tool-card.tsx 同款长注):React 只把
              // muted 写成 property 不落 DOM 属性,autoplay 策略可能按「非静音」
              // 拦掉且不重试。ref 里显式置 muted 再手动 play,拒绝时静默回落 poster。
              ref={(el) => {
                if (!el) return;
                el.muted = true;
                void el.play().catch(() => undefined);
              }}
              className="absolute inset-0 size-full object-cover"
            />
          )}
        </span>
        <span className="relative flex w-full shrink-0 flex-col items-start px-[8px] py-[4px]">
          {/* 卡名 13/600/20,hover 直接换品牌粉且**没有 transition-colors** ——*/}
          <span className="font-display w-full truncate text-[13px] leading-[20px] font-semibold text-white group-hover:text-[#fb23c2]">
            {title}
          </span>
        </span>
      </button>

      {/* New 角标贴**卡的左上角**(top-0 left-0),不是内缩的小圆角块:左上跟卡同
          radius 16、右下也 16、其余直角,外加白 30% 描边 + 内发光,字是 12px 粗
          **斜体** #111113 压在 #ffc53d 上。旧版画成 inset-2 的 #ffd66b 圆角块、
          非斜体 —— 位置、底色、字号、字形四处都不对。 */}
      {badge === 'new' && (
        <span className="pointer-events-none absolute top-0 left-0 z-10 flex items-center justify-center rounded-tl-[16px] rounded-br-[16px] border border-white/30 bg-[#ffc53d] px-2 py-1 shadow-[inset_0px_0px_10px_0px_white] backdrop-blur-[6px]">
          <span className="text-xs leading-4 font-bold text-[#111113] italic">
            New
          </span>
        </span>
      )}

      {/* 32×32 黑底钉选钮 —— **真按钮**,不是角标。
          已钉选常驻(实心图钉 + 品牌粉),未钉选平时透明、hover / 聚焦才浮出。

          PINNED TOOLS 实证)。别再把这份用户态当成设计写死成不可点的粉圆点。
          键空间与侧栏 / All Tools / ai-tools 目录共用(键 = 卡真正带你去的那个
          工具页的 href 尾段),所以这里点一下侧栏立刻多一行。

          三个 `bg-*` 都得带 `!`:global.css 的 `button{...}` 是未分层规则,不加
          会被它压掉。 */}
      {pinKey && (
        <button
          type="button"
          aria-label={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
          aria-pressed={pinned}
          onClick={() => togglePin(pinKey)}
          className={`absolute top-[10px] right-[10px] z-10 flex size-8 cursor-pointer items-center justify-center rounded-[8px] !border-0 !bg-black/95 p-[8px] transition-opacity duration-150 hover:!bg-black/60 focus-visible:opacity-100 active:!bg-black/70 ${
            pinned
              ? 'text-[#fb23c2] opacity-100'
              : 'text-white/95 opacity-100 md:opacity-0 md:group-hover:opacity-100'
          }`}
        >
          {pinned ? <OaUnpin size={16} /> : <OaPin size={16} />}
        </button>
      )}
    </div>
  );
}
