'use client';

/**
 * 左栏全景大图(object-contain,左上「3D World」徽章),右栏 280px:关闭钮、
 * 标题、PROMPT、底部三行动作(Recreate world / 3D World Cam / Cast in Scene)
 * + 白底「Enter World」。
 */
import type { ReactNode } from 'react';

import { isToolAvailable } from '@/config/tools/availability';
import {
  OaCastInScene,
  OaCloseBold,
  OaRecreate,
  OaWorldCam,
  OaWorldFill,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';

import { worldCoverOf, worldStatusOf } from './world-card';

const BADGE = {
  ready: '3D World',
  building: 'Building 3D',
  draft: 'World Draft',
} as const;

function ActionRow({
  icon: Icon,
  label,
  onClick,
}: {
  icon: (props: OaIconProps) => ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-[8px] px-3 text-[13px] leading-4 font-medium text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.08)] hover:text-white"
    >
      <Icon size={16} />
      {label}
    </button>
  );
}

export function WorldDetailsDialog({
  world,
  onClose,
  onEnter,
  onRecreate,
  onCam,
  onCast,
}: {
  /** null = 关着。 */
  world: CreativeEntity | null;
  onClose: () => void;
  onEnter: (world: CreativeEntity) => void;
  onRecreate: (world: CreativeEntity) => void;
  onCam: (world: CreativeEntity) => void;
  onCast: (world: CreativeEntity) => void;
}) {
  const cover = world ? worldCoverOf(world) : null;
  const status = world ? worldStatusOf(world) : 'draft';

  return (
    <Dialog
      open={world !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-testid="cw-world-details"
        /*
         * Radix 默认把焦点落到第一个可聚焦元素(这里是关闭钮),全局 focus 样式
         * 容器 tabIndex=-1),Esc / Tab 语义不变,只是不点亮任何按钮。
         */
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({
            preventScroll: true,
          });
        }}
        className="flex h-[85vh] w-[95vw] max-w-[1200px] flex-col gap-0 overflow-hidden rounded-[16px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-0 text-[#edeef0] outline-none sm:max-w-[1200px] md:flex-row"
      >
        <DialogTitle className="sr-only">
          {world?.name ?? 'World'} details
        </DialogTitle>
        <DialogDescription className="sr-only">
          Preview of the world with its prompt and actions.
        </DialogDescription>

        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-t-[16px] bg-[#121314] md:rounded-t-none md:rounded-l-[16px]">
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element -- 世界全景封面
            <img
              src={cover}
              alt=""
              draggable={false}
              className="size-full object-contain"
            />
          )}
          <div className="absolute top-4 left-4 flex items-center gap-1.5">
            <span className="inline-flex items-center gap-[3px] rounded-full bg-[rgba(0,0,0,0.3)] px-2.5 py-1 text-[11px] leading-4 font-medium tracking-[0.1px] text-white backdrop-blur-[6px]">
              <OaWorldFill size={14} />
              {BADGE[status]}
            </span>
          </div>
        </div>

        <div className="flex w-full shrink-0 flex-col justify-between overflow-y-auto rounded-b-[16px] bg-[#121314]/80 backdrop-blur-md md:w-[280px] md:rounded-r-[16px] md:rounded-b-none">
          <div className="flex items-center justify-end gap-1 p-3">
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.08)] hover:text-white"
            >
              <OaCloseBold size={16} />
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-2">
            <h3 className="text-[16px] leading-6 font-semibold text-white">
              {world?.name}
            </h3>
            {world?.description && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[#696e77] uppercase">
                  Prompt
                </span>
                <p className="line-clamp-6 text-[13px] leading-5 text-[#b0b4ba]">
                  {world.description}
                </p>
              </div>
            )}
          </div>

          {world && (
            <div className="flex flex-col gap-2 p-4">
              {isToolAvailable('create-world') && (
                <ActionRow
                  icon={OaRecreate}
                  label="Recreate world"
                  onClick={() => onRecreate(world)}
                />
              )}
              <ActionRow
                icon={OaWorldCam}
                label="3D World Cam"
                onClick={() => onCam(world)}
              />
              {isToolAvailable('cast-in-scene') && (
                <ActionRow
                  icon={OaCastInScene}
                  label="Cast in Scene"
                  onClick={() => onCast(world)}
                />
              )}
              <button
                type="button"
                onClick={() => onEnter(world)}
                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-[#edeef0] px-4 py-3 text-sm font-medium whitespace-nowrap text-[#111113] transition-colors hover:bg-white"
              >
                <span className="shrink-0 text-center">Enter World</span>
              </button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
