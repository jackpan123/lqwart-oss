'use client';

/**
 * `/suite/characters-and-worlds` —— 角色 / 世界 / 物件 / 背景 / 风格的总览页。
 *
 * 三种视图,一个 `filter` 状态切:
 * - `all`:胶囊行 + 五个分区(h2 + Show more ↗ + 单行卡片,超出裁掉不换行);
 * - 角色 / 物件 / 背景 / 风格:无标题的自适应网格(minmax 160);
 * - 世界:World / World Draft 双 tab + Show all World Shots 开关(worlds-view.tsx)。
 *
 * 数据两条:`/api/creative-entities`(全部实体,分区在前端切)与
 * `/api/creative-entities/world-shots`(世界 shots,按 worldId 归组后喂世界卡
 * 脚注 / World shots 区 / 画廊)。并行拉,一次到位,免得五张卡的计数先后蹦出来。
 *
 * - Create Character → /suite/character?create=1(挂载即开三路径弹窗);
 * - Create World → /suite/create-world(挂载即开 Create World 弹窗);
 *   两栏表单)。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';

import { useRouter } from '@/core/i18n/navigation';
import { AssetConfirmDialog } from '@/shared/blocks/image-suite/asset-confirm-dialog';
import { AssetDetailDialog } from '@/shared/blocks/image-suite/asset-detail-dialog';
import { downloadAsset } from '@/shared/blocks/image-suite/asset-download';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { EntityCreateDialog } from '@/shared/blocks/image-suite/entity-create-dialog';
import { EntityEditDialog } from '@/shared/blocks/image-suite/entity-edit-dialog';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { useAppContext } from '@/shared/contexts/app';
import {
  CreativeEntity,
  type CreativeEntityKind,
  type WorldShot,
} from '@/shared/contracts/creative-entities';
import { itemEnvelope } from '@/shared/contracts/http-envelope';

import { CreateCard } from './create-card';
import {
  CW_SECTIONS,
  sectionByKey,
  type CwFilter,
  type CwSection,
} from './data';
import { EntityCard, type CharacterUse } from './entity-card';
import { FilterPills } from './filter-pills';
import { SECTION_TITLE_CLASS } from './section-title';
import { WorldCard, worldCoverOf, worldStatusOf } from './world-card';
import { WorldDetailsDialog } from './world-details-dialog';
import {
  fetchWorldShots,
  groupShotsByWorld,
  postAssetBatch,
} from './world-shots';
import { WorldShotsDialog } from './world-shots-dialog';
import { WorldsView, type WorldTab } from './worlds-view';

const ListEnvelope = itemEnvelope(
  z.object({ entities: z.array(CreativeEntity) })
);

export function CharactersWorlds() {
  const { user, setIsShowSignModal } = useAppContext();
  const router = useRouter();

  const [filter, setFilter] = useState<CwFilter>('all');
  const [entities, setEntities] = useState<CreativeEntity[] | null>(null);
  const [shots, setShots] = useState<WorldShot[]>([]);
  const [worldTab, setWorldTab] = useState<WorldTab>('ready');
  const [showShots, setShowShots] = useState(false);
  const [denseShots, setDenseShots] = useState(true);

  const [creating, setCreating] = useState<CreativeEntityKind | null>(null);
  const [editing, setEditing] = useState<CreativeEntity | null>(null);
  const [deleting, setDeleting] = useState<CreativeEntity | null>(null);
  const [detailsWorld, setDetailsWorld] = useState<CreativeEntity | null>(null);
  const [shotsWorld, setShotsWorld] = useState<CreativeEntity | null>(null);
  const [openShotId, setOpenShotId] = useState<string | null>(null);
  const [deletingShot, setDeletingShot] = useState<WorldShot | null>(null);

  /*
   * 实体与 shots 并行拉。未登录直接落空集:页面对访客只出五张 Create 卡,
   */
  const load = useCallback(async () => {
    if (!user) {
      setEntities([]);
      setShots([]);
      return;
    }
    const [entityPayload, shotList] = await Promise.all([
      fetch('/api/creative-entities', { cache: 'no-store' })
        .then((res) => res.json() as Promise<unknown>)
        .catch(() => null),
      fetchWorldShots(),
    ]);
    const parsed = ListEnvelope.safeParse(entityPayload);
    setEntities(parsed.success ? parsed.data.data.entities : []);
    setShots(shotList);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const byKind = useMemo(() => {
    const map = new Map<CreativeEntityKind, CreativeEntity[]>();
    for (const entity of entities ?? []) {
      const bucket = map.get(entity.kind);
      if (bucket) bucket.push(entity);
      else map.set(entity.kind, [entity]);
    }
    return map;
  }, [entities]);
  const shotsByWorld = useMemo(() => groupShotsByWorld(shots), [shots]);
  const worlds = byKind.get('world') ?? [];
  const loading = entities === null && user !== null;

  const requireUser = (action: () => void) => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    action();
  };

  /* ---------------------------------------------------------------- */
  /* 实体动作                                                           */
  /* ---------------------------------------------------------------- */

  const handleCreate = (section: CwSection) =>
    requireUser(() => {
      if (section.kind === 'character') {
        router.push('/suite/character?create=1');
        return;
      }
      if (section.kind === 'world') {
        router.push('/suite/create-world');
        return;
      }
      setCreating(section.kind);
    });

  const handleUse = (entity: CreativeEntity, use: CharacterUse) => {
    stashHandoff(use.build(entity));
    router.push(use.href);
  };

  const runDelete = async () => {
    const target = deleting;
    setDeleting(null);
    if (!target) return;
    // 乐观移除:删除端点幂等,失败了刷新一次列表即可复原。
    setEntities((current) =>
      current ? current.filter((entity) => entity.id !== target.id) : current
    );
    try {
      await fetch(`/api/creative-entities/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
      });
    } finally {
      void load();
    }
  };

  /* ---------------------------------------------------------------- */
  /* 世界动作                                                           */
  /* ---------------------------------------------------------------- */

  const camHref = (mode: 'cam' | 'cast', world: CreativeEntity) =>
    `/suite/${mode === 'cast' ? 'cast-in-scene' : '3d-world-cam'}?world=${encodeURIComponent(world.id)}`;

  /** 建好 / 有全景的世界进 3D World Cam;没全景的草稿回 Create 流程续建。 */
  const enterWorld = (world: CreativeEntity) => {
    if (worldStatusOf(world) === 'ready' || world.world?.panoR2Key) {
      router.push(camHref('cam', world));
    } else {
      router.push(`/suite/world?resume=${encodeURIComponent(world.id)}`);
    }
  };

  const recreateWorld = (world: CreativeEntity) =>
    router.push(`/suite/create-world?recreate=${encodeURIComponent(world.id)}`);

  /** 下载:优先 3D 世界文件,其次全景图(都在我们桶里,公开可取)。 */
  const downloadWorld = (world: CreativeEntity) => {
    const key = world.world?.sceneR2Key ?? world.world?.panoR2Key ?? null;
    const url = key ? assetUrl(key) : worldCoverOf(world);
    if (url) window.open(url, '_blank', 'noopener');
  };

  /* ---------------------------------------------------------------- */
  /* shot 动作(它们是资产库里的资产,走资产库同一套写面)               */
  /* ---------------------------------------------------------------- */

  const runDeleteShot = async () => {
    const target = deletingShot;
    setDeletingShot(null);
    if (!target) return;
    const id = target.asset.id;
    setShots((current) => current.filter((shot) => shot.asset.id !== id));
    if (openShotId === id) setOpenShotId(null);
    await postAssetBatch({ action: 'hide', assetIds: [id], value: true });
  };

  const downloadShot = (shot: WorldShot) => {
    void downloadAsset(shot.asset.id, shot.asset.title ?? undefined);
  };

  const shotItems = useMemo(() => shots.map((shot) => shot.asset), [shots]);

  /* ---------------------------------------------------------------- */
  /* 视图                                                               */
  /* ---------------------------------------------------------------- */

  const renderEntities = (section: CwSection, wrap?: string) =>
    (byKind.get(section.kind) ?? []).map((entity) => {
      const card = (
        <EntityCard
          key={entity.id}
          entity={entity}
          onEdit={() => setEditing(entity)}
          onDelete={() => setDeleting(entity)}
          onUse={
            entity.kind === 'character'
              ? (use) => handleUse(entity, use)
              : undefined
          }
        />
      );
      return wrap ? (
        <div key={entity.id} className={wrap}>
          {card}
        </div>
      ) : (
        card
      );
    });

  const worldHandlers = {
    onCreate: () => handleCreate(sectionByKey('worlds')),
    onEnter: enterWorld,
    onDetails: setDetailsWorld,
    onDelete: setDeleting,
    onDownload: downloadWorld,
    onOpenShots: setShotsWorld,
  };

  const shotHandlers = {
    onOpen: (shot: WorldShot) => setOpenShotId(shot.asset.id),
    onDelete: setDeletingShot,
    onDownload: downloadShot,
  };

  let body: React.ReactNode;
  if (filter === 'all') {
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto pb-2" data-testid="cw-all-view">
        <div className="flex flex-col gap-2.5 md:gap-0">
          {CW_SECTIONS.map((section) => (
            <section
              key={section.key}
              data-testid={`cw-section-${section.key}`}
              className="flex flex-col"
            >
              <div className="flex items-center justify-between px-3 py-2.5 md:px-5 md:py-4">
                <h2 className={SECTION_TITLE_CLASS}>{section.label}</h2>
                <button
                  type="button"
                  data-testid={`cw-show-more-${section.key}`}
                  onClick={() => setFilter(section.key)}
                  className="cursor-pointer text-[11px] leading-4 text-[#b0b4ba] transition-colors hover:text-white md:text-[13px] md:leading-5"
                >
                  Show more ↗
                </button>
              </div>

              {section.key === 'worlds' ? (
                <div className="flex flex-nowrap gap-1 overflow-x-auto px-3 md:overflow-hidden md:px-2">
                  <div className="w-[calc(50%-2px)] md:w-[220px] md:shrink-0">
                    <CreateCard
                      section={section}
                      onClick={() => handleCreate(section)}
                    />
                  </div>
                  {loading &&
                    [0, 1].map((index) => (
                      <div
                        key={index}
                        aria-hidden
                        className="w-[227px] shrink-0 md:w-[308px]"
                      >
                        <div className="aspect-[7/5] animate-pulse rounded-xl bg-[#16181a]" />
                      </div>
                    ))}
                  {worlds.map((world) => (
                    <div
                      key={world.id}
                      className="w-[227px] shrink-0 md:w-[308px]"
                    >
                      <WorldCard
                        world={world}
                        shots={shotsByWorld.get(world.id) ?? []}
                        onEnter={() => enterWorld(world)}
                        onDetails={() => setDetailsWorld(world)}
                        onDelete={() => setDeleting(world)}
                        onDownload={() => downloadWorld(world)}
                        onOpenShots={() => setShotsWorld(world)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1 px-3 md:flex-nowrap md:overflow-hidden md:px-2">
                  <div className="w-[calc(50%-2px)] md:w-[220px] md:shrink-0">
                    <CreateCard
                      section={section}
                      onClick={() => handleCreate(section)}
                    />
                  </div>
                  {loading &&
                    [0, 1, 2].map((index) => (
                      <div
                        key={index}
                        aria-hidden
                        className="w-[calc(50%-2px)] md:w-[220px] md:shrink-0"
                      >
                        <div className="aspect-square animate-pulse rounded-lg bg-[#16181a]" />
                      </div>
                    ))}
                  {renderEntities(
                    section,
                    'w-[calc(50%-2px)] md:w-[220px] md:shrink-0'
                  )}
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    );
  } else if (filter === 'worlds') {
    body = (
      <WorldsView
        worlds={worlds}
        loading={loading}
        shotsByWorld={shotsByWorld}
        allShots={shots}
        tab={worldTab}
        onTab={setWorldTab}
        showShots={showShots}
        onShowShots={setShowShots}
        dense={denseShots}
        onDense={() => setDenseShots((value) => !value)}
        world={worldHandlers}
        shot={shotHandlers}
      />
    );
  } else {
    const section = sectionByKey(filter);
    body = (
      <div
        data-testid={`cw-grid-${section.key}`}
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-2 md:px-2"
      >
        <div className="grid grid-cols-2 gap-1 md:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] md:gap-[6px]">
          <div>
            <CreateCard
              section={section}
              onClick={() => handleCreate(section)}
            />
          </div>
          {loading &&
            [0, 1, 2].map((index) => (
              <div
                key={index}
                aria-hidden
                className="aspect-square animate-pulse rounded-lg bg-[#16181a]"
              />
            ))}
          {renderEntities(section)}
        </div>
      </div>
    );
  }

  return (
    <>
      <FilterPills value={filter} onChange={setFilter} />
      {body}

      <EntityCreateDialog
        open={creating !== null}
        kind={creating ?? 'object'}
        onOpenChange={(open) => {
          if (!open) setCreating(null);
        }}
        onCreated={() => {
          setCreating(null);
          void load();
        }}
      />

      <EntityEditDialog
        entity={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onSaved={(saved) => {
          setEditing(null);
          setEntities((current) =>
            current
              ? current.map((entity) =>
                  entity.id === saved.id ? saved : entity
                )
              : current
          );
        }}
      />

      <AssetConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete "${deleting?.name ?? ''}"?`}
        description="This removes it from your library. Generations that already used it are not affected."
        confirmLabel="Delete"
        destructive
        onConfirm={() => void runDelete()}
      />

      <AssetConfirmDialog
        open={deletingShot !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingShot(null);
        }}
        title="Delete this shot?"
        description="It disappears from this world and from your asset library."
        confirmLabel="Delete"
        destructive
        onConfirm={() => void runDeleteShot()}
      />

      <WorldDetailsDialog
        world={detailsWorld}
        onClose={() => setDetailsWorld(null)}
        onEnter={(world) => {
          setDetailsWorld(null);
          enterWorld(world);
        }}
        onRecreate={(world) => {
          setDetailsWorld(null);
          recreateWorld(world);
        }}
        onCam={(world) => {
          setDetailsWorld(null);
          router.push(camHref('cam', world));
        }}
        onCast={(world) => {
          setDetailsWorld(null);
          router.push(camHref('cast', world));
        }}
      />

      <WorldShotsDialog
        world={shotsWorld}
        shots={shotsWorld ? (shotsByWorld.get(shotsWorld.id) ?? []) : []}
        onClose={() => setShotsWorld(null)}
        onOpenShot={(shot) => setOpenShotId(shot.asset.id)}
        onDeleteShot={setDeletingShot}
        onDownloadShot={downloadShot}
      />

      <AssetDetailDialog
        assetId={openShotId}
        items={shotItems}
        onNavigate={setOpenShotId}
        onClose={() => setOpenShotId(null)}
        onToggleFavorite={(assetId, value) => {
          void postAssetBatch({ action: 'favorite', assetIds: [assetId], value });
        }}
        onDelete={(assetId) => {
          const shot = shots.find((entry) => entry.asset.id === assetId);
          if (shot) setDeletingShot(shot);
        }}
        onDownload={(item) => void downloadAsset(item.id, item.title ?? undefined)}
      />
    </>
  );
}
