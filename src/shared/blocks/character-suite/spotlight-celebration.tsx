'use client';

/**
 * 四个下游工具入口 + Back to Results / View in Library)。
 *
 * 渲染在 Describe/Build 的全屏层内(顶部紫色舞台光由宿主常驻,这里不再画);
 * 四入口 = CHARACTER_USE_TARGETS 同一份词表带参跳转(handoff 与库页 Use ⌄
 */

import Image from 'next/image';

import { useRouter } from '@/core/i18n/navigation';
import { toolCardMedia } from '@/shared/blocks/ai-tools/assets';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';

import { CHARACTER_USE_TARGETS } from './data';

const CELEBRATION_ENTRIES: { key: string; label: string; mediaKey: string }[] = [
  { key: 'character-image', label: 'Create Character Image', mediaKey: 'character-image' },
  { key: 'character-video', label: 'Create Character Video', mediaKey: 'character-video' },
  { key: 'talking-video', label: 'Create Lipsync Video', mediaKey: 'lip-sync' },
  { key: 'motion-sync', label: 'Motion Sync', mediaKey: 'motion-sync' },
];

export function SpotlightCelebration({
  entity,
  onBackToResults,
}: {
  entity: CreativeEntity;
  onBackToResults: () => void;
}) {
  const router = useRouter();
  const imageUrl = entity.thumbUrl ?? entity.refs[0] ?? null;

  const openTarget = (key: string) => {
    const target = CHARACTER_USE_TARGETS.find((entry) => entry.key === key);
    if (!target) return;
    stashHandoff(target.build(entity));
    router.push(target.href);
  };

  return (
    <div
      data-testid="character-celebration"
      className="flex w-full flex-col items-center pt-[168px] pb-16 text-center"
    >
      <h2 className="font-display text-[26px] leading-[34px] font-bold">
        <span className="text-white">@{entity.name} Is </span>
        <span className="bg-[linear-gradient(90deg,#ff3bcd,#c04bff)] bg-clip-text text-transparent">
          Ready for the Spotlight
        </span>
      </h2>

      {imageUrl && (
        <div className="relative mt-6 h-[215px] w-[178px] overflow-hidden rounded-[10px] bg-black">
          <Image
            src={imageUrl}
            alt={entity.name}
            fill
            unoptimized
            sizes="178px"
            className="object-cover"
          />
        </div>
      )}

      <p className="mt-6 text-[12px] leading-[18px] text-[#c7cbd1]">
        Now you can use @{entity.name} in any creation.
        <br />
        Start making content, or keep building their world with outfits and
        scenes.
      </p>

      <div className="mt-7 grid grid-cols-2 gap-2 max-sm:grid-cols-1">
        {CELEBRATION_ENTRIES.map((entry) => {
          const media = toolCardMedia(entry.mediaKey);
          return (
            <button
              key={entry.key}
              type="button"
              data-testid={`character-celebration-${entry.key}`}
              onClick={() => openTarget(entry.key)}
              className="flex h-[46px] w-[178px] cursor-pointer items-center gap-2 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-1.5 text-left transition-colors hover:bg-white/[0.09]"
            >
              <span className="relative size-9 shrink-0 overflow-hidden rounded-[8px] bg-[#1b1d1f]">
                {media && (
                  <Image
                    src={media.poster}
                    alt=""
                    fill
                    unoptimized
                    sizes="36px"
                    className="object-cover"
                  />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-[11px] leading-[15px] font-semibold text-white">
                {entry.label}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-9 flex items-center gap-3">
        <button
          type="button"
          data-testid="character-celebration-back"
          onClick={onBackToResults}
          className="h-10 cursor-pointer rounded-[10px] bg-white/[0.08] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-white/[0.14]"
        >
          Back to Results
        </button>
        <button
          type="button"
          data-testid="character-celebration-library"
          onClick={() => router.push('/suite/characters-and-worlds')}
          className="h-10 cursor-pointer rounded-[10px] bg-white px-5 text-[13px] font-semibold text-[#111113] transition-all hover:brightness-90"
        >
          View in Library
        </button>
      </div>
    </div>
  );
}
