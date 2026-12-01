'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

import type { DirectorClip } from '@/shared/contracts/director';
import { directorFilter } from '@/shared/contracts/director-filter';
import type { DirectorVisualTransform } from '@/shared/contracts/director-visual';
import { loadDirectorLut } from '@/shared/lib/director-lut';
import { createDirectorLutRenderer } from '@/shared/lib/director-lut-renderer';
import {
  directorClipDurationMs,
  directorClipsInLayerOrder,
} from '@/shared/lib/director-timeline-timing';

import { useDirectorStudioT } from './director-studio-i18n';

export function DirectorFilterPreview({
  clips,
  timeMs,
  container,
  visual,
  hidden = false,
  draft,
}: {
  clips: DirectorClip[];
  timeMs: number;
  container: RefObject<HTMLDivElement | null>;
  visual: DirectorVisualTransform;
  hidden?: boolean;
  draft?: { id: string; intensity: number } | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const visualRef = useRef(visual);
  visualRef.current = visual;
  const t = useDirectorStudioT();
  const filters = hidden
    ? []
    : directorClipsInLayerOrder(clips)
        .filter(
          (c) =>
            c.kind === 'filter' &&
            timeMs >= c.timelineStartMs &&
            timeMs < c.timelineStartMs + directorClipDurationMs(c)
        )
        .flatMap((c) => {
          const f = directorFilter(c.style);
          return f
            ? [
                {
                  ...f,
                  intensity: draft?.id === c.id ? draft.intensity : f.intensity,
                },
              ]
            : [];
        })
        .filter((f) => f.intensity > 0);
  const signature = JSON.stringify(filters);
  useEffect(() => {
    setFailed(false);
    setReady(false);
    if (!filters.length || !canvas.current) return;
    let disposed = false,
      frame = 0;
    let renderer: ReturnType<typeof createDirectorLutRenderer> | undefined;
    void Promise.all(
      filters.map(async (f) => ({
        lut: await loadDirectorLut(f.id),
        intensity: f.intensity,
      }))
    )
      .then((loaded) => {
        if (disposed || !canvas.current) return;
        renderer = createDirectorLutRenderer(canvas.current);
        const draw = () => {
          if (disposed) return;
          const source = container.current?.querySelector('video,img');
          if (
            source == null ||
            source instanceof HTMLVideoElement ||
            source instanceof HTMLImageElement
          ) {
            try {
              if (
                (source instanceof HTMLVideoElement && source.error) ||
                (source instanceof HTMLImageElement &&
                  source.complete &&
                  !source.naturalWidth)
              ) {
                setFailed(true);
                setReady(false);
                frame = requestAnimationFrame(draw);
                return;
              }
              renderer!.draw(source ?? null, loaded, {
                width: container.current!.clientWidth * devicePixelRatio,
                height: container.current!.clientHeight * devicePixelRatio,
                visual: visualRef.current,
              });
              if (
                (source instanceof HTMLVideoElement
                  ? source.videoWidth
                  : (source?.naturalWidth ?? 1)) > 0
              ) {
                setReady(true);
                setFailed(false);
              }
            } catch {
              setFailed(true);
              setReady(false);
              return;
            }
          }
          frame = requestAnimationFrame(draw);
        };
        draw();
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      renderer?.dispose();
    };
  }, [signature, container]);
  if (!filters.length) return null;
  return (
    <>
      <canvas
        ref={canvas}
        aria-label={t('editor.filter.preview')}
        data-filter-preview=""
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          visibility: ready ? 'visible' : 'hidden',
        }}
        className="bg-black"
      />
      {failed ? (
        <div
          role="alert"
          className="absolute bottom-2 left-2 z-20 rounded bg-red-950 p-2 text-xs text-white"
        >
          {t('editor.filter.failed')}
        </div>
      ) : !ready ? (
        <div
          role="status"
          className="absolute bottom-2 left-2 z-20 text-xs text-white"
        >
          {t('editor.filter.loading')}
        </div>
      ) : null}
    </>
  );
}
