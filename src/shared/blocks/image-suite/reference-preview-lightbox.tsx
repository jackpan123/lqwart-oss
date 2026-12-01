'use client';

import { useEffect, useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

import { referenceMediaKind } from './asset-url';

/** Shared reference viewer. Ori uses the full-screen presentation; creation forms keep the compact controls. */
export function ReferencePreviewLightbox({
  refs,
  index,
  onIndexChange,
  fullScreen = false,
}: {
  refs: string[];
  index: number | null;
  onIndexChange: (index: number | null) => void;
  fullScreen?: boolean;
}) {
  const returnFocus = useRef<HTMLElement | null>(null);
  const src = index !== null ? refs[index] : undefined;
  useEffect(() => {
    if (!src || index === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        const next = index + (event.key === 'ArrowLeft' ? -1 : 1);
        if (next >= 0 && next < refs.length) onIndexChange(next);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [src, index, refs.length, onIndexChange]);

  const arrow = (direction: 'previous' | 'next', mobile = false) => {
    const previous = direction === 'previous';
    const Icon = previous ? ChevronLeft : ChevronRight;
    return (
      <button
        type="button"
        aria-label={
          previous ? 'Previous reference image' : 'Next reference image'
        }
        disabled={previous ? index === 0 : index === refs.length - 1}
        onClick={(event) => {
          event.stopPropagation();
          if (index !== null) onIndexChange(index + (previous ? -1 : 1));
        }}
        className={`flex cursor-pointer items-center justify-center bg-white/10 text-white transition-colors hover:bg-white/20 disabled:pointer-events-none disabled:opacity-35 ${fullScreen ? 'size-8 rounded-[10px]' : 'size-9 rounded-[8px]'} ${mobile ? '' : `absolute top-1/2 -translate-y-1/2 ${previous ? (fullScreen ? 'left-4 md:left-10' : 'left-4') : fullScreen ? 'right-4 md:right-10' : 'right-4'} ${fullScreen ? 'hidden md:flex' : ''}`}`}
      >
        <Icon size={16} />
      </button>
    );
  };

  return (
    <Dialog.Root
      open={Boolean(src)}
      onOpenChange={(open) => {
        if (!open) onIndexChange(null);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className={`fixed inset-0 z-[80] ${fullScreen ? 'bg-black' : 'bg-black/90'}`}
        />
        <Dialog.Content
          aria-describedby={undefined}
          data-testid="reference-preview"
          className={`fixed inset-0 z-[80] flex items-center justify-center outline-none ${fullScreen ? 'px-3 py-16 md:p-20' : 'p-[4vh]'}`}
          onOpenAutoFocus={() => {
            returnFocus.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus.current?.focus();
          }}
          onClick={() => onIndexChange(null)}
        >
          <Dialog.Title className="sr-only">Image preview</Dialog.Title>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {src && referenceMediaKind(src) === 'video' ? (
            // 视频参考:灯箱里直接放播放器。
            <video
              src={src}
              controls
              autoPlay
              playsInline
              className="max-h-full max-w-full object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          ) : src && referenceMediaKind(src) === 'audio' ? (
            <audio
              src={src}
              controls
              autoPlay
              className="w-[min(560px,90vw)]"
              onClick={(event) => event.stopPropagation()}
            />
          ) : src ? (
            <img
              src={src}
              alt={`Reference image ${(index ?? 0) + 1}`}
              className="max-h-full max-w-full object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          ) : null}
          <Dialog.Close
            type="button"
            aria-label="Close preview"
            data-testid="reference-preview-close"
            className={`absolute flex cursor-pointer items-center justify-center bg-white/10 text-white transition-colors hover:bg-white/20 ${fullScreen ? 'top-3 right-3 size-8 rounded-full md:top-6 md:right-10' : 'top-4 right-4 size-9 rounded-[8px]'}`}
          >
            <X size={16} />
          </Dialog.Close>
          {arrow('previous')}
          {arrow('next')}
          {fullScreen ? (
            <div className="absolute right-0 bottom-0 left-0 flex justify-center gap-2 p-3 md:hidden">
              {arrow('previous', true)}
              {arrow('next', true)}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
