'use client';

/**
 *   Download / Rename / Move to Scene ▸ / ─ / Insert shot before /
 *   Insert shot after / Duplicate / ─ / Delete Shot
 *   Download / Rename / Duplicate / ─ / Move to Scene ▸ / Delete Shot
 *   —— **没有** Insert before/after,且 Move to Scene 在 Duplicate 之后。
 *
 * Move to Scene 子项列**全部**场景(当前场景禁用而不是被过滤掉),标签是
 * `${序号}. ${场景描述 || Scene n}`,子菜单 `max-w-[280px]`。我们此前只列
 * 别的场景、标签丢了描述,场景一多就分不清要移到哪一场。
 *
 * 删除一律走 `onRequestDelete`(确认弹层由两个视图持有),不再直接下手。
 */
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  MoreVertical,
  Pencil,
  Trash2,
} from 'lucide-react';

import type { DirectorScene, DirectorShot } from '@/shared/contracts/director';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

import type { DirectorBoardApi } from './use-director-board';

export type ShotContextMenuVariant = 'card' | 'header';

export function ShotContextMenu({
  shot,
  scenes,
  board,
  variant = 'card',
  onRename,
  onRequestDelete,
  triggerClassName,
  triggerLabel = 'More',
  iconSize = 13,
}: {
  shot: DirectorShot;
  scenes: DirectorScene[];
  board: DirectorBoardApi;
  variant?: ShotContextMenuVariant;
  /** 打开重命名输入态;缺省则该项呈禁用态(不装假功能)。 */
  onRename?: () => void;
  onRequestDelete: () => void;
  triggerClassName: string;
  triggerLabel?: string;
  iconSize?: number;
}) {
  const active = shot.versions.find((v) => v.id === shot.activeVersionId);

  const download = (
    <DropdownMenuItem
      disabled={!active}
      onSelect={() => {
        if (active) window.open(active.resourceUrl, '_blank');
      }}
    >
      <Download size={13} />
      Download
    </DropdownMenuItem>
  );

  const rename = (
    <DropdownMenuItem disabled={!onRename} onSelect={() => onRename?.()}>
      <Pencil size={13} />
      Rename
    </DropdownMenuItem>
  );

  const duplicate = (
    <DropdownMenuItem onSelect={() => void board.duplicateShot(shot.id)}>
      <Copy size={13} />
      Duplicate
    </DropdownMenuItem>
  );

  const moveToScene = (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={scenes.length === 0}>
        Move to Scene
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-w-[280px]">
          {scenes.map((scene, index) => (
            <DropdownMenuItem
              key={scene.id}
              disabled={scene.id === shot.sceneId}
              onSelect={() => void board.patchShot(shot.id, { sceneId: scene.id })}
            >
              <span className="truncate">
                {`${index + 1}. ${scene.description || `Scene ${index + 1}`}`}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );

  const deleteShot = (
    <DropdownMenuItem variant="destructive" onSelect={() => onRequestDelete()}>
      <Trash2 size={13} />
      Delete Shot
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={triggerLabel} className={triggerClassName}>
        <MoreVertical size={iconSize} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[190px]">
        {variant === 'header' ? (
          <>
            {download}
            {rename}
            {duplicate}
            <DropdownMenuSeparator />
            {moveToScene}
            {deleteShot}
          </>
        ) : (
          <>
            {download}
            {rename}
            {moveToScene}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                void board.createShot(shot.sceneId, { beforeShotId: shot.id })
              }
            >
              <ChevronLeft size={13} />
              Insert shot before
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void board.createShot(shot.sceneId, { afterShotId: shot.id })
              }
            >
              <ChevronRight size={13} />
              Insert shot after
            </DropdownMenuItem>
            {duplicate}
            <DropdownMenuSeparator />
            {deleteShot}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
