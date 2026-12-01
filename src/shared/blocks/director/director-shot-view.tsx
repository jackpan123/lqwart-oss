'use client';

/**
 *    标题栏在上、镜头条在下;镜头条的收合是 `grid-rows-[1fr]/[0fr]` 动画,
 *    不是直接卸载。
 * 2. **镜头条的 [+] 只在每个场景组末尾一个**(追加到该场尾),我们原来每一镜
 *    我们那份快照里 `Insert shot after` 出现 5 次。逐镜插入交给卡上 ⋮。
 * 3. **缩略的选中态是内缩 2px 实线边框 + p-1**(圆角同时从 6 变 10),不是 ring;
 *    没有版本时铺该故事画幅的底图,不是纯黑块;缩略上还有底部标签胶囊、视频的
 *    暂停徽标、hover 出的 ⋮,选中镜滚出视口会自动滚回来。
 * 4. **动作瓦按激活版本的媒体类型换整套**,空镜是第三套(Create/Upload/Delete)。
 * 5. **空态两级**:整块板零镜头 → `Start your first shot`;选中镜没有版本 →
 *    带铺底图的 `Empty Shot` 卡。原来两级都是一句灰字。
 * 6. **画布是拖放靶**:拖文件/站内媒体进来直接落成新版本。
 *
 * 画幅真相源统一为 `story.aspectRatio`(0064 的画幅锁),不再永远按 16:9 画。
 *
 * ## 2026-09-07:Upload 换成 Import Media 弹层(0080)
 *
 * 三处 Upload(动作瓦 / 空镜工具条 / 零镜头空态)开的不再是系统文件框,而是
 * `addVersionFromUrl`,不碰 `{action:'import'}` 那条入池通道。第 6 条的拖放靶
 * 不变,仍然收 OS 文件(那是 `uploadVersion` 今天唯一的本地直传入口之一)。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowDown, ArrowLeft, Loader2, Pause, Plus } from 'lucide-react';
import { toast } from 'sonner';

import type { DirectorScene, DirectorShot } from '@/shared/contracts/director';
import { AssetConfirmDialog } from '@/shared/blocks/image-suite/asset-confirm-dialog';
import { cn } from '@/shared/lib/utils';

import { ShotContextMenu } from './shot-context-menu';
import {
  GLASS_BUTTON,
  RAISED_SURFACE_NESTED,
  RAISED_SURFACE_OUTER,
  emptyShotBackgroundUrl,
} from './shot-assets';
import { EmptyShotStage, FirstShotEmptyState } from './shot-empty-states';
import { ImportMediaDialog, type ImportMediaItem } from './import-media-dialog';
import { useStoryAspect } from './shot-grid';
import { shotThumbUrl } from './shot-media';
import {
  setShotDragData,
  useShotMediaDrop,
  type ShotDropPayload,
} from './shot-media-drop';
import {
  sanitizeShotNameInput,
  shotDisplayLabel,
  SHOT_NAME_MAX,
} from './shot-name';
import { ShotSegmentControls } from './shot-segment-controls';
import {
  EmptyShotToolBar,
  ShotToolTiles,
  SHOT_TILES_IMAGE,
  SHOT_TILES_VIDEO,
  type DirectorShotAction,
} from './shot-tool-tiles';
import {
  probeMediaMetadataFromUrl,
  type DirectorBoardApi,
} from './use-director-board';

export type { DirectorShotAction } from './shot-tool-tiles';

export function DirectorShotView({
  board,
  selectedShotId,
  onSelectShot,
  onBack,
  onAction,
  generatingShotIds,
  failedShotIds,
}: {
  board: DirectorBoardApi;
  selectedShotId: string | null;
  onSelectShot: (shotId: string) => void;
  onBack: () => void;
  onAction: (key: DirectorShotAction) => void;
  generatingShotIds: Set<string>;
  /**
   * 生成失败的镜头(编辑器壳目前不下发,缺口记在本批 needsFromOthers);
   */
  failedShotIds?: Set<string>;
}) {
  const [stripOpen, setStripOpen] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DirectorShot | null>(null);
  /**
   * Import Media 弹层的目标镜头(null = 关)。
   *
   * **不能只看 `selectedShotId`**:零镜头空态那条路是「先建镜头 → 再开弹层」,
   * 建完到父组件把 `selectedShotId` 回传下来之间隔着一次往返,期间它还是 null,
   * 选中的东西会落到空处(旧的文件框靠「用户挑文件本身要花几秒」侥幸躲过)。
   */
  const [importTarget, setImportTarget] = useState<string | null>(null);

  const stripRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const composing = useRef(false);
  /** 零镜头空态的大卡:建完镜头再对新镜头发动作(等 selectedShotId 追上)。 */
  const pendingAction = useRef<{ shotId: string; key: DirectorShotAction } | null>(
    null
  );

  const scenes: DirectorScene[] = board.board?.scenes ?? [];
  const aspect = useStoryAspect(board.board);
  const allShots = useMemo(() => scenes.flatMap((s) => s.shots), [scenes]);

  const located = useMemo(() => {
    for (let si = 0; si < scenes.length; si++) {
      const idx = scenes[si].shots.findIndex((s) => s.id === selectedShotId);
      if (idx !== -1) {
        return {
          scene: scenes[si],
          sceneIndex: si + 1,
          shot: scenes[si].shots[idx],
          shotIndex: idx + 1,
        };
      }
    }
    return null;
  }, [scenes, selectedShotId]);

  const shot: DirectorShot | null = located?.shot ?? null;
  const active = shot?.versions.find((v) => v.id === shot.activeVersionId);
  const numberLabel = located
    ? `${located.sceneIndex}.${located.shotIndex}`
    : '—';
  const displayName = located
    ? shotDisplayLabel(located.shot.title, located.sceneIndex, located.shotIndex)
    : '—';
  const generating = shot ? generatingShotIds.has(shot.id) : false;
  const failed = shot ? Boolean(failedShotIds?.has(shot.id)) : false;

  useEffect(() => {
    if (!stripOpen || !selectedShotId) return;
    const node = stripRef.current?.querySelector(
      `[data-shot-id="${CSS.escape(selectedShotId)}"]`
    );
    node?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [selectedShotId, stripOpen]);

  /* 零镜头空态里点了大卡:等新镜头被选中后再发动作。 */
  useEffect(() => {
    const pending = pendingAction.current;
    if (!pending || pending.shotId !== selectedShotId) return;
    pendingAction.current = null;
    onAction(pending.key);
  }, [selectedShotId, onAction]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (el.paused) void el.play().catch(() => undefined);
      else el.pause();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commitName = () => {
    setRenaming(false);
    if (!shot) return;
    const next = sanitizeShotNameInput(nameDraft).trim();
    if (next !== (shot.title ?? '')) void board.patchShot(shot.id, { title: next });
  };

  const uploadToShot = useCallback(
    async (shotId: string, file: File) => {
      setUploading(true);
      try {
        await board.uploadVersion(shotId, file);
      } finally {
        setUploading(false);
      }
    },
    [board]
  );

  /**
   * Import Media 选中之后:**直接挂到目标镜头**(不走入池端点 —— 挂上镜头的
   * 东西本来就在故事素材池里)。先探真实宽高/时长再落:版本 metadata 服务端
   * 不回填,缺了时间线会把 clip 兜底成 5s、画布按 1:1 排。
   */
  const importToShot = useCallback(
    async (shotId: string, item: ImportMediaItem) => {
      setUploading(true);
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
        setUploading(false);
      }
    },
    [board]
  );

  const dropToShot = useCallback(
    async (shotId: string, payload: ShotDropPayload) => {
      if (payload.kind === 'file') {
        await uploadToShot(shotId, payload.file);
        return;
      }
      setUploading(true);
      try {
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
        setUploading(false);
      }
    },
    [board, uploadToShot]
  );

  const { dropProps, isDragOver } = useShotMediaDrop({
    onDrop: (payload) => {
      if (shot) void dropToShot(shot.id, payload);
    },
    disabled: !shot,
    ...(shot ? { targetShotId: shot.id } : {}),
  });

  /** 零镜头空态:先在第一场建一个镜头,再把动作接到新镜头上。 */
  const createFirstShot = async (key: DirectorShotAction | 'upload') => {
    const sceneId = scenes[0]?.id;
    if (!sceneId) return;
    const created = await board.createShot(sceneId);
    if (!created) return;
    onSelectShot(created);
    /* upload 走弹层,目标镜头直接钉在 importTarget 上(见它的头注)。 */
    if (key === 'upload') setImportTarget(created);
    else pendingAction.current = { shotId: created, key };
  };

  const tiles = active?.type === 'video' ? SHOT_TILES_VIDEO : SHOT_TILES_IMAGE;

  return (
    <>
      {/*
       * flex-col overflow-hidden rounded-[16px]` + 面板皮,1920×818 下 820×762
       * @816,48),右边依次是竖把手与 aside —— 由 DirectorRightPanel 渲染,
       * 编排在 editor-shell 的行里。此前这里包一层 `h-full pr-[344px]` 给
       * absolute 浮着的右栏让位,2026-09-08 一起改掉。弹层是行外的兄弟。
       */}
    <div
      data-testid="shot-editor-view"
      className={cn(
        'relative flex h-full min-w-[400px] flex-1 flex-col overflow-hidden rounded-[16px]',
        RAISED_SURFACE_OUTER
      )}
    >
        {board.board === null ? (
          /* 板还没回来时不许闪空态(否则打开一条有内容的老项目也会先看到
             「Start your first shot」)—— 留一块空面等数据。 */
          <div className="min-h-0 flex-1" aria-busy="true" />
        ) : allShots.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
            <FirstShotEmptyState
              onCreateVideo={() => void createFirstShot('recreate')}
              onUploadMedia={() => void createFirstShot('upload')}
            />
          </div>
        ) : (
          <>
            <div
              aria-hidden={!stripOpen}
              className={cn(
                'grid shrink-0 px-3 transition-[grid-template-rows,opacity] duration-200 ease-out',
                stripOpen
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'pointer-events-none grid-rows-[0fr] opacity-0'
              )}
            >
              <div className="min-h-0 overflow-hidden pt-3">
                <div
                  ref={stripRef}
                  data-testid="shot-editor-shot-navigator"
                  className="flex shrink-0 items-center gap-1.5 overflow-x-auto pb-2 [&::-webkit-scrollbar]:h-[5px] [&::-webkit-scrollbar-track]:rounded-lg [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-transparent hover:[&::-webkit-scrollbar-thumb]:bg-white/15"
                >
                  {scenes.map((scene, si) => (
                    <div
                      key={scene.id}
                      className={cn(
                        'relative flex min-h-[80px] shrink-0 items-center gap-1 rounded-[10px] p-1',
                        RAISED_SURFACE_NESTED
                      )}
                    >
                      <div className="flex shrink-0 items-center justify-center self-stretch px-2">
                        <span className="text-[11px] leading-4 font-semibold tracking-[0.1px] text-[#c8cbd0]">
                          S{si + 1}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5">
                        {scene.shots.map((s, hi) => (
                          <StripThumb
                            key={s.id}
                            shot={s}
                            scenes={scenes}
                            board={board}
                            sceneIndex={si + 1}
                            shotIndex={hi + 1}
                            aspectRatio={aspect.aspectRatio}
                            selected={s.id === selectedShotId}
                            generating={generatingShotIds.has(s.id)}
                            onSelect={() => onSelectShot(s.id)}
                            onRequestDelete={() => setDeleteTarget(s)}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        aria-label="Add shot"
                        title="Add shot"
                        data-testid="shot-editor-add-shot"
                        onClick={() =>
                          void board
                            .createShot(scene.id)
                            .then((id) => id && onSelectShot(id))
                        }
                        className="group relative flex shrink-0 cursor-pointer items-center justify-center self-stretch rounded-[6px] border-[1.5px] border-dashed border-transparent px-2 py-2 transition-[padding,border-color,background-color] duration-200 ease-out hover:border-[#fb23c2] hover:py-1 active:border-[#fb23c2] active:bg-[#fb23c2]/10 active:py-1"
                      >
                        <Plus
                          size={20}
                          className="text-[#c8cbd0] transition-colors group-hover:text-[#fb23c2]"
                        />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    data-testid="shot-editor-new-scene"
                    onClick={() => void board.createScene(scenes.at(-1)?.id)}
                    className="group flex h-20 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border-[1.5px] border-dashed border-white/[0.12] px-5 py-1 transition-colors duration-200 ease-out hover:border-[#fb23c2] active:border-[#fb23c2] active:bg-[#fb23c2]/10"
                  >
                    <div
                      aria-hidden="true"
                      className="max-h-0 overflow-hidden opacity-0 transition-[max-height,opacity] duration-200 ease-out group-hover:max-h-5 group-hover:opacity-100"
                    >
                      <Plus size={20} className="text-[#fb23c2]" />
                    </div>
                    <span className="text-[11px] leading-4 font-semibold tracking-[0.1px] whitespace-nowrap text-[#8a9095] transition-colors duration-200 ease-out group-hover:text-[#fb23c2]">
                      New Scene
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex h-14 shrink-0 items-center justify-between px-3">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <div className="flex w-full min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    aria-label="Back"
                    data-testid="shot-editor-back"
                    onClick={onBack}
                    className={cn(GLASS_BUTTON, 'rounded-[8px] px-2.5 py-2')}
                  >
                    <ArrowLeft size={16} className="relative shrink-0" />
                  </button>
                  <span className="shrink-0 text-[13px] leading-5 font-bold tracking-[0px] text-white">
                    Edit
                  </span>
                  <div className="h-3 w-px shrink-0 bg-white/[0.12]" />
                  {renaming && shot ? (
                    <input
                      autoFocus
                      value={nameDraft}
                      maxLength={SHOT_NAME_MAX}
                      placeholder={`Shot ${numberLabel}`}
                      onCompositionStart={() => {
                        composing.current = true;
                      }}
                      onCompositionEnd={(event) => {
                        composing.current = false;
                        setNameDraft(
                          sanitizeShotNameInput(event.currentTarget.value)
                        );
                      }}
                      onChange={(event) =>
                        setNameDraft(
                          composing.current
                            ? event.target.value
                            : sanitizeShotNameInput(event.target.value)
                        )
                      }
                      onBlur={commitName}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Enter') commitName();
                        if (event.key === 'Escape') {
                          setNameDraft(shot.title ?? '');
                          setRenaming(false);
                        }
                      }}
                      className="h-7 w-[240px] min-w-0 shrink-0 rounded-[6px] border border-white/20 bg-transparent px-2 text-[13px] text-white outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      title={displayName}
                      disabled={!shot}
                      onClick={() => {
                        if (!shot) return;
                        setNameDraft(shot.title ?? '');
                        setRenaming(true);
                      }}
                      className="-mx-1 block min-w-0 shrink-0 cursor-pointer truncate rounded-[6px] px-1 py-0.5 transition-colors duration-150 hover:bg-white/[0.06]"
                    >
                      <span
                        className={cn(
                          'text-[13px] leading-5 tracking-[0px] text-white',
                          shot?.title ? 'font-semibold' : 'font-bold'
                        )}
                      >
                        {displayName}
                      </span>
                    </button>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <div className="flex items-center gap-px">
                  <button
                    type="button"
                    aria-label="Download shot"
                    title="Download shot"
                    data-testid="shot-editor-download"
                    disabled={!active}
                    onClick={() => {
                      if (active) window.open(active.resourceUrl, '_blank');
                    }}
                    className={cn(
                      GLASS_BUTTON,
                      'rounded-[8px] rounded-r-none px-2.5 py-2'
                    )}
                  >
                    <ArrowDown size={16} className="relative shrink-0" />
                  </button>
                  {shot ? (
                    <ShotContextMenu
                      shot={shot}
                      scenes={scenes}
                      board={board}
                      variant="header"
                      triggerLabel="More options"
                      onRename={() => {
                        setNameDraft(shot.title ?? '');
                        setRenaming(true);
                      }}
                      onRequestDelete={() => setDeleteTarget(shot)}
                      iconSize={16}
                      triggerClassName={cn(
                        GLASS_BUTTON,
                        'rounded-[8px] rounded-l-none px-2.5 py-2'
                      )}
                    />
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setStripOpen((v) => !v)}
                  className={cn(GLASS_BUTTON, 'gap-1 rounded-[8px] py-2 pr-2 pl-3')}
                >
                  <span className="relative text-[12px] leading-4 font-medium tracking-[0.05px] whitespace-nowrap">
                    Shot navigator
                  </span>
                  <ArrowDown
                    size={16}
                    className={cn(
                      'relative shrink-0 transition-transform duration-150',
                      stripOpen && 'rotate-180'
                    )}
                  />
                </button>
              </div>
            </div>

            {/* 3. 画布 + 动作瓦条。 */}
            <div className="flex min-h-0 flex-1 flex-col gap-1 px-3 pb-3">
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
                <div
                  {...dropProps}
                  className={cn(
                    'relative rounded-[12px] transition-shadow',
                    aspect.aspectClass,
                    aspect.useFixedHeight
                      ? 'h-full max-w-full'
                      : 'max-h-full w-full',
                    isDragOver && 'ring-2 ring-[#fb23c2]'
                  )}
                >
                  {uploading ? (
                    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 rounded-[12px] bg-[#090a0a]">
                      <Loader2 size={40} className="animate-spin text-[#fb23c2]" />
                      <span className="text-sm text-[#8a9095]">Importing...</span>
                    </div>
                  ) : null}

                  {active ? (
                    <div
                      data-testid="focused-shot-card"
                      draggable
                      onDragStart={(event) => {
                        if (!shot) return;
                        setShotDragData(event.dataTransfer, {
                          shotId: shot.id,
                          label: displayName,
                          media: {
                            url: active.resourceUrl,
                            ...(active.resourceThumbnailUrl
                              ? { thumbnailUrl: active.resourceThumbnailUrl }
                              : {}),
                            mediaType: active.type,
                          },
                        });
                      }}
                      className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[8px] border border-white/10 bg-black"
                    >
                      {active.type === 'image' ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={active.resourceUrl}
                          alt=""
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <>
                          <video
                            key={active.id}
                            ref={videoRef}
                            src={active.resourceUrl}
                            poster={
                              shot ? (shotThumbUrl(shot, 840) ?? undefined) : undefined
                            }
                            className="h-full w-full object-contain"
                            playsInline
                            muted
                            autoPlay
                            draggable={false}
                            data-testid="focused-video"
                          />
                          <ShotSegmentControls
                            videoRef={videoRef}
                            thumbnailUrl={shot ? shotThumbUrl(shot, 240) : null}
                          />
                        </>
                      )}
                    </div>
                  ) : generating ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-[8px] border border-white/10 bg-[#090a0a]">
                      <Loader2 size={40} className="animate-spin text-[#fb23c2]" />
                      <p className="text-[13px] text-[#8a9095]">
                        {failed ? 'Generation failed' : 'Generating...'}
                      </p>
                    </div>
                  ) : (
                    <EmptyShotStage />
                  )}
                </div>
              </div>

              {shot && active ? (
                <ShotToolTiles
                  tiles={tiles}
                  onAction={onAction}
                  onUpload={() => setImportTarget(shot.id)}
                />
              ) : shot ? (
                <EmptyShotToolBar
                  onCreateFrame={() => onAction('starting-frame')}
                  onCreateVideo={() => onAction('recreate')}
                  onUpload={() => setImportTarget(shot.id)}
                  onDelete={() => setDeleteTarget(shot)}
                />
              ) : null}
            </div>
          </>
        )}
      </div>

      {/*
       * 三处 Upload(动作瓦 / 空镜工具条 / 零镜头空态)全走这一只弹层 ——
       */}
      <ImportMediaDialog
        open={importTarget !== null}
        onClose={() => setImportTarget(null)}
        onSelect={(items) => {
          const item = items[0];
          if (!item || !importTarget) return;
          return importToShot(importTarget, item);
        }}
        defaultMediaType="video"
        videoFirst
      />

      <AssetConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title="Delete this shot?"
        description="All versions of this shot will be removed."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) void board.deleteShot(target.id);
        }}
      />
    </>
  );
}

/** 镜头条里的一张 128×72 缩略(选中/hover 时内缩 2px 实线边框)。 */
function StripThumb({
  shot,
  scenes,
  board,
  sceneIndex,
  shotIndex,
  aspectRatio,
  selected,
  generating,
  onSelect,
  onRequestDelete,
}: {
  shot: DirectorShot;
  scenes: DirectorScene[];
  board: DirectorBoardApi;
  sceneIndex: number;
  shotIndex: number;
  aspectRatio: string;
  selected: boolean;
  generating: boolean;
  onSelect: () => void;
  onRequestDelete: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const active = shot.versions.find((v) => v.id === shot.activeVersionId);
  const thumb = shotThumbUrl(shot, 256);
  const label = shotDisplayLabel(shot.title, sceneIndex, shotIndex);
  const framed = selected || hovered;

  return (
    <div
      className="group relative shrink-0 rounded-[10px]"
      data-shot-id={shot.id}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        draggable
        onDragStart={(event) =>
          setShotDragData(event.dataTransfer, {
            shotId: shot.id,
            label,
            ...(active
              ? {
                  media: {
                    url: active.resourceUrl,
                    ...(active.resourceThumbnailUrl
                      ? { thumbnailUrl: active.resourceThumbnailUrl }
                      : {}),
                    mediaType: active.type,
                  },
                }
              : {}),
          })
        }
        onClick={onSelect}
        className={cn(
          'relative box-border block h-[72px] w-[128px] cursor-pointer overflow-hidden transition-[padding,border-color,border-radius] duration-150 ease-out',
          framed
            ? cn(
                'rounded-[10px] border-2 border-solid p-1',
                selected ? 'border-[#fb23c2]' : 'border-white/25'
              )
            : 'rounded-[6px] border-0 p-0'
        )}
      >
        <div className="relative flex h-full w-full flex-col items-start justify-end gap-[2px] overflow-hidden rounded-[6px] bg-[#090a0a] p-0.5">
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumb}
              alt=""
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain"
            />
          ) : (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-cover bg-center"
              style={{
                backgroundImage: `url(${emptyShotBackgroundUrl(aspectRatio)})`,
              }}
            />
          )}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-black/20"
          />
          {generating ? (
            <span className="absolute inset-0 flex items-center justify-center bg-black/45">
              <Loader2 size={16} className="animate-spin text-white" />
            </span>
          ) : null}
          <div className="relative z-10 flex w-full min-w-0 shrink-0 items-end gap-px">
            {active?.type === 'video' ? (
              <span
                aria-hidden="true"
                className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-black/55 shadow-[0_2px_4px_0_rgba(0,0,0,0.15)] backdrop-blur-[6px]"
              >
                <Pause size={12} className="text-white" />
              </span>
            ) : null}
            <span
              className={cn(
                'inline-flex min-w-0 shrink items-center rounded-full bg-black/55 px-[5px] text-[10px] leading-4 font-bold tracking-[0.1px] text-white uppercase shadow-[0_2px_4px_0_rgba(0,0,0,0.15)] backdrop-blur-[6px] transition-opacity duration-150 ease-out',
                hovered ? 'opacity-100' : 'opacity-0'
              )}
            >
              <span className="min-w-0 truncate">{label}</span>
            </span>
          </div>
        </div>
      </button>
      <div
        className={cn(
          'absolute top-2 right-2 z-10 transition-opacity duration-150 ease-out',
          hovered ? 'opacity-100' : 'opacity-0'
        )}
      >
        <ShotContextMenu
          shot={shot}
          scenes={scenes}
          board={board}
          variant="card"
          onRequestDelete={onRequestDelete}
          iconSize={12}
          triggerClassName="flex size-4 cursor-pointer items-center justify-center rounded-[4px] bg-black/70 text-white shadow-[0_2px_4px_rgba(0,0,0,0.15)] backdrop-blur-[6px] hover:bg-black/90"
        />
      </div>
    </div>
  );
}
