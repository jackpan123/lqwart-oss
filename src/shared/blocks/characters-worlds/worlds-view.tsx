'use client';

/**
 * - 头一行:左 `World` / `World Draft` 两个 16/600 文字 tab(已建好 3D 的世界 vs
 *   只有全景 / 还在建的草稿),右 `Show all World Shots` 12/500 + 开关
 * - 网格 `minmax(300px,1fr)` gap 6,Create World 打头(7:5 横卡)。
 * - 开关开 → 下方 `World shots (N)` 分区:同款 h2 + 右侧视图钮,六列方格。
 *   全等),这里做成 6 ↔ 4 列密度切换,不做死钮。
 */
import * as SwitchPrimitive from '@radix-ui/react-switch';

import { OaGrid } from '@/shared/blocks/icons/oa';
import type {
  CreativeEntity,
  WorldShot,
} from '@/shared/contracts/creative-entities';
import { cn } from '@/shared/lib/utils';

import { CreateCard } from './create-card';
import { sectionByKey } from './data';
import { SECTION_TITLE_CLASS } from './section-title';
import { ShotTile } from './shots-grid';
import { WorldCard, worldStatusOf } from './world-card';
import type { ShotsByWorld } from './world-shots';

export type WorldTab = 'ready' | 'draft';

export interface WorldHandlers {
  onCreate: () => void;
  onEnter: (world: CreativeEntity) => void;
  onDetails: (world: CreativeEntity) => void;
  onDelete: (world: CreativeEntity) => void;
  onDownload: (world: CreativeEntity) => void;
  onOpenShots: (world: CreativeEntity) => void;
}

export interface ShotHandlers {
  onOpen: (shot: WorldShot) => void;
  onDelete: (shot: WorldShot) => void;
  onDownload: (shot: WorldShot) => void;
}

export function WorldsView({
  worlds,
  loading,
  shotsByWorld,
  allShots,
  tab,
  onTab,
  showShots,
  onShowShots,
  dense,
  onDense,
  world,
  shot,
}: {
  worlds: readonly CreativeEntity[];
  loading: boolean;
  shotsByWorld: ShotsByWorld;
  allShots: readonly WorldShot[];
  tab: WorldTab;
  onTab: (tab: WorldTab) => void;
  showShots: boolean;
  onShowShots: (value: boolean) => void;
  dense: boolean;
  onDense: () => void;
  world: WorldHandlers;
  shot: ShotHandlers;
}) {
  const section = sectionByKey('worlds');
  const visible = worlds.filter((entry) =>
    tab === 'ready'
      ? worldStatusOf(entry) === 'ready'
      : worldStatusOf(entry) !== 'ready'
  );

  return (
    <div
      data-testid="cw-worlds-view"
      className="min-h-0 flex-1 overflow-y-auto px-3 pb-2 md:px-2"
    >
      <div className="flex items-center justify-between px-1 py-2">
        <div className="flex items-center gap-5">
          {(
            [
              { key: 'ready', label: 'World' },
              { key: 'draft', label: 'World Draft' },
            ] as const
          ).map((entry) => (
            <button
              key={entry.key}
              type="button"
              data-testid={`cw-world-tab-${entry.key}`}
              aria-pressed={tab === entry.key}
              onClick={() => onTab(entry.key)}
              className={cn(
                'cursor-pointer text-[16px] leading-5 font-semibold transition-colors',
                tab === entry.key
                  ? 'text-white'
                  : 'text-[#696e77] hover:text-white'
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2.5">
          <span className="text-[12px] leading-4 font-medium text-white">
            Show all World Shots
          </span>
          <SwitchPrimitive.Root
            checked={showShots}
            onCheckedChange={onShowShots}
            data-testid="cw-show-shots"
            className="relative inline-flex h-5 w-8 shrink-0 cursor-pointer rounded-[50px] bg-[#696e77] p-[2px] transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-[#fb23c2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#090a0a] focus-visible:outline-none data-[state=checked]:bg-[#fb23c2]"
          >
            <SwitchPrimitive.Thumb className="pointer-events-none block h-4 w-4 translate-x-0 rounded-full bg-white/50 shadow-lg transition-transform duration-200 ease-in-out data-[state=checked]:translate-x-3 data-[state=checked]:bg-white" />
          </SwitchPrimitive.Root>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-1 md:grid-cols-[repeat(auto-fill,minmax(300px,1fr))] md:gap-[6px]">
        <div>
          <CreateCard section={section} aspect="wide" onClick={world.onCreate} />
        </div>
        {loading &&
          [0, 1].map((index) => (
            <div
              key={index}
              aria-hidden
              className="aspect-[7/5] animate-pulse rounded-xl bg-[#16181a]"
            />
          ))}
        {visible.map((entry) => (
          <WorldCard
            key={entry.id}
            world={entry}
            shots={shotsByWorld.get(entry.id) ?? []}
            onEnter={() => world.onEnter(entry)}
            onDetails={() => world.onDetails(entry)}
            onDelete={() => world.onDelete(entry)}
            onDownload={() => world.onDownload(entry)}
            onOpenShots={() => world.onOpenShots(entry)}
          />
        ))}
      </div>

      {showShots && (
        <div className="flex flex-col pt-6" data-testid="cw-world-shots-section">
          <div className="flex items-center justify-between px-3 py-2.5 md:px-5 md:py-4">
            <h2 className={SECTION_TITLE_CLASS}>World shots ({allShots.length})</h2>
            <button
              type="button"
              aria-label="Toggle shot size"
              aria-pressed={!dense}
              onClick={onDense}
              className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-[rgba(221,234,248,0.08)] hover:text-white"
            >
              <OaGrid size={16} />
            </button>
          </div>
          <div
            className={cn(
              'grid grid-cols-3 gap-1',
              dense ? 'md:grid-cols-6' : 'md:grid-cols-4'
            )}
          >
            {allShots.map((entry) => (
              <ShotTile
                key={entry.asset.id}
                shot={entry}
                onOpen={() => shot.onOpen(entry)}
                onDelete={() => shot.onDelete(entry)}
                onDownload={() => shot.onDownload(entry)}
              />
            ))}
          </div>
          <div className="h-1" />
        </div>
      )}
    </div>
  );
}
