'use client';

import { useMemo } from 'react';
import { MoreHorizontal, Pause } from 'lucide-react';

import { useDirectorStudioT } from './director-studio-i18n';
import {
  frameGridSecond,
  MAX_TILES,
  useVideoTileFrames,
} from './timeline-video-frames';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/**
 * 原件 203×128,画上去按 cover 居中裁。
 */
export const TIMELINE_CLIP_PLACEHOLDER_URL =
  showcaseMediaUrl('suite/presets/director/v1/timeline-clip-placeholder.webp') ?? '';

export function TimelineShotClipBody({
  widthPx,
  trackHeightPx,
  posterUrl,
  videoUrl,
  pxPerSec,
  sourceInMs,
  speed,
  label,
  isVideo,
  isGenerating,
  isFailed,
  isSelected,
  showMore,
  onMoreClick,
}: {
  /** clip 内层宽(已减掉两侧 CLIP_PAD)。 */
  widthPx: number;
  trackHeightPx: number;
  posterUrl: string | null;
  /** 源视频原件(抽帧用);图片镜头/空镜头传 null。 */
  videoUrl?: string | null;
  /** 当前缩放:格子换算成源内秒数要它。 */
  pxPerSec?: number;
  /** 裁剪后的源起点(帧条要跟着裁剪走,不是从 0 开始)。 */
  sourceInMs?: number | null;
  /** 变速:一格在源里跨多少秒随它变。 */
  speed?: number;
  /** 编号胶囊文案(`1.1`);缺省不画胶囊。 */
  label: string | null;
  isVideo: boolean;
  isGenerating: boolean;
  isFailed: boolean;
  isSelected: boolean;
  showMore: boolean;
  onMoreClick: (e: React.MouseEvent) => void;
}) {
  const t = useDirectorStudioT();
  const narrow = widthPx < 32;
  const tileW = Math.round((4 / 3) * trackHeightPx);
  const width = Math.max(4, widthPx);

  /*     同一秒就直接命中,不重抽。 */
  const tileSeconds = useMemo(() => {
    if (!videoUrl || !pxPerSec || pxPerSec <= 0 || isGenerating) return [];
    // 一格都铺不满的 clip 抽了也看不出区别,别为它拉一份视频回来。
    if (width < tileW * 2) return [];
    const count = Math.min(MAX_TILES, Math.ceil(width / tileW));
    const perTileMs = (tileW / pxPerSec) * 1000 * (speed ?? 1);
    const start = sourceInMs ?? 0;
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      out.push(frameGridSecond(start + i * perTileMs));
    }
    return out;
  }, [videoUrl, pxPerSec, isGenerating, width, tileW, speed, sourceInMs]);

  const frames = useVideoTileFrames(
    videoUrl ?? null,
    trackHeightPx,
    tileSeconds
  );

  /* 多层背景:抽到的格子逐格 `no-repeat` 定位,最后压一层兜底 `repeat-x`*/
  const background = useMemo(() => {
    const images: string[] = [];
    const positions: string[] = [];
    const repeats: string[] = [];
    const sizes: string[] = [];
    tileSeconds.forEach((sec, i) => {
      const frame = frames.get(sec);
      if (!frame) return;
      images.push(`url(${frame})`);
      positions.push(`${i * tileW}px center`);
      repeats.push('no-repeat');
      sizes.push(`${tileW}px ${trackHeightPx}px`);
    });
    if (posterUrl) {
      images.push(`url(${posterUrl})`);
      positions.push('0px center');
      repeats.push('repeat-x');
      sizes.push(`${tileW}px ${trackHeightPx}px`);
    } else {
      // 一个版本都没有的空镜头:粉紫渐变占位图铺满,不是一块黑。
      images.push(`url(${TIMELINE_CLIP_PLACEHOLDER_URL})`);
      positions.push('center');
      repeats.push('no-repeat');
      sizes.push('cover');
    }
    return {
      backgroundImage: images.join(', '),
      backgroundPosition: positions.join(', '),
      backgroundRepeat: repeats.join(', '),
      backgroundSize: sizes.join(', '),
    };
  }, [frames, tileSeconds, tileW, trackHeightPx, posterUrl]);

  return (
    <div
      className="absolute overflow-hidden rounded-[4px] bg-[#1a1b1d]"
      style={{
        left: 2,
        height: '100%',
        width,
        ...(isGenerating ? {} : background),
      }}
    >
      {/* 悬停描边(未选中时才有意义;选中由 TimelineClipFrame 接管)。 */}
      {!isSelected ? (
        <div className="pointer-events-none absolute inset-0 rounded-md opacity-0 shadow-[inset_0_0_0_2px_#ff40cf,inset_0_0_0_5px_#101112] transition-opacity duration-150 ease-out group-hover/clip:opacity-100" />
      ) : null}

      {isGenerating ? (
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden bg-[#090a0a]/75">
          <span className="size-5 animate-spin rounded-full border-2 border-white/25 border-t-white" />
        </div>
      ) : null}

      {isFailed && !narrow ? (
        <span className="absolute top-1 left-1 flex items-center justify-center rounded bg-[#e5484d] px-1 text-[11px] leading-4 font-semibold tracking-[0.1px] text-white backdrop-blur-[2px]">
          Failed
        </span>
      ) : null}

      {!narrow ? (
        <div className="pointer-events-none absolute inset-0">
          {showMore && !isSelected && !isFailed ? (
            <button
              type="button"
              aria-label={t('editor.more')}
              onClick={onMoreClick}
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute top-1 right-1 flex size-4 cursor-pointer items-center justify-center rounded-[4px] bg-black/50 text-white opacity-0 shadow-[0_2px_4px_rgba(0,0,0,0.15)] backdrop-blur-[6px] transition-opacity duration-150 ease-out group-hover/clip:opacity-100 focus-visible:opacity-100"
            >
              <MoreHorizontal className="size-3.5" />
            </button>
          ) : null}
          <div className="pointer-events-none absolute right-1 bottom-1 left-1 flex items-end gap-px">
            {isVideo ? (
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-[6px]">
                <Pause className="size-3" />
              </span>
            ) : null}
            {label ? (
              <span className="flex max-w-full min-w-0 items-center justify-center rounded-full bg-black/40 px-1.5 text-[10px] leading-4 font-bold tracking-[0.15px] text-white opacity-0 shadow-[0_2px_4px_rgba(0,0,0,0.15)] backdrop-blur-[6px] transition-opacity duration-150 ease-out group-hover/clip:opacity-100">
                <span className="min-w-0 truncate">{label}</span>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
