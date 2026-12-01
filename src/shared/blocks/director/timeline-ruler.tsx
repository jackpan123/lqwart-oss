'use client';

/**
 * Time ruler above the Director tracks. Labels and minor ticks each use the
 * smallest "nice" interval that keeps them a minimum distance apart, so the
 * ruler stays readable at every zoom level: frame steps when zoomed far in,
 * then seconds, minutes and hours.
 */
import { RULER_HEIGHT, TIMELINE_FPS, fmtClock } from './timeline-model';

const LABEL_MIN_GAP_PX = 120;
const TICK_MIN_GAP_PX = 18;
const INK = 'var(--color-text-icon-neutral-secondary, #8a9095)';
const FAINT = 'rgba(214,225,255,0.15)';
const GROUND = '#101112';

/** Candidate intervals in seconds, ascending: fractions of a second (in frames), then clock units. */
function niceIntervals(fps: number): number[] {
  const frameSteps = [1, 2, 5, 10, 15].filter((frames) => frames < fps).map((frames) => frames / fps);
  const clockSteps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
  return [...frameSteps, ...clockSteps];
}

/** Smallest interval (seconds) whose on-screen width is at least `minGapPx`. */
export function rulerInterval(pxPerSec: number, fps: number, minGapPx: number): number {
  const steps = niceIntervals(fps);
  return steps.find((seconds) => seconds * pxPerSec >= minGapPx) ?? steps[steps.length - 1];
}

/** Clock time for whole seconds, frame number ("12f") between them. */
function labelFor(seconds: number, fps: number): string {
  const frame = Math.round((seconds - Math.floor(seconds)) * fps);
  return frame === 0 || frame === fps ? fmtClock(Math.round(seconds) * 1000) : `${frame}f`;
}

function marks(totalSeconds: number, step: number): number[] {
  const count = Math.ceil(totalSeconds / step) + 1;
  return Array.from({ length: count + 1 }, (_, i) => Math.round(i * step * 1e6) / 1e6);
}

export function TimelineRuler({
  pxPerSec,
  widthPx,
  fps = TIMELINE_FPS,
  onSeekPointerDown,
}: {
  pxPerSec: number;
  /** Content width, excluding the lead-in padding added by the parent. */
  widthPx: number;
  fps?: number;
  onSeekPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const totalSeconds = widthPx / pxPerSec;
  const labelStep = rulerInterval(pxPerSec, fps, LABEL_MIN_GAP_PX);
  const tickStep = rulerInterval(pxPerSec, fps, TICK_MIN_GAP_PX);
  const labels = marks(totalSeconds, labelStep);
  const labelled = new Set(labels.map((t) => t.toFixed(3)));
  const ticks = marks(totalSeconds, tickStep).filter((t) => !labelled.has(t.toFixed(3)));

  return (
    <div
      data-timeline-seek=""
      onPointerDown={onSeekPointerDown}
      className="relative shrink-0 cursor-col-resize overflow-hidden bg-[#101112] select-none"
      style={{ height: RULER_HEIGHT }}
    >
      <svg aria-hidden="true" width={Math.max(1, widthPx)} height={RULER_HEIGHT} className="absolute top-0 left-0">
        {ticks.map((t) => (
          <rect key={`t${t}`} x={t * pxPerSec - 0.5} y={10} width={1} height={5} fill={FAINT} />
        ))}
        {labels.map((t) => {
          const x = t * pxPerSec;
          return (
            <g key={`l${t}`}>
              <rect x={x - 0.5} y={10} width={1} height={8} fill={INK} />
              {/* Backing plate so minor ticks never run through the label text. */}
              <rect x={x + 0.5} y={8} width={32} height={12} fill={GROUND} />
              <text
                x={x + 3.5}
                y={14}
                fill={INK}
                fontSize={9}
                fontWeight={500}
                fontFamily="Inter, sans-serif"
                dominantBaseline="middle"
              >
                {labelFor(t, fps)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
