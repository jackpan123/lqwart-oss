'use client';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { cn } from '@/shared/lib/utils';

import { useDirectorStudioT } from './director-studio-i18n';

const GLYPH_KEY = 'suite/presets/director/v1/stage/empty-glyph.webp';

const CARDS = [
  {
    id: 'video' as const,
    label: 'Create Video',
    key: 'suite/presets/director/v1/stage/card-video.webp',
  },
  {
    id: 'image' as const,
    label: 'Create Image',
    key: 'suite/presets/director/v1/stage/card-image.webp',
  },
  {
    id: 'upload' as const,
    label: 'Upload Media',
    key: 'suite/presets/director/v1/stage/card-upload.webp',
  },
];

export type DirectorStageEmptyAction = (typeof CARDS)[number]['id'];

export function DirectorStageEmptyState({
  context = 'timeline',
  onAction,
  className,
}: {
  context?: 'timeline' | 'shot';
  /** 缺省时三张卡整组不渲染(只读/示例页) —— 不摆点不动的假按钮。 */
  onAction?: (action: DirectorStageEmptyAction) => void;
  className?: string;
}) {
  const t = useDirectorStudioT();
  const isShot = context === 'shot';
  return (
    <div
      data-testid="director-preview-empty"
      className={cn(
        'relative flex flex-1 flex-col overflow-hidden rounded-lg bg-[#101112]',
        className
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent from-25% to-[rgba(214,225,255,0.08)]"
      />
      <div
        className={cn(
          'relative flex min-h-full flex-col items-center justify-center px-6',
          isShot ? 'gap-10 py-11' : 'gap-4 py-6'
        )}
      >
        <div className="relative size-[70px] shrink-0">
          {assetUrl(GLYPH_KEY) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={assetUrl(GLYPH_KEY) as string}
              alt=""
              aria-hidden
              className="size-full object-contain"
            />
          ) : null}
        </div>
        <p
          className={cn(
            'font-bricolage-grotesque text-[26px] leading-8 font-semibold tracking-[-0.104px]',
            'bg-gradient-to-r from-white to-[#ff8ce4] bg-clip-text text-transparent',
            'drop-shadow-[0px_1px_1px_rgba(0,0,0,0.25)]'
          )}
        >
          {isShot ? t('editor.firstShot') : t('editor.emptyTimeline')}
        </p>

        {onAction ? (
          <>
            <div className="flex items-center gap-3">
              <span className="h-px w-14 bg-[#d6e1ff1f]" />
              <span className="text-[12px] leading-4 font-medium text-[#8b8d98]">
                {t('editor.or')}
              </span>
              <span className="h-px w-14 bg-[#d6e1ff1f]" />
            </div>
            <p className="text-[13px] leading-5 font-medium text-[#b0b4ba]">
              {t('editor.buildShots')}
            </p>
            <div className="flex w-full items-stretch justify-center gap-2">
              {CARDS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onAction(card.id)}
                  className={cn(
                    'group relative flex max-w-[200px] flex-1 cursor-pointer flex-col items-center justify-center gap-1',
                    'overflow-hidden rounded-2xl px-12 py-6 transition-all duration-150',
                    'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.12)]',
                    'shadow-[inset_0px_1px_0px_0px_rgba(217,237,254,0.15)]',
                    'hover:rounded-xl active:rounded-xl active:opacity-[0.82]'
                  )}
                >
                  {assetUrl(card.key) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={assetUrl(card.key) as string}
                      alt=""
                      aria-hidden
                      className="size-8 shrink-0 object-contain"
                    />
                  ) : null}
                  <span className="text-[13px] leading-5 font-semibold whitespace-nowrap text-white">
                    {t(`editor.create_${card.id}`)}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
