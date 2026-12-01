'use client';

/**
 * Upload 范围里的两种网格首格:常驻的「点我上传」瓦片,和逐文件的上传中占位。
 * 都以 leadingCells 身份进 AssetGrid(4:3 一格),因此天然吃到虚拟化的
 * 「leading 行常驻」硬规则 —— 上传中滚到哪儿格子都不会被卸载。
 */
import { Upload } from 'lucide-react';

export function AssetUploadTile({ onPick }: { onPick: () => void }) {
  return (
    <button
      type="button"
      data-testid="asset-upload-tile"
      onClick={onPick}
      className="flex size-full cursor-pointer flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-white/15 bg-white/[0.02] text-[#9ba1a6] transition-colors hover:border-white/30 hover:text-[#edeef0]"
    >
      <Upload size={20} />
      <span className="text-[12px] font-medium">Upload</span>
    </button>
  );
}

/** 一个在飞文件一格。没有真进度(v1 不做分片),脉冲 + 文件名如实表达「在传」。 */
export function AssetUploadingCell({ name }: { name: string }) {
  return (
    <div
      data-testid="asset-uploading-cell"
      className="flex size-full flex-col items-center justify-center gap-2 bg-[#101112]"
    >
      <div className="size-6 animate-pulse rounded-full bg-white/15" />
      <span className="max-w-full truncate px-2 text-[11px] text-[#9ba1a6]">
        {name}
      </span>
    </div>
  );
}
