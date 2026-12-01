'use client';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { cn } from '@/shared/lib/utils';

export const DIRECTOR_LOADING_GLYPH_KEY =
  'suite/presets/director/v1/stage/loading-glyph.webp';

export function DirectorStageLoading({
  label = 'Setting the stage...',
  className,
}: {
  label?: string;
  className?: string;
}) {
  const glyph = assetUrl(DIRECTOR_LOADING_GLYPH_KEY);
  return (
    <div
      data-testid="director-story-loading"
      className={cn(
        'flex h-full flex-col items-center justify-center gap-2',
        'bg-gradient-to-b from-[#090a0a] to-[#1b1d1f]',
        className
      )}
    >
      {glyph ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={glyph}
          alt=""
          aria-hidden
          className="size-16 shrink-0 object-cover"
        />
      ) : null}
      <p
        role="status"
        className={cn(
          'bg-clip-text font-bricolage-grotesque text-[16px] leading-5 font-bold text-transparent',
          'bg-[linear-gradient(86.57deg,#ffffff_0.41%,#fb23c2_131.11%)]'
        )}
      >
        {label}
      </p>
    </div>
  );
}
