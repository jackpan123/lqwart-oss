/**
 * 卡片描边两片:常驻的上下内高光 + hover 才淡入的粉色渐变边。
 *
 * `border`,是「2px padding + mask 挖空内容盒」的老办法 —— 这样圆角
 */
import type { CSSProperties } from 'react';

import { cn } from '@/shared/lib/utils';

export const HOVER_GRADIENT_BORDER_STYLE: CSSProperties = {
  padding: '2px',
  background: 'linear-gradient(150deg, #FFCBEF 0%, #FB23C2 100%)',
  WebkitMask:
    'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  WebkitMaskComposite: 'xor',
  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  maskComposite: 'exclude',
};

/**
 * 挂在 `group/card` 卡壳的最后。`hoverTarget` 区分两种卡:
 * 小卡是 `group-focus-visible/card`(整卡是 button,键盘聚焦才亮),
 * 大卡是 `group-focus-within/card`(卡里还有个 Try Now 真按钮)。
 */
export function CardRim({
  hoverTarget = 'focus-visible',
}: {
  hoverTarget?: 'focus-visible' | 'focus-within';
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[16px] shadow-[inset_0px_-1px_0px_0px_rgba(217,237,254,0.15),inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]"
      />
      <span
        aria-hidden="true"
        style={HOVER_GRADIENT_BORDER_STYLE}
        className={cn(
          'pointer-events-none absolute inset-0 overflow-hidden rounded-[16px] opacity-0 transition-opacity duration-200 ease-out group-hover/card:opacity-100',
          hoverTarget === 'focus-within'
            ? 'group-focus-within/card:opacity-100'
            : 'group-focus-visible/card:opacity-100'
        )}
      />
    </>
  );
}
