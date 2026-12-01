'use client';

import { Link } from '@/core/i18n/navigation';
import { OaPin, OaUnpin } from '@/shared/blocks/icons/oa';
import { usePinnedTools } from '@/shared/hooks/use-pinned-tools';
import { cn } from '@/shared/lib/utils';

import { TOOL_GROUPS } from './data';
import { toolKeyFromHref } from './pinned-tools';
import type { ToolGroup } from './types';

/** col1 Video, col2 Image, col3 Audio + World + Character stacked */
const COLUMNS: ToolGroup[][] = [
  TOOL_GROUPS.slice(0, 1),
  TOOL_GROUPS.slice(1, 2),
  TOOL_GROUPS.slice(2),
];

/**
 * All Tools 全工具面板。原来是点击弹出、自己算 fixed 坐标的 popover;
 * 定位交给 radix side=right)。定位 / 关闭手势都由外层 Flyout 承担,
 * 这里只负责面板本体。
 *
 * 图钉、未钉灰色线性图钉,点击即时同步到侧栏列表;未登录点它弹登录框。
 */
export function AllToolsPanel({ onClose }: { onClose: () => void }) {
  return (
    <div className="max-h-[calc(100vh-16px)] w-[640px] overflow-y-auto rounded-[16px] border border-white/[0.08] bg-[#17181a] p-4 shadow-2xl">
      <div className="flex items-center justify-between px-1.5">
        <span className="text-[14px] font-semibold text-white">All Tools</span>
        {/* F-013:原死按钮,现落 /suite/ai-tools 全量目录页(大缩略卡形态)。 */}
        <Link
          href="/suite/ai-tools"
          onClick={onClose}
          className="cursor-pointer text-[12px] text-[#9ba1a6] transition-colors hover:text-white"
        >
          Expand All
        </Link>
      </div>

      <div className="mt-3 flex gap-6">
        {COLUMNS.map((column, columnIndex) => (
          <div key={columnIndex} className="min-w-0 flex-1">
            {column.map((group, groupIndex) => (
              <ToolGroupBlock
                key={group.key}
                group={group}
                stacked={groupIndex > 0}
                onClose={onClose}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function ToolGroupBlock({
  group,
  stacked,
  onClose,
}: {
  group: ToolGroup;
  /** groups after the first in a column get top spacing */
  stacked: boolean;
  onClose: () => void;
}) {
  const { isPinned, togglePin } = usePinnedTools();
  const GroupIcon = group.icon;

  return (
    <div className={cn(stacked && 'mt-4')}>
      <div className="mb-1.5 flex items-center gap-1.5 px-1.5 text-[11px] font-semibold tracking-wide text-[#9ba1a6] uppercase">
        <GroupIcon size={14} className="shrink-0" />
        {group.label}
      </div>
      <div className="flex flex-col">
        {group.items.map((item) => {
          const key = toolKeyFromHref(item.href);
          const pinned = isPinned(key);
          return (
            <div key={item.label} className="flex items-center gap-1">
              <button
                type="button"
                aria-label={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
                aria-pressed={pinned}
                onClick={() => togglePin(key)}
                className={cn(
                  'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-colors hover:bg-white/5',
                  pinned ? 'text-[#fb23c2]' : 'text-[#696e77] hover:text-white'
                )}
              >
                {pinned ? <OaUnpin size={14} /> : <OaPin size={14} />}
              </button>
              <Link
                href={item.href}
                onClick={onClose}
                className="flex h-7 min-w-0 flex-1 items-center rounded-[6px] px-1.5 text-[13px] text-[#d3d6d9] transition-colors hover:bg-white/5 hover:text-white"
              >
                <span className="truncate">{item.label}</span>
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
