'use client';

/**
 * 场景行的 ▶ 钮开一个 `90vw × 90vh` 的全屏弹层**只连播这一场**,Space 播停。
 *
 * 我们此前是「切到 Timeline、从该场首镜起播」—— 视图被换掉、播完还停在
 *
 * 实现口径:按场景内镜头顺序,逐个播它们的激活版本(视频直接播,图片按
 * 归零后走时间线播放器 —— 等编辑器壳把 clips 传进 Scene 视图后可以换成那条
 * (缺口记在本批交付说明里),但对用户可见的行为一致。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, X } from 'lucide-react';

import type { DirectorScene } from '@/shared/contracts/director';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';

import { shotThumbUrl } from './shot-media';

const IMAGE_HOLD_MS = 3000;

interface PreviewItem {
  id: string;
  type: 'video' | 'image';
  url: string;
  poster: string | null;
}

function sceneItems(scene: DirectorScene | null): PreviewItem[] {
  if (!scene) return [];
  const items: PreviewItem[] = [];
  for (const shot of scene.shots) {
    const active = shot.versions.find((v) => v.id === shot.activeVersionId);
    if (!active) continue;
    items.push({
      id: shot.id,
      type: active.type,
      url: active.resourceUrl,
      poster: shotThumbUrl(shot, 960),
    });
  }
  return items;
}

export function SceneStandalonePreview({
  scene,
  open,
  onOpenChange,
}: {
  scene: DirectorScene | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const items = sceneItems(scene);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (open) {
      setIndex(0);
      setPlaying(true);
    }
  }, [open]);

  const next = useCallback(() => {
    setIndex((i) => (i + 1 < items.length ? i + 1 : i));
    if (index + 1 >= items.length) setPlaying(false);
  }, [index, items.length]);

  /* 图片镜:停留 3s 后接下一条。 */
  const current = items[index];
  useEffect(() => {
    if (!open || !playing || current?.type !== 'image') return;
    const timer = setTimeout(next, IMAGE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [open, playing, current, next]);

  /* 视频镜:换条即从头播;暂停/继续跟着 playing。 */
  useEffect(() => {
    const el = videoRef.current;
    if (!el || current?.type !== 'video') return;
    el.currentTime = 0;
    if (playing) void el.play().catch(() => undefined);
    else el.pause();
  }, [current, playing]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setPlaying((p) => !p);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-black/90"
        className="flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 overflow-hidden rounded-[16px] border-white/10 bg-[#101112] p-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">Video Preview</DialogTitle>
        <button
          type="button"
          aria-label="Close preview"
          onClick={() => onOpenChange(false)}
          className="absolute top-3 right-3 z-20 flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
        >
          <X size={16} />
        </button>

        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
          {!current ? (
            <p className="text-[13px] text-[#8a9095]">
              This scene has nothing to preview yet.
            </p>
          ) : current.type === 'video' ? (
            <video
              key={current.id}
              ref={videoRef}
              src={current.url}
              poster={current.poster ?? undefined}
              className="h-full w-full object-contain"
              playsInline
              autoPlay
              onEnded={next}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={current.id}
              src={current.url}
              alt=""
              className="h-full w-full object-contain"
            />
          )}
        </div>

        {current ? (
          <div className="flex shrink-0 items-center gap-3 px-4 py-3">
            <button
              type="button"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={() => setPlaying((p) => !p)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <span className="text-[12px] font-semibold tabular-nums text-[#c8cbd0]">
              {index + 1} / {items.length}
            </span>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
