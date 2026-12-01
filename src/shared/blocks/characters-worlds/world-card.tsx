'use client';

/**
 * 是媒体区(全景封面 + 左下「3D World」徽章 + hover 右上 ⓘ/🗑/⬇ + 居中
 * 「Enter World」),下面 60px 脚注:标题 13/600 + 「N shots」+ 右侧最近一张
 * shot 的 36px 头像(点开「{world} Shots (N)」画廊)。
 *
 * `Building 3D`。
 */
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

import {
  OaDownload,
  OaInfoCircle,
  OaTrash,
  OaWorldFill,
} from '@/shared/blocks/icons/oa';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type {
  CreativeEntity,
  WorldShot,
} from '@/shared/contracts/creative-entities';
import { cn } from '@/shared/lib/utils';

import { shotCountLabel } from './world-shots';

export type WorldStatus = 'draft' | 'building' | 'ready';

export function worldStatusOf(world: CreativeEntity): WorldStatus {
  return world.world?.status ?? 'draft';
}

export function worldCoverOf(world: CreativeEntity): string | null {
  if (world.thumbUrl) return world.thumbUrl;
  const key = world.world?.panoR2Key;
  return key ? assetUrl(key) : (world.refs[0] ?? null);
}

const BADGE: Record<WorldStatus, string> = {
  ready: '3D World',
  building: 'Building 3D',
  draft: 'World Draft',
};

function HoverIconButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[rgba(0,0,0,0.5)] text-[rgba(255,255,255,0.85)] transition-colors hover:bg-[rgba(0,0,0,0.6)] [&_svg]:size-4',
        className
      )}
    >
      {children}
    </button>
  );
}

export function WorldCard({
  world,
  shots,
  onEnter,
  onDetails,
  onDelete,
  onDownload,
  onOpenShots,
}: {
  world: CreativeEntity;
  shots: readonly WorldShot[];
  onEnter: () => void;
  onDetails: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onOpenShots: () => void;
}) {
  const cover = worldCoverOf(world);
  const status = worldStatusOf(world);
  const latest = shots[0] ?? null;
  const stop =
    (handler: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      handler();
    };
  const onMediaKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onEnter();
    }
  };

  return (
    <div
      data-testid="cw-world-card"
      data-world-status={status}
      className="flex aspect-[7/5] w-full flex-col rounded-xl border-[1.5px] border-[rgba(214,225,255,0.02)] bg-[rgba(216,244,246,0.04)] p-1"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-0.5">
        <div
          role="button"
          tabIndex={0}
          aria-label={`Enter ${world.name}`}
          onClick={onEnter}
          onKeyDown={onMediaKey}
          className="group relative flex min-h-0 flex-1 cursor-pointer flex-col justify-end overflow-hidden rounded-lg p-1 outline-none"
        >
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element -- 世界封面(全景图)
            <img
              src={cover}
              alt={world.name}
              draggable={false}
              className="absolute inset-0 size-full rounded-lg object-cover"
            />
          )}

          <div className="absolute top-1 right-1 z-10 flex flex-row gap-0.5 transition-opacity md:pointer-events-none md:opacity-0 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100 md:group-hover:pointer-events-auto md:group-hover:opacity-100">
            <HoverIconButton
              label={`About ${world.name}`}
              onClick={stop(onDetails)}
              className="hidden md:flex"
            >
              <OaInfoCircle />
            </HoverIconButton>
            <HoverIconButton
              label={`Delete ${world.name}`}
              onClick={stop(onDelete)}
            >
              <OaTrash />
            </HoverIconButton>
            <HoverIconButton
              label={`Download ${world.name}`}
              onClick={stop(onDownload)}
            >
              <OaDownload />
            </HoverIconButton>
          </div>

          <button
            type="button"
            tabIndex={-1}
            onClick={stop(onEnter)}
            className="pointer-events-none absolute top-1/2 left-1/2 z-10 h-8 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-lg bg-[rgba(0,0,0,0.3)] px-[10px] py-2 text-[13px] leading-5 font-medium whitespace-nowrap text-[rgba(255,255,255,0.85)] opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-[rgba(0,0,0,0.4)]"
          >
            <span className="shrink-0 text-center">
              {status === 'ready' ? 'Enter World' : 'Continue'}
            </span>
          </button>

          <div className="relative z-10 pl-0.5">
            <span className="inline-flex items-center justify-start gap-[3px] rounded-full bg-[rgba(0,0,0,0.3)] px-1.5 py-0.5 text-[11px] leading-4 font-medium tracking-[0.1px] text-white backdrop-blur-[6px]">
              <OaWorldFill size={14} />
              {BADGE[status]}
            </span>
          </div>
        </div>

        <div className="flex min-h-[60px] items-center gap-4 px-2 pt-1.5 pb-1">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="truncate text-[13px] leading-5 font-semibold text-white">
              {world.name}
            </p>
            <p
              data-testid="cw-world-shots"
              className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[#696e77]"
            >
              {shotCountLabel(shots.length)}
            </p>
          </div>
          {latest && (
            <div className="flex shrink-0 items-center p-1">
              <button
                type="button"
                aria-label={`Open shots of ${world.name}`}
                data-testid="cw-world-shot-avatar"
                onClick={onOpenShots}
                className="size-9 shrink-0 cursor-pointer overflow-hidden rounded-lg border-2 border-black"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- shot 缩略图 */}
                <img
                  src={latest.asset.thumbUrl ?? latest.asset.url}
                  alt=""
                  draggable={false}
                  className="size-full object-cover"
                />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
