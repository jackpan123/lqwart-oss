'use client';

/**
 * Audio clip waveform for the Director timeline.
 *
 * Each file is decoded once (per URL, cached for the session) into a fixed
 * envelope of peak amplitudes. Drawing picks the slice that the clip actually
 * plays (sourceIn → sourceOut), reduces it to one bar per 2 px column and
 * scales bars to the loudest point in that slice, so a quiet clip still reads.
 * Until decoding finishes a stable, URL-seeded placeholder is drawn.
 */
import { useEffect, useRef, useState } from 'react';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';

const ENVELOPE_POINTS = 2048;
const HEIGHT_PX = 10;
const BAR_PITCH_PX = 2;
const MIN_BAR_PX = 2;

interface Envelope {
  peaks: Float32Array;
  durationMs: number;
}

const envelopes = new Map<string, Promise<Envelope | null>>();

/** Peak absolute amplitude per envelope point, from the first channel. */
function envelopeOf(samples: Float32Array): Float32Array {
  const peaks = new Float32Array(ENVELOPE_POINTS);
  const span = samples.length / ENVELOPE_POINTS;
  for (let p = 0; p < ENVELOPE_POINTS; p++) {
    let loudest = 0;
    const end = Math.min(samples.length, Math.ceil((p + 1) * span));
    for (let i = Math.floor(p * span); i < end; i++) loudest = Math.max(loudest, Math.abs(samples[i]));
    peaks[p] = loudest;
  }
  return peaks;
}

function loadEnvelope(url: string): Promise<Envelope | null> {
  let pending = envelopes.get(url);
  if (pending) return pending;
  pending = (async () => {
    const AudioCtx =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      // CORS-safe URL: the CDN cache does not key on Origin, so plain URLs can return headerless copies.
      const response = await fetch(corsSafeUrl(url));
      if (!response.ok) return null;
      const ctx = new AudioCtx();
      try {
        const audio = await ctx.decodeAudioData(await response.arrayBuffer());
        return { peaks: envelopeOf(audio.getChannelData(0)), durationMs: audio.duration * 1000 };
      } finally {
        void ctx.close().catch(() => undefined);
      }
    } catch {
      return null;
    }
  })();
  envelopes.set(url, pending);
  return pending;
}

/** Deterministic 0..1 values seeded from the URL (mulberry32), smoothed so it reads like audio. */
function placeholderBars(url: string, count: number): Float32Array {
  let seed = 0;
  for (let i = 0; i < url.length; i++) seed = (Math.imul(seed, 31) + url.charCodeAt(i)) | 0;
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bars = new Float32Array(count);
  let level = 0.5;
  for (let i = 0; i < count; i++) {
    level = level * 0.6 + next() * 0.4;
    bars[i] = 0.2 + level * 0.8;
  }
  return bars;
}

/** One value per bar: the loudest envelope point within the bar's share of the clip window. */
function barsFromEnvelope(env: Envelope, count: number, inMs: number, outMs: number): Float32Array {
  const toPoint = (ms: number) => Math.min(ENVELOPE_POINTS, Math.max(0, (ms / Math.max(1, env.durationMs)) * ENVELOPE_POINTS));
  const first = toPoint(inMs);
  const last = Math.max(first + 1, toPoint(outMs));
  const perBar = (last - first) / count;
  const bars = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    const from = Math.floor(first + b * perBar);
    const to = Math.max(from + 1, Math.floor(first + (b + 1) * perBar));
    let loudest = 0;
    for (let p = from; p < to && p < ENVELOPE_POINTS; p++) loudest = Math.max(loudest, env.peaks[p]);
    bars[b] = loudest;
  }
  return bars;
}

export function DirectorWaveform({
  url,
  widthPx,
  color,
  sourceInMs,
  sourceOutMs,
  className,
}: {
  url: string;
  /** CSS width of the canvas. */
  widthPx: number;
  /** Bar colour (follows the clip's selected state). */
  color: string;
  /** Part of the file the clip plays; defaults to the whole file. */
  sourceInMs?: number | null;
  sourceOutMs?: number | null;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [envelope, setEnvelope] = useState<Envelope | null>(null);
  const width = Math.max(1, Math.round(widthPx));

  useEffect(() => {
    let current = true;
    void loadEnvelope(url).then((env) => {
      if (current && env) setEnvelope(env);
    });
    return () => {
      current = false;
    };
  }, [url]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(HEIGHT_PX * scale);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, HEIGHT_PX);
    g.fillStyle = color;

    const count = Math.max(1, Math.floor(width / BAR_PITCH_PX));
    const bars = envelope
      ? barsFromEnvelope(envelope, count, sourceInMs ?? 0, sourceOutMs ?? envelope.durationMs)
      : placeholderBars(url, count);

    const loudest = bars.reduce((max, v) => Math.max(max, v), 0) || 1;
    const usable = HEIGHT_PX - 1;
    for (let b = 0; b < count; b++) {
      const h = Math.max(MIN_BAR_PX, (bars[b] / loudest) * usable);
      g.fillRect(b * BAR_PITCH_PX, (HEIGHT_PX - h) / 2, 1, h);
    }
  }, [envelope, width, color, sourceInMs, sourceOutMs, url]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width, height: HEIGHT_PX }}
      className={`pointer-events-none h-2.5 min-w-0 flex-1 ${className ?? ''}`}
    />
  );
}
