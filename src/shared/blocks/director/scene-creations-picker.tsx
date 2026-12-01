'use client';

/**
 * 「choose from **Creations**」拾取器 —— Add Blank Scene 那行副文案里的链接
 *
 * **2026-09-07 订正**:这段原本写着「我们目前没有故事级资源表(见
 * shot-media.ts 里那条同样的诚实边界)」—— 两句都过期了。第三批
 * (2026-09-06,#445)已经把故事级资源库做出来了:查询层
 * `listDirectorStoryResources()`(models/director-resources.ts),端点
 * `GET /api/director/stories/[id]/resources`。它是**查询不是表**(0076 的头注
 * 明确不建表:那条事实早就落在 `job.input.toolParams.directorStoryId`,再建
 * 一张表就是同一事实两处存),所以「没有资源表」这半句字面上仍成立、却把
 * 结论带反了。shot-media.ts 那条边界同批已经撤掉,它的头注现在写的是
 * 「资源库的**源**从『板上已有版本』换成故事级资源库」—— 别再顺着旧交叉引用
 * 去那边找同一句话了。
 *
 * 本组件**还没跟着换源**:它仍然只投影这块板上已有的版本(见下面的
 * `boardCreations`,入参也只有 `board`)。差的正是资源库比板上多出来的那几类
 * ——「生成了但没挂上任何镜头」的素材、在途单、失败单 —— 今天在这个弹层里
 * 列不出来。这是**待办的缺口,不再是能力边界**:换源接
 * `use-director-resources.ts` 就能补上(shot-media.ts 的面板已经这么做了)。
 *
 * 能列的那部分语义没变:选一条 = 新建一个场景 + 一个镜头,并把这条媒体落成
 * 它的版本(所以点第 3 条和点第 7 条,落地状态确实不同)。
 */
import { useMemo, useState } from 'react';

import type { DirectorBoard } from '@/shared/contracts/director';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { cn } from '@/shared/lib/utils';

import { shotDisplayLabel } from './shot-name';

interface CreationItem {
  versionId: string;
  type: 'image' | 'video';
  url: string;
  thumbnailUrl: string | null;
  label: string;
  createdAt: number;
}

function boardCreations(board: DirectorBoard | null): CreationItem[] {
  const items: CreationItem[] = [];
  (board?.scenes ?? []).forEach((scene, si) => {
    scene.shots.forEach((shot, hi) => {
      shot.versions.forEach((version) => {
        items.push({
          versionId: version.id,
          type: version.type,
          url: version.resourceUrl,
          thumbnailUrl:
            version.resourceThumbnailUrl ??
            (version.type === 'image' ? version.resourceUrl : null),
          label: shotDisplayLabel(shot.title, si + 1, hi + 1),
          createdAt: version.createdAt,
        });
      });
    });
  });
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export function SceneCreationsPicker({
  board,
  open,
  onOpenChange,
  onPick,
}: {
  board: DirectorBoard | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (item: {
    url: string;
    thumbnailUrl: string | null;
    type: 'image' | 'video';
  }) => void;
}) {
  const items = useMemo(() => boardCreations(board), [board]);
  const [busyId, setBusyId] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] w-[720px] max-w-[calc(100%-2rem)] gap-3 overflow-hidden rounded-[16px] border-white/10 bg-[#101112] p-4 sm:max-w-[720px]">
        <DialogTitle className="text-[15px] font-bold text-white">
          Choose from Creations
        </DialogTitle>
        <DialogDescription className="text-[12px] text-[#8a9095]">
          Pick a clip or image from this story to start a new scene with.
        </DialogDescription>
        {items.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-[#696e77]">
            Nothing here yet — generate or upload something first.
          </p>
        ) : (
          <div className="grid max-h-[52vh] grid-cols-4 gap-2 overflow-y-auto pr-1">
            {items.map((item) => (
              <button
                key={item.versionId}
                type="button"
                disabled={busyId !== null}
                onClick={() => {
                  setBusyId(item.versionId);
                  onPick({
                    url: item.url,
                    thumbnailUrl: item.thumbnailUrl,
                    type: item.type,
                  });
                  onOpenChange(false);
                  setBusyId(null);
                }}
                className={cn(
                  'group relative aspect-video cursor-pointer overflow-hidden rounded-[8px] border border-white/[0.06] bg-[#090a0a] transition-colors hover:border-[#fb23c2] disabled:opacity-50'
                )}
              >
                {item.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.thumbnailUrl}
                    alt=""
                    className="absolute inset-0 size-full object-cover"
                  />
                ) : null}
                <span className="absolute inset-x-1 bottom-1 truncate rounded-full bg-black/60 px-[5px] text-[10px] leading-4 font-bold tracking-[0.1px] text-white uppercase backdrop-blur-[6px]">
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
