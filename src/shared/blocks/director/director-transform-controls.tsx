'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import type { DirectorClip } from '@/shared/contracts/director';
import { clipEditState } from '@/shared/contracts/director-clip-edit';
import {
  directorVisualTransform,
  type DirectorVisualTransform,
} from '@/shared/contracts/director-visual';

import { useDirectorStudioT } from './director-studio-i18n';
import type { DirectorTimelineApi } from './use-director-timeline';

export function DirectorTransformControls({
  clip,
  timeline,
  onPreview,
  locked,
}: {
  clip: DirectorClip;
  timeline: DirectorTimelineApi;
  onPreview: (visual: DirectorVisualTransform | null) => void;
  locked?: boolean;
}) {
  const t = useDirectorStudioT();
  const canonical = {
    ...directorVisualTransform(clip.style),
    volume: clip.volume * 100,
  };
  const [draft, setDraft] = useState(canonical);
  const [inputText, setInputText] = useState<
    Partial<Record<keyof typeof draft, string>>
  >({});
  const draftRef = useRef(draft),
    saving = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    draftRef.current = canonical;
    setDraft(canonical);
    setInputText({});
    onPreview(null);
  }, [clip.id, clip.style, clip.volume]);
  const picture = clip.trackId.endsWith(':video');
  const change = (key: keyof typeof draft, value: number) => {
    if (!Number.isFinite(value)) return;
    const next = { ...draftRef.current, [key]: value };
    draftRef.current = next;
    setDraft(next);
    if (picture) {
      const { volume: _, ...visual } = next;
      onPreview(visual);
    }
  };
  const commit = async () => {
    if (
      saving.current ||
      locked ||
      JSON.stringify(draftRef.current) === JSON.stringify(canonical)
    )
      return;
    saving.current = true;
    setBusy(true);
    const { volume, ...visual } = draftRef.current;
    const expected = clipEditState(clip);
    try {
      const ok = await timeline.editClips?.({
        changes: [
          {
            id: clip.id,
            expected,
            next: {
              ...expected,
              volume: volume / 100,
              ...(picture ? { style: { ...clip.style, visual } } : {}),
            },
          },
        ],
      });
      if (!ok) {
        draftRef.current = canonical;
        setDraft(canonical);
        onPreview(null);
        toast.error(t('editor.assetPanel.saveFailed'));
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const fields: Array<{
    key: keyof typeof draft;
    min: number;
    max: number;
    label: string;
  }> = [
    ...(picture
      ? [
          { key: 'width' as const, min: 1, max: 200, label: 'width' },
          { key: 'x' as const, min: 0, max: 100, label: 'x' },
          { key: 'y' as const, min: 0, max: 100, label: 'y' },
          { key: 'rotation' as const, min: -360, max: 360, label: 'rotation' },
        ]
      : []),
    { key: 'volume', min: 0, max: 100, label: 'volume' },
  ];
  return (
    <div className="space-y-4">
      {fields.map(({ key, min, max, label }) => (
        <div key={key}>
          <label
            className="mb-2 block text-xs text-[#999]"
            htmlFor={`transform-${clip.id}-${key}`}
          >
            {t(`editor.assetPanel.${label}`)}
          </label>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={min}
              max={max}
              step={0.1}
              value={draft[key]}
              disabled={locked || busy}
              aria-label={t(`editor.assetPanel.${label}`)}
              onChange={(e) => change(key, Number(e.target.value))}
              onPointerUp={() => void commit()}
              onKeyUp={() => void commit()}
              onBlur={() => void commit()}
              className="min-w-0 flex-1 accent-white"
            />
            <input
              id={`transform-${clip.id}-${key}`}
              type="number"
              min={min}
              max={max}
              step={0.1}
              value={inputText[key] ?? draft[key]}
              disabled={locked || busy}
              aria-label={t(`editor.assetPanel.${label}`)}
              onChange={(e) => {
                const text = e.target.value;
                setInputText((current) => ({ ...current, [key]: text }));
                const value = Number(text);
                if (
                  text !== '' &&
                  Number.isFinite(value) &&
                  value >= min &&
                  value <= max
                )
                  change(key, value);
              }}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (e.target.value !== '' && Number.isFinite(value))
                  change(
                    key,
                    Math.round(Math.max(min, Math.min(max, value)) * 10) / 10
                  );
                setInputText((current) => ({ ...current, [key]: undefined }));
                void commit();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className="h-8 w-16 rounded-lg border border-white/10 bg-[#222] px-2 text-xs"
            />
          </div>
        </div>
      ))}
    </div>
  );
}
