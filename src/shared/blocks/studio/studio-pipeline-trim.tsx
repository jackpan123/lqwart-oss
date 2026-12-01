'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';

import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import { MIN_CLIP_SPAN_MS } from '@/shared/blocks/director/timeline-model';
import { useVideoTileFrames } from '@/shared/blocks/director/timeline-video-frames';
import { probeMediaMetadataFromUrl } from '@/shared/blocks/director/use-director-board';
import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import type { DirectorClip } from '@/shared/contracts/director';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

export interface PipelineTrimPreview {
  inMs: number;
  outMs: number;
  seekMs: number;
}

/** A reversible source window on the existing timeline clip; never submits a render. */
export function PipelineTrimStrip({
  url,
  totalMs,
  clip,
  disabled,
  onCancel,
  onConfirm,
  onPreview,
}: {
  url: string;
  totalMs: number;
  clip: DirectorClip;
  disabled?: boolean;
  onCancel: () => void;
  onConfirm: (inMs: number, outMs: number) => Promise<boolean>;
  onPreview?: (range: PipelineTrimPreview | null) => void;
}) {
  const t = useDirectorStudioT();
  const [inMs, setInMs] = useState(
    Math.min(Math.max(0, clip.sourceInMs ?? 0), totalMs - MIN_CLIP_SPAN_MS)
  );
  const [outMs, setOutMs] = useState(
    Math.min(
      totalMs,
      Math.max(inMs + MIN_CLIP_SPAN_MS, clip.sourceOutMs ?? totalMs)
    )
  );
  const [seekMs, setSeekMs] = useState(inMs);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<'in' | 'out' | null>(null);
  const locked = busy || disabled;
  const seconds = Array.from({ length: 10 }, (_, i) =>
    Math.floor((i * Math.max(0, totalMs - 100)) / 10000)
  );
  const frames = useVideoTileFrames(url, 48, seconds);
  useEffect(() => {
    onPreview?.({ inMs, outMs, seekMs });
  }, [inMs, outMs, seekMs, onPreview]);
  useEffect(() => () => onPreview?.(null), [onPreview]);
  const change = (edge: 'in' | 'out', value: number) => {
    if (locked) return;
    if (edge === 'in') {
      const next = Math.max(
        0,
        Math.min(Math.round(value), outMs - MIN_CLIP_SPAN_MS)
      );
      setInMs(next);
      setSeekMs(next);
    } else {
      const next = Math.min(
        totalMs,
        Math.max(Math.round(value), inMs + MIN_CLIP_SPAN_MS)
      );
      setOutMs(next);
      setSeekMs(Math.max(inMs, next - 50));
    }
  };
  const save = async () => {
    if (saving.current || disabled) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (await onConfirm(inMs, outMs)) onCancel();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const handle = (edge: 'in' | 'out') => (
    <button
      type="button"
      role="slider"
      disabled={locked}
      aria-label={t(`advancedVideo.trim${edge === 'in' ? 'Start' : 'End'}`)}
      aria-valuemin={edge === 'in' ? 0 : inMs + MIN_CLIP_SPAN_MS}
      aria-valuemax={edge === 'in' ? outMs - MIN_CLIP_SPAN_MS : totalMs}
      aria-valuenow={edge === 'in' ? inMs : outMs}
      aria-valuetext={`${((edge === 'in' ? inMs : outMs) / 1000).toFixed(2)}s`}
      onPointerDown={(event) => {
        if (locked) return;
        event.preventDefault();
        drag.current = edge;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
          return;
        event.preventDefault();
        const value = edge === 'in' ? inMs : outMs;
        change(
          edge,
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? totalMs
              : value +
                (event.key === 'ArrowRight' ? 1 : -1) *
                  (event.shiftKey ? 1000 : 100)
        );
      }}
      className="absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-col-resize touch-none rounded-sm border-2 border-white bg-[#eee] after:absolute after:inset-y-3 after:left-[3px] after:w-px after:bg-black/60 disabled:cursor-default"
      style={{ left: `${((edge === 'in' ? inMs : outMs) / totalMs) * 100}%` }}
    />
  );
  return (
    <div
      role="group"
      aria-label={t('advancedVideo.trimClip')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="flex h-16 w-full items-center gap-4 rounded-2xl bg-[#191919] px-3 shadow-xl">
        <button
          type="button"
          disabled={busy}
          aria-label={t('advancedVideo.trimCancel')}
          onClick={onCancel}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10 disabled:opacity-40"
        >
          <X size={16} />
        </button>
        <div
          ref={track}
          className="relative h-12 min-w-0 flex-1 touch-none select-none"
          onPointerMove={(event) => {
            if (!drag.current || locked) return;
            const rect = track.current?.getBoundingClientRect();
            if (rect?.width)
              change(
                drag.current,
                ((event.clientX - rect.left) / rect.width) * totalMs
              );
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          <div
            className="absolute inset-0 flex overflow-hidden rounded-md bg-white/10"
            aria-hidden="true"
          >
            {seconds.map((sec, i) => (
              <div key={i} className="h-full min-w-0 flex-1">
                {frames.get(sec) && (
                  <img
                    src={frames.get(sec)}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
            ))}
          </div>
          <div
            className="absolute inset-y-0 left-0 bg-black/70"
            style={{ width: `${(inMs / totalMs) * 100}%` }}
          />
          <div
            className="absolute inset-y-0 right-0 bg-black/70"
            style={{ width: `${(1 - outMs / totalMs) * 100}%` }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 border-y-2 border-white"
            style={{
              left: `${(inMs / totalMs) * 100}%`,
              right: `${(1 - outMs / totalMs) * 100}%`,
            }}
          />
          {handle('in')}
          {handle('out')}
          <output
            className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-md bg-black/70 px-2 text-xs text-white"
            aria-live="polite"
          >
            {((outMs - inMs) / 1000).toFixed(2)}s
          </output>
        </div>
        <button
          type="button"
          disabled={locked}
          aria-label={t('advancedVideo.trimConfirm')}
          title={t('advancedVideo.trimApplyHint')}
          onClick={() => void save()}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/10 disabled:opacity-40"
        >
          {busy ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Check size={16} />
          )}
        </button>
      </div>
      {failed && (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-[#191919] p-2 text-sm text-red-300"
        >
          {t('advancedVideo.trimFailed')}
        </p>
      )}
    </div>
  );
}

export function PipelineShotTrim({
  shotId,
  url,
  timeline,
  disabled,
  onClose,
  onPreview,
}: {
  shotId: string;
  url: string;
  timeline: DirectorTimelineApi;
  disabled: boolean;
  onClose: () => void;
  onPreview?: (range: PipelineTrimPreview | null) => void;
}) {
  const t = useDirectorStudioT();
  const [totalMs, setTotalMs] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [clipId, setClipId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void probeMediaMetadataFromUrl(url, 'video')
      .then((metadata) => {
        if (!alive) return;
        const duration = metadata?.duration;
        if (
          typeof duration === 'number' &&
          Number.isFinite(duration) &&
          duration * 1000 >= MIN_CLIP_SPAN_MS
        )
          setTotalMs(Math.round(duration * 1000));
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [url]);
  const clips = timeline.clips.filter(
    (clip) => clip.kind === 'shot' && clip.shotId === shotId
  );
  const selected = clips.find((clip) => clip.id === clipId) ?? clips[0];
  if (failed || !totalMs || timeline.loaded === false)
    return (
      <div className="flex items-center justify-between rounded-2xl bg-[#191919] p-4 text-sm text-white/70">
        <span role={failed ? 'alert' : 'status'}>
          {t(
            failed
              ? 'advancedVideo.trimLoadFailed'
              : 'advancedVideo.trimLoading'
          )}
        </span>
        <button type="button" onClick={onClose}>
          {t('advancedVideo.trimCancel')}
        </button>
      </div>
    );
  return (
    <>
      {clips.length > 1 && (
        <label className="flex items-center gap-2 rounded-xl bg-[#191919] p-2 text-xs text-white/70">
          {t('advancedVideo.trimTarget')}
          <select
            aria-label={t('advancedVideo.trimTarget')}
            disabled={disabled}
            value={selected.id}
            onChange={(e) => setClipId(e.target.value)}
            className="rounded bg-[#252525] p-1"
          >
            {clips.map((clip, index) => (
              <option key={clip.id} value={clip.id}>
                {index + 1} · {(clip.timelineStartMs / 1000).toFixed(2)}s
              </option>
            ))}
          </select>
        </label>
      )}
      <PipelineTrimStrip
        key={selected?.id ?? 'new'}
        url={url}
        totalMs={totalMs}
        clip={
          selected ?? ({ sourceInMs: 0, sourceOutMs: totalMs } as DirectorClip)
        }
        disabled={disabled}
        onCancel={onClose}
        onPreview={onPreview}
        onConfirm={async (inMs, outMs) => {
          if (disabled) return false;
          if (selected)
            return timeline.patchClip(selected.id, {
              sourceInMs: inMs,
              sourceOutMs: outMs,
            });
          const videos = timeline.clips.filter((clip) =>
            clip.trackId.endsWith(':video')
          );
          const end = Math.max(
            0,
            ...videos.map(
              (clip) => clip.timelineStartMs + directorClipDurationMs(clip)
            )
          );
          return Boolean(
            await timeline.createClip({
              track: 'video',
              kind: 'shot',
              shotId,
              timelineStartMs: end,
              sourceInMs: inMs,
              sourceOutMs: outMs,
              speed: 1,
              volume: 1,
            })
          );
        }}
      />
      <p className="px-2 text-center text-xs text-white/50">
        {t('advancedVideo.trimApplyHint')}
      </p>
    </>
  );
}
