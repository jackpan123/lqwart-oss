'use client';

/**
 * 镜头卡 —— Scene 视图的分组网格与 Scene Grouping 关掉后的平铺网格**共用同一张卡**
 * 我们此前分组态是一张卡、平铺态退化成一个哑 `<img>` 按钮 —— 没有 Edit、没有 ⋮、
 * 没有底部胶囊、不能拖也不能上传。
 *
 * 卡上四件事:
 * 1. **hover 播视频**:视频版本常挂 `<video preload="none" poster>`(零字节),
 *    hover 300ms 后才 play。全局最多 4 个在播,超出即回收(pause + 卸 src)——
 *    这正是 shot-media.ts 头注担心的那次生产事故(7.7MB 封面)的正解:有 poster
 *    且 preload=none 时 `<video>` 不下载任何字节。
 * 2. **底部胶囊是状态机**:ready 显示名字(视频再挂一颗暂停徽标);generating /
 *    queued / importing / errored 时 hover 前置一段状态词。
 * 3. **拖进聊天**:整卡 draggable,写 mention + media 两份负载。
 * 4. **拖媒体进来**:左 25% / 右 25% 插新镜(带 2px 品牌色间隙条),中间覆盖本镜。
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { GripVertical, Loader2, Pause, Pencil, Plus } from 'lucide-react';

import type { DirectorScene, DirectorShot } from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import { ShotContextMenu } from './shot-context-menu';
import {
  BRAND,
  TOOL_ICON_GENERATE,
  TOOL_ICON_UPLOAD,
  emptyShotBackgroundUrl,
} from './shot-assets';
import type { StoryAspect } from './shot-grid';
import {
  sanitizeShotNameInput,
  shotDisplayLabel,
  SHOT_NAME_MAX,
} from './shot-name';
import {
  setShotDragData,
  useShotMediaDrop,
  type ShotDropPayload,
} from './shot-media-drop';
import { shotThumbUrl } from './shot-media';
import type { DirectorBoardApi } from './use-director-board';

export type ShotCardState =
  | 'ready'
  | 'generating'
  | 'queued'
  | 'importing'
  | 'errored';

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

const PLAYING = new Set<HTMLVideoElement>();

function releaseVideo(el: HTMLVideoElement) {
  PLAYING.delete(el);
  try {
    el.pause();
    el.removeAttribute('src');
    el.load();
  } catch {
    /* 卸载中的元素上调 load() 可能抛,忽略。 */
  }
}

function acquireVideo(el: HTMLVideoElement) {
  if (PLAYING.has(el)) return;
  while (PLAYING.size >= 4) {
    const oldest = PLAYING.values().next().value;
    if (!oldest || oldest === el) break;
    releaseVideo(oldest);
  }
  PLAYING.add(el);
}

