'use client';

/**
 * 两处此前做错的地方:
 *    Preview/Export 六个钮都没传 variant,一律带 `bg-background-neutral-soft`
 *    的底 + 1px 内高光,顶栏因此是"一排芯片"而不是一排裸图标。
 * 2. **tooltip 走 Radix**(`side="top" sideOffset={6}`,300ms 延迟),而且
 *    `aria-label` 缺省回落到 tooltip 文案。我们此前只在 disabled 时给了原生
 *    `title` —— 可用时反而什么提示都没有。
 *
 * `aria-label="Send feedback"` 那颗钮)。
 */
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';

import { cn } from '@/shared/lib/utils';

import { radialHighlight } from './director-topbar-tokens';

const BASE = cn(
  'relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2',
  'text-xs leading-4 tracking-[0.05px] font-medium whitespace-nowrap',
  'cursor-pointer disabled:cursor-not-allowed outline-none',
  'disabled:text-[#d9edff5c]'
);

const SOFT = cn(
  'bg-[#ddeaf814] hover:bg-[#d3edf81c] active:bg-[#d9edfe26]',
  'text-[#edeef0] shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
  'disabled:bg-[#ddeaf814] disabled:shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
  radialHighlight('48-130'),
  'active:before:opacity-100 disabled:before:opacity-0'
);

/**
 * 余下的 props 一律**原样落到 `<button>` 上**,ref 也是 —— 这颗钮要能直接当
 * Radix 的 `asChild` 触发器用(下拉/浮层会往上挂 `aria-expanded`、
 * `data-state`、`onPointerDown` 等一串);吞掉它们的话浮层就打不开了。
 */
export type DirectorToolButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> & {
  icon?: ReactNode;
  children?: ReactNode;
  tooltip?: string;
};

export const DirectorToolButton = forwardRef<
  HTMLButtonElement,
  DirectorToolButtonProps
>(function DirectorToolButton(
  { icon, children, tooltip, className, 'aria-label': ariaLabel, ...rest },
  ref
) {
  const button = (
    <button
      ref={ref}
      type="button"

      aria-label={ariaLabel ?? tooltip}
      {...rest}
      className={cn(BASE, SOFT, className)}
    >
      {icon}
      {children}
    </button>
  );

  if (!tooltip) return button;

  return (
    <Tooltip.Provider delayDuration={300} skipDelayDuration={100}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={6}
            className={cn(
              'z-50 rounded-md px-2 py-1',
              'bg-[#1b1d1f] border border-[#d6e1ff1f]',
              'text-[11px] font-medium leading-4 text-[#edeef0]',
              'animate-in fade-in-0 zoom-in-95'
            )}
          >
            {tooltip}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
});
