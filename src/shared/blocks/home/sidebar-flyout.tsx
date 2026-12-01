'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import * as HoverCard from '@radix-ui/react-hover-card';

import { Link } from '@/core/i18n/navigation';
import { cn } from '@/shared/lib/utils';

import type { SidebarItem } from './types';

/**
 * align=start;鼠标进触发器立即开,离开后 **80ms** 延迟关 —— 面板自身也挂
 * 同一对 enter/leave,所以从触发器平移进面板不会闪断。radix 的
 * openDelay/closeDelay 不能覆盖「面板上再进入要取消关闭计时」这半边,
 * 因此计时器自管理。
 */
export function Flyout({
  panel,
  children,
}: {
  /** 面板内容;拿到 close 回调好在点击项后收起 */
  panel: (close: () => void) => ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback(() => {
    clearTimeout(timer.current);
    setOpen(true);
  }, []);
  const scheduleHide = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 80);
  }, []);
  const close = useCallback(() => {
    clearTimeout(timer.current);
    setOpen(false);
  }, []);

  return (
    <HoverCard.Root open={open} onOpenChange={setOpen} openDelay={0}>
      <HoverCard.Trigger asChild>
        <div onMouseEnter={show} onMouseLeave={scheduleHide}>
          {children}
        </div>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="right"
          sideOffset={26}
          align="start"
          collisionPadding={8}
          onMouseEnter={show}
          onMouseLeave={scheduleHide}
          className="z-50"
        >
          {panel(close)}
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

export function FlyoutPanel({ children }: { children: ReactNode }) {
  return (
    <div className="w-[240px] overflow-hidden rounded-[20px] border border-[#d6e1ff1f] bg-[#1b1d1f] px-2 pb-4 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]">
      {children}
    </div>
  );
}

export function FlyoutTitle({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-14 items-center px-3">
      <span className="text-base leading-6 font-semibold text-white">
        {children}
      </span>
    </div>
  );
}

/**
 * half 成对平分一行。常态自带一层 surface 底,hover 盖白 20%;选中态与侧栏
 * 行同一套「白描边 + 面板底 + 品牌色内光晕」。
 */
export function FlyoutTile({
  item,
  active,
  half,
  onNavigate,
}: {
  item: SidebarItem;
  active: boolean;
  half?: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.iconActive ?? item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        'group relative flex h-[74px] flex-col items-center justify-center rounded-[12px] px-2 transition-colors',
        half ? 'min-w-0 flex-1' : 'w-full',
        active
          ? 'border border-[#ffffff] bg-[#121314]'
          : 'border border-[#d6e1ff05] bg-[#1f2224]'
      )}
    >
      {!active ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit] bg-transparent transition-colors group-hover:bg-white/20"
        />
      ) : (
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-px rounded-[12px] shadow-[inset_0px_-9px_18px_0px_#fb23c2,inset_0px_5px_11.6px_0px_rgba(255,255,255,0.4)]"
        />
      )}
      {Icon ? <Icon size={30} className="text-[#edeef0]" /> : null}
      <span className="mt-1 w-full truncate text-center text-[13px] leading-5 font-medium text-[#edeef0]">
        {item.label}
      </span>
    </Link>
  );
}

/** Flyout panel for one sidebar group; Assets and Inspire use a single full-width column. */
export function GroupFlyoutPanel({
  title,
  items,
  paired,
  isActive,
  close,
}: {
  title: string;
  items: SidebarItem[];
  /** true = 两两成行(Create);false = 全宽单列 */
  paired?: boolean;
  isActive: (item: SidebarItem) => boolean;
  close: () => void;
}) {
  const rows: SidebarItem[][] = paired
    ? Array.from({ length: Math.ceil(items.length / 2) }, (_, i) =>
        items.slice(i * 2, i * 2 + 2)
      )
    : items.map((item) => [item]);

  return (
    <FlyoutPanel>
      <FlyoutTitle>{title}</FlyoutTitle>
      <div className="flex flex-col gap-2">
        {rows.map((row) => (
          <div key={row[0].label} className="flex gap-2">
            {row.map((item) => (
              <FlyoutTile
                key={item.label}
                item={item}
                active={isActive(item)}
                half={paired}
                onNavigate={close}
              />
            ))}
          </div>
        ))}
      </div>
    </FlyoutPanel>
  );
}
