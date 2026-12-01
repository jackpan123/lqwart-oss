'use client';

/**
 * 800×85vh,头 16/600 标题 + 关闭,体 4 列方格;点一格开资产详情(复用
 */
import { OaCloseBold } from '@/shared/blocks/icons/oa';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type {
  CreativeEntity,
  WorldShot,
} from '@/shared/contracts/creative-entities';

import { ShotTile } from './shots-grid';

export function WorldShotsDialog({
  world,
  shots,
  onClose,
  onOpenShot,
  onDeleteShot,
  onDownloadShot,
}: {
  /** null = 关着。 */
  world: CreativeEntity | null;
  shots: readonly WorldShot[];
  onClose: () => void;
  onOpenShot: (shot: WorldShot) => void;
  onDeleteShot: (shot: WorldShot) => void;
  onDownloadShot: (shot: WorldShot) => void;
}) {
  const title = `${world?.name ?? ''} Shots (${shots.length})`;
  return (
    <Dialog
      open={world !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-testid="cw-world-shots-dialog"
        // 同 world-details-dialog:焦点落弹层本身,别给关闭钮画焦点环。
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        className="flex h-[85vh] w-[95vw] max-w-[800px] flex-col gap-0 overflow-hidden rounded-[20px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-0 text-[#edeef0] outline-none sm:max-w-[800px]"
      >
        <DialogDescription className="sr-only">
          Shots taken in this world.
        </DialogDescription>
        <div className="flex shrink-0 items-center justify-between px-5 py-4">
          <DialogTitle className="min-w-0 flex-1 truncate text-[16px] leading-6 font-semibold text-white">
            {title}
          </DialogTitle>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.08)] hover:text-white"
          >
            <OaCloseBold size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {shots.length === 0 ? (
            <p className="pt-16 text-center text-[13px] text-[#696e77]">
              No shots yet — enter the world and take one.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-1 md:grid-cols-4">
              {shots.map((shot) => (
                <ShotTile
                  key={shot.asset.id}
                  shot={shot}
                  onOpen={() => onOpenShot(shot)}
                  onDelete={() => onDeleteShot(shot)}
                  onDownload={() => onDownloadShot(shot)}
                />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
