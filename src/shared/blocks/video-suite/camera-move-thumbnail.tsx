'use client';

import { useState } from 'react';

import type { VideoCameraMove } from './camera-movement';

type ThumbnailMove = Pick<
  VideoCameraMove,
  'id' | 'label' | 'imageKey' | 'stillImageKey'
>;

export function CameraMoveThumbnail({
  move,
  size,
  className = '',
}: {
  move: ThumbnailMove;
  size: number | 'fill';
  className?: string;
}) {
  const [failedImageKey, setFailedImageKey] = useState<string | null>(null);
  const dimension = size === 'fill' ? '100%' : size;
  const style = { width: dimension, height: dimension };

  if (failedImageKey === move.imageKey) {
    return (
      <span
        aria-hidden="true"
        data-testid={`camera-thumb-fallback-${move.id}`}
        style={style}
        className={`block bg-[linear-gradient(135deg,#4b365f_0%,#283d62_48%,#162836_100%)] ${className}`}
      />
    );
  }

  return (
    <picture>
      <source
        media="(prefers-reduced-motion: reduce)"
        srcSet={move.stillImageKey}
      />
      {/* A native image is intentional: its onError immediately swaps in the fallback. */}
      <img
        src={move.imageKey}
        alt={`${move.label} preview`}
        loading="lazy"
        decoding="async"
        style={style}
        className={`block object-cover ${className}`}
        onError={() => setFailedImageKey(move.imageKey)}
      />
    </picture>
  );
}
