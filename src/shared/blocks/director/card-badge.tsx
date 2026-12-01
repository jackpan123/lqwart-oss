/**
 * 四角非对称圆角是这枚徽标的识别特征:默认「左下 8 / 右上 8,另两角 2」,
 * 挂在缩略图右下角时由调用方覆写成「左上 12 / 右下 12」。我们之前写的是
 * 统一 `rounded-[6px]` + `#d3f36b` + 11px semibold,颜色/字号/字重/圆角
 * 四样全不同。
 */
import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

export function CardBadge({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'flex h-[24px] items-center justify-center px-[6px] py-[3px]',
        'rounded-tl-[2px] rounded-tr-[8px] rounded-br-[2px] rounded-bl-[8px]',
        'font-display bg-[#bfff40] text-[12px] leading-[16px] font-bold text-black',
        'shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.2)]',
        className
      )}
    >
      {children}
    </span>
  );
}
