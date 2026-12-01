'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Scissors, X } from 'lucide-react';

import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import { useVideoTileFrames } from '@/shared/blocks/director/timeline-video-frames';
import { probeMediaMetadataFromUrl } from '@/shared/blocks/director/use-director-board';
import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import type { DirectorClip } from '@/shared/contracts/director';
import { planInlineVideoEdit } from '@/shared/lib/director-inline-video-edit';
import {
  probeVideoAudioTrack,
  type VideoAudioState,
} from '@/shared/lib/video-audio-probe';

import type { PipelineTrimPreview } from './studio-pipeline-trim';

export function PipelineSplitStrip({
  url,
  inMs,
  outMs,
  disabled,
  onCancel,
  onConfirm,
  onPreview,
}: {
  url: string;
  inMs: number;
  outMs: number;
  disabled?: boolean;
  onCancel: () => void;
  onConfirm: (splitMs: number) => Promise<boolean>;
  onPreview?: (range: PipelineTrimPreview | null) => void;
}) {
  const t = useDirectorStudioT();
  const [point, setPoint] = useState(Math.round((inMs + outMs) / 2));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const seconds = Array.from({ length: 10 }, (_, i) =>
    Math.floor((inMs + (i * (outMs - inMs - 1)) / 10) / 1000)
  );
  const frames = useVideoTileFrames(url, 48, seconds);
  useEffect(() => {
    onPreview?.({ inMs, outMs, seekMs: point });
  }, [inMs, outMs, point, onPreview]);
  useEffect(() => () => onPreview?.(null), [onPreview]);
  const locked = busy || disabled || outMs - inMs < 200;
  const save = async () => {
    if (locked || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (await onConfirm(point)) onCancel();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <div
      role="group"
      aria-label={t('advancedVideo.split')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="flex h-16 w-full items-center gap-4 rounded-2xl bg-[#191919] px-3 shadow-xl">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          aria-label={t('advancedVideo.splitCancel')}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10"
        >
          <X size={16} />
        </button>
        <div className="relative h-12 min-w-0 flex-1">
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
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
            ))}
          </div>
          <div
            className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-[#fb23c2]"
            style={{ left: `${((point - inMs) / (outMs - inMs)) * 100}%` }}
          >
            <Scissors
              size={14}
              className="-translate-x-1/2 bg-[#191919] text-white"
            />
          </div>
          <input
            type="range"
            min={inMs + 100}
            max={outMs - 100}
            step={1}
            value={point}
            disabled={locked}
            aria-label={t('advancedVideo.split')}
            aria-valuetext={`${((point - inMs) / 1000).toFixed(2)}s / ${((outMs - point) / 1000).toFixed(2)}s`}
            onChange={(e) => setPoint(Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                setPoint((p) =>
                  Math.max(
                    inMs + 100,
                    Math.min(
                      outMs - 100,
                      p +
                        (e.key === 'ArrowRight' ? 1 : -1) *
                          (e.shiftKey ? 1000 : 100)
                    )
                  )
                );
              }
            }}
            className="absolute inset-0 z-20 h-full w-full cursor-col-resize opacity-0 focus-visible:opacity-30"
          />
          <output
            className="pointer-events-none absolute inset-x-0 bottom-1 z-10 flex justify-between px-2 text-xs text-white"
            aria-live="polite"
          >
            <span className="rounded bg-black/70 px-1">
              {((point - inMs) / 1000).toFixed(2)}s
            </span>
            <span className="rounded bg-black/70 px-1">
              {((outMs - point) / 1000).toFixed(2)}s
            </span>
          </output>
        </div>
        <button
          type="button"
          disabled={locked}
          onClick={() => void save()}
          aria-label={t('advancedVideo.splitConfirm')}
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
          {t('advancedVideo.editFailed')}
        </p>
      )}
    </div>
  );
}

