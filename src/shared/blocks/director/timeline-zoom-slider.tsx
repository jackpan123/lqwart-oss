'use client';

/**
 * 轨 `relative h-1 w-full grow cursor-pointer overflow-hidden rounded-full
 *     bg-[rgba(221,234,248,0.08)]`
 * 把手 `block h-3 w-1.5 cursor-grab rounded-[4px] bg-white transition-colors
 *     duration-150 ease-out focus-visible:outline-none focus-visible:ring-2
 *     focus-visible:ring-border-brand-default active:cursor-grabbing`
 * 外层 `aria-label={t('editor.zoom')}`,`min=0 max=100 step=0.5`,容器 `w-24`。
 *
 * 值是 **0~100 的滑杆刻度**(对数映射到 10~500 px/s),换算在
 * timeline-model 的 `zoomToSlider` / `sliderToZoom`,两边共用一份。
 */
import { useCallback, useRef } from 'react';

import { useDirectorStudioT } from './director-studio-i18n';

const STEP = 0.5;

export function TimelineZoomSlider({
  value,
  onValueChange,
}: {
  /** 0~100。 */
  value: number;
  onValueChange: (next: number) => void;
}) {
  const t = useDirectorStudioT();
  const trackRef = useRef<HTMLSpanElement>(null);
  const clamped = Math.max(0, Math.min(100, value));

  const valueFromPointer = useCallback((clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const ratio = (clientX - rect.left) / rect.width;
    const raw = Math.max(0, Math.min(100, ratio * 100));
    return Math.round(raw / STEP) * STEP;
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = valueFromPointer(e.clientX);
    if (next != null) onValueChange(next);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.buttons !== 1) return;
    const next = valueFromPointer(e.clientX);
    if (next != null) onValueChange(next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const big = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onValueChange(Math.min(100, clamped + big));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onValueChange(Math.max(0, clamped - big));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onValueChange(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onValueChange(100);
    }
  };

  return (
    <span
      className="relative flex w-24 touch-none items-center select-none"
      aria-label={t('editor.zoom')}
    >
      <span
        ref={trackRef}
        role="presentation"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        className="relative h-1 w-full grow cursor-pointer overflow-hidden rounded-full bg-[rgba(221,234,248,0.08)]"
      >
        <span
          className="absolute h-full rounded-full bg-[#696e77]"
          style={{ left: '0%', right: `${100 - clamped}%` }}
        />
      </span>
      <span
        className="pointer-events-none absolute"
        style={{ left: `calc(${clamped}% )`, transform: 'translateX(-50%)' }}
      >
        <span
          role="slider"
          tabIndex={0}
          aria-label={t('editor.zoom')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clamped}
          aria-orientation="horizontal"
          onKeyDown={onKeyDown}
          className="pointer-events-auto block h-3 w-1.5 cursor-grab rounded-[4px] bg-white transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[#ff40cf] focus-visible:outline-none active:cursor-grabbing"
        />
      </span>
    </span>
  );
}
