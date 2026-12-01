'use client';

import { useEffect, useRef, useState } from 'react';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';
import { AddIcon, TrashIcon } from '@/shared/blocks/image-suite/suite-icons';
import { OaVoiceSquareBold } from '@/shared/blocks/icons/oa';

import { AUDIO_UPLOAD_COVER_IMAGE } from './assets';
import {
  PauseFillIcon,
  PlayFillIcon,
  ReverseTimeArrowIcon,
  UploadArrowIcon,
} from './icons';

/* ------------------------------------------------------------------ *
 * 空态图标块
 * ------------------------------------------------------------------ */

export function AudioUploadDropIcon() {
  return (
    <span className="relative size-[44px] shrink-0 rounded-full">
      <span className="absolute inset-0 rounded-full bg-[rgba(214,225,255,0.1)]" />
      <span className="absolute top-[12px] left-[12px] size-[20px] overflow-clip text-white">
        <OaVoiceSquareBold size={20} />
      </span>
      <span className="absolute top-[26px] left-[32px] flex size-[24px] items-center justify-center overflow-clip rounded-full bg-[#101112] text-white">
        <AddIcon className="size-4" />
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ *
 * hover 动作三键
 * ------------------------------------------------------------------ */

type TileAction = {
  id: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
};

/**
 * `absolute top-[4px] right-[4px] flex gap-[2px]`,每键黑底
 * `bg-[rgba(0,0,0,0.95)] p-[8px] rounded-[10px]`,16px 白图标;
 * 不 hover 时淡出上移并 `pointer-events-none`。
 */
function TileActions({ show, actions }: { show: boolean; actions: TileAction[] }) {
  return (
    <div
      className={`absolute top-[4px] right-[4px] z-10 flex gap-[2px] transition-all duration-200 ease-out ${
        show
          ? 'pointer-events-auto translate-y-0 opacity-100'
          : 'pointer-events-none -translate-y-1 opacity-0'
      }`}
    >
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          aria-label={action.label}
          onClick={action.onClick}
          className="flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] !border-0 !bg-[rgba(0,0,0,0.95)] p-[8px] transition-colors duration-150 hover:!bg-black active:!bg-black/80"
        >
          <span className="flex size-[16px] items-center justify-center text-white [&_svg]:size-4">
            {action.icon}
          </span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 波形
 * ------------------------------------------------------------------ */

const BAR_COUNT = 125;
const BAR_MIN = 4;
const BAR_MAX = 21;

/**
 * 解码失败也能画出一条「像波形」的占位,不至于一排秃 4px 柱。
 */
function syntheticAmplitude(index: number): number {
  return Math.min(
    1,
    0.4 +
      (0.35 * Math.abs(Math.sin(0.15 * index)) +
        0.25 * Math.abs(Math.cos(0.08 * index)) +
        0.2 * Math.abs(Math.sin(0.3 * index)) +
        0.15 * (0.5 * Math.sin(1.7 * index) + 0.5))
  );
}

/** 解出 125 桶峰值幅值(0..1,按全曲最大值归一)。抛错交给调用方兜。 */
async function analyzeWaveform(src: string): Promise<number[]> {
  const fetchUrl = src.startsWith('blob:') ? src : corsSafeUrl(src);
  const buffer = await fetch(fetchUrl).then((res) => {
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    return res.arrayBuffer();
  });
  type AudioContextCtor = new () => AudioContext;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) throw new Error('no AudioContext');
  const context = new Ctor();
  try {
    const decoded = await context.decodeAudioData(buffer);
    const channel = decoded.getChannelData(0);
    const bucket = Math.max(1, Math.floor(channel.length / BAR_COUNT));
    const peaks: number[] = [];
    let max = 0;
    for (let i = 0; i < BAR_COUNT; i++) {
      let peak = 0;
      const start = i * bucket;
      const end = Math.min(channel.length, start + bucket);
      // 每桶抽样最多 64 点取峰值:整曲逐样本扫一遍对 90s/48kHz 是四百多万次循环。
      const step = Math.max(1, Math.floor((end - start) / 64));
      for (let j = start; j < end; j += step) {
        const value = Math.abs(channel[j] ?? 0);
        if (value > peak) peak = value;
      }
      peaks.push(peak);
      if (peak > max) max = peak;
    }
    return max > 0 ? peaks.map((p) => p / max) : peaks;
  } finally {
    void context.close();
  }
}

function WaveBars({
  amplitudes,
  progress,
}: {
  /** null = 还没解出来(或解不出来)→ 全柱 minHeight 占位。 */
  amplitudes: number[] | null;
  /** 0..100。 */
  progress: number;
}) {
  return (
    <div className="flex h-[52px] w-full items-center gap-[2px]">
      {Array.from({ length: BAR_COUNT }, (_, index) => {
        if (amplitudes === null) {
          return (
            <div
              key={index}
              className="shrink-0 rounded-[14px] bg-white/20"
              style={{ width: 2, height: BAR_MIN }}
            />
          );
        }
        const amplitude = amplitudes[index] ?? syntheticAmplitude(index);
        const height = Math.max(
          BAR_MIN,
          Math.min(BAR_MAX, BAR_MIN + (BAR_MAX - BAR_MIN) * amplitude)
        );
        const active = (index / BAR_COUNT) * 100 < progress;
        return (
          <div
            key={index}
            className={`flex-1 rounded-full transition-colors ${active ? '' : 'bg-white/20'}`}
            style={{
              height,
              backgroundColor: active
                ? `hsl(${160 + 140 * (index / BAR_COUNT)}, 80%, 65%)`
                : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 已选态:音频波形瓦片
 * ------------------------------------------------------------------ */

export function AudioPlayerTile({
  src,
  onUpload,
  onHistory,
  onRemove,
}: {
  /** blob:(本地)或 https(素材库)。 */
  src: string;
  /** hover 三键:换文件(开系统文件框)。 */
  onUpload: () => void;
  /** hover 三键:从素材库选(开 History 浮层)。 */
  onHistory: () => void;
  /** hover 三键:清空。 */
  onRemove: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [hover, setHover] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [amplitudes, setAmplitudes] = useState<number[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setAmplitudes(null);
    analyzeWaveform(src)
      .then((peaks) => {
        if (!cancelled) setAmplitudes(peaks);
      })
      .catch(() => {
        // 解不出来(CORS 拒/编码不认)→ 合成占位波形,播放不受影响。
        if (!cancelled)
          setAmplitudes(
            Array.from({ length: BAR_COUNT }, (_, i) => syntheticAmplitude(i))
          );
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setCurrent(audio.currentTime);
    const onMeta = () => {
      if (Number.isFinite(audio.duration)) setDuration(audio.duration);
      setLoaded(true);
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrent(0);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
    };
  }, []);

  const minutes = Math.floor(duration / 60);
  const seconds = Math.floor(duration % 60);

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[12px]"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 用户自己的音频,无字幕轨可给 */}
      <audio ref={audioRef} src={src} preload="metadata" />
      <div aria-hidden className="pointer-events-none absolute inset-0 rounded-[12px]">
        {/* eslint-disable-next-line @next/next/no-img-element -- R2 静态封面,不走 next/image 变换 */}
        <img
          alt=""
          src={AUDIO_UPLOAD_COVER_IMAGE}
          className="size-full max-w-none rounded-[12px] object-cover"
        />
      </div>
      <div
        aria-hidden
        className="absolute inset-0 rounded-[12px] bg-gradient-to-b from-transparent to-black/45"
      />
      <div className="relative z-10 flex h-full flex-col">
        <div className="absolute flex h-10 shrink-0 items-start justify-between p-1">
          <div className="absolute flex shrink-0 items-center gap-[3px] rounded-[52px] bg-black/30 px-[6px] py-[2px] backdrop-blur-[6px]">
            <span className="flex size-3 items-center justify-center text-white/95">
              <OaVoiceSquareBold size={12} />
            </span>
            <span className="text-[11px] leading-[16px] font-medium tracking-[0.1px] text-white/95">
              {`${minutes}:${String(seconds).padStart(2, '0')}`}
            </span>
          </div>
        </div>
        <div className="flex min-h-0 w-full min-w-0 flex-1 items-center gap-1 px-3 pt-[6px] pb-3">
          <button
            type="button"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => {
              const audio = audioRef.current;
              if (!audio) return;
              if (playing) audio.pause();
              else void audio.play().catch(() => {});
            }}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full !border-0 !bg-[rgba(221,234,248,0.08)] text-white transition-colors hover:!bg-[rgba(211,237,248,0.11)]"
          >
            {playing ? <PauseFillIcon size={15} /> : <PlayFillIcon size={15} />}
          </button>
          <div className="relative flex h-[52px] flex-1 items-center overflow-hidden px-2 py-1">
            <WaveBars
              amplitudes={amplitudes}
              progress={duration > 0 ? (current / duration) * 100 : 0}
            />
            <input
              type="range"
              aria-label="Seek"
              min={0}
              max={duration || 100}
              value={current}
              disabled={!loaded}
              onChange={(event) => {
                const audio = audioRef.current;
                if (!audio) return;
                const next = Number(event.target.value);
                audio.currentTime = next;
                setCurrent(next);
              }}
              className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
            />
          </div>
        </div>
      </div>
      <TileActions
        show={hover}
        actions={[
          { id: 'upload', label: 'Upload', icon: <UploadArrowIcon />, onClick: onUpload },
          { id: 'history', label: 'History', icon: <ReverseTimeArrowIcon />, onClick: onHistory },
          { id: 'remove', label: 'Remove', icon: <TrashIcon />, onClick: onRemove },
        ]}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 已选态:视频瓦片(voice-changer 收视频源)
 * ------------------------------------------------------------------ */

export function VideoPreviewTile({
  src,
  onUpload,
  onHistory,
  onRemove,
}: {
  src: string;
  onUpload: () => void;
  onHistory: () => void;
  onRemove: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <div
      className="relative h-full w-full"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 rounded-[12px]">
        <div className="absolute inset-0 rounded-[12px] bg-[#101112]" />
        <video
          src={src}
          muted
          playsInline
          className="absolute size-full max-w-none rounded-[12px] object-cover"
        />
      </div>
      <div className="relative flex h-full w-full flex-1 items-center justify-center overflow-clip rounded-[12px] bg-black/65 backdrop-blur-[40px]">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 用户自己的视频,无字幕轨可给 */}
        <video
          src={src}
          controls
          playsInline
          preload="metadata"
          className="relative z-[1] max-h-full max-w-full object-contain"
        />
      </div>
      <TileActions
        show={hover}
        actions={[
          { id: 'upload', label: 'Upload', icon: <UploadArrowIcon />, onClick: onUpload },
          { id: 'history', label: 'History', icon: <ReverseTimeArrowIcon />, onClick: onHistory },
          { id: 'remove', label: 'Remove', icon: <TrashIcon />, onClick: onRemove },
        ]}
      />
    </div>
  );
}
