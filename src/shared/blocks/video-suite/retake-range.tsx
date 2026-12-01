'use client';

/**
 * LTX 2.3 Retake 的内联选段:
 * `Range to retake (at least 2 seconds)` —— 一根双柄滑杆 + 两端读数 +
 * 有片时上方两格 16:9 Start / End 预览帧。
 *
 * `duration = Math.min(Math.round(10*d)/10, d)`;Slider `min:0, max:d, step:.1,
 * minStepsBetweenThumbs:20`(两柄最小间距 2.0 s);读数 `${x.toFixed(1)}s`;
 * 预览帧是一只隐藏 `<video crossOrigin>` seek 后画进 canvas、`toDataURL(
 * "image/jpeg",.7)`。选段最长 20.0 是 fal `ltx-2.3/retake-video` 的 duration
 *
 * 仓里没有 @radix-ui/react-slider(见 director/timeline-zoom-slider.tsx 头注),
 * 照它手写:两个 thumb 各 role=slider + aria-valuemin / max / now + 方向键。
 *
 * 纯受控:值与回调由渲染器给;区间规整与提交体换算是下面几个纯函数,单测直接喂。
 */
import { useEffect, useRef, useState } from 'react';

import { Block } from './fields';

/** 选段(秒)。 */
export type RetakeRange = { start: number; end: number };

type SpanLimits = { minSpan: number; maxSpan: number };

/** 抹掉浮点尾差(3.3 − 1.2 = 2.0999999999999996 这种)。 */
const fix = (value: number): number => Math.round(value * 1e6) / 1e6;
const round1 = (value: number): number => Math.round(value * 10) / 10;

/** 放片后的默认选段:start 0,选段 = min(round1(片长), 片长, 上限)。 */
export function defaultRetakeRange(
  duration: number,
  maxSpan: number
): RetakeRange {
  return { start: 0, end: Math.min(round1(duration), duration, maxSpan) };
}

/**
 * 按片长与间距约束规整一个选段。`moved` = 刚动过的那一柄:动起点就夹起点、
 * 也是「挡住」而不是「推开」)。
 */
export function normalizeRetakeRange(
  range: RetakeRange,
  duration: number,
  { minSpan, maxSpan }: SpanLimits,
  moved: 'start' | 'end' = 'end'
): RetakeRange {
  if (!(duration > 0)) return { start: 0, end: 0 };
  // 片比最小间距还短(上传闸 3 s 起,理论上到不了):整段即选段。
  if (duration <= minSpan) return { start: 0, end: fix(duration) };
  let start = Math.max(0, Math.min(range.start, duration));
  let end = Math.max(0, Math.min(range.end, duration));
  if (moved === 'start') {
    const lo = Math.max(0, end - maxSpan);
    const hi = end - minSpan;
    if (hi < 0) {
      start = 0;
      end = Math.min(duration, minSpan);
    } else {
      start = Math.min(Math.max(start, lo), hi);
    }
  } else {
    const lo = start + minSpan;
    const hi = Math.min(duration, start + maxSpan);
    if (lo > duration) {
      end = duration;
      start = Math.max(0, duration - minSpan);
    } else {
      end = Math.min(Math.max(end, lo), hi);
    }
  }
  return { start: fix(start), end: fix(end) };
}

/**
 * 选段 → 提交体:核心 duration(整数,计价秒)= ceil(选段);起点一位小数;
 * 精确选段两位小数(适配器再保留一位、夹 2–20)。
 */
export function retakeSubmission(range: RetakeRange): {
  duration: number;
  startTime: number;
  seconds: number;
} {
  const span = fix(range.end - range.start);
  return {
    duration: Math.max(1, Math.ceil(span)),
    startTime: round1(range.start),
    seconds: Math.round(span * 100) / 100,
  };
}

/* ------------------------------------------------------------------ *
 * 预览帧
 * ------------------------------------------------------------------ */

/**
 * 给隐藏 video 的地址加一个无害查询参数:媒体域有「缓存复用无 ACAO 响应」的坑
 * —— 同一 URL 先被槽里不带 crossOrigin 的 <video> 拉过,带 crossOrigin 的再拉
 * 会命中那份没有 Access-Control-Allow-Origin 的缓存,canvas 就被污染。
 */
