'use client';

/**
 * live-recon §C:`Trim video` / `30.0s` / `Select 4.0s–30.0s to keep` /
 * `Cancel` `Confirm`)。
 *
 * 这不是装饰面板:Confirm 真写库 —— 镜头 clip 改 `sourceInMs/sourceOutMs`
 * (源窗真裁,画面跟着位移),音频/字幕 clip 改 `timelineStartMs/durationMs`。
 * 两个把手都能拖,最短受 MIN_CLIP_SPAN_MS(100ms)约束。
 *
 * 的 relative 容器里,不走 Portal —— 时间轴 dock 自己就是最外层圆角卡,
 * 不存在被祖先 overflow 裁掉的问题(内容区的 overflow 在更里面那层)。
 */
import { useCallback, useRef, useState } from 'react';

import { useDirectorStudioT } from './director-studio-i18n';
import { MIN_CLIP_SPAN_MS } from './timeline-model';

const fmt = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export function TimelineTrimPanel({
  totalMs,
  initialInMs,
  initialOutMs,
  busy,
  onCancel,
  onConfirm,
}: {
  /** 可裁范围的总长(镜头 = 源时长;音频/字幕 = 当前时长)。 */
  totalMs: number;
  initialInMs: number;
  initialOutMs: number;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (inMs: number, outMs: number) => void;
}) {
  const t = useDirectorStudioT();
  const [inMs, setInMs] = useState(Math.max(0, initialInMs));
  const [outMs, setOutMs] = useState(Math.min(totalMs, initialOutMs));
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<'in' | 'out' | null>(null);

  const msFromPointer = useCallback(
    (clientX: number) => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return null;
      const ratio = (clientX - rect.left) / rect.width;
      return Math.round(Math.max(0, Math.min(1, ratio)) * totalMs);
    },
    [totalMs]
  );

  const onPointerDown = (edge: 'in' | 'out') => (e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = edge;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* 抓不住就退回冒泡的 pointermove。 */
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const ms = msFromPointer(e.clientX);
    if (ms == null) return;
    if (dragRef.current === 'in') {
      setInMs(Math.min(ms, outMs - MIN_CLIP_SPAN_MS));
    } else {
      setOutMs(Math.max(ms, inMs + MIN_CLIP_SPAN_MS));
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const leftPct = totalMs > 0 ? (inMs / totalMs) * 100 : 0;
  const rightPct = totalMs > 0 ? (outMs / totalMs) * 100 : 100;

  return (
    /* 往**下**弹:时间轴 dock 外壳是 `overflow-clip` 的圆角卡,工具行贴在
       卡顶,往上弹会被祖先安静裁掉(本仓栽过三次的老坑)。 */
    <div className="absolute top-full left-0 z-50 mt-2 w-[280px] rounded-[12px] border border-white/10 bg-[#161718] p-3 shadow-[0_8px_32px_rgba(0,0,0,0.6)]">
      <div className="flex items-center justify-between">
        <p className="text-[12px] font-semibold text-white">
          {t('editor.trim')}
        </p>
        <span className="font-mono text-[11px] text-[#8a9095]">
          {fmt(totalMs)}
        </span>
      </div>
      <div
        ref={trackRef}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative mt-3 h-6 select-none"
      >
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/[0.08]" />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-[#ff40cf]"
          style={{ left: `${leftPct}%`, right: `${100 - rightPct}%` }}
        />
        <button
          type="button"
          aria-label={t('editor.trimStart')}
          onPointerDown={onPointerDown('in')}
          className="absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 cursor-col-resize rounded-[3px] bg-white"
          style={{ left: `${leftPct}%` }}
        />
        <button
          type="button"
          aria-label={t('editor.trimEnd')}
          onPointerDown={onPointerDown('out')}
          className="absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 cursor-col-resize rounded-[3px] bg-white"
          style={{ left: `${rightPct}%` }}
        />
      </div>
      <p className="mt-2 text-[11px] text-[#8a9095]">
        {t('editor.trimKeep', { start: fmt(inMs), end: fmt(outMs) })}
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex h-7 cursor-pointer items-center rounded-[8px] px-3 text-[11px] font-medium text-[#c8cbd0] hover:bg-white/[0.06]"
        >
          {t('editor.cancel')}
        </button>
        <button
          type="button"
          disabled={busy || outMs - inMs < MIN_CLIP_SPAN_MS}
          onClick={() => onConfirm(inMs, outMs)}
          className="flex h-7 cursor-pointer items-center rounded-[8px] bg-[#ff40cf] px-3 text-[11px] font-medium text-white hover:opacity-90 disabled:cursor-default disabled:opacity-40"
        >
          {t('editor.confirm')}
        </button>
      </div>
    </div>
  );
}
