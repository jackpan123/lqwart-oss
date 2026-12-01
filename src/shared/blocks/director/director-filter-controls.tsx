'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import type { DirectorClip } from '@/shared/contracts/director';
import { clipEditState } from '@/shared/contracts/director-clip-edit';
import { directorFilter, filterName } from '@/shared/contracts/director-filter';

import { useDirectorStudioT } from './director-studio-i18n';
import type { DirectorTimelineApi } from './use-director-timeline';

export function DirectorFilterControls({
  clip,
  timeline,
  locked,
  onPreview,
}: {
  clip: DirectorClip;
  timeline: DirectorTimelineApi;
  locked?: boolean;
  onPreview: (intensity: number | null) => void;
}) {
  const t = useDirectorStudioT();
  const canonical = directorFilter(clip.style);
  const [value, setValue] = useState((canonical?.intensity ?? 1) * 100);
  const current = useRef(value),
    saving = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const next = (canonical?.intensity ?? 1) * 100;
    current.current = next;
    setValue(next);
    onPreview(null);
  }, [clip.id, clip.style]);
  useEffect(() => () => onPreview(null), []);
  if (!canonical) return null;
  const change = (n: number) => {
    if (!Number.isFinite(n)) return;
    current.current = Math.max(0, Math.min(100, n));
    setValue(current.current);
    onPreview(current.current / 100);
  };
  const commit = async () => {
    if (
      locked ||
      saving.current ||
      current.current / 100 === canonical.intensity
    )
      return;
    saving.current = true;
    setBusy(true);
    try {
      const expected = clipEditState(clip);
      const ok = await timeline.editClips?.({
        changes: [
          {
            id: clip.id,
            expected,
            next: {
              ...expected,
              style: {
                ...clip.style,
                filter: { ...canonical, intensity: current.current / 100 },
              },
            },
          },
        ],
      });
      if (!ok) {
        change(canonical.intensity * 100);
        onPreview(null);
        toast.error(t('editor.assetPanel.saveFailed'));
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5 p-4">
      <div className="space-y-3">
        <p className="text-[13px] text-white">{t('editor.assetPanel.name')}</p>
        <p className="text-xs text-[#777]">{filterName(canonical.id)}</p>
      </div>
      <p className="text-[13px] text-white">{t('editor.assetPanel.other')}</p>
      <div className="flex items-center gap-3">
        <label className="w-[76px] shrink-0 text-xs text-[#999]">
          {t('editor.filter.intensity')}
        </label>
        <input
          aria-label={t('editor.filter.intensity')}
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          disabled={locked || busy}
          onChange={(e) => change(Number(e.target.value))}
          onPointerUp={() => void commit()}
          onKeyUp={() => void commit()}
          onBlur={() => void commit()}
          className="h-4 min-w-0 flex-1 cursor-pointer appearance-none rounded-full [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
          style={{
            background: `linear-gradient(to right, #484848 ${value}%, #1a1a1a ${value}%)`,
          }}
        />
        <input
          aria-label={t('editor.filter.intensityValue')}
          type="number"
          min={0}
          max={100}
          value={Math.round(value)}
          disabled={locked || busy}
          onChange={(e) => change(e.target.valueAsNumber)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void commit();
          }}
          className="w-9 [appearance:textfield] bg-transparent text-right text-xs text-white outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="-ml-3 text-xs text-white">%</span>
      </div>
    </div>
  );
}
