'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';

import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';
import { useVideoTileFrames } from '@/shared/blocks/director/timeline-video-frames';
import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';

import type { PipelineTrimPreview } from './studio-pipeline-trim';
import { uploadStudioFile } from './studio-upload';

/** Decode locally. Timeout is a failure, never a successful capture of the wrong frame. */
export async function captureInlineFrame(
  video: HTMLVideoElement,
  seconds: number
): Promise<Blob> {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2)
    throw new Error('video is not ready');
  if (Math.abs(video.currentTime - seconds) > 0.001 || video.seeking) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener('seeked', done);
        video.removeEventListener('error', fail);
      };
      const done = () => {
        cleanup();
        resolve();
      };
      const fail = () => {
        cleanup();
        reject(new Error('frame seek failed'));
      };
      const timer = setTimeout(fail, 10000);
      video.addEventListener('seeked', done, { once: true });
      video.addEventListener('error', fail, { once: true });
      video.currentTime = seconds;
    });
  }
  if (video.seeking || Math.abs(video.currentTime - seconds) > 0.05)
    throw new Error('frame seek incomplete');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(video, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('frame encoding failed')),
      'image/png'
    )
  );
}

export function PipelineShotFrame({
  url,
  storyId,
  shotId,
  disabled,
  onClose,
  onPreview,
}: {
  url: string;
  storyId?: string;
  shotId: string;
  disabled: boolean;
  onClose: () => void;
  onPreview?: (range: PipelineTrimPreview | null) => void;
}) {
  const t = useDirectorStudioT();
  const video = useRef<HTMLVideoElement>(null);
  const saving = useRef(false);
  const [total, setTotal] = useState(0);
  const [point, setPoint] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [frame, setFrame] = useState<{
    blob: Blob;
    url: string;
    atMs: number;
  } | null>(null);
  const [saved, setSaved] = useState(false);
  const seconds = Array.from({ length: 10 }, (_, i) =>
    Math.floor((i * Math.max(0, total - 1)) / 10000)
  );
  const frames = useVideoTileFrames(url, 36, seconds);
  useEffect(() => {
    if (total) onPreview?.({ inMs: 0, outMs: total, seekMs: point });
  }, [point, total, onPreview]);
  useEffect(() => () => onPreview?.(null), [onPreview]);
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url);
    },
    [frame]
  );
  const capture = async () => {
    if (!video.current || saving.current || disabled || !total) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const blob = await captureInlineFrame(video.current, point / 1000);
      setFrame({ blob, url: URL.createObjectURL(blob), atMs: point });
      setSaved(false);
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const save = async () => {
    if (!frame || !storyId || saving.current || disabled || saved) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await uploadStudioFile(
        storyId,
        new File([frame.blob], `${shotId}-${frame.atMs}ms.png`, {
          type: 'image/png',
        })
      );
      setSaved(true);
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
      aria-label={t('advancedVideo.grab')}
      className="relative mx-auto w-[554px] max-w-full"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <video
        ref={video}
        crossOrigin="anonymous"
        src={corsSafeUrl(url)}
        preload="auto"
        muted
        playsInline
        className="hidden"
        onLoadedData={(e) => {
          const duration = e.currentTarget.duration;
          if (Number.isFinite(duration) && duration > 0)
            setTotal(Math.round(duration * 1000));
          else setFailed(true);
        }}
        onError={() => setFailed(true)}
      />
      <div className="flex h-[52px] items-center gap-3 rounded-xl border border-white/10 bg-[#191919] px-3">
        <button
          type="button"
          aria-label={t('advancedVideo.frameCancel')}
          disabled={busy}
          onClick={onClose}
          className="text-white/80"
        >
          <X size={16} />
        </button>
        <div className="relative h-9 min-w-0 flex-1">
          <div
            className="absolute inset-0 flex overflow-hidden rounded"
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
            className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-white"
            style={{ left: `${total ? (point / total) * 100 : 0}%` }}
          />
          <input
            type="range"
            min={0}
            max={Math.max(0, total - 1)}
            step={1}
            value={point}
            disabled={disabled || busy || !total}
            aria-label={t('advancedVideo.frameTime')}
            aria-valuetext={`${(point / 1000).toFixed(2)}s`}
            onChange={(e) => setPoint(Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                setPoint((p) =>
                  Math.max(
                    0,
                    Math.min(
                      total - 1,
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
          <output className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 rounded bg-black/70 px-1 text-xs text-white">
            {(point / 1000).toFixed(2)}s
          </output>
        </div>
        <button
          type="button"
          disabled={disabled || busy || !total}
          onClick={() => void capture()}
          className="rounded-xl bg-[#fb23c2] px-3 py-2 text-xs text-white disabled:opacity-40"
        >
          {busy ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            t('advancedVideo.frameCapture')
          )}
        </button>
      </div>
      {frame && (
        <div className="absolute inset-x-0 bottom-[60px] rounded-xl border border-white/10 bg-[#191919] p-3 text-xs text-white/80 shadow-xl">
          <img
            src={frame.url}
            alt={t('advancedVideo.frameResult', {
              time: (frame.atMs / 1000).toFixed(2),
            })}
            className="mx-auto max-h-48 w-auto rounded"
          />
          <div className="mt-2 flex items-center justify-end gap-4">
            <span role="status" className="mr-auto">
              {saved
                ? t('advancedVideo.frameSaved')
                : t('advancedVideo.frameHint')}
            </span>
            <a
              href={frame.url}
              download={`${shotId}-${frame.atMs}ms.png`}
              className="flex items-center gap-1"
            >
              <Download size={14} />
              {t('advancedVideo.frameDownload')}
            </a>
            {storyId && (
              <button
                type="button"
                onClick={() => void save()}
                disabled={disabled || busy || saved}
                className="rounded-full bg-white/10 px-3 py-2 disabled:opacity-40"
              >
                {t('advancedVideo.frameSave')}
              </button>
            )}
          </div>
        </div>
      )}
      {!total && !failed && (
        <p role="status" className="p-2 text-center text-xs text-white/60">
          {t('advancedVideo.trimLoading')}
        </p>
      )}
      {failed && (
        <p
          role="alert"
          className="rounded bg-[#191919] p-2 text-sm text-red-300"
        >
          {t('advancedVideo.frameFailed')}
        </p>
      )}
    </div>
  );
}
