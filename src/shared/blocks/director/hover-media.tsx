'use client';

/**
 * Quick Start 卡的「海报 + hover 预览」媒体层。
 *
 *   - `(isMobile || !mounted) && poster` → 只渲染 `<img>` 海报,连 video
 *     元素都不建 —— 手机不下视频、首屏不抢带宽;
 *   - 否则 `<video preload="metadata">` **常驻 DOM**,进出只改 play/pause,
 *     离开时 `pause(); currentTime=0; load()`。
 *
 * 我们此前是 `hovered ? <video/> : null` 的挂载/卸载写法,而且 `play()`
 * 写在 ref 回调里 —— 每次 render 都会再调一次;离开也不 reset 进度。
 */
import { useEffect, useRef } from 'react';

import { useIsMobile } from '@/shared/hooks/use-mobile';
import { cn } from '@/shared/lib/utils';

export function HoverMedia({
  poster,
  video,
  hovering,
  className,
  /** 大卡是「海报常驻 + video 叠在上面淡入」;小卡是 video 单层。 */
  variant = 'swap',
  alt = '',
}: {
  poster?: string | null;
  video?: string | null;
  hovering: boolean;
  className?: string;
  variant?: 'swap' | 'crossfade';
  alt?: string;
}) {
  const isMobile = useIsMobile();
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (hovering) {
      void el.play().catch(() => {});
      return;
    }
    el.pause();
    if (el.currentTime !== 0) el.currentTime = 0;
    // load() 把已解码的帧丢掉,回到 poster —— 十张卡同时挂着解码器很贵。
    el.load();
  }, [hovering]);

  if (!video || (isMobile && poster)) {
    return poster ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={poster} alt={alt} className={cn('size-full object-cover', className)} />
    ) : null;
  }

  if (variant === 'crossfade') {
    return (
      <>
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={poster}
            alt={alt}
            className="absolute inset-0 size-full object-cover"
          />
        ) : null}
        <video
          ref={ref}
          src={video}
          poster={poster ?? undefined}
          muted
          loop
          playsInline
          preload="none"
          tabIndex={-1}
          className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-200 ease-out group-hover/card:opacity-100 group-focus-within/card:opacity-100"
        />
      </>
    );
  }

  return (
    <video
      ref={ref}
      src={video}
      poster={poster ?? undefined}
      muted
      loop
      playsInline
      preload="metadata"
      className={cn('size-full object-cover', className)}
    />
  );
}
