'use client';

/**
 * 三张入口卡:Start from an image(免费登记)/ Describe your character
 * 512x512 poster + hover MP4,已按 docs/development.md 展示性资源方针镜像进我们自己的
 */

import { useState } from 'react';
import { X } from 'lucide-react';

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';

import { CREATE_PATH_MEDIA } from './data';

export type CreatePath = 'image' | 'describe' | 'build';

const PATHS: {
  key: CreatePath;
  title: string;
  poster: string;
  video: string;
  badge?: 'new';
}[] = [
  {
    key: 'image',
    title: 'Start from an image',
    ...CREATE_PATH_MEDIA.image,
  },
  {
    key: 'describe',
    title: 'Describe your character',
    ...CREATE_PATH_MEDIA.describe,
  },
  {
    key: 'build',
    title: 'Build your character',
    ...CREATE_PATH_MEDIA.build,
    badge: 'new',
  },
];

export function CreateChooserDialog({
  open,
  onOpenChange,
  onPick,
  buildAvailable = false,
}: {
  buildAvailable?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (path: CreatePath) => void;
}) {
  const [hoveredPath, setHoveredPath] = useState<CreatePath | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-testid="character-create-chooser"
        // tailwind-merge 不跨断点合并,`sm:max-w-lg` 只能由 `sm:max-w-[920px]`
        // 顶掉 —— 少写这一条弹框会在 sm 以上缩回 32rem。
        className="flex max-h-[90vh] w-[920px] flex-col gap-0 overflow-hidden rounded-[10px] border-0 bg-[#121314] p-0 shadow-2xl sm:max-w-[920px]"
      >
        <div className="flex h-14 shrink-0 items-center py-2 pr-2.5 pl-2">
          <DialogClose
            aria-label="Close"
            data-testid="character-create-chooser-close"
            className="ml-auto flex size-9 cursor-pointer items-center justify-center rounded-[10px] bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
          >
            <X size={16} />
          </DialogClose>
        </div>

        <div className="flex-1 overflow-x-clip overflow-y-auto pb-20">
          <div className="flex w-full flex-col items-center gap-6">
            <div className="flex flex-col items-center gap-1 text-center">
              <DialogTitle className="font-display bg-[linear-gradient(to_right_in_oklab,#ffffff_0%,#fb23c2_100%)] bg-clip-text text-[28px] leading-8 font-semibold text-transparent">
                Create a character
              </DialogTitle>
              <DialogDescription className="text-[14px] leading-5 font-medium text-[#b0b4ba]">
                Make a reusable character you can bring into future images and
                videos.
              </DialogDescription>
            </div>

            <div className="grid w-full grid-cols-2 gap-2 px-4 pt-2 md:grid-cols-3 md:px-[60px] md:pt-3.5">
              {PATHS.filter((path) => path.key !== 'build' || buildAvailable).map((path) => (
                <button
                  key={path.key}
                  type="button"
                  data-testid={`character-create-path-${path.key}`}
                  onClick={() => onPick(path.key)}
                  onMouseEnter={() => setHoveredPath(path.key)}
                  onMouseLeave={() => setHoveredPath(null)}
                  className="relative flex w-full cursor-pointer flex-col items-center gap-2 overflow-clip rounded-2xl border border-[rgba(214,225,255,0.02)] bg-[rgba(216,244,246,0.04)] p-2 transition-all hover:border-[rgba(255,36,197,0.98)]"
                >
                  <span className="relative block aspect-square w-full overflow-clip rounded-[10px] bg-[rgba(214,225,255,0.04)]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- 装饰图 */}
                    <img
                      src={path.poster}
                      alt={path.title}
                      decoding="async"
                      className="size-full object-cover"
                    />
                    {hoveredPath === path.key && (
                      <video
                        src={path.video}
                        poster={path.poster}
                        muted
                        loop
                        playsInline
                        ref={(el) => {
                          if (!el) return;
                          el.muted = true;
                          void el.play().catch(() => undefined);
                        }}
                        className="absolute inset-0 size-full object-cover"
                      />
                    )}
                  </span>
                  {path.badge === 'new' && (
                    <span className="absolute top-0 left-0 z-10 flex items-center justify-center rounded-tl-[16px] rounded-br-[16px] border border-white/30 bg-[#ffc53d] px-[11px] py-[5px] shadow-[inset_0px_0px_16px_0px_white] backdrop-blur-sm">
                      <span className="text-base leading-[21px] font-bold tracking-[0.13px] text-[#111113] italic">
                        New
                      </span>
                    </span>
                  )}
                  <span className="flex w-full flex-col items-center px-2 text-center">
                    <span className="w-full truncate text-[15px] leading-6 font-semibold tracking-[-0.08px] text-white">
                      {path.title}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