export function PipelineShotMediaEdit({
  kind,
  shotId,
  url,
  timeline,
  disabled,
  volume,
  onClose,
  onPreview,
}: {
  kind: 'split' | 'audio';
  shotId: string;
  url: string;
  timeline: DirectorTimelineApi;
  disabled: boolean;
  volume?: number;
  onClose: () => void;
  onPreview?: (range: PipelineTrimPreview | null) => void;
}) {
  const t = useDirectorStudioT();
  const [total, setTotal] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [audioState, setAudioState] = useState<VideoAudioState | 'checking'>(
    'checking'
  );
  const [ids] = useState(() => [
    `dcl_${crypto.randomUUID()}`,
    `dcl_${crypto.randomUUID()}`,
  ]);
  useEffect(() => {
    let alive = true;
    void probeMediaMetadataFromUrl(url, 'video')
      .then((m) => {
        if (!alive) return;
        if (m?.duration && Number.isFinite(m.duration))
          setTotal(Math.round(m.duration * 1000));
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [url]);
  useEffect(() => {
    if (kind !== 'audio') return;
    let alive = true;
    setAudioState('checking');
    void probeVideoAudioTrack(url).then((state) => {
      if (alive) setAudioState(state);
    });
    return () => {
      alive = false;
    };
  }, [kind, url]);
  const clips = timeline.clips.filter(
    (c) => c.kind === 'shot' && c.shotId === shotId
  );
  const selected = clips.find((c) => c.id === selectedId) ?? clips[0];
  const save = async (point: number) => {
    if (
      disabled ||
      saving.current ||
      !timeline.editClips ||
      !total ||
      (kind === 'audio' && audioState !== 'present')
    )
      return false;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      return await timeline.editClips(
        planInlineVideoEdit({
          kind,
          clip: selected,
          shotId,
          url,
          totalMs: total,
          splitMs: point,
          clips: timeline.clips,
          leftId: ids[0],
          rightId: ids[1],
          volume,
        })
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  if (!total || timeline.loaded === false)
    return (
      <div className="rounded-2xl bg-[#191919] p-4 text-sm text-white/70">
        <span role={failed ? 'alert' : 'status'}>
          {t(
            failed
              ? 'advancedVideo.trimLoadFailed'
              : 'advancedVideo.trimLoading'
          )}
        </span>
        <button type="button" onClick={onClose} className="float-right">
          {t('advancedVideo.trimCancel')}
        </button>
      </div>
    );
  const inMs = selected?.sourceInMs ?? 0,
    outMs = selected?.sourceOutMs ?? total;
  const invalid =
    outMs > total || inMs < 0 || outMs - inMs < (kind === 'split' ? 200 : 100);
  return (
    <>
      {clips.length > 1 && (
        <label className="flex items-center gap-2 rounded-xl bg-[#191919] p-2 text-xs text-white/70">
          {t('advancedVideo.trimTarget')}
          <select
            aria-label={t('advancedVideo.trimTarget')}
            disabled={disabled || busy}
            value={selected.id}
            onChange={(e) => setSelectedId(e.target.value)}
            className="rounded bg-[#252525] p-1"
          >
            {clips.map((c, i) => (
              <option key={c.id} value={c.id}>
                {i + 1} · {(c.timelineStartMs / 1000).toFixed(2)}s
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === 'split' ? (
        <PipelineSplitStrip
          key={selected?.id ?? 'new'}
          url={url}
          inMs={inMs}
          outMs={outMs}
          disabled={disabled || invalid || !timeline.editClips}
          onCancel={onClose}
          onConfirm={save}
          onPreview={onPreview}
        />
      ) : (
        <div
          role="group"
          aria-label={t('advancedVideo.separateAudio')}
          className="rounded-2xl bg-[#191919] p-4 text-sm text-white"
        >
          <p className="mb-3 text-white/70">
            {t('advancedVideo.audioSeparateHint')}
          </p>
          {audioState !== 'present' && (
            <p role="status" className="mb-3 text-amber-200">
              {t(`advancedVideo.audioProbe.${audioState}`)}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <button type="button" disabled={busy} onClick={onClose}>
              {t('advancedVideo.trimCancel')}
            </button>
            <button
              type="button"
              disabled={
                disabled ||
                busy ||
                invalid ||
                audioState !== 'present' ||
                !timeline.editClips ||
                (selected?.volume ?? volume) === 0
              }
              onClick={async () => {
                try {
                  if (await save(0)) onClose();
                  else setFailed(true);
                } catch {
                  setFailed(true);
                }
              }}
              className="rounded-full bg-[#fb23c2] px-4 py-2 disabled:opacity-40"
            >
              {busy ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                t('advancedVideo.audioSeparateConfirm')
              )}
            </button>
          </div>
          {failed && (
            <p role="alert" className="mt-2 text-red-300">
              {t('advancedVideo.editFailed')}
            </p>
          )}
        </div>
      )}
      <p className="px-2 text-center text-xs text-white/50">
        {t(
          kind === 'split'
            ? 'advancedVideo.splitHint'
            : 'advancedVideo.audioSeparateFootnote'
        )}
      </p>
    </>
  );
}
