'use client';

/**
 * - 行 `relative flex w-full items-center overflow-clip rounded-[8px] px-3 py-2.5`
 *   + 400ms 过渡;非编辑态是渐变卡 + 顶部高光,编辑态换成 `#b5e555` 描边
 *   + `#121314` 实底
 * - 左侧 32px 绿色渐变缩略(`#9c3→#b7e55c`)在 hover / 编辑时收起
 * - 正文 `line-clamp-2 whitespace-pre-wrap` 12px;点行进入就地编辑,
 *   Enter 提交、Shift+Enter 换行、Esc 还原、失焦提交
 * - hover 露出三钮:Edit caption(绿)/ Insert caption after(白,与下一条
 *   间隙 <200ms 时禁用)/ Delete caption(灰)
 */
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/shared/lib/utils';
import type { DirectorClip } from '@/shared/contracts/director';

import {
  IconAdd,
  IconEdit,
  IconMinus,
  IconText,
} from './director-panel-icons';
import { DirectorIconButton, PANEL_NESTED_HIGHLIGHT } from './director-panel-ui';

export const CAPTION_MIN_GAP_MS = 200;

export function DirectorPanelCaptionRow({
  clip,
  gapToNextMs,
  readOnly,
  onCommit,
  onInsertAfter,
  onDelete,
}: {
  clip: DirectorClip;
  /** 与下一条字幕之间的空档(最后一条给 Infinity)。 */
  gapToNextMs: number;
  readOnly?: boolean;
  onCommit?: (text: string) => void;
  onInsertAfter?: () => void;
  onDelete?: () => void;
}) {
  const [hover, setHover] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(clip.text ?? '');
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const canInsert = gapToNextMs >= CAPTION_MIN_GAP_MS;
  const canEdit = !readOnly && Boolean(onCommit);
  const empty = (clip.text ?? '').trim().length === 0;

  useEffect(() => {
    if (editing) areaRef.current?.focus();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== clip.text) onCommit?.(next);
    else setDraft(clip.text ?? '');
  };
  const cancel = () => {
    setDraft(clip.text ?? '');
    setEditing(false);
  };

  return (
    <div
      role="button"
      tabIndex={canEdit && !editing ? 0 : -1}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => {
        if (canEdit && !editing) setEditing(true);
      }}
      onKeyDown={(event) => {
        if (!canEdit || editing) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setEditing(true);
        }
      }}
      className={cn(
        'relative flex w-full items-center overflow-clip rounded-[8px] px-3 py-2.5 text-left',
        'transition-[background-color,background-image,border-color,box-shadow,gap,padding] duration-[400ms] ease-out',
        canEdit ? 'cursor-text' : 'cursor-default',
        hover || editing ? 'gap-4' : 'gap-3',
        !editing && 'select-none',
        editing
          ? 'border border-[#b5e555] bg-[#121314]'
          : cn(
              'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]',
              PANEL_NESTED_HIGHLIGHT
            )
      )}
    >
      <div
        className={cn(
          'shrink-0 overflow-hidden transition-[width,opacity] duration-[400ms] ease-out',
          hover || editing ? 'w-0 opacity-0' : 'w-8 opacity-100'
        )}
      >
        <span className="relative flex size-8 items-center justify-center rounded-[6px] bg-gradient-to-b from-[#9c3] to-[#b7e55c] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)]">
          <IconText className="size-4 text-[#111113]" />
        </span>
      </div>

      <div className="relative min-w-px flex-1">
        <p
          className={cn(
            'line-clamp-2 min-h-4 text-[12px] leading-4 font-normal tracking-[0.05px] whitespace-pre-wrap',
            editing
              ? 'invisible'
              : empty
                ? 'text-[#43484e]'
                : 'text-white'
          )}
        >
          {editing ? draft : empty ? 'Type captions here…' : clip.text}
        </p>
        {editing ? (
          <textarea
            ref={areaRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                commit();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                cancel();
              }
            }}
            placeholder="Type captions here…"
            className="absolute inset-0 resize-none overflow-y-auto bg-transparent p-0 text-[12px] leading-4 font-normal tracking-[0.05px] whitespace-pre-wrap text-white outline-none placeholder:text-[#43484e]"
          />
        ) : null}
      </div>

      {hover && !editing ? (
        <div
          className="flex shrink-0 items-center gap-1.5 overflow-hidden"
          onClick={(event) => event.stopPropagation()}
        >
          <DirectorIconButton
            color="green"
            icon={IconEdit}
            tooltip="Edit caption"
            tabIndex={-1}
            disabled={!canEdit}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              setEditing(true);
            }}
          />
          <DirectorIconButton
            color="white"
            icon={IconAdd}
            tooltip="Insert caption after"
            tabIndex={-1}
            disabled={readOnly || !onInsertAfter || !canInsert}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              onInsertAfter?.();
            }}
          />
          <DirectorIconButton
            color="gray"
            icon={IconMinus}
            tooltip="Delete caption"
            tabIndex={-1}
            disabled={readOnly || !onDelete}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              onDelete?.();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
