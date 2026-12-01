'use client';

/**
 * 这一版纠正的是:
 *
 *    开关,状态在 store 里;两种布局**都常挂**,只切 `visibility/pointerEvents`
 *    组件内 `useState` + 条件渲染 —— 切一下 tab 状态就丢,滚动位置也全没。
 *    (Edit / ⋮ / 底部胶囊 / hover 播放 / 拖拽全都在)。
 *    正是 4 列 gap 2px 的算式),不是写死 264×148;竖屏故事走固定行高。
 * 4. **场景头构造**:拖柄常驻最左、折叠箭头与 `Scene n` 是同一个按钮(折叠后
 *    追加 `n Shots`)、中间一条 1px 分隔、描述是**常驻输入框**、右侧动作顺序是
 *    Delete / Copy / Preview。
 * 5. **删除要确认**,且最后一场不许删(钮禁用 + `A story must have at least one scene`)。
 * 6. **Preview scene 是 90vw 全屏弹层只播这一场**,不是切到 Timeline。
 *
 * ## 2026-09-07:AddShotCard 的 Upload 换成 Import Media 弹层(0080)
 *
 * **「挂到刚建的那一镜」**:选中直接 `addVersionFromUrl`,不碰
 * `{action:'import'}` 那条入池通道。卡面的拖放靶不变,仍然收 OS 文件。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  rectSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDown, Copy, GripVertical, Loader2, Play, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import type { DirectorScene, DirectorShot } from '@/shared/contracts/director';
import { AssetConfirmDialog } from '@/shared/blocks/image-suite/asset-confirm-dialog';
import { Switch } from '@/shared/components/ui/switch';
import { cn } from '@/shared/lib/utils';

import { ImportMediaDialog, type ImportMediaItem } from './import-media-dialog';
import { SceneCreationsPicker } from './scene-creations-picker';
import { SceneEditableText } from './scene-editable-text';
import { SceneStandalonePreview } from './scene-standalone-preview';
import { RAISED_SURFACE_NESTED, RAISED_SURFACE_OUTER } from './shot-assets';
import { AddShotCard, ShotCard, type ShotCardState } from './shot-card';
import {
  landscapeColumnCount,
  shotGridItemStyle,
  useContainerWidth,
  useStoryAspect,
  type StoryAspect,
} from './shot-grid';
import { setSceneDragData, type ShotDropPayload } from './shot-media-drop';
import {
  createDirectorSceneReturningIds,
  probeMediaMetadataFromUrl,
  type DirectorBoardApi,
} from './use-director-board';

const GROUPING_KEY = 'lqwart:director:scene-grouping';

interface SceneViewCtx {
  board: DirectorBoardApi;
  scenes: DirectorScene[];
  aspect: StoryAspect;
  generatingShotIds: Set<string>;
  importingShotIds: Set<string>;
  onEditShot: (shotId: string) => void;
  onRequestDeleteShot: (shot: DirectorShot) => void;
  onDropMedia: (shotId: string, payload: ShotDropPayload) => void;
  onInsertMedia: (
    shot: DirectorShot,
    side: 'before' | 'after',
    payload: ShotDropPayload
  ) => void;
  onPickUpload: (shotId: string) => void;
  /**
   * AddShotCard 的 Upload:**只记下场景**,镜头等用户真选了素材再建。
   * 与 `onPickUpload`(已经有镜头了)是两件事,别合并成一个。
   */
  onPickUploadIntoScene: (sceneId: string) => void;
}

