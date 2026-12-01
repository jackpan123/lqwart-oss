'use client';

import Image from 'next/image';

import {
  THUMB_WIDTH,
  mediaTransformUrl,
} from '@/shared/lib/media-transform';
import { MEDIA_ORIGIN } from '@/shared/lib/media-origin';

export const RAISED_SURFACE_CLASS =
  'bg-[#141517] bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]';

const FRAME_PREFIX = `${MEDIA_ORIGIN}/cdn-cgi/media/`;

/** 取帧端点的 width 值域(asset-url.ts 头注:越界是 400 不是降级)。 */
function clampFrameWidth(width: number): number {
  return Math.min(2000, Math.max(10, Math.round(width)));
}

/**
 * 把 `videoFrameUrl()` 拼出来的取帧 URL 换一个宽度档。
 *
 * 只改**选项段**(第一个 `/` 之前那截),源地址原样保留 —— 源里若碰巧也有
 * `width=` 字样,全串正则会把它一起改掉,那是一条静默的坏链。
 */
export function directorCoverUrl(
  coverUrl: string | null,
  width: number
): string | null {
  if (!coverUrl) return null;
  if (coverUrl.startsWith(FRAME_PREFIX)) {
    const rest = coverUrl.slice(FRAME_PREFIX.length);
    const cut = rest.indexOf('/');
    if (cut < 0) return coverUrl;
    const options = rest
      .slice(0, cut)
      .replace(/width=\d+/, `width=${clampFrameWidth(width)}`);
    return `${FRAME_PREFIX}${options}/${rest.slice(cut + 1)}`;
  }
  return mediaTransformUrl(coverUrl, Math.round(width)) ?? coverUrl;
}

export function DirectorProjectCover({
  url,
  alt,
  width = THUMB_WIDTH,
  sizes = '320px',
}: {
  url: string | null;
  alt: string;
  /** 消费位的渲染宽度(CSS px × DPR);决定取帧/变换档。 */
  width?: number;
  sizes?: string;
}) {
  const src = directorCoverUrl(url, width);
  if (!src) {
    return (
      <div
        aria-hidden="true"
        className={`absolute inset-0 size-full ${RAISED_SURFACE_CLASS}`}
      />
    );
  }
  return (
    /*
     * `unoptimized`:媒体已经在 CF 边缘变换过一道,再叠 next/image 的
     * 优化器等于两层缓存两份账单(全仓既有约定,见 row 的 example 卡)。
     */
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      unoptimized
      className="absolute inset-0 size-full object-cover"
    />
  );
}
