'use client';

/**
 *   bg-background-neutral-solid-high-contrast opacity-90 hover:opacity-100
 *   active:opacity-80 text-text-icon-neutral-solid-high-contrast
 *   shadow-[inset_0_1px_0_0_rgba(255,255,255,1)]
 *   after:… 那一层是 hover 时叠的 20% 白高光
 * 尺寸表 `{28:{box:'size-7',icon:'size-4'},32:{box:'size-8',icon:'size-5'}}`,
 * 图标切换包在 framer-motion 的 `AnimatePresence mode="popLayout"`
 * (0.3s easeOut,`{opacity:0,scale:.7}` → `{1,1}`)。
 */
import { AnimatePresence, motion } from 'framer-motion';

import { cn } from '@/shared/lib/utils';

import { useDirectorStudioT } from './director-studio-i18n';
import { IconStagePause, IconStagePlay } from './director-topbar-icons';

const SIZES = {
  '24': { box: 'size-6', icon: 'size-4' },
  '28': { box: 'size-7', icon: 'size-4' },
  '32': { box: 'size-8', icon: 'size-5' },
} as const;

const COLORS = {
  white: cn(
    'bg-[#edeef0] opacity-90 hover:opacity-100 active:opacity-80',
    'text-[#0c0d0e] shadow-[inset_0_1px_0_0_rgba(255,255,255,1)]',
    "after:content-[''] after:absolute after:inset-0 after:rounded-[inherit] after:pointer-events-none",
    'after:bg-[linear-gradient(180deg,rgba(255,255,255,0.2),rgba(255,255,255,0.2))]',
    'after:opacity-0 hover:after:opacity-100 after:transition-opacity after:duration-150 after:ease-out',
    'disabled:after:opacity-0'
  ),
  brand: cn(
    'bg-[#fb23c2] opacity-95 hover:opacity-100 active:opacity-85',
    'text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)]'
  ),
} as const;

export function DirectorPlayButton({
  isPlaying,
  onClick,
  size = '32',
  color = 'white',
  disabled,
  className,
}: {
  isPlaying: boolean;
  onClick: () => void;
  size?: keyof typeof SIZES;
  color?: keyof typeof COLORS;
  disabled?: boolean;
  className?: string;
}) {
  const geo = SIZES[size];
  const t = useDirectorStudioT();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={isPlaying ? t('editor.pause') : t('editor.play')}
      data-testid="director-stage-play"
      className={cn(
        'relative inline-flex items-center justify-center overflow-hidden rounded-full',
        geo.box,
        'transition-[background-color,color,opacity,box-shadow] duration-150 ease-out',
        'cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        'focus-visible:ring-2 focus-visible:ring-[#fb23c2] focus-visible:outline-none',
        COLORS[color],
        className
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={isPlaying ? 'pause' : 'play'}
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.7 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="relative inline-flex shrink-0 items-center justify-center"
        >
          {isPlaying ? (
            <IconStagePause className={geo.icon} />
          ) : (
            <IconStagePlay className={geo.icon} />
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}
