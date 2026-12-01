'use client';

/**
 * 1. `EmptyShotStage` —— 选中的镜头**还没有任何版本**:一张带铺底大图的
 *    「Empty Shot」卡,不是我们此前那句灰底的「This shot has no video yet.」。
 * 2. `FirstShotEmptyState` —— 整块板**一个镜头都没有**:70px 贴图 +
 *    渐变标题「Start your first shot」+ 副文案 + 几张大卡。
 **/
import type { ReactNode } from 'react';
import { Upload, Video } from 'lucide-react';

import { cn } from '@/shared/lib/utils';

import {
  EMPTY_SHOT_STAGE_BG,
  EMPTY_SHOT_STAGE_ICON,
  FIRST_SHOT_ICON,
  TOOL_ICON_UPLOAD,
  TOOL_ICON_VIDEO,
} from './shot-assets';

const GRADIENT_TITLE =
  'bg-gradient-to-r from-white to-[#ffb8e9] bg-clip-text text-transparent';

export function EmptyShotStage({ className }: { className?: string }) {
  return (
    <div
      data-testid="focused-shot-empty-state"
      className={cn(
        'relative flex size-full flex-col items-center justify-center gap-2 overflow-hidden rounded-[8px] border border-[rgba(214,225,255,0.1)] bg-[#090a0a] py-9 text-center',
        className
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[8px] bg-cover bg-center opacity-65"
        style={{ backgroundImage: `url(${EMPTY_SHOT_STAGE_BG})` }}
      />
      <div className="relative z-10 size-[72px] shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={EMPTY_SHOT_STAGE_ICON}
          alt=""
          aria-hidden
          className="size-full object-contain"
        />
      </div>
      <span
        className={cn(
          'relative z-10 font-bricolage-grotesque text-[20px] leading-6 font-semibold tracking-[-0.08px]',
          GRADIENT_TITLE
        )}
      >
        Empty Shot
      </span>
      <span className="relative z-10 max-w-[420px] px-6 text-[13px] leading-5 text-[#8a9095]">
        Direct your video in chat, or build each shot yourself below.
      </span>
    </div>
  );
}

/**
 * 我们的 Director 生成目录里没有文生图那条(catalog 只有 t2v/i2v + 三个视频
 * 工具),**宁可不摆一张点了没反应的卡** —— 缺口记在本批交付说明里。
 */
export function FirstShotEmptyState({
  onCreateVideo,
  onUploadMedia,
}: {
  onCreateVideo: () => void;
  onUploadMedia: () => void;
}) {
  return (
    <div
      data-testid="shot-editor-empty"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[8px] bg-[#101112]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent from-25% to-[rgba(214,225,255,0.08)]"
      />
      <div className="relative flex min-h-full flex-col items-center justify-center gap-10 overflow-y-auto px-6 py-11">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={FIRST_SHOT_ICON}
          alt=""
          aria-hidden
          className="size-[70px] shrink-0 object-contain"
        />
        <div className="flex flex-col items-center gap-2 text-center">
          <span
            className={cn(
              'font-bricolage-grotesque text-[26px] leading-8 font-semibold tracking-[-0.104px]',
              GRADIENT_TITLE
            )}
          >
            Start your first shot
          </span>
          <span className="text-[13px] leading-5 text-[#8a9095]">
            Direct your video in chat, or build each shot yourself below
          </span>
        </div>
        <div className="flex flex-wrap items-stretch justify-center gap-2">
          <FirstShotCard
            label="Create Video"
            imageSrc={TOOL_ICON_VIDEO}
            icon={<Video size={16} />}
            onClick={onCreateVideo}
          />
          <FirstShotCard
            label="Upload Media"
            imageSrc={TOOL_ICON_UPLOAD}
            icon={<Upload size={16} />}
            onClick={onUploadMedia}
          />
        </div>
      </div>
    </div>
  );
}

function FirstShotCard({
  label,
  imageSrc,
  icon,
  onClick,
}: {
  label: string;
  imageSrc: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-[180px] cursor-pointer flex-col items-center gap-3 rounded-[12px] border border-white/[0.08] bg-white/[0.02] px-4 py-6 text-[13px] font-semibold text-[#c8cbd0] transition-colors hover:border-white/20 hover:bg-white/[0.05] hover:text-white"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageSrc}
        alt=""
        aria-hidden
        className="size-12 shrink-0 object-contain"
      />
      <span className="flex items-center gap-1.5">
        {icon}
        {label}
      </span>
    </button>
  );
}
