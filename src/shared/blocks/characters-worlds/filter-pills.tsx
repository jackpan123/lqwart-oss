'use client';

/**
 * 顶部胶囊行(All / Characters / Worlds / Objects / Backgrounds / Styles)。
 *
 * 之下滑到当前项的位置(`transition-all duration-300 ease-out`),按钮只负责
 * 文字色(激活 #111113 / 未激活 #b0b4ba hover 白)。这里同构:量激活按钮的
 * offsetLeft/offsetWidth 放滑块;首帧用 layout effect 量好再画,避免滑块从 0
 * 宽「长出来」。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { cn } from '@/shared/lib/utils';

import { CW_SECTIONS, type CwFilter } from './data';

export function FilterPills({
  value,
  onChange,
}: {
  value: CwFilter;
  onChange: (next: CwFilter) => void;
}) {
  const buttons = useRef(new Map<CwFilter, HTMLButtonElement>());
  const [indicator, setIndicator] = useState<{
    left: number;
    width: number;
  } | null>(null);

  const measure = useCallback(() => {
    const button = buttons.current.get(value);
    if (!button) return;
    setIndicator({ left: button.offsetLeft, width: button.offsetWidth });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  const items: {
    key: CwFilter;
    label: string;
    icon?: (typeof CW_SECTIONS)[number]['icon'];
  }[] = [
    { key: 'all', label: 'All' },
    ...CW_SECTIONS.map((section) => ({
      key: section.key as CwFilter,
      label: section.label,
      icon: section.icon,
    })),
  ];

  return (
    <div className="flex h-14 shrink-0 items-center gap-6 px-3">
      <div
        role="tablist"
        aria-label="Filter"
        className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
      >
        <span
          aria-hidden
          data-testid="cw-filter-indicator"
          className={cn(
            'pointer-events-none absolute top-1/2 left-0 h-7 rounded-full bg-white transition-all duration-300 ease-out',
            !indicator && 'opacity-0'
          )}
          style={
            indicator
              ? {
                  width: indicator.width,
                  transform: `translate(${indicator.left}px, -50%)`,
                }
              : { transform: 'translateY(-50%)' }
          }
        />
        {items.map(({ key, label, icon: Icon }) => {
          const active = value === key;
          return (
            <button
              key={key}
              ref={(node) => {
                if (node) buttons.current.set(key, node);
                else buttons.current.delete(key);
              }}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`cw-filter-${key}`}
              onClick={() => onChange(key)}
              className={cn(
                'relative z-[1] flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 py-2 text-[12px] leading-4 font-semibold tracking-[0.05px] transition-colors duration-200',
                active ? 'text-[#111113]' : 'text-[#b0b4ba] hover:text-white'
              )}
            >
              {Icon ? <Icon size={16} /> : null}
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
