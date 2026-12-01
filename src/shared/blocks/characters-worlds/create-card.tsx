'use client';

/**
 * 卡面是三层叠出来的「渐变描边」:底层(默认态)两角微亮的白色渐变、第二层
 * (hover 态)同构的品红渐变做淡入淡出、第三层是内缩 1.5px 的 #1a1a1a 实心块 ——
 * 于是只有 1.5px 的边缘露出渐变,hover 时两角泛粉。按钮本身的
 * `bg-[rgba(216,244,246,0.04)]` 给描边一层底色,不是装饰。
 *
 * 文案 12/500 灰,hover 与 ⊕ 一起变品红。All 视图是正方形,Worlds 筛选网格里
 */
import { isToolAvailable } from '@/config/tools/availability';
import { OaPlusCircleFill } from '@/shared/blocks/icons/oa';
import { cn } from '@/shared/lib/utils';

import { createIconUrl, type CwSection } from './data';
/* 描边渐变与 Quick Start 卡是同一档(135°/315°),收在 edge-gradients.ts 一份
   —— 此前两处各抄了一遍,连 rgba 里的空格都不一样。 */
import { CARD_EDGE_HOVER, CARD_EDGE_IDLE } from './edge-gradients';

export function CreateCard({
  section,
  aspect = 'square',
  onClick,
}: {
  section: CwSection;
  /** All 视图与角色类网格 = 正方形;Worlds 筛选网格 = 7:5(与世界卡同画幅)。 */
  aspect?: 'square' | 'wide';
  onClick: () => void;
}) {
  if (section.kind === 'world' && !isToolAvailable('create-world')) return null;
  const icon = createIconUrl(section);
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`cw-create-${section.key}`}
      className={cn(
        'group relative flex w-full cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-[16px] bg-[rgba(216,244,246,0.04)] p-1.5 transition-colors active:opacity-[0.82]',
        aspect === 'square' ? 'aspect-square' : 'aspect-[7/5]'
      )}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] group-hover:opacity-0"
        style={{ backgroundImage: CARD_EDGE_IDLE }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ backgroundImage: CARD_EDGE_HOVER }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-[1.5px] rounded-[14.5px] bg-[#1a1a1a]"
      />
      <span className="relative size-10">
        {icon && (
          // eslint-disable-next-line @next/next/no-img-element -- R2 上的固定小图,不走优化管线
          <img
            src={icon}
            alt=""
            draggable={false}
            className="size-full object-contain drop-shadow-2xl"
          />
        )}
      </span>
      <span className="relative flex min-w-0 items-center justify-center gap-[3px]">
        <span className="truncate text-center text-[12px] leading-4 font-medium tracking-[0.05px] text-[#b0b4ba] transition-colors group-hover:text-[#fb23c2]">
          {section.createLabel}
        </span>
        <OaPlusCircleFill
          size={16}
          className="shrink-0 text-[#b0b4ba] transition-colors group-hover:text-[#fb23c2]"
        />
      </span>
    </button>
  );
}
