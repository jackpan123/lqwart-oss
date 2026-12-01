'use client';

/**
 * 外壳 `relative flex h-8 shrink-0 items-center gap-px rounded-[8px]
 *   before:pointer-events-none before:absolute before:inset-0
 *   before:rounded-[inherit] before:content-[''] before:bg-[radial-gradient(...)]
 *   before:mix-blend-exclusion before:opacity-0 before:transition-opacity
 *   before:duration-200 before:ease-out hover:before:opacity-100
 *   has-data-[state=open]:before:opacity-100`
 *   + `data-testid="timeline-tools-split-button"` / `"timeline-add-split-button"`
 * 主钮 `<pM> h-8 gap-1.5 rounded-r-none px-3`,图标 `size-3.5 shrink-0`,
 *   文字 `shrink-0 whitespace-nowrap text-[11px] font-medium leading-4
 *        tracking-[0.1px]`
 * 箭头钮 `<pM> h-8 w-6 justify-center rounded-l-none px-1.5`
 *   + `aria-label="Manual edit options"` / `"Add shot options"`,图标 `size-3`
 * 菜单 `side="top" align="end" sideOffset={8}`,内容 `w-[212px]`
 *
 * 单钮形态(`Chat to edit`)也在这儿:同一份 `pM` 底,只是 `gap-1.5 px-2.5 py-2`。
 */
import { ChevronDown, type LucideIcon } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

import { useDirectorStudioT } from './director-studio-i18n';

export const TIMELINE_TOOL_BASE =
  'relative flex shrink-0 cursor-pointer items-center rounded-[8px] ' +
  'bg-[linear-gradient(180deg,rgba(214,225,255,0.04)_25%,rgba(214,225,255,0.08)_100%)] ' +
  'shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)] ' +
  'text-white transition-colors duration-150 ease-out ' +
  'hover:bg-none hover:bg-white/[0.08] ' +
  'disabled:cursor-default disabled:opacity-40';

export const TIMELINE_TOOL_LABEL =
  'shrink-0 whitespace-nowrap text-[11px] font-medium leading-4 tracking-[0.1px]';

export function TimelineToolDivider() {
  return (
    <div aria-hidden="true" className="flex shrink-0 items-center px-1">
      <div className="h-3 w-px bg-[rgba(214,225,255,0.12)]" />
    </div>
  );
}

/** 单钮(`Chat to edit` / `Manual edit`(音频版) 用)。 */
export function TimelineToolButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`${TIMELINE_TOOL_BASE} gap-1.5 px-2.5 py-2`}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className={TIMELINE_TOOL_LABEL}>{label}</span>
    </button>
  );
}

export function TimelineIconButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`${TIMELINE_TOOL_BASE} justify-center p-2`}
    >
      <Icon className="size-3.5 shrink-0" />
    </button>
  );
}

export interface TimelineSplitMenuItem {
  key: string;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
  /** 置灰原因,挂 title。 */
  note?: string;
  separatorBefore?: boolean;
  onSelect: () => void;
}

export function TimelineSplitButton({
  icon: Icon,
  label,
  items,
  disabled,
  onPrimary,
  testId,
  menuTestId,
}: {
  icon: LucideIcon;
  label: string;
  items: TimelineSplitMenuItem[];
  disabled?: boolean;
  onPrimary: () => void;
  testId: string;
  menuTestId: string;
}) {
  const t = useDirectorStudioT();
  return (
    <div
      data-testid={testId}
      className="relative flex h-8 shrink-0 items-center gap-px rounded-[8px] before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:bg-[radial-gradient(ellipse_50%_120%_at_50%_100%,rgba(105,110,119,0.9)_0%,rgba(79,83,89,0.675)_25%,rgba(53,55,60,0.45)_50%,rgba(26,28,30,0.225)_75%,transparent_100%)] before:opacity-0 before:mix-blend-exclusion before:transition-opacity before:duration-200 before:ease-out before:content-[''] hover:before:opacity-100 has-data-[state=open]:before:opacity-100"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onPrimary}
        className={`${TIMELINE_TOOL_BASE} h-8 gap-1.5 rounded-r-none px-3`}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className={TIMELINE_TOOL_LABEL}>{label}</span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t('editor.options', { label })}
          disabled={disabled}
          className={`${TIMELINE_TOOL_BASE} h-8 w-6 justify-center rounded-l-none px-1.5`}
        >
          <ChevronDown className="size-3 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          data-testid={menuTestId}
          side="top"
          align="end"
          sideOffset={8}
          className="w-[212px]"
        >
          {items.map((item) => {
            const ItemIcon = item.icon;
            return (
              <div key={item.key}>
                {item.separatorBefore ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem
                  disabled={item.disabled}
                  title={item.note}
                  onSelect={item.onSelect}
                >
                  {ItemIcon ? <ItemIcon size={13} /> : null}
                  {item.label}
                </DropdownMenuItem>
              </div>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
