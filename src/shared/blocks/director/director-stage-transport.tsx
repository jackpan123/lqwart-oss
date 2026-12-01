'use client';

import { AnimatePresence, motion } from 'framer-motion';

import { cn } from '@/shared/lib/utils';

import { DirectorPlayButton } from './director-stage-play-button';
import { formatTimecode } from './director-stage-timecode';
import { useDirectorStudioT } from './director-studio-i18n';
import { IconFullscreen, IconFullscreenExit } from './director-topbar-icons';

export function DirectorStageTransport({
  currentMs,
  totalMs,
  isPlaying,
  onTogglePlay,
  isFullscreen,
  onToggleFullscreen,
  className,
}: {
  currentMs: number;
  totalMs: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  className?: string;
}) {
  const t = useDirectorStudioT();
  return (
    <div
      className={cn('flex items-center justify-between', className)}
      data-testid="director-stage-transport"
    >
      {/* 隐形占位:让中间那组读数在 justify-between 下真居中。 */}
      <div
        aria-hidden="true"
        className="pointer-events-none invisible size-8 shrink-0"
      />

      <div className="flex items-center gap-3.5">
        <span className="text-[12px] leading-4 font-semibold tracking-[0.05px] text-white tabular-nums">
          {formatTimecode(currentMs)}
        </span>
        <DirectorPlayButton
          isPlaying={isPlaying}
          onClick={onTogglePlay}
          size="32"
          color="white"
        />
        <span className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[#8b8d98] tabular-nums">
          {formatTimecode(totalMs)}
        </span>
      </div>

      {onToggleFullscreen ? (
        <button
          type="button"
          onClick={onToggleFullscreen}
          title={
            isFullscreen ? t('editor.exitFullscreen') : t('editor.fullscreen')
          }
          aria-label={
            isFullscreen ? t('editor.exitFullscreen') : t('editor.fullscreen')
          }
          className={cn(
            'relative flex size-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full',
            'bg-transparent text-[#edeef0]',
            'transition-[background-color,box-shadow] duration-150 ease-out',
            'hover:bg-[#d9edfe26] hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]',
            'active:opacity-[0.82]'
          )}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={isFullscreen ? 'exit' : 'enter'}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className="inline-flex shrink-0 items-center justify-center"
            >
              {isFullscreen ? (
                <IconFullscreenExit className="size-4" />
              ) : (
                <IconFullscreen className="size-4" />
              )}
            </motion.span>
          </AnimatePresence>
        </button>
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none invisible size-8 shrink-0"
        />
      )}
    </div>
  );
}
