'use client';

/**
 * 几何:方图(rounded-lg,底 #16181a)套在 rounded-xl 的外框里,名字在卡**下面**
 * 「N references」。hover:2px 品红内描边 + 右上 🗑(黑 50%)+ 右下 ⚙ 与
 *
 * `Use ⌄` 只角色有:菜单是「Open in」四项(与 /suite/character 的 Quick
 * Starts 共用 CHARACTER_USE_TARGETS),其余四类没有可带去的工具面。
 */
import { useState } from 'react';

import { AssetAnchoredPopover } from '@/shared/blocks/image-suite/asset-anchored-popover';
import { CHARACTER_USE_TARGETS } from '@/shared/blocks/character-suite/data';
import {
  OaCharacterVideo,
  OaChevronDownBold,
  OaGearOutline,
  OaImageFill,
  OaMotionSync,
  OaTalkingVideo,
  OaTrash,
  type OaIconProps,
} from '@/shared/blocks/icons/oa';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import { cn } from '@/shared/lib/utils';

export type CharacterUse = (typeof CHARACTER_USE_TARGETS)[number];

const USE_ICONS: Record<string, (props: OaIconProps) => React.ReactElement> = {
  'Character Image': OaImageFill,
  'Character Video': OaCharacterVideo,
  'Talking Video': OaTalkingVideo,
  'Motion Sync': OaMotionSync,
};

export function EntityCard({
  entity,
  onEdit,
  onDelete,
  onUse,
}: {
  entity: CreativeEntity;
  onEdit: () => void;
  onDelete: () => void;
  /** 不传 = 没有 `Use ⌄`(非角色)。 */
  onUse?: (use: CharacterUse) => void;
}) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const cover = entity.thumbUrl ?? entity.refs[0] ?? null;
  const pinned = menuAnchor !== null;

  return (
    <div
      data-testid="cw-entity-card"
      data-entity-kind={entity.kind}
      className="group flex w-full flex-col items-start"
    >
      <div className="relative w-full overflow-hidden rounded-xl transition-all duration-150 ease-out">
        <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-[#16181a]">
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element -- 实体封面(用户自己的桶内 URL)
            <img
              src={cover}
              alt={entity.name}
              draggable={false}
              className="size-full object-cover transition-transform duration-150 ease-out"
            />
          )}

          <div className="absolute inset-x-1 top-1 flex items-start justify-between">
            <button
              type="button"
              aria-label={`Delete ${entity.name}`}
              data-testid="cw-entity-delete"
              onClick={onDelete}
              className={cn(
                'ml-auto flex cursor-pointer items-center justify-center rounded-lg bg-[rgba(0,0,0,0.5)] p-2 backdrop-blur-[6px] transition-opacity hover:bg-[rgba(0,0,0,0.6)] md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100',
                pinned && 'md:opacity-100'
              )}
            >
              <OaTrash size={16} className="text-white" />
            </button>
          </div>

          <div
            className={cn(
              'absolute inset-x-1 bottom-1 flex items-center justify-end gap-0.5 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100',
              pinned && 'md:opacity-100'
            )}
          >
            <button
              type="button"
              aria-label={`Edit ${entity.name}`}
              data-testid="cw-entity-edit"
              onClick={onEdit}
              className="flex cursor-pointer items-center justify-center rounded-lg bg-[rgba(255,255,255,0.95)] p-2 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.25)] backdrop-blur-[6px]"
            >
              <OaGearOutline size={16} className="text-[rgba(0,0,0,0.95)]" />
            </button>
            {onUse && (
              <button
                type="button"
                data-testid="cw-entity-use"
                aria-haspopup="menu"
                aria-expanded={pinned}
                onClick={(event) =>
                  setMenuAnchor((current) =>
                    current ? null : event.currentTarget
                  )
                }
                className="flex cursor-pointer items-center gap-1 rounded-lg bg-[rgba(255,255,255,0.95)] px-2.5 py-2 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.25)] backdrop-blur-[6px]"
              >
                <span className="text-[12px] leading-4 font-medium text-[rgba(0,0,0,0.95)]">
                  Use
                </span>
                <OaChevronDownBold
                  size={16}
                  className="text-[rgba(0,0,0,0.95)]"
                />
              </button>
            )}
          </div>
        </div>

        {/* 品红内描边:hover / 键盘聚焦 / 菜单开着时常亮。 */}
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-0 rounded-xl ring-2 ring-transparent transition-colors ring-inset group-focus-within:ring-[rgba(255,36,197,0.98)] group-hover:ring-[rgba(255,36,197,0.98)]',
            pinned && 'ring-[rgba(255,36,197,0.98)]'
          )}
        />
      </div>

      <div className="flex w-full flex-col items-center py-2.5 pr-2 pl-1">
        <p className="w-full truncate text-center text-[12px] leading-4 font-normal text-[#696e77]">
          {entity.name}
        </p>
      </div>

      {menuAnchor && onUse && (
        <AssetAnchoredPopover
          anchor={menuAnchor}
          onClose={() => setMenuAnchor(null)}
          testId="cw-entity-use-menu"
          side="bottom"
          align="end"
          ariaLabel={`Open ${entity.name} in`}
          className="min-w-[224px] rounded-2xl border border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2 shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
        >
          <div className="px-2 pt-2 pb-1.5">
            <p className="text-[12px] leading-4 font-medium text-[#696e77]">
              Open in
            </p>
          </div>
          <div className="flex flex-col gap-0.5">
            {CHARACTER_USE_TARGETS.map((use) => {
              const Icon = USE_ICONS[use.label];
              return (
                <button
                  key={use.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuAnchor(null);
                    onUse(use);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg p-2 text-left outline-none transition-colors hover:bg-[rgba(221,234,248,0.08)] focus:bg-[rgba(221,234,248,0.08)]"
                >
                  {Icon ? <Icon size={16} className="text-[#b0b4ba]" /> : null}
                  <span className="text-[12px] leading-4 font-medium text-[#b0b4ba]">
                    {use.label}
                  </span>
                </button>
              );
            })}
          </div>
        </AssetAnchoredPopover>
      )}
    </div>
  );
}
