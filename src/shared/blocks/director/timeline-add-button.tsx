'use client';

/**
 * 平时只有 `AddExtra` 图标(`size-3.5 ... group-hover/add:hidden`),hover
 * 换成种类图标 + `text-[11px] font-bold leading-4 tracking-[0.1px]` 文案。
 *
 * **交叉验证(重要)**:`Add Music` / `Add Voiceover` 在空项目 DOM 各 2 次、
 * 在有成片的 DOM 0 次(那两条轨有 clip 了);而 `Add Caption` **两份都是 0**
 * 别按"三条轨都该有"想当然铺。
 */
import { Clapperboard, Mic, Music, Plus, type LucideIcon } from 'lucide-react';

import { useDirectorStudioT } from './director-studio-i18n';

export type TimelineAddKind = 'shot' | 'music' | 'voiceover';

const KIND: Record<
  TimelineAddKind,
  { label: string; icon: LucideIcon; hover: string; text: string }
> = {
  shot: {
    label: 'addShot',
    icon: Clapperboard,
    hover: 'hover:bg-[#ff40cf] active:bg-[#ff40cf]',
    text: 'group-hover/add:text-white',
  },
  music: {
    label: 'addMusic',
    icon: Music,
    hover: 'hover:bg-[#9991f2] active:bg-[#9991f2]',
    text: 'group-hover/add:text-white',
  },
  voiceover: {
    label: 'addVoiceover',
    icon: Mic,
    hover: 'hover:bg-[#f2eee5] active:bg-[#f2eee5]',
    text: 'group-hover/add:text-black',
  },
};

export function TimelineAddButton({
  kind,
  height,
  disabled,
  onClick,
  className,
  style,
}: {
  kind: TimelineAddKind;
  height: number;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const t = useDirectorStudioT();
  const spec = KIND[kind];
  const Icon = spec.icon;
  return (
    <button
      type="button"
      aria-label={t(`editor.${spec.label}`)}
      disabled={disabled}
      onClick={onClick}
      style={{ height, ...style }}
      className={`group/add flex w-fit cursor-pointer items-center justify-center gap-[6px] overflow-hidden rounded-[6px] bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)] px-[9px] py-[5px] shadow-[inset_0px_1px_0px_0px_rgba(221,234,248,0.08)] transition-colors duration-150 ease-out group-hover/add:gap-1 group-hover/add:py-[3px] group-hover/add:pr-3 hover:bg-none active:bg-none ${spec.hover} ${spec.text} hover:shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.25)] active:opacity-[0.82] disabled:cursor-not-allowed disabled:opacity-30 ${className ?? ''}`}
    >
      <Plus className="size-3.5 shrink-0 text-[#8a9095] group-hover/add:hidden" />
      <Icon className="hidden size-3.5 shrink-0 group-hover/add:block" />
      <span className="hidden text-[11px] leading-4 font-bold tracking-[0.1px] whitespace-nowrap group-hover/add:block">
        {t(`editor.${spec.label}`)}
      </span>
    </button>
  );
}
