'use client';

/**
 * 我们此前把 `▭ 16:9` 做成了一个**纯展示 `<span>`**:点不开、改不了,值还是
 * `story.timeline.format.aspect_ratio` 并进撤销栈。
 *
 *   - 弹层 `rounded-2xl p-2` + `shadow-[0_9px_64px_rgba(0,0,0,0.45)]`
 *   - 标题行 `px-2 py-1.5` + `text-[13px] font-medium` 文案 `Output Ratio`
 *   - 档位钮 `h-[66px] min-w-[72px] rounded-xl px-2 py-2.5 flex-col gap-1`
 *   - 只读/动作锁时退化成一颗 `disabled` 的工具钮(tooltip = 当前画幅)
 *
 * 用 Radix DropdownMenu(仓库没装 react-popover;下拉在 Portal 里,不会被
 * 顶栏祖先的 overflow 裁掉 —— 本仓栽过三次的老坑)。
 */
import { useState } from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { cn } from '@/shared/lib/utils';

import { useDirectorStudioT } from './director-studio-i18n';
import { Icon11Bold, Icon169Bold, Icon916Bold } from './director-topbar-icons';
import { DirectorToolButton } from './director-topbar-tool-button';

export const DIRECTOR_OUTPUT_RATIOS = [
  {
    value: '9:16' as const,
    label: '9:16',
    Icon: Icon916Bold,
    resolution: { width: 1080, height: 1920 },
  },
  {
    value: '1:1' as const,
    label: '1:1',
    Icon: Icon11Bold,
    resolution: { width: 1080, height: 1080 },
  },
  {
    value: '16:9' as const,
    label: '16:9',
    Icon: Icon169Bold,
    resolution: { width: 1920, height: 1080 },
  },
];

export type DirectorOutputRatio =
  (typeof DIRECTOR_OUTPUT_RATIOS)[number]['value'];

/** 三档之外的画幅(4:3/3:4 或反推出的裸宽高)按最接近的横/竖画一个章。 */
function iconFor(value: string) {
  const hit = DIRECTOR_OUTPUT_RATIOS.find((r) => r.value === value);
  if (hit) return hit.Icon;
  const [w, h] = value.split(':').map(Number);
  if (Number.isFinite(w) && Number.isFinite(h) && h > w) return Icon916Bold;
  return Icon169Bold;
}

export function DirectorAspectMenu({
  value,
  onChange,
  disabled,
  showLabel = true,
}: {
  value: string;
  onChange?: (
    value: DirectorOutputRatio,
    resolution: { width: number; height: number }
  ) => void;
  disabled?: boolean;
  showLabel?: boolean;
}) {
  const Icon = iconFor(value);
  const t = useDirectorStudioT();
  const [open, setOpen] = useState(false);

  if (disabled || !onChange) {
    return (
      <DirectorToolButton
        disabled
        icon={<Icon className="size-4 shrink-0" />}
        tooltip={showLabel ? undefined : value}
        aria-label={t('editor.outputRatio', { value })}
      >
        {showLabel ? <span>{value}</span> : null}
      </DirectorToolButton>
    );
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <DirectorToolButton
          icon={<Icon className="size-4 shrink-0" />}
          tooltip={showLabel ? undefined : value}
          aria-label={t('editor.outputRatio', { value })}
          data-testid="director-output-ratio"
        >
          {showLabel ? <span>{value}</span> : null}
        </DirectorToolButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={8}
        className={cn(
          'z-50 flex w-auto min-w-0 flex-col gap-1 rounded-2xl p-2',
          'border border-[#d6e1ff1f] bg-[#1b1d1f]',
          'shadow-[0_9px_64px_rgba(0,0,0,0.45)]'
        )}
      >
        <div className="px-2 py-1.5">
          <span className="text-[13px] font-medium text-[#b0b4ba]">
            {t('editor.ratio')}
          </span>
        </div>
        <div className="flex gap-0.5 rounded-xl border border-white/[0.06] bg-white/[0.03] p-0.5">
          {DIRECTOR_OUTPUT_RATIOS.map((ratio) => {
            const active = ratio.value === value;
            const RatioIcon = ratio.Icon;
            return (
              <button
                key={ratio.value}
                type="button"
                onClick={() => {
                  onChange(ratio.value, ratio.resolution);
                  setOpen(false);
                }}
                aria-pressed={active}
                className={cn(
                  'flex h-[66px] min-w-[72px] flex-1 cursor-pointer flex-col items-center justify-center gap-1',
                  'rounded-xl px-2 py-2.5 transition-colors',
                  active
                    ? 'bg-[#ddeaf814] text-white'
                    : 'text-[#b0b4ba] hover:bg-[#ddeaf814]/50 hover:text-white'
                )}
              >
                <RatioIcon className="size-5 shrink-0" />
                <span className="text-[13px] font-medium">{ratio.label}</span>
              </button>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
