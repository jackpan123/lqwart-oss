'use client';

import { useLayoutEffect, useRef, useState } from 'react';

import type { DirectorClip } from '@/shared/contracts/director';
import { wrapDirectorCaption } from '@/shared/lib/director-caption-layout';

/** Caption positions and wrapping follow the actual picture, including letterboxing. */
export function DirectorCaptionOverlay({
  caption,
  aspectRatio,
}: {
  caption: DirectorClip;
  aspectRatio?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const rect = element.getBoundingClientRect();
      setBox({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [w, h] = (aspectRatio || '16:9').split(':').map(Number);
  const ratio = Number.isFinite(w / h) && w > 0 && h > 0 ? w / h : 16 / 9;
  const height = Math.min(box.height, box.width / ratio);
  const width = height * ratio;
  const fontSize = Math.max(
    1,
    ((caption.style?.fontSize ?? 24) * height) / 720
  );
  // Wrap at the same 720px style baseline as the render service.
  const lines = wrapDirectorCaption(
    caption.text ?? '',
    720 * ratio,
    caption.style?.fontSize ?? 24
  );
  const x = Math.min(1, Math.max(0, caption.position?.x ?? 0.5));
  const y = Math.min(1, Math.max(0, caption.position?.y ?? 0.9));
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {height > 0 ? (
        <div
          style={{
            position: 'absolute',
            width,
            height,
            left: (box.width - width) / 2,
            top: (box.height - height) / 2,
          }}
        >
          <p
            className="m-0 text-center whitespace-pre"
            style={{
              position: 'absolute',
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              transform: `translate(-${x * 100}%, -${y * 100}%)`,
              color: caption.style?.color ?? '#FFFFFF',
              fontFamily: caption.style?.fontFamily ?? 'Inter',
              fontWeight:
                caption.style?.fontWeight === 'Bold'
                  ? 700
                  : caption.style?.fontWeight === 'Medium'
                    ? 500
                    : 400,
              fontSize,
              lineHeight: 1.15,
              textShadow: '0 1px 2px black, 1px 0 1px black, -1px 0 1px black',
            }}
          >
            {lines.join('\n')}
          </p>
        </div>
      ) : null}
    </div>
  );
}