function frameProbeUrl(url: string): string {
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}retake-frame=1`;
}

function waitFor(
  video: HTMLVideoElement,
  event: 'loadeddata' | 'seeked',
  ms: number
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      video.removeEventListener(event, onEvent);
      video.removeEventListener('error', onError);
      clearTimeout(timer);
      resolve(ok);
    };
    const onEvent = () => done(true);
    const onError = () => done(false);
    video.addEventListener(event, onEvent);
    video.addEventListener('error', onError);
    const timer = setTimeout(() => done(false), ms);
  });
}

/** seek 到 t 秒画一帧;失败(跨域污染 / 超时 / 解码错)回 null,不出图。 */
async function grabFrame(
  video: HTMLVideoElement,
  seconds: number
): Promise<string | null> {
  try {
    if (video.readyState < 2) {
      const ok = await waitFor(video, 'loadeddata', 8000);
      if (!ok) return null;
    }
    const target = Math.max(0, seconds);
    if (Math.abs(video.currentTime - target) > 0.001) {
      const seeked = waitFor(video, 'seeked', 5000);
      video.currentTime = target;
      if (!(await seeked)) return null;
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) return null;
    const scale = Math.min(1, 480 / width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return null;
  }
}

/** Start / End 两格预览帧。seek 串行排队(一只 video 同时只能停在一处)。 */
function useRetakeFrames(
  url: string | null,
  start: number,
  end: number
): { start: string | null; end: string | null } {
  const [frames, setFrames] = useState<{
    start: string | null;
    end: string | null;
  }>({ start: null, end: null });
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    setFrames({ start: null, end: null });
    if (!url) return;
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.src = frameProbeUrl(url);
    videoRef.current = video;
    return () => {
      videoRef.current = null;
      video.removeAttribute('src');
    };
  }, [url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!url || !video) return;
    let cancelled = false;
    // 拖动 / 连按方向键时别每一步都 seek:停 150ms 再取。
    const timer = setTimeout(() => {
      queueRef.current = queueRef.current.then(async () => {
        if (cancelled) return;
        const startFrame = await grabFrame(video, start);
        if (cancelled) return;
        const duration = Number.isFinite(video.duration) ? video.duration : end;
        // End 帧取 min(终点, 片长 − 0.01):停在片尾那一刻多数解码器给黑帧。
        const endFrame = await grabFrame(
          video,
          Math.max(0, Math.min(end, duration - 0.01))
        );
        if (cancelled) return;
        setFrames({ start: startFrame, end: endFrame });
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [url, start, end]);

  return frames;
}

/* ------------------------------------------------------------------ *
 * 控件
 * ------------------------------------------------------------------ */

export function RetakeRangeField({
  title,
  duration,
  videoUrl,
  range,
  minSpan,
  maxSpan,
  step = 0.1,
  onChange,
}: {
  title: string;
  /** 源片真实时长(秒);槽空 / 还没探出 = null → 整根禁用。 */
  duration: number | null;
  /** 源片地址(预览帧用);槽空 = null。 */
  videoUrl: string | null;
  /** 当前选段(已规整);槽空时忽略。 */
  range: RetakeRange;
  minSpan: number;
  maxSpan: number;
  step?: number;
  onChange: (range: RetakeRange) => void;
}) {
  const enabled = duration !== null && duration > 0 && Boolean(videoUrl);
  const max = enabled ? duration : 0;
  const start = enabled ? range.start : 0;
  const end = enabled ? range.end : 0;
  const frames = useRetakeFrames(enabled ? videoUrl : null, start, end);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<'start' | 'end' | null>(null);

  const pct = (value: number) => (max > 0 ? (value / max) * 100 : 0);
  const snap = (value: number) => fix(Math.round(value / step) * step);

  const move = (thumb: 'start' | 'end', value: number) => {
    if (!enabled) return;
    const next =
      thumb === 'start' ? { start: value, end } : { start, end: value };
    onChange(normalizeRetakeRange(next, max, { minSpan, maxSpan }, thumb));
  };

  const valueFromPointer = (clientX: number): number | null => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || max <= 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return snap(ratio * max);
  };

  const onKeyDown =
    (thumb: 'start' | 'end') => (event: React.KeyboardEvent) => {
      if (!enabled) return;
      const current = thumb === 'start' ? start : end;
      let next: number | null = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        next = snap(current) + step;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
        next = snap(current) - step;
      } else if (event.key === 'PageUp') {
        next = snap(current) + step * 10;
      } else if (event.key === 'PageDown') {
        next = snap(current) - step * 10;
      } else if (event.key === 'Home') {
        next = 0;
      } else if (event.key === 'End') {
        next = max;
      }
      if (next === null) return;
      event.preventDefault();
      move(thumb, fix(next));
    };

  const thumb = (which: 'start' | 'end') => {
    const value = which === 'start' ? start : end;
    return (
      <span
        role="slider"
        tabIndex={enabled ? 0 : -1}
        aria-label={which === 'start' ? 'Start time' : 'End time'}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={`${value.toFixed(1)}s`}
        aria-disabled={!enabled || undefined}
        data-disabled={!enabled ? '' : undefined}
        onKeyDown={onKeyDown(which)}
        className={`absolute top-1/2 block h-4 w-2 -translate-x-1/2 -translate-y-1/2 rounded-[4px] bg-white focus-visible:ring-2 focus-visible:ring-[#fb23c2] focus-visible:outline-none ${
          enabled ? 'cursor-grab active:cursor-grabbing' : 'cursor-not-allowed'
        }`}
        style={{ left: `${pct(value)}%` }}
      />
    );
  };

  return (
    <Block title={title}>
      <div
        className={`flex flex-col gap-2 px-3 pb-3 ${enabled ? '' : 'opacity-50'}`}
      >
        {enabled && (
          <div className="grid grid-cols-2 gap-2">
            {(['start', 'end'] as const).map((which) => (
              <div
                key={which}
                className="relative aspect-video overflow-hidden rounded-[10px] bg-[#101112]"
              >
                {frames[which] && (
                  // eslint-disable-next-line @next/next/no-img-element -- data: URL 帧图
                  <img
                    src={frames[which]!}
                    alt={which === 'start' ? 'Start frame' : 'End frame'}
                    className="absolute inset-0 size-full object-contain"
                  />
                )}
                <span className="absolute bottom-1.5 left-1.5 rounded-[6px] bg-black/60 px-1.5 py-0.5 text-[11px] leading-4 font-medium text-white">
                  {which === 'start' ? 'Start' : 'End'}
                </span>
              </div>
            ))}
          </div>
        )}
        <div
          ref={trackRef}
          className="relative flex h-6 w-full touch-none items-center select-none"
          onPointerDown={(event) => {
            if (!enabled) return;
            const value = valueFromPointer(event.clientX);
            if (value === null) return;
            event.preventDefault();
            // 离谁近拖谁(落在区间外就是外侧那一柄)。
            const which: 'start' | 'end' =
              value <= start
                ? 'start'
                : value >= end
                  ? 'end'
                  : value - start <= end - value
                    ? 'start'
                    : 'end';
            dragRef.current = which;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            move(which, value);
          }}
          onPointerMove={(event) => {
            if (!dragRef.current || event.buttons !== 1) return;
            const value = valueFromPointer(event.clientX);
            if (value !== null) move(dragRef.current, value);
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
        >
          <span className="relative h-1 w-full rounded-full bg-[#ddeaf8]/[0.08]">
            <span
              aria-hidden
              className="absolute h-full rounded-full bg-[#fb23c2]"
              style={{
                left: `${pct(start)}%`,
                right: `${100 - pct(end)}%`,
              }}
            />
          </span>
          {thumb('start')}
          {thumb('end')}
        </div>
        <div className="flex items-center justify-between text-[12px] leading-4 text-[#9ba1a6] tabular-nums">
          <span>{`${start.toFixed(1)}s`}</span>
          <span>{`${end.toFixed(1)}s`}</span>
        </div>
      </div>
    </Block>
  );
}