/** 视频版本的 hover 播放层(poster 兜底,hover 300ms 后才起播)。 */
function ShotHoverVideo({
  url,
  poster,
  hovering,
}: {
  url: string;
  poster: string | null;
  hovering: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!hovering) {
      if (PLAYING.has(el)) releaseVideo(el);
      return;
    }
    const timer = setTimeout(() => {
      if (!ref.current) return;
      acquireVideo(ref.current);
      if (!ref.current.getAttribute('src')) {
        ref.current.src = url;
        ref.current.load();
      }
      void ref.current.play().catch(() => undefined);
    }, 300);
    return () => clearTimeout(timer);
  }, [hovering, url]);

  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el) releaseVideo(el);
    };
  }, []);

  return (
    <div className="absolute inset-0" data-testid="video-shot-content">
      <video
        ref={ref}
        src={url}
        poster={poster ?? undefined}
        className="absolute inset-0 h-full w-full object-contain"
        muted
        loop
        playsInline
        preload="none"
        data-testid="video-hover-element"
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

const PILL_BASE =
  'inline-flex shrink-0 items-center justify-center bg-black/55 shadow-[0px_2px_4px_0px_rgba(0,0,0,0.15)] backdrop-blur-[6px]';

function PillText({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  return (
    <div className={cn(PILL_BASE, 'rounded-full px-[5px]')}>
      <span
        className={cn(
          'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[11px] font-semibold tracking-[0.1px] text-white',
          className
        )}
      >
        {value}
      </span>
    </div>
  );
}

export function ShotBottomPill({
  state,
  hovered,
  label,
  isVideo,
}: {
  state: ShotCardState;
  hovered: boolean;
  /** 已算好的显示名(自定义名或 `SHOT n.m`)。 */
  label: string;
  isVideo: boolean;
}) {
  const name = <PillText key="name" value={label} />;
  if (state === 'ready') {
    return (
      <div className="pointer-events-auto flex shrink-0 items-end gap-[2px]">
        {name}
        {isVideo ? (
          <div className={cn(PILL_BASE, 'size-4 rounded-full py-0.5')}>
            <Pause size={12} className="text-white/85" />
          </div>
        ) : null}
      </div>
    );
  }
  const prefix =
    state === 'errored'
      ? 'Error'
      : state === 'importing'
        ? 'Importing'
        : state === 'queued'
          ? 'Queued'
          : 'Generating';
  return (
    <div className="pointer-events-auto flex shrink-0 items-end gap-[2px]">
      {hovered ? (
        <PillText
          value={prefix}
          className={state === 'errored' ? 'text-[#ff9aa6]' : 'text-[#ff82db]'}
        />
      ) : null}
      {name}
    </div>
  );
}

export function ShotGapIndicator({ side }: { side: 'before' | 'after' }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-y-0 z-10 w-0.5 rounded-full',
        side === 'before' ? '-left-0.5' : '-right-0.5'
      )}
      style={{ backgroundColor: BRAND }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 镜头卡本体。                                                         */
/* ------------------------------------------------------------------ */

export function ShotCard({
  shot,
  sceneIndex,
  shotIndex,
  scenes,
  board,
  aspect,
  state = 'ready',
  selected = false,
  dragHandle,
  onEdit,
  onRequestDelete,
  onDropMedia,
  onInsertMedia,
  className,
}: {
  shot: DirectorShot;
  /** 1-based 场号/镜号(标签与 Move to Scene 都要)。 */
  sceneIndex: number;
  shotIndex: number;
  scenes: DirectorScene[];
  board: DirectorBoardApi;
  aspect: StoryAspect;
  state?: ShotCardState;
  selected?: boolean;
  /** @dnd-kit 的 listeners/attributes(挂在左上角拖柄上)。 */
  dragHandle?: Record<string, unknown>;
  onEdit: () => void;
  onRequestDelete: () => void;
  onDropMedia?: (payload: ShotDropPayload) => void;
  onInsertMedia?: (side: 'before' | 'after', payload: ShotDropPayload) => void;
  className?: string;
}) {
  const [hovered, setHovered] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(shot.title ?? '');
  const composing = useRef(false);

  const active = shot.versions.find((v) => v.id === shot.activeVersionId);
  const isVideo = active?.type === 'video';
  const thumb = shotThumbUrl(shot, 528);
  const label = shotDisplayLabel(shot.title, sceneIndex, shotIndex);

  const { dropProps, dropZone } = useShotMediaDrop({
    onDrop: (payload) => onDropMedia?.(payload),
    ...(onInsertMedia
      ? { onInsert: (side, payload) => onInsertMedia(side, payload) }
      : {}),
    disabled: !onDropMedia,
    targetShotId: shot.id,
    edges: Boolean(onInsertMedia),
  });

  const commitName = () => {
    setRenaming(false);
    const next = sanitizeShotNameInput(nameDraft).trim();
    if (next !== (shot.title ?? '')) void board.patchShot(shot.id, { title: next });
  };

  return (
    <>
      {dropZone === 'before' || dropZone === 'after' ? (
        <ShotGapIndicator side={dropZone} />
      ) : null}
      <div
        {...dropProps}
        data-testid="shot-card"
        data-shot-id={shot.id}
        role="button"
        tabIndex={0}
        draggable={!renaming}
        onDragStart={(event) => {
          // 拖柄命中时交给 @dnd-kit 排序,别和原生拖放打架。
          if (
            (event.target as HTMLElement)?.closest?.('[data-sort-handle="true"]')
          ) {
            event.preventDefault();
            return;
          }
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
          });
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={onEdit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onEdit();
        }}
        className={cn(
          'group relative flex cursor-pointer flex-col overflow-hidden rounded-[8px] bg-[#090a0a] p-1',
          aspect.aspectClass,
          aspect.useFixedHeight ? 'h-full' : 'min-w-0 flex-1',
          (selected || dropZone === 'replace') &&
            'outline outline-2 -outline-offset-2 outline-[#fb23c2]',
          className
        )}
      >
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${emptyShotBackgroundUrl(aspect.aspectRatio)})`,
            }}
          />
        )}
        {isVideo && active ? (
          <ShotHoverVideo
            url={active.resourceUrl}
            poster={thumb}
            hovering={hovered}
          />
        ) : null}

        {state === 'generating' ||
        state === 'queued' ||
        state === 'importing' ? (
          <span className="absolute inset-0 z-10 flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
            <Loader2 size={20} className="animate-spin text-white" />
          </span>
        ) : null}

        <div className="relative z-10 flex w-full items-start gap-2">
          <div
            className={cn(
              'flex min-w-0 flex-1 items-start p-0.5 transition-opacity',
              hovered ? 'opacity-100' : 'opacity-0'
            )}
          >
            <span
              data-sort-handle="true"
              aria-label="Drag shot"
              className="inline-flex shrink-0 cursor-grab touch-none items-center justify-center rounded-[6px] bg-black/55 p-1.5 shadow-[0px_2px_4px_0px_rgba(0,0,0,0.15)] backdrop-blur-[6px] active:cursor-grabbing"
              onClick={(event) => event.stopPropagation()}
              {...dragHandle}
            >
              <GripVertical size={14} className="text-white" />
            </span>
          </div>
          <div
            className={cn(
              'flex items-center gap-0.5 transition-opacity',
              hovered ? 'opacity-100' : 'opacity-0'
            )}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              data-testid="shot-edit"
              onClick={onEdit}
              className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-[10px] bg-white px-[10px] py-2 text-[12px] font-medium whitespace-nowrap text-black shadow-[0_2px_4px_rgba(0,0,0,0.15)] backdrop-blur-[6px] transition-colors hover:bg-white/90"
            >
              <Pencil size={14} />
              Edit
            </button>
            <ShotContextMenu
              shot={shot}
              scenes={scenes}
              board={board}
              variant="card"
              onRename={() => {
                setNameDraft(shot.title ?? '');
                setRenaming(true);
              }}
              onRequestDelete={onRequestDelete}
              triggerClassName="flex size-8 cursor-pointer items-center justify-center rounded-[10px] bg-white text-black shadow-[0_2px_4px_rgba(0,0,0,0.15)] backdrop-blur-[6px] transition-colors hover:bg-white/90"
            />
          </div>
        </div>

        {renaming ? (
          <input
            autoFocus
            value={nameDraft}
            maxLength={SHOT_NAME_MAX}
            placeholder={`Shot ${sceneIndex}.${shotIndex}`}
            onClick={(event) => event.stopPropagation()}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              setNameDraft(sanitizeShotNameInput(event.currentTarget.value));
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
            className="absolute inset-x-1 bottom-1 z-20 h-7 rounded-[6px] border border-white/25 bg-black/85 px-1.5 text-[11px] font-semibold text-white outline-none"
          />
        ) : (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end gap-1 p-1 transition-opacity">
            <ShotBottomPill
              state={state}
              hovered={hovered}
              label={label}
              isVideo={isVideo}
            />
          </div>
        )}
      </div>
    </>
  );
}

/**
 * hover 换实线框 + 内高光,上排 `ADD SHOT` 标签、下排 Generate / Upload
 * 两个等分钮(竖屏故事时改竖排)。整卡也接受拖放建新镜。
 */
export function AddShotCard({
  aspect,
  onAddShot,
  onGenerate,
  onUpload,
  onDropMedia,
  style,
}: {
  aspect: StoryAspect;
  onAddShot: () => void;
  onGenerate: () => void;
  onUpload: () => void;
  onDropMedia?: (payload: ShotDropPayload) => void;
  style?: CSSProperties;
}) {
  const [hovered, setHovered] = useState(false);
  const { dropProps, isDragOver } = useShotMediaDrop({
    onDrop: (payload) => onDropMedia?.(payload),
    disabled: !onDropMedia,
  });

  return (
    <div className="shrink-0" style={style}>
      <div
        {...dropProps}
        data-testid="add-shot-card"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={cn(
          'flex min-h-0 cursor-pointer flex-col overflow-hidden rounded-[8px] bg-[#090a0a] transition-colors',
          aspect.aspectClass,
          aspect.useFixedHeight ? 'h-full' : 'min-w-0 flex-1',
          hovered
            ? 'border border-solid border-white/10 shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]'
            : 'border-[1.5px] border-dashed border-white/[0.12]',
          isDragOver && 'ring-2 ring-[#fb23c2] ring-inset'
        )}
      >
        {hovered ? (
          <div className="flex min-h-0 flex-1 flex-col gap-1 p-1">
            <div className="flex shrink-0 items-center px-0.5 py-0.5">
              <span className="rounded-[8px] px-1.5 py-1 text-[11px] leading-4 font-bold tracking-[0.1px] text-[#8a9095]">
                ADD SHOT
              </span>
            </div>
            <div
              className={cn(
                'flex min-h-0 flex-1 gap-0.5',
                aspect.isPortrait && 'flex-col'
              )}
            >
              <AddShotTile
                label="Generate"
                imageSrc={TOOL_ICON_GENERATE}
                onClick={onGenerate}
              />
              <AddShotTile
                label="Upload"
                imageSrc={TOOL_ICON_UPLOAD}
                onClick={onUpload}
              />
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-testid="add-shot-default"
            onClick={onAddShot}
            className="flex min-h-0 w-full flex-1 cursor-pointer flex-col items-center justify-center gap-2"
          >
            <Plus size={24} className="text-[#c8cbd0]" />
            <span className="text-xs font-medium tracking-[0.004em] text-[#c8cbd0]">
              Add Shot
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function AddShotTile({
  label,
  imageSrc,
  onClick,
}: {
  label: string;
  imageSrc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="flex min-h-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[6px] px-1 py-4 text-[11px] leading-4 font-medium tracking-[0.1px] text-[#c8cbd0] transition-colors hover:bg-white/[0.06] hover:text-white"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageSrc} alt="" aria-hidden className="size-6 object-contain" />
      <span className="truncate">{label}</span>
    </button>
  );
}
