'use client';

import { Captions, Mic, Music, SlidersHorizontal } from 'lucide-react';

import { DirectorWaveform } from './director-waveform';
import {
  CHIP_FOREGROUND,
  CHIP_HOVER_SHADOW,
  CHIP_INSET_SHADOW,
  TRACK_ACCENT,
} from './timeline-model';

type ChipKind = 'bgm' | 'vo' | 'captions' | 'filters';

const ICON = {
  bgm: Music,
  vo: Mic,
  captions: Captions,
  filters: SlidersHorizontal,
} as const;

export function TimelineChipClip({
  kind,
  selected,
  widthPx,
  text,
  audioUrl,
  sourceInMs,
  sourceOutMs,
}: {
  kind: ChipKind;
  selected: boolean;
  /** clip 内层宽(已减掉两侧 CLIP_PAD)。 */
  widthPx: number;
  text?: string | null;
  audioUrl?: string | null;
  sourceInMs?: number | null;
  sourceOutMs?: number | null;
}) {
  const Icon = ICON[kind];
  const accent = TRACK_ACCENT[kind];
  const fg = selected ? accent : CHIP_FOREGROUND;
  const waveWidth = Math.max(1, Math.round(widthPx - 12 - 6 - 12));

  if (kind === 'filters')
    return (
      <div
        className="absolute inset-0 flex items-center overflow-hidden rounded-[6px] px-2 text-xs text-white"
        style={{ backgroundColor: accent }}
      >
        <span className="truncate">{text}</span>
      </div>
    );
  return (
    <div
      className={`absolute inset-0 flex items-center gap-1.5 overflow-hidden rounded-[6px] px-1.5 py-[3px] transition-[box-shadow] duration-150 ease-out ${
        selected ? 'bg-[#0c0d0e]' : ''
      } ${CHIP_INSET_SHADOW[kind]} ${selected ? '' : CHIP_HOVER_SHADOW[kind]}`}
      style={selected ? undefined : { backgroundColor: accent }}
    >
      <Icon className="shrink-0" style={{ width: 12, height: 12, color: fg }} />
      {kind === 'captions' ? (
        <span
          className="min-w-0 flex-1 truncate text-left text-[10.5px] leading-4 font-semibold"
          style={{ color: fg }}
        >
          {text}
        </span>
      ) : audioUrl ? (
        <DirectorWaveform
          url={audioUrl}
          widthPx={waveWidth}
          color={fg}
          sourceInMs={sourceInMs ?? null}
          sourceOutMs={sourceOutMs ?? null}
        />
      ) : (
        <span
          className="h-2.5 min-w-0 flex-1 rounded-full opacity-40"
          style={{
            backgroundImage: `repeating-linear-gradient(90deg, ${fg} 0 1px, transparent 1px 3px)`,
          }}
        />
      )}
    </div>
  );
}
