'use client';

/**
 * All / 3D World / World Draft 三档筛选;卡片带 3D World 徽章)。
 *
 * 与 audio 的 Voice Library 同一交互形状:同页 toggle,不改 URL。
 */
import { useCallback, useEffect, useState } from 'react';
import { Globe, Loader2, X } from 'lucide-react';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

import {
  listWorlds,
  reconcileWorlds,
  type WorldEntity,
} from './world-entities';

type Filter = 'all' | 'ready' | 'draft';

export function WorldLibraryView({
  onClose,
  onOpenWorld,
  onResumeDraft,
  refreshToken = 0,
  templates = [],
  onEnterTemplate,
}: {
  onClose: () => void;
  /** ready 世界 → 进 3D World Cam。 */
  onOpenWorld: (world: WorldEntity) => void;
  /** draft / building 世界 → 回 Create 流程的 pano 步。 */
  onResumeDraft?: (world: WorldEntity) => void;
  refreshToken?: number;
  /** 官方模板世界(域页 SSR 全量)——「lqwart Library」tab 的数据源。 */
  templates?: TemplatePreset[];
  /** 点官方世界 → 同页覆盖层漫游(域页 Templates 的 Enter 同一条路)。 */
  onEnterTemplate?: (template: TemplatePreset) => void;
}) {
  const [tab, setTab] = useState<'mine' | 'library'>('mine');
  const [filter, setFilter] = useState<Filter>('all');
  const [worlds, setWorlds] = useState<WorldEntity[] | null>(null);

  const reload = useCallback(() => {
    void listWorlds()
      .then(reconcileWorlds)
      .then(setWorlds)
      .catch(() => setWorlds([]));
  }, []);

  useEffect(() => {
    setWorlds(null);
    reload();
  }, [reload, refreshToken]);

  const visible = (worlds ?? []).filter((world) => {
    if (filter === 'all') return true;
    if (filter === 'ready') return world.world?.status === 'ready';
    return world.world?.status !== 'ready';
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between px-4 pt-4 pb-2">
        <h2 className="text-[16px] font-semibold text-white">World</h2>
        <button
          type="button"
          aria-label="Close library"
          onClick={onClose}
          className="cursor-pointer rounded p-1.5 text-[#9ba1a6] hover:text-white"
        >
          <X size={16} />
        </button>
      </header>

      <div className="flex shrink-0 items-center gap-3 px-4 pb-3">
        <div className="flex rounded-full bg-[#212327] p-0.5">
          {(
            [
              { key: 'mine', label: 'My Library' },
              { key: 'library', label: 'lqwart Library' },
            ] as const
          ).map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${
                tab === entry.key
                  ? 'bg-white text-black'
                  : 'text-[#9ba1a6] hover:text-white'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {/* 三档筛选只对自己的库有意义(官方世界全是建成态),官方 tab 不渲染。 */}
        {tab === 'mine' && (
          <>
            <span className="h-4 w-px bg-white/10" />
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'ready', label: '3D World' },
                { key: 'draft', label: 'World Draft' },
              ] as const
            ).map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setFilter(entry.key)}
                className={`cursor-pointer text-[13px] transition-colors ${
                  filter === entry.key
                    ? 'font-semibold text-white'
                    : 'text-[#696e77] hover:text-white'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {tab === 'library' ? (
          /* 官方 42 模板世界(此前是「coming soon」死桩,而 42 条早已镜像
             上线)——点卡即同页覆盖层漫游,与域页 Templates 的 Enter 同路。 */
          templates.length === 0 || !onEnterTemplate ? (
            <p className="pt-16 text-center text-[13px] text-[#696e77]">
              No official worlds yet.
            </p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4">
              {templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  disabled={status !== 'ready' && !onResumeDraft}
                  data-testid={`world-library-template-${template.id}`}
                  onClick={() => onEnterTemplate(template)}
                  className="group cursor-pointer rounded-[14px] border border-white/[0.06] bg-[#141516] p-2 text-left transition-colors hover:border-white/[0.16]"
                >
                  <span className="relative block aspect-[4/3] overflow-hidden rounded-[10px] bg-[#101113]">
                    {template.poster && (
                      // eslint-disable-next-line @next/next/no-img-element -- 模板封面
                      <img
                        src={template.poster}
                        alt=""
                        className="size-full object-cover transition-transform group-hover:scale-105"
                      />
                    )}
                    <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">
                      <Globe size={10} />
                      3D World
                    </span>
                  </span>
                  <span className="mt-2 block truncate px-1 pb-1 text-[13px] font-medium text-[#d5d8dc]">
                    {template.name}
                  </span>
                </button>
              ))}
            </div>
          )
        ) : worlds === null ? (
          <div className="flex justify-center pt-16 text-[#9ba1a6]">
            <Loader2 size={20} className="animate-spin" />
          </div>
        ) : visible.length === 0 ? (
          <p className="pt-16 text-center text-[13px] text-[#696e77]">
            No worlds here yet — create one from the left panel.
          </p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4">
            {visible.map((world) => {
              const thumb =
                world.thumbUrl ??
                (world.world?.panoR2Key
                  ? assetUrl(world.world.panoR2Key)
                  : null);
              const status = world.world?.status ?? 'draft';
              return (
                <button
                  key={world.id}
                  type="button"
                  disabled={status !== 'ready' && !onResumeDraft}
                  data-testid={`world-library-${world.id}`}
                  onClick={() =>
                    status === 'ready'
                      ? onOpenWorld(world)
                      : onResumeDraft?.(world)
                  }
                  className="group cursor-pointer rounded-[14px] border border-white/[0.06] bg-[#141516] p-2 text-left transition-colors hover:border-white/[0.16]"
                >
                  <span className="relative block aspect-[4/3] overflow-hidden rounded-[10px] bg-[#101113]">
                    {thumb && (
                      // eslint-disable-next-line @next/next/no-img-element -- 实体封面
                      <img
                        src={thumb}
                        alt=""
                        className="size-full object-cover transition-transform group-hover:scale-105"
                      />
                    )}
                    <span
                      className={`absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold ${
                        status === 'ready'
                          ? 'text-white'
                          : status === 'building'
                            ? 'text-[#8fd0ff]'
                            : 'text-[#ffd66b]'
                      }`}
                    >
                      <Globe size={10} />
                      {status === 'ready'
                        ? '3D World'
                        : status === 'building'
                          ? 'Building 3D…'
                          : 'World Draft'}
                    </span>
                  </span>
                  <span className="mt-2 block truncate px-1 pb-1 text-[13px] font-medium text-[#d5d8dc]">
                    {world.name}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
