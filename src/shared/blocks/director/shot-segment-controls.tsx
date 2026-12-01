'use client';

/**
 * 等宽时码 + 一条 3px(hover 涨成 20px 的帧片胶片)轨 + 静音 + 全屏。我们此前
 * 直接摆原生 controls,不但样子差得远,拖动进度还会和后面要接的 clip 裁剪窗口
 * 打架。
 *
 * 诚实边界:裁剪把手(clip 的 source_in/out)得先拿到该镜的 clip 才画得出来,
 * 也是退回原生 controls 的(`controls:!Y`,`Y = 有 previewWindowMs`),所以这一版
 * 先只做播放条那半;clips 一接进来就在这里补两个可拖端点(见交付说明)。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { Maximize2, Pause, Play, Volume2, VolumeX } from 'lucide-react';

import { cn } from '@/shared/lib/utils';

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function ShotSegmentControls({
  videoRef,
  thumbnailUrl,
  onFullscreen,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  thumbnailUrl?: string | null;
  onFullscreen?: () => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);

  /* 播放器状态 → 控件条(别用 setInterval 轮询,timeupdate 就够)。 */
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const sync = () => {
      setPlaying(!el.paused);
      setMuted(el.muted);
      setCurrent(el.currentTime);
      if (Number.isFinite(el.duration)) setDuration(el.duration);
    };
    sync();
    el.addEventListener('timeupdate', sync);
    el.addEventListener('play', sync);
    el.addEventListener('pause', sync);
    el.addEventListener('loadedmetadata', sync);
    el.addEventListener('volumechange', sync);
    return () => {
      el.removeEventListener('timeupdate', sync);
      el.removeEventListener('play', sync);
      el.removeEventListener('pause', sync);
      el.removeEventListener('loadedmetadata', sync);
      el.removeEventListener('volumechange', sync);
    };
  }, [videoRef]);

  const seekTo = useCallback(
    (clientX: number) => {
      const el = videoRef.current;
      const track = trackRef.current;
      if (!el || !track || !Number.isFinite(el.duration)) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      el.currentTime = ratio * el.duration;
      setCurrent(el.currentTime);
    },
    [videoRef]
  );

  /* 拖动进度:指针按下后即使划出轨道也要继续跟(window 级监听)。 */
  useEffect(() => {
    if (!scrubbing) return;
    const move = (event: PointerEvent) => seekTo(event.clientX);
    const up = () => setScrubbing(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [scrubbing, seekTo]);

  const progress = duration > 0 ? Math.min(1, current / duration) : 0;
  const expanded = hovering || scrubbing;

  return (
    <div
      data-shot-controls="true"
      className="absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2.5 bg-gradient-to-t from-black/70 to-transparent px-3 pt-8 pb-2.5"
    >
      <div className="flex shrink-0 items-center">
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            const el = videoRef.current;
            if (!el) return;
            if (el.paused) void el.play().catch(() => undefined);
            else el.pause();
          }}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-colors hover:bg-white/15"
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <span className="block pl-3 text-[12px] leading-4 font-semibold tracking-[0.05px] tabular-nums whitespace-nowrap text-white">
          {clock(current)} / {clock(duration)}
        </span>
      </div>

      <div
        className="relative h-5 flex-1"
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
      >
        <div
          ref={trackRef}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration * 1000)}
          aria-valuenow={Math.round(current * 1000)}
          tabIndex={0}
          onPointerDown={(event) => {
            setScrubbing(true);
            seekTo(event.clientX);
          }}
          className={cn(
            'absolute inset-x-0 top-1/2 -translate-y-1/2 cursor-pointer touch-none overflow-hidden rounded-[6px] bg-white/25 transition-[height,background-color] duration-200 ease-out',
            expanded ? 'h-5' : 'h-[3px]'
          )}
        >
          {expanded && thumbnailUrl ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage: `url(${thumbnailUrl})`,
                backgroundSize: '48px 100%',
                backgroundRepeat: 'repeat-x',
                backgroundPosition: 'left center',
              }}
            />
          ) : null}
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-0 origin-left rounded-full',
              expanded ? 'bg-white/20' : 'bg-white'
            )}
            style={{ transform: `scaleX(${progress})` }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-[2px] bg-[#fb23c2] shadow-[0_0_0_0.5px_rgba(255,255,255,0.2)]"
            style={{ left: `${progress * 100}%` }}
          />
        </div>
      </div>

      <button
        type="button"
        aria-label={muted ? 'Unmute' : 'Mute'}
        onClick={() => {
          const el = videoRef.current;
          if (!el) return;
          el.muted = !el.muted;
          setMuted(el.muted);
        }}
        className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-colors hover:bg-white/15"
      >
        {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      <button
        type="button"
        aria-label="Fullscreen"
        onClick={() => {
          if (onFullscreen) {
            onFullscreen();
            return;
          }
          void videoRef.current?.requestFullscreen?.().catch(() => undefined);
        }}
        className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition-colors hover:bg-white/15"
      >
        <Maximize2 size={16} />
      </button>
    </div>
  );
}
