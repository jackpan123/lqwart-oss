'use client';

import { useEffect } from 'react';
import { Redo2, Undo2 } from 'lucide-react';

import type { DirectorConsoleToolbar } from '@/shared/blocks/director/director-console-frame';
import { useDirectorStudioT } from '@/shared/blocks/director/director-studio-i18n';

/** The Studio shell shares the Director timeline history, including canvas trims. */
export function StudioTimelineHistoryControls({
  toolbar,
  locked,
}: {
  toolbar: Pick<
    DirectorConsoleToolbar,
    'undoDisabled' | 'redoDisabled' | 'onUndo' | 'onRedo'
  >;
  locked: boolean;
}) {
  const t = useDirectorStudioT();
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        locked ||
        event.defaultPrevented ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        target?.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"]'
        )
      )
        return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        if (toolbar.undoDisabled || !toolbar.onUndo) return;
        event.preventDefault();
        toolbar.onUndo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        if (toolbar.redoDisabled || !toolbar.onRedo) return;
        event.preventDefault();
        toolbar.onRedo();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [
    toolbar.onUndo,
    toolbar.onRedo,
    toolbar.undoDisabled,
    toolbar.redoDisabled,
    locked,
  ]);
  const cls =
    'flex size-8 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-30';
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className={cls}
        disabled={locked || toolbar.undoDisabled || !toolbar.onUndo}
        onClick={toolbar.onUndo}
        aria-label={t('editor.undo')}
        title={`${t('editor.undo')} (⌘/Ctrl+Z)`}
      >
        <Undo2 size={16} />
      </button>
      <button
        type="button"
        className={cls}
        disabled={locked || toolbar.redoDisabled || !toolbar.onRedo}
        onClick={toolbar.onRedo}
        aria-label={t('editor.redo')}
        title={`${t('editor.redo')} (⌘/Ctrl+Shift+Z)`}
      >
        <Redo2 size={16} />
      </button>
    </div>
  );
}
