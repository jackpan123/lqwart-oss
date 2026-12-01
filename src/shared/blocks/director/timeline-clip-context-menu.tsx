'use client';

/**
 * `Insert shot before` / `Insert shot after` → `Duplicate`(右侧
 * `<span className="ml-8 text-xs text-text-icon-neutral-secondary">⌘D</span>`)
 * → `Delete`(`Del`);resource clip 末尾追加 `Mute`/`Unmute`(提示键 `M`)。
 *
 * 我们仓里没装 `@radix-ui/react-context-menu`,用 DropdownMenu + 一个
 * 固定定位的零尺寸触发器锚到鼠标坐标 —— 行为(Esc 关、点外关、方向键
 * 导航、焦点归位)与 ContextMenu 一致,不必为一颗菜单加依赖。
 *
 * **浮层裁剪老坑**:触发器 portal 到 body 之外的祖先若有 `overflow-hidden`
 * 会安静裁掉菜单。这里触发器用 `position: fixed` 且内容走 Radix Portal
 * (DropdownMenuContent 内部就是 Portal),不受时间轴那层 `overflow-clip` 影响。
 */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

import { useDirectorStudioT } from './director-studio-i18n';

export interface TimelineContextMenuEntry {
  key: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  note?: string;
  destructive?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
}

export function TimelineClipContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  entries: TimelineContextMenuEntry[];
  onClose: () => void;
}) {
  const t = useDirectorStudioT();
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownMenuTrigger
        aria-label={t('editor.clipMenu')}
        tabIndex={-1}
        style={{ position: 'fixed', left: x, top: y, width: 0, height: 0 }}
        className="pointer-events-none block"
      />
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={0}
        className="min-w-[160px]"
      >
        {entries.map((entry) => (
          <div key={entry.key}>
            {entry.separatorBefore ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              disabled={entry.disabled}
              title={entry.note}
              variant={entry.destructive ? 'destructive' : 'default'}
              onSelect={() => {
                entry.onSelect();
                onClose();
              }}
            >
              {entry.label}
              {entry.shortcut ? (
                <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