export function DirectorSceneView({
  board,
  onEditShot,
  generatingShotIds,
  onPreviewScene,
}: {
  board: DirectorBoardApi;
  onEditShot: (shotId: string) => void;
  /** 有在途生成的镜头(卡上底部胶囊要显示 Generating)。 */
  generatingShotIds?: Set<string>;
  /**
   * 场景行 ▶。编辑器壳(簇 F)现在把它接到自己那层站内全屏预览上 ——
   * **传了就用壳的那层**,免得同一个交互在页面上摞两个覆盖层;没传时
   */
  onPreviewScene?: (sceneId: string) => void;
}) {
  const [grouping, setGrouping] = useState(true);
  const [previewScene, setPreviewScene] = useState<DirectorScene | null>(null);
  const [deleteScene, setDeleteScene] = useState<DirectorScene | null>(null);
  const [deleteShot, setDeleteShot] = useState<DirectorShot | null>(null);
  const [copyingSceneIds, setCopyingSceneIds] = useState<Set<string>>(new Set());
  const [creationsOpen, setCreationsOpen] = useState(false);
  /** 正在往上落媒体的镜头(卡上底部胶囊显示 Importing,盖一层转圈)。 */
  const [importingShotIds, setImportingShotIds] = useState<Set<string>>(
    new Set()
  );
  /**
   * Import Media 弹层的目标镜头(null = 关)。
   *
   * AddShotCard 的 Upload 是「先建一个镜头 → 再往它上面挂」,所以目标镜头
   * 必须**显式钉住**:建镜头到板整刷之间隔着一次往返,靠任何「当前选中」
   * 之类的推断都会把选中的东西落到空处。
   */
  const [importTargetShotId, setImportTargetShotId] = useState<string | null>(
    null
  );
  /**
   * AddShotCard 的 Upload 的目标**场景**(null = 关)。
   *
   * 为什么不像上面那样先建镜头再开弹层:旧实现建完镜头才弹系统文件框,用户
   * 两秒内选完或取消,代价小。换成 Import Media 之后弹层里可以翻页、切页签、
   * 逛半天再关掉 —— 取消的概率高一个数量级,而每取消一次板上就白多一个空镜头,
   * 正是这一批立意要消灭的「凭空多一个镜头」。所以改成**选中之后再建**:
   * 关掉弹层什么都没发生。
   */
  const [importTargetSceneId, setImportTargetSceneId] = useState<string | null>(
    null
  );
  const bySceneScrollRef = useRef<HTMLDivElement>(null);
  const gridScrollRef = useRef<HTMLDivElement>(null);

  const scenes = board.board?.scenes ?? [];
  const aspect = useStoryAspect(board.board);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(GROUPING_KEY);
      if (saved === 'grid') setGrouping(false);
    } catch {
      /* 隐私模式下读不到就用默认。 */
    }
  }, []);
  const changeGrouping = (next: boolean) => {
    setGrouping(next);
    try {
      window.localStorage.setItem(GROUPING_KEY, next ? 'by-scene' : 'grid');
    } catch {
      /* 存不下不影响本次会话。 */
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const node = grouping ? bySceneScrollRef.current : gridScrollRef.current;
      if (!node) return;
      event.preventDefault();
      node.scrollBy({
        top: event.key === 'ArrowUp' ? -200 : 200,
        behavior: 'smooth',
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [grouping]);

  const onSceneDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = scenes.map((s) => s.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    void board.patchScene(String(active.id), {
      ...(from < to
        ? { afterSceneId: String(over.id) }
        : { beforeSceneId: String(over.id) }),
    });
  };

  const duplicateScene = useCallback(
    async (sceneId: string) => {
      setCopyingSceneIds((prev) => new Set(prev).add(sceneId));
      try {
        await board.duplicateScene(sceneId);
      } finally {
        setCopyingSceneIds((prev) => {
          const next = new Set(prev);
          next.delete(sceneId);
          return next;
        });
      }
    },
    [board]
  );

  const applyMedia = useCallback(
    async (shotId: string, payload: ShotDropPayload) => {
      setImportingShotIds((prev) => new Set(prev).add(shotId));
      try {
        if (payload.kind === 'file') {
          await board.uploadVersion(shotId, payload.file);
          return;
        }
        await board.addVersionFromUrl(shotId, {
          type: payload.mediaType,
          resourceUrl: payload.url,
          resourceMetadata: {
            mediaType: payload.mediaType,
            ...(payload.width ? { width: payload.width } : {}),
            ...(payload.height ? { height: payload.height } : {}),
          },
        });
      } finally {
        setImportingShotIds((prev) => {
          const next = new Set(prev);
          next.delete(shotId);
          return next;
        });
      }
    },
    [board]
  );

  /**
   * Import Media 选中之后:**直接挂到目标镜头**(不走 `{action:'import'}` 那条
   * 入池通道 —— 挂上镜头的东西本来就在故事素材池里,再往新表写一行就是同一
   * 事实两处存)。
   *
   * 没复用上面的 `applyMedia`:`ShotDropPayload` 只带 width/height,**装不下
   * duration**,而缺 duration 会让时间线把 clip 兜底成 5s、导出跟着切错时长。
   * 这里先探一次真实宽高/时长再落(版本 metadata 服务端不回填)。
   */
  const importToShot = useCallback(
    async (shotId: string, item: ImportMediaItem) => {
      setImportingShotIds((prev) => new Set(prev).add(shotId));
      try {
        const probed = await probeMediaMetadataFromUrl(item.url, item.type);
        const ok = await board.addVersionFromUrl(shotId, {
          type: item.type,
          resourceUrl: item.url,
          resourceMetadata: { mediaType: item.type, ...probed },
        });
        if (!ok) {
          /* 抛出去弹层才会留着让人重选(它的 onSelect 约定)。 */
          toast.error('Could not add that to the shot.');
          throw new Error('director attach failed');
        }
      } finally {
        setImportingShotIds((prev) => {
          const next = new Set(prev);
          next.delete(shotId);
          return next;
        });
      }
    },
    [board]
  );

  const ctx: SceneViewCtx = {
    board,
    scenes,
    aspect,
    generatingShotIds: generatingShotIds ?? new Set<string>(),
    importingShotIds,
    onEditShot,
    onRequestDeleteShot: setDeleteShot,
    onDropMedia: (shotId, payload) => void applyMedia(shotId, payload),
    onInsertMedia: (shot, side, payload) => {
      void board
        .createShot(shot.sceneId, {
          ...(side === 'before'
            ? { beforeShotId: shot.id }
            : { afterShotId: shot.id }),
        })
        .then((created) => {
          if (created) void applyMedia(created, payload);
        });
    },
    onPickUpload: (shotId) => setImportTargetShotId(shotId),
    onPickUploadIntoScene: (sceneId) => setImportTargetSceneId(sceneId),
  };

  const flatShots = useMemo(
    () =>
      scenes.flatMap((scene, si) =>
        scene.shots.map((shot, hi) => ({
          shot,
          sceneIndex: si + 1,
          shotIndex: hi + 1,
        }))
      ),
    [scenes]
  );

  return (
    <>
      {/*
       * flex-col overflow-hidden rounded-[16px]` + 面板皮),右边是竖把手与
       * aside(DirectorRightPanel 渲染)。此前包一层 `h-full pr-[344px]` 给
       * absolute 浮着的右栏让位,2026-09-08 改掉;弹层是行外的兄弟。
       */}
      <div
        data-testid="scene-editor-view"
        className={cn(
          'relative flex h-full min-w-[400px] flex-1 flex-col overflow-hidden rounded-[16px]',
          RAISED_SURFACE_OUTER
        )}
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-3">
          <div className="flex min-w-0 flex-1 items-center gap-1" />
          <div className="flex shrink-0 items-center gap-1">
            <label
              data-testid="scene-grouping-toggle"
              className="flex cursor-pointer items-center gap-2.5 py-1.5"
            >
              <span className="text-[12px] leading-4 font-medium tracking-[0.05px] text-white">
                Scene Grouping
              </span>
              <Switch
                checked={grouping}
                onCheckedChange={changeGrouping}
                aria-label="Toggle scene grouping"
                className="h-5 w-8 data-[state=checked]:bg-[#fb23c2]"
              />
            </label>
          </div>
        </div>

        <div className="relative flex-1">
          <div
            className="absolute inset-0"
            style={
              grouping ? undefined : { visibility: 'hidden', pointerEvents: 'none' }
            }
          >
            <div className="flex h-full flex-col" data-testid="by-scene-view">
              <div
                ref={bySceneScrollRef}
                className="flex-1 overflow-y-auto px-2 pb-2"
              >
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={onSceneDragEnd}
                >
                  <SortableContext
                    items={scenes.map((s) => s.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="flex flex-col gap-2">
                      {scenes.map((scene, index) => (
                        <SceneRow
                          key={scene.id}
                          scene={scene}
                          index={index}
                          ctx={ctx}
                          copying={copyingSceneIds.has(scene.id)}
                          canDelete={scenes.length > 1}
                          onRequestDelete={() => setDeleteScene(scene)}
                          onDuplicate={() => void duplicateScene(scene.id)}
                          onPreview={() =>
                onPreviewScene
                  ? onPreviewScene(scene.id)
                  : setPreviewScene(scene)
              }
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>

                <button
                  type="button"
                  onClick={() => void board.createScene(scenes.at(-1)?.id)}
                  className="mt-1 flex h-[70px] w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[12px] border-[1.5px] border-dashed border-white/[0.12] transition-colors hover:bg-white/[0.04]"
                >
                  <span className="flex items-center gap-0.5">
                    <Plus size={16} className="text-[#c8cbd0]" />
                    <span className="text-[13px] leading-5 font-semibold text-[#c8cbd0]">
                      Add Blank Scene
                    </span>
                  </span>
                  <span className="text-xs leading-4 text-[#696e77]">
                    Start from scratch, or drag media / choose from{' '}
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(event) => {
                        event.stopPropagation();
                        setCreationsOpen(true);
                      }}
                      onKeyDown={(event) => event.stopPropagation()}
                      className="inline-block cursor-pointer leading-[16px] tracking-[0.05px] text-[#c8cbd0] underline transition-colors duration-150 hover:text-white active:text-[#fb23c2]"
                    >
                      Creations
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </div>

          <div
            className="absolute inset-0"
            style={
              grouping ? { visibility: 'hidden', pointerEvents: 'none' } : undefined
            }
          >
            <GridView
              scrollRef={gridScrollRef}
              ctx={ctx}
              shots={flatShots}
              onAddShot={() => void board.createShot(scenes[0]?.id ?? '')}
            />
          </div>
        </div>
      </div>

      {/*
       * AddShotCard 的 Upload 走这一只弹层(**挂到刚建的那一镜**,不入池)。
       * 仍然收 OS 文件(applyMedia 的 `kind === 'file'` 那一支)。
       */}
      <ImportMediaDialog
        open={importTargetShotId !== null || importTargetSceneId !== null}
        onClose={() => {
          setImportTargetShotId(null);
          setImportTargetSceneId(null);
        }}
        onSelect={async (items) => {
          const item = items[0];
          if (!item) return;
          /* 已有镜头(镜头卡上的 Upload):直接挂。 */
          if (importTargetShotId) {
            await importToShot(importTargetShotId, item);
            return;
          }
          /*
           * AddShotCard:**这一刻**才建镜头。抛错则弹层不关(组件约定),
           * 用户可以直接重选;建失败就不该留下半个镜头,所以不吞。
           */
          if (!importTargetSceneId) return;
          const created = await board.createShot(importTargetSceneId);
          if (!created) throw new Error('director: createShot failed');
          await importToShot(created, item);
        }}
        defaultMediaType="video"
        videoFirst
      />

      {/* 「choose from Creations」:选一条已有素材 → 新建场景 + 镜头并落版本。 */}
      <SceneCreationsPicker
        board={board.board}
        open={creationsOpen}
        onOpenChange={setCreationsOpen}
        onPick={(item) => {
          const storyId = board.board?.story.id;
          if (!storyId) return;
          void (async () => {
            const created = await createDirectorSceneReturningIds(
              storyId,
              scenes.at(-1)?.id
            );
            if (created?.shotId) {
              await board.addVersionFromUrl(created.shotId, {
                type: item.type,
                resourceUrl: item.url,
                resourceMetadata: { mediaType: item.type },
              });
            } else {
              await board.reload();
            }
          })();
        }}
      />

      <SceneStandalonePreview
        scene={previewScene}
        open={previewScene !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewScene(null);
        }}
      />

      <AssetConfirmDialog
        open={deleteScene !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteScene(null);
        }}
        title="Delete this scene?"
        description="The scene and all its shots will be removed."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive
        onConfirm={() => {
          const target = deleteScene;
          setDeleteScene(null);
          if (target) void board.deleteScene(target.id);
        }}
      />

      <AssetConfirmDialog
        open={deleteShot !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteShot(null);
        }}
        title="Delete this shot?"
        description="All versions of this shot will be removed."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive
        onConfirm={() => {
          const target = deleteShot;
          setDeleteShot(null);
          if (target) void board.deleteShot(target.id);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 场景行。                                                            */
/* ------------------------------------------------------------------ */

function SceneRow({
  scene,
  index,
  ctx,
  copying,
  canDelete,
  onRequestDelete,
  onDuplicate,
  onPreview,
}: {
  scene: DirectorScene;
  index: number;
  ctx: SceneViewCtx;
  copying: boolean;
  canDelete: boolean;
  onRequestDelete: () => void;
  onDuplicate: () => void;
  onPreview: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const sortable = useSortable({ id: scene.id });
  const shotsRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(shotsRef);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const columns = ctx.aspect.useFixedHeight
    ? 4
    : landscapeColumnCount(width);
  const itemStyle = shotGridItemStyle(columns, ctx.aspect);

  const onShotDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = scene.shots.map((s) => s.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    void ctx.board.patchShot(String(active.id), {
      ...(from < to
        ? { afterShotId: String(over.id) }
        : { beforeShotId: String(over.id) }),
    });
  };

  return (
    <div
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      <div
        data-testid="scene-row"
        data-scene-id={scene.id}
        className={cn(
          'relative overflow-hidden rounded-[12px]',
          RAISED_SURFACE_NESTED
        )}
      >
        {copying ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[10px] bg-[#101112]/80">
            <Loader2 size={24} className="animate-spin text-[#8a9095]" />
          </div>
        ) : null}

        <div
          data-testid="scene-header"
          /* items-start:场景描述可多行(scene-editable-text 头注),首行与
             SCENE n 标签对齐,不随正文行数上下居中。 */
          className="group/header flex items-start gap-2 p-2"
          draggable
          onDragStart={(event) =>
            setSceneDragData(event.dataTransfer, {
              sceneId: scene.id,
              label: `SCENE ${index + 1}`,
            })
          }
        >
          <span
            data-sort-handle="true"
            data-testid="scene-drag-handle"
            aria-label="Drag scene"
            className="flex shrink-0 cursor-grab touch-none items-center justify-center self-stretch rounded-[8px] p-2 active:cursor-grabbing"
            {...sortable.attributes}
            {...sortable.listeners}
          >
            <GripVertical
              size={16}
              className="text-[#8a9095] transition-colors group-hover/header:text-white"
            />
          </span>

          <button
            type="button"
            data-testid="scene-collapse-toggle"
            aria-label={collapsed ? 'Expand scene' : 'Collapse scene'}
            onClick={() => setCollapsed((v) => !v)}
            className="flex shrink-0 cursor-pointer items-center gap-1 rounded-[8px] py-1.5 pr-0.5"
          >
            <ChevronDown
              size={16}
              className={cn(
                'shrink-0 text-[#8a9095] transition-transform',
                collapsed && '-rotate-90'
              )}
            />
            <span className="text-[13px] leading-5 font-bold text-white uppercase">
              Scene {index + 1}
            </span>
            {collapsed ? (
              <>
                <div className="size-[3px] shrink-0 rounded-full bg-[#696e77]" />
                <span className="text-[13px] leading-5 font-semibold text-[#c8cbd0]">
                  {scene.shots.length}{' '}
                  {scene.shots.length === 1 ? 'Shot' : 'Shots'}
                </span>
              </>
            ) : null}
          </button>

          <div className="mt-[10px] h-3 w-px shrink-0 bg-white/[0.12]" />

          <SceneEditableText
            value={scene.description}
            placeholder="Scene description"
            maxLength={500}
            onCommit={(next) =>
              void ctx.board.patchScene(scene.id, { description: next })
            }
            className="min-w-0 flex-1"
          />

          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/header:opacity-100">
            <SceneIconButton
              label={
                canDelete ? 'Delete scene' : 'A story must have at least one scene'
              }
              testId="delete-scene-button"
              disabled={!canDelete}
              onClick={onRequestDelete}
            >
              <Trash2 size={16} />
            </SceneIconButton>
            <SceneIconButton label="Copy scene" onClick={onDuplicate}>
              <Copy size={16} />
            </SceneIconButton>
            <SceneIconButton
              label="Preview scene"
              testId="preview-scene-button"
              onClick={onPreview}
            >
              <Play size={16} />
            </SceneIconButton>
          </div>
        </div>

        {/* 折叠是 grid-rows 动画,不卸载(滚动位置与 hover 视频都留着)。 */}
        <div
          className={cn(
            'grid transition-[grid-template-rows] duration-200 ease-out',
            collapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={onShotDragEnd}
            >
              <SortableContext
                items={scene.shots.map((s) => s.id)}
                strategy={rectSortingStrategy}
              >
                <div
                  ref={shotsRef}
                  data-testid="scene-shots-scroll"
                  className="flex flex-wrap gap-0.5 rounded-[8px] px-1 pb-1 transition-colors"
                >
                  {scene.shots.map((shot, shotIndex) => (
                    <SortableShot
                      key={shot.id}
                      shot={shot}
                      ctx={ctx}
                      sceneIndex={index + 1}
                      shotIndex={shotIndex + 1}
                      style={itemStyle}
                    />
                  ))}
                  <AddShotCard
                    aspect={ctx.aspect}
                    style={itemStyle}
                    onAddShot={() => void ctx.board.createShot(scene.id)}
                    onGenerate={() =>
                      void ctx.board
                        .createShot(scene.id)
                        .then((id) => id && ctx.onEditShot(id))
                    }
                    /* 只记场景,镜头等选中之后再建 —— 取消就什么都没发生。 */
                    onUpload={() => ctx.onPickUploadIntoScene(scene.id)}
                    onDropMedia={(payload) =>
                      void ctx.board
                        .createShot(scene.id)
                        .then((id) => id && ctx.onDropMedia(id, payload))
                    }
                  />
                </div>
              </SortableContext>
            </DndContext>
          </div>
        </div>
      </div>
    </div>
  );
}

function SceneIconButton({
  label,
  testId,
  disabled,
  onClick,
  children,
}: {
  label: string;
  testId?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] bg-transparent text-[#c8cbd0] transition-colors hover:bg-white/[0.06] hover:text-white active:bg-white/[0.1] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/** 卡的状态机:导入中优先于生成中(两者都盖转圈,文案不同)。 */
function shotCardState(ctx: SceneViewCtx, shotId: string): ShotCardState {
  if (ctx.importingShotIds.has(shotId)) return 'importing';
  if (ctx.generatingShotIds.has(shotId)) return 'generating';
  return 'ready';
}

/** 单张卡的 sortable 包裹层(承载列宽/行高 style 与间隙指示条)。 */
function SortableShot({
  shot,
  ctx,
  sceneIndex,
  shotIndex,
  style,
}: {
  shot: DirectorShot;
  ctx: SceneViewCtx;
  sceneIndex: number;
  shotIndex: number;
  style: CSSProperties;
}) {
  const sortable = useSortable({ id: shot.id });
  return (
    <div
      ref={sortable.setNodeRef}
      data-testid="sortable-shot"
      className="relative shrink-0"
      style={{
        ...style,
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      <ShotCard
        shot={shot}
        sceneIndex={sceneIndex}
        shotIndex={shotIndex}
        scenes={ctx.scenes}
        board={ctx.board}
        aspect={ctx.aspect}
        state={shotCardState(ctx, shot.id)}
        dragHandle={{ ...sortable.attributes, ...sortable.listeners }}
        onEdit={() => ctx.onEditShot(shot.id)}
        onRequestDelete={() => ctx.onRequestDeleteShot(shot)}
        onDropMedia={(payload) => ctx.onDropMedia(shot.id, payload)}
        onInsertMedia={(side, payload) => ctx.onInsertMedia(shot, side, payload)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Scene Grouping 关掉时的平铺网格(同一张卡)。                        */
/* ------------------------------------------------------------------ */

function GridView({
  scrollRef,
  ctx,
  shots,
  onAddShot,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  ctx: SceneViewCtx;
  shots: Array<{ shot: DirectorShot; sceneIndex: number; shotIndex: number }>;
  onAddShot: () => void;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(innerRef);
  const columns = ctx.aspect.useFixedHeight ? 4 : landscapeColumnCount(width);
  const itemStyle = shotGridItemStyle(columns, ctx.aspect);

  if (shots.length === 0) {
    return (
      <div
        ref={scrollRef}
        data-testid="grid-view"
        className="h-full overflow-y-auto p-2"
      >
        <div
          className="flex flex-1 items-center justify-center p-2"
          data-testid="grid-view-empty"
        >
          <AddShotCard
            aspect={ctx.aspect}
            style={{ width: 240 }}
            onAddShot={onAddShot}
            onGenerate={onAddShot}
            onUpload={onAddShot}
          />
        </div>
      </div>
    );
  }

  return (
    <div ref={scrollRef} data-testid="grid-view" className="h-full overflow-y-auto p-2">
      <div ref={innerRef} className="flex flex-wrap gap-0.5">
        {shots.map(({ shot, sceneIndex, shotIndex }) => (
          <div key={shot.id} className="relative shrink-0" style={itemStyle}>
            <ShotCard
              shot={shot}
              sceneIndex={sceneIndex}
              shotIndex={shotIndex}
              scenes={ctx.scenes}
              board={ctx.board}
              aspect={ctx.aspect}
              state={shotCardState(ctx, shot.id)}
              onEdit={() => ctx.onEditShot(shot.id)}
              onRequestDelete={() => ctx.onRequestDeleteShot(shot)}
              onDropMedia={(payload) => ctx.onDropMedia(shot.id, payload)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
