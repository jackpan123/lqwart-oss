'use client';

/**
 * 方图 rounded-[12px],hover 右上两枚 24px 小钮(🗑 / ⬇)。点图开资产详情。
 */
import { OaDownload, OaTrash } from '@/shared/blocks/icons/oa';
import type { WorldShot } from '@/shared/contracts/creative-entities';

export function ShotTile({
  shot,
  onOpen,
  onDelete,
  onDownload,
}: {
  shot: WorldShot;
  onOpen: () => void;
  onDelete: () => void;
  onDownload: () => void;
}) {
  const src = shot.asset.thumbUrl ?? shot.asset.url;
  return (
    <div className="group relative" data-testid="cw-shot-tile">
      <button
        type="button"
        onClick={onOpen}
        aria-label="Open shot"
        className="relative aspect-square w-full cursor-pointer overflow-hidden rounded-[12px] bg-[#16181a]"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 资产库缩略图 */}
        <img src={src} alt="" draggable={false} className="size-full object-cover" />
      </button>
      <div className="pointer-events-none absolute top-1 right-1 z-10 flex items-center gap-1 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
        <button
          type="button"
          aria-label="Delete shot"
          onClick={onDelete}
          className="flex size-6 cursor-pointer items-center justify-center rounded-lg bg-[rgba(0,0,0,0.5)] text-[rgba(255,255,255,0.85)] backdrop-blur-[6px] transition-colors hover:bg-[rgba(0,0,0,0.6)]"
        >
          <OaTrash size={14} />
        </button>
        <button
          type="button"
          aria-label="Download shot"
          onClick={onDownload}
          className="flex size-6 cursor-pointer items-center justify-center rounded-lg bg-[rgba(0,0,0,0.5)] text-[rgba(255,255,255,0.85)] backdrop-blur-[6px] transition-colors hover:bg-[rgba(0,0,0,0.6)]"
        >
          <OaDownload size={14} />
        </button>
      </div>
    </div>
  );
}
