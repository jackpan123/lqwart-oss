'use client';

/**
 *   上卡:有选中镜头时标题是**下拉**(`Current Shot` ⇄ `Assets`,各带一张
 *         3D 图标),没有就是纯文字 `Assets`;卡头 h-14 + 22px 3D 图标 +
 *         **hover 才出现**的圆形折叠钮
 *   中间:一条 `cursor-row-resize` 的分隔,拖它改上卡高度(默认 360,
 *         钳 160–800,落 localStorage)
 *   下卡:`Characters & World`,三组 `CHARACTERS / LOCATIONS / OBJECTS`,
 *         每组 `grid-cols-3 gap-0.5` 的虚线 ⊕ 方块
 *
 * 与旧实现的实质差别:
 *   资源真实画幅铺**;活动版角标从方角粉块改成带白圈的粉色圆点
 * - 版本上的 Download / Delete 两个常驻 hover 图标收进 More 菜单
 * - Scene 的 Assets 换成与 Timeline Media tab **同一个** `DirectorPanelMediaLibrary`
 *
 * 位置仍是 `absolute` 浮层:改成真列要动 editor-shell 的编排(不是本簇
 * 的文件),记在本批 needsFromOthers。
 *
 * ## 2026-09-07:版本墙的 Upload 换成 Import Media 弹层(0080)
 *
 * **「挂到这一镜」**语义:选中直接 `addVersionFromUrl(shot.id, …)`,**不碰**
 * `{action:'import'}` 那条入池通道(挂上镜头 = 本来就在素材池里,再写一行
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';

import { CreativeEntityVersionEditor } from '@/shared/blocks/creative-entity/creative-entity-version-editor';
import { AssetConfirmDialog } from '@/shared/blocks/image-suite/asset-confirm-dialog';
import { EntityEditDialog } from '@/shared/blocks/image-suite/entity-edit-dialog';
import { EntityPickerDialog } from '@/shared/blocks/image-suite/entity-picker-dialog';
import {
  FailedGenerationCell,
  LiveGenerationCell,
} from '@/shared/blocks/image-suite/generation-cell';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type {
  DirectorClip,
  DirectorResourceKind,
  DirectorShot,
  DirectorShotVersion,
} from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import {
  IconAddBold,
  IconCheckFill,
  IconDownloadArrowBold,
  IconTrashBold,
  IconTriangleDown,
} from './director-panel-icons';
import { DirectorPanelMediaLibrary } from './director-panel-media-library';
import {
  ASSETS_COLUMN_GUTTER,
  ASSETS_MAIN_MIN_WIDTH,
  clampAssetsPanelWidth,
  clampTopHeight,
  useDirectorPanelPrefs,
} from './director-panel-prefs';
import {
  DirectorButton,
  DirectorPanelCard,
  DirectorPanelEmptyState,
  DirectorPanelFooter,
  PANEL_IMAGES,
  PanelMoreMenu,
  type PanelMenuItem,
} from './director-panel-ui';
import { DirectorShotSpecEditor } from './director-shot-spec-editor';
import { ImportMediaDialog, type ImportMediaItem } from './import-media-dialog';
import {
  versionAspectRatio,
  versionDurationMs,
  versionThumbUrl,
} from './shot-media';
import {
  probeMediaMetadataFromUrl,
  type DirectorBoardApi,
} from './use-director-board';
import type { DirectorGenerationApi } from './use-director-generation';
import { useDirectorStoryResources } from './use-director-resources';
import type { StoryEntitiesApi } from './use-story-entities';

type PanelMode = 'current-shot' | 'assets';

/** Assets 卡只列画面(音频归 Timeline 的 Music / Voiceover 两 tab)。 */
const MEDIA_KINDS = [
  'image',
  'video',
] as const satisfies ReadonlyArray<DirectorResourceKind>;

/**
 * 实体,⊕ 打开资产库选取(复用 EntityPickerDialog,零新写取数)。
 * 分组 → kind 映射:CHARACTERS=character、LOCATIONS=world/background、
 * OBJECTS=object/style(style 没有自己的分组,归 OBJECTS,免得选了却看不见)。
 */
const ENTITY_GROUPS = [
  { label: 'CHARACTERS', kinds: ['character'] },
  { label: 'LOCATIONS', kinds: ['world', 'background'] },
  { label: 'OBJECTS', kinds: ['object', 'style'] },
] as const;

function CharactersWorldCard({
  entities,
  locked,
  onAdd,
  onRemove,
  onEdit,
  onVersions,
}: {
  entities: CreativeEntity[];
  locked?: boolean;
  onAdd: () => void;
  onRemove: (entityId: string) => void;
  onEdit: (entity: CreativeEntity) => void;
  onVersions: (entity: CreativeEntity) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <DirectorPanelCard
      image={PANEL_IMAGES.character}
      title="Characters & World"
      collapsed={collapsed}
      onToggleCollapsed={() => setCollapsed((v) => !v)}
      className="h-full"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <div className="flex flex-col">
          {ENTITY_GROUPS.map((group) => {
            const items = entities.filter((e) =>
              (group.kinds as readonly string[]).includes(e.kind)
            );
            return (
              <section key={group.label} className="flex flex-col">
                <div className="flex items-center px-0.5 py-3.5">
                  <span className="truncate text-[11px] leading-4 font-bold tracking-[0.1px] text-[#696e77] uppercase">
                    {group.label}
                  </span>
                </div>
                <div className="grid w-full grid-cols-3 gap-0.5">
                  {items.map((entity) => (
                    <div key={entity.id} className="group/ent relative">
                      <button
                        type="button"
                        disabled={locked}
                        aria-label={`Edit ${entity.name}`}
                        onClick={() => onEdit(entity)}
                        title={entity.name}
                        className="relative block aspect-square w-full cursor-pointer overflow-hidden rounded-[6px] bg-[#141517]"
                      >
                        {entity.thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={entity.thumbUrl}
                            alt={entity.name}
                            className="absolute inset-0 size-full object-cover"
                          />
                        ) : (
                          <span className="flex size-full items-center justify-center text-[10px] text-[#696e77]">
                            {entity.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 py-0.5 text-[9px] text-white">
                          {entity.name}
                        </span>
                      </button>
                      {locked ? null : (
                        <button
                          type="button"
                          aria-label={`${entity.name} asset versions`}
                          onClick={() => onVersions(entity)}
                          className="w-full rounded-b-md py-1 text-[10px] text-[#b0b4ba] hover:bg-white/10 hover:text-white"
                        >
                          Versions
                        </button>
                      )}
                      {locked ? null : (
                        <button
                          type="button"
                          aria-label={`Remove ${entity.name}`}
                          onClick={() => onRemove(entity.id)}
                          className="absolute -top-1 -right-1 hidden size-5 cursor-pointer items-center justify-center rounded-full bg-black/80 text-white group-hover/ent:flex"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>
                  ))}
                  {locked ? (
                    items.length === 0 ? (
                      <p className="text-[11px] text-[#696e77]">None</p>
                    ) : null
                  ) : (
                    <button
                      type="button"
                      onClick={onAdd}
                      aria-label={`Add to ${group.label.toLowerCase()}`}
                      className={cn(
                        'group/add relative flex aspect-square cursor-pointer items-center justify-center overflow-hidden rounded-[6px]',
                        'border-[1.5px] border-dashed border-[rgba(211,237,248,0.11)]',
                        'transition-[border-radius,border-color,border-width,box-shadow] duration-150',
                        'hover:rounded-[10px] hover:border-2 hover:border-solid hover:border-[rgba(214,225,255,0.12)]',
                        'active:border-[#ff24c5]'
                      )}
                    >
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-[4px] rounded-[6px] bg-[rgba(211,237,248,0.11)] opacity-0 transition-opacity duration-150 group-hover/add:opacity-100"
                      />
                      <IconAddBold className="relative size-5 text-[#b0b4ba]" />
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </DirectorPanelCard>
  );
}

/**
 * 画幅铺;活动版右上带白圈粉点 ✓(hover / 批量态时不画);hover 出左上 14px
 * 勾选框(`Select version for download`)与右上 More;勾了任意一张进入**批量
 * 选择态**(卡头换成 ← Batch、底栏换成 Select All + Download,勾选框常显)。
 *
 *   边框 `Z`:s || t → 品牌;b → overlay-base;否则透明
 *   内缩 `J`:b || s || r → `rounded-[10px] p-1`,否则 `rounded-[6px] p-0`
 *   压暗层 `ee`:b || s || t → `bg-black/20` 亮起(所以活动版常态就是压暗的)
 *   时长 `P`:只给**视频**版本,`Math.round(ms/1000)s`,左下 `bottom-1 left-1`
 *     的 LabelText(r4 px-1 bg black/.4 backdrop-blur 11/600 白 .95)
 *   活动 ✓:t && !b && !r
 *   勾选框:r ? 常显 : hover 显
 */
function VersionCard({
  version,
  isActive,
  locked,
  selected,
  selectionMode,
  onToggleSelect,
  onSelect,
  onDelete,
}: {
  version: DirectorShotVersion;
  isActive: boolean;
  locked?: boolean;
  /** 批量选择:这张勾了没。 */
  selected: boolean;
  /** 批量选择态(有任何一张勾着)。 */
  selectionMode: boolean;
  onToggleSelect: () => void;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const thumb = versionThumbUrl(version, 256);
  const durationMs =
    version.type === 'video' ? versionDurationMs(version) : null;
  const durationLabel =
    durationMs !== null && durationMs > 0
      ? `${Math.round(durationMs / 1000)}s`
      : null;
  const menu: PanelMenuItem[] = [
    {
      key: 'download',
      label: 'Download',
      icon: IconDownloadArrowBold,
      onSelect: () => window.open(version.resourceUrl, '_blank'),
    },
    ...(locked
      ? []
      : [
          {
            key: 'delete',
            label: 'Delete',
            icon: IconTrashBold,
            destructive: true,
            onSelect: onDelete,
          },
        ]),
  ];
  const raised = hovered || menuOpen;
  const inset = raised || selected || selectionMode;
  const dimmed = raised || selected || isActive;

  return (
    <div
      className="group/ver relative mb-0.5 w-full"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        data-testid="shot-editor-version-card"
        data-version-id={version.id}
        onClick={onSelect}
        style={{ aspectRatio: versionAspectRatio(version) }}
        className={cn(
          'relative block w-full cursor-pointer border-2 border-solid bg-[#090a0a]',
          'transition-[padding,border-color,border-radius] duration-150 ease-out',
          selected || isActive
            ? 'border-[#ff24c5]/[0.98]'
            : raised
              ? 'border-[rgba(214,225,255,0.12)]'
              : 'border-transparent',
          inset ? 'rounded-[10px] p-1' : 'rounded-[6px] p-0'
        )}
      >
        <span className="relative block h-full w-full overflow-hidden rounded-[6px] transition-[border-radius] duration-150 ease-out">
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumb}
              alt=""
              draggable={false}
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : null}
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-0 bg-black/20',
              'transition-opacity duration-150 ease-out',
              dimmed ? 'opacity-100' : 'opacity-0'
            )}
          />
          {durationLabel ? (
            <span className="pointer-events-none absolute bottom-1 left-1">
              <span className="inline-flex shrink-0 items-center justify-center rounded-[4px] bg-black/40 px-1 shadow-[0px_2px_4px_0px_rgba(0,0,0,0.15)] backdrop-blur-[6px]">
                <span className="min-w-0 overflow-hidden text-[11px] font-semibold tracking-[0.1px] text-ellipsis whitespace-nowrap text-white/95">
                  {durationLabel}
                </span>
              </span>
            </span>
          ) : null}
        </span>
        {isActive && !raised && !selectionMode ? (
          <span
            aria-hidden
            className={cn(
              'absolute top-1 right-1 inline-flex items-center justify-center',
              'rounded-full border-[1.25px] border-solid border-white bg-[#fb23c2] p-1',
              'drop-shadow-[0px_1px_4px_rgba(0,0,0,0.45)]'
            )}
          >
            <IconCheckFill className="size-2 text-white" />
          </span>
        ) : null}
      </button>
      <div
        className={cn(
          'absolute top-2 left-2 z-10 drop-shadow-[0_4px_8px_rgba(0,0,0,0.25)] transition-opacity',
          selectionMode
            ? 'opacity-100'
            : 'opacity-0 group-hover/ver:opacity-100 has-[:focus-visible]:opacity-100'
        )}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label="Select version for download"
          data-testid="shot-editor-version-select"
          onClick={onToggleSelect}
          className={cn(
            'flex size-[14px] cursor-pointer items-center justify-center rounded-[4px] border border-solid backdrop-blur-[6px] transition-colors',
            selected
              ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
              : 'border-white/60 bg-white/15'
          )}
        >
          {selected ? (
            <svg
              width={12}
              height={12}
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden
            >
              <path
                d="M2 6L5 9L10 3"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : null}
        </button>
      </div>
      <div
        className={cn(
          'absolute top-2 right-2 z-10 transition-opacity duration-150 ease-out',
          menuOpen
            ? 'opacity-100'
            : 'opacity-0 group-hover/ver:opacity-100 has-[:focus-visible]:opacity-100'
        )}
      >
        <PanelMoreMenu items={menu} onOpenChange={setMenuOpen} />
      </div>
    </div>
  );
}

/**
 * 批量下载:逐条 fetch 成 blob 再用 `<a download>` 落盘 —— 媒体在 媒体域
 * (跨源),裸 `<a download href>` 会被浏览器当成导航打开新页;拉不到(CORS /
 * 网络)就退回 `window.open`,至少不静默。每条之间隔 300ms,免得浏览器把连发的
 * 多个下载合并拦掉。
 */
async function downloadVersions(
  versions: DirectorShotVersion[]
): Promise<void> {
  for (const [index, version] of versions.entries()) {
    const url = version.resourceUrl;
    if (!url) continue;
    const name = `${version.id}.${version.type === 'video' ? 'mp4' : 'png'}`;
    try {
      /*
       * `no-store`:同一张图刚被 <img> 以 no-cors 拉过并进了 HTTP 缓存,那份
       * 缓存响应没带 ACAO(媒体域 只在请求带 Origin 时才回
       * access-control-allow-origin,也不回 Vary: Origin),CORS 模式的 fetch
       * 会复用它然后被拦成 Failed to fetch —— 2026-09-09 生产验收实锤:视频
       * 成功、同镜的图片版本退回了 window.open。绕开缓存就是一次带 Origin 的
       * 新请求。
       */
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    } catch {
      window.open(url, '_blank');
    }
    if (index < versions.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

export function DirectorRightPanel({
  board,
  mode,
  selectedShotId,
  generation,
  storyEntities,
  locked,
  onGenerate,
  onCreateFrame,
}: {
  board: DirectorBoardApi;
  mode: 'shot' | 'scene';
  selectedShotId: string | null;
  generation: DirectorGenerationApi;
  /** 故事绑定的角色/世界/物件(example 页传只读 stub)。 */
  storyEntities: StoryEntitiesApi;
  locked?: boolean;
  onGenerate: () => void;
  onCreateFrame?: () => void;
  /**
   * 不再需要时间线 clip;保留签名只为不打断现有调用点。
   */
  clips?: DirectorClip[];
  onOpenShot?: (shotId: string) => void;
}) {
  const [importing, setImporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editingEntity, setEditingEntity] = useState<CreativeEntity | null>(
    null
  );
  const [versioningEntity, setVersioningEntity] =
    useState<CreativeEntity | null>(null);
  const [specShot, setSpecShot] = useState<DirectorShot | null>(null);
  const [topCollapsed, setTopCollapsed] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  /** 批量选择:勾了的版本 id。非空 = 批量态(卡头 ← Batch、底栏 Select All + Download)。 */
  const [batchIds, setBatchIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  /** 批量态是显式进出的:勾第一张进入,← 退出;Select All 取消勾选不退出。 */
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [prefs, setPrefs] = useDirectorPanelPrefs();
  const asideRef = useRef<HTMLElement | null>(null);
  const [shotPanelMode, setShotPanelMode] = useState<PanelMode>('current-shot');

  const scenes = board.board?.scenes ?? [];
  const shot: DirectorShot | null =
    scenes.flatMap((s) => s.shots).find((s) => s.id === selectedShotId) ?? null;

  const canSwitchMode = mode === 'shot' && Boolean(shot);
  const panelMode: PanelMode = canSwitchMode ? shotPanelMode : 'assets';
  /*
   * 选中集也是按镜头的)。`allSelected` 驱动底栏那颗 Select All 勾选框。
   */
  const liveBatchIds = useMemo(() => {
    if (!shot || panelMode !== 'current-shot') return new Set<string>();
    const ids = new Set(shot.versions.map((v) => v.id));
    return new Set([...batchIds].filter((id) => ids.has(id)));
  }, [batchIds, shot, panelMode]);
  const batchMode = batchOpen && panelMode === 'current-shot' && Boolean(shot);
  const allSelected = shot
    ? shot.versions.length > 0 &&
      shot.versions.every((v) => liveBatchIds.has(v.id))
    : false;
  const exitBatch = () => {
    setBatchOpen(false);
    setBatchIds(new Set());
  };
  useEffect(() => {
    setBatchOpen(false);
    setBatchIds(new Set());
  }, [selectedShotId]);

  /*
   * Assets 卡列的是**故事级资源库**(与 Timeline 的 Media tab 同一个组件、
   * 同一份数据)。示例页(locked)的 story 是静态种子,后端查不到 ——
   * 那里直接不发这条请求,列表为空即可,不摆一条必然失败的轮询。
   */
  const storyId = board.board?.story.id ?? null;
  const resources = useDirectorStoryResources(
    storyId,
    MEDIA_KINDS,
    !locked && panelMode === 'assets'
  );

  /** 本镜的追单格(在途 + 失败),排在版本墙最前。 */
  const shotJobs = shot
    ? generation.tracked.filter((t) => t.shotId === shot.id)
    : [];

  const [colA, colB] = useMemo(() => {
    const list = shot?.versions ?? [];
    return [
      list.filter((_, i) => i % 2 === 0),
      list.filter((_, i) => i % 2 === 1),
    ];
  }, [shot]);

  const lockedTitle = locked
    ? 'Editing is locked in example projects'
    : undefined;

  /**
   * Current Shot 底栏 Upload 选中之后:**直接挂到这一镜**(`addVersionFromUrl`),
   * 不走 `{action:'import'}` 那条入池通道 —— 挂上镜头的东西本来就在故事素材池
   * 里(资源读面的前两段按镜头版本认领),再往新表写一行就是同一事实两处存。
   *
   * 先探一次真实宽高/时长再落:版本的 metadata 服务端不回填,缺了时间线会把
   * clip 兜底成 5s、版本墙的瀑布流按 `1 / 1` 排(见 probeMediaMetadataFromUrl)。
   */
  const attachToShot = async (items: ImportMediaItem[]) => {
    const item = items[0];
    if (!item || !shot) return;
    setImporting(true);
    try {
      const probed = await probeMediaMetadataFromUrl(item.url, item.type);
      const ok = await board.addVersionFromUrl(shot.id, {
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
      setImporting(false);
    }
  };

  const dragWidth = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = prefs.assetsPanelWidth;
    const move = (e: PointerEvent) => {
      /* 把手在 aside 左边:往左拖 = 右栏变宽。 */
      let next = startWidth - (e.clientX - startX);
      const row = asideRef.current?.parentElement;
      if (row) {
        next = Math.min(
          next,
          row.clientWidth - ASSETS_MAIN_MIN_WIDTH - ASSETS_COLUMN_GUTTER
        );
      }
      setPrefs({ assetsPanelWidth: clampAssetsPanelWidth(next) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const dragTop = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = prefs.assetsPanelTopHeight;
    const move = (e: PointerEvent) =>
      setPrefs({
        assetsPanelTopHeight: clampTopHeight(startHeight + e.clientY - startY),
      });
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };

  return (
    <>
      {/*
        items-center justify-center w-2 h-full cursor-col-resize`,里面一条
        `w-[2px] h-full origin-left` 的品牌线 hover 时 scale-x 出来;拖动逻辑
        先 `Math.min(n, row.clientWidth − 400 − 20)` 再交给 256–400 的 setter)。
      */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize assets panel"
        aria-valuenow={prefs.assetsPanelWidth}
        aria-valuemin={256}
        aria-valuemax={400}
        tabIndex={0}
        onPointerDown={dragWidth}
        className="group relative flex h-full w-2 shrink-0 cursor-col-resize touch-none items-center justify-center outline-none"
      >
        <span className="h-full w-[2px] origin-left scale-x-0 bg-[#fb23c2] opacity-0 transition-transform duration-500 group-hover:scale-x-100 group-hover:opacity-100 group-focus-visible:scale-x-100 group-focus-visible:opacity-100" />
      </div>

      {/*
        shrink-0 flex-col overflow-hidden mr-3" style="width: 256px">`)。
        此前是 `pointer-events-none absolute inset-y-2 right-2 w-[320px]` 的浮层,
        主面板要 `pr-[344px]` 给它让位;现在它是行里的一员,宽度可拖、持久化。
      */}
      <aside
        ref={asideRef}
        data-testid="assets-panel"
        className="mr-3 flex h-full shrink-0 flex-col overflow-hidden"
        style={{ width: prefs.assetsPanelWidth }}
      >
        <div
          data-testid="assets-panel-top-slot"
          className="flex shrink-0 flex-col overflow-hidden transition-[height] duration-300 ease-out"
          style={
            topCollapsed
              ? undefined
              : { height: `${prefs.assetsPanelTopHeight}px` }
          }
        >
          <DirectorPanelCard
            image={
              panelMode === 'current-shot'
                ? PANEL_IMAGES.story
                : PANEL_IMAGES.folder
            }
            title={
              batchMode
                ? 'Batch'
                : panelMode === 'current-shot'
                  ? 'Current Shot'
                  : 'Assets'
            }
            back={
              batchMode
                ? {
                    label: 'Exit batch selection',
                    testId: 'assets-panel-batch-back',
                    onBack: exitBatch,
                  }
                : undefined
            }
            titleSlot={
              canSwitchMode ? (
                <div className="min-w-0 flex-1">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      data-testid="assets-panel-mode-trigger"
                      className="group/mode-trigger inline-flex max-w-full cursor-pointer items-center gap-1 rounded-[6px] outline-none focus-visible:ring-2 focus-visible:ring-[#ff24c5]"
                    >
                      <span className="truncate text-[13px] leading-5 font-bold text-[#edeef0]">
                        {panelMode === 'current-shot'
                          ? 'Current Shot'
                          : 'Assets'}
                      </span>
                      <IconTriangleDown className="size-3.5 shrink-0 text-[#696e77] transition-transform duration-150 group-data-[state=open]/mode-trigger:rotate-180" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      className="min-w-[200px] rounded-[12px] border-[rgba(214,225,255,0.12)] bg-[#1b1d1f] p-2 shadow-[0_9px_32px_rgba(0,0,0,0.45)]"
                    >
                      {(
                        [
                          {
                            key: 'current-shot',
                            label: 'Current Shot',
                            image: PANEL_IMAGES.story,
                          },
                          {
                            key: 'assets',
                            label: 'Assets',
                            image: PANEL_IMAGES.folder,
                          },
                        ] as const
                      ).map((option) => (
                        <DropdownMenuItem
                          key={option.key}
                          onSelect={() => setShotPanelMode(option.key)}
                          className="cursor-pointer gap-2.5 rounded-[8px] p-2 text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0] focus:bg-[rgba(211,237,248,0.11)] focus:text-[#edeef0]"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={option.image}
                            alt=""
                            className="size-5 shrink-0 object-contain"
                          />
                          {option.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ) : undefined
            }
            collapsed={topCollapsed}
            onToggleCollapsed={() => setTopCollapsed((v) => !v)}
            className={topCollapsed ? 'shrink-0' : 'h-full'}
          >
            {panelMode === 'assets' ? (

              <div className="min-h-0 flex-1">
                <DirectorPanelMediaLibrary
                  board={board.board}
                  boardApi={board}
                  /* 只读示例页没有真 story:不传资源库,组件退回板上投影。 */
                  resources={locked ? undefined : resources}
                  locked={locked}
                  isLoading={board.board === null}
                  /* Shot 视图切到 Assets 时 Generate 仍是「给当前镜头再生一版」;
                     Scene 视图的壳目前传的是空函数,不画那个钮(不摆假钮)。 */
                  onGenerate={mode === 'shot' ? onGenerate : undefined}
                  generateTitle={lockedTitle}
                  uploadTitle={lockedTitle}
                />
              </div>
            ) : (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
                  {shot && !locked ? (
                    <div className="mb-3 flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => setSpecShot(shot)}
                        className="w-full rounded-lg border border-white/15 px-3 py-2 text-left text-[12px] text-[#edeef0] hover:bg-white/10"
                      >
                        Production specification
                        <span className="mt-0.5 block text-[10px] text-[#a0a4ac]">
                          Cast, references, camera & action
                        </span>
                      </button>
                      {onCreateFrame ? (
                        <button
                          type="button"
                          onClick={onCreateFrame}
                          className="w-full rounded-lg border border-white/15 px-3 py-2 text-left text-[12px] text-[#edeef0] hover:bg-white/10"
                        >
                          Create starting frame
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {shotJobs.length > 0 ? (
                    <div className="mb-0.5 grid grid-cols-2 gap-0.5">
                      {shotJobs.map((job) =>
                        job.failure ? (
                          <div
                            key={job.jobId}
                            className="aspect-video overflow-hidden rounded-[6px]"
                          >
                            <FailedGenerationCell
                              modelName={job.modelName}
                              message={job.failure}
                              onDismiss={() =>
                                generation.dismissFailure(job.jobId)
                              }
                            />
                          </div>
                        ) : (
                          <div
                            key={job.jobId}
                            className="aspect-video overflow-hidden rounded-[6px]"
                          >
                            <LiveGenerationCell
                              jobId={job.jobId}
                              modelName={job.modelName}
                              // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
                              estimatedSeconds={180}
                              onSettled={generation.handleSettled}
                            />
                          </div>
                        )
                      )}
                    </div>
                  ) : null}
                  {shot && shot.versions.length > 0 ? (
                    <div className="flex gap-0.5">
                      {[colA, colB].map((column, columnIndex) => (
                        <div
                          key={columnIndex}
                          className="flex flex-1 flex-col gap-0.5"
                        >
                          {column.map((version) => (
                            <VersionCard
                              key={version.id}
                              version={version}
                              isActive={version.id === shot.activeVersionId}
                              locked={locked}
                              selected={liveBatchIds.has(version.id)}
                              selectionMode={batchMode}
                              onToggleSelect={() => {
                                setBatchOpen(true);
                                setBatchIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(version.id))
                                    next.delete(version.id);
                                  else next.add(version.id);
                                  return next;
                                });
                              }}
                              onSelect={() =>
                                void board.patchShot(shot.id, {
                                  activeVersionId: version.id,
                                })
                              }
                              onDelete={() => setPendingDelete(version.id)}
                            />
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : shotJobs.length === 0 ? (
                    <DirectorPanelEmptyState
                      image={PANEL_IMAGES.emptyGray}
                      title="Empty shot"
                      description="Generate or upload media, then switch between versions here."
                      className="mx-0"
                    />
                  ) : null}
                </div>
                {batchMode && shot ? (
                  /*
                   * 实录):`flex shrink-0 items-center justify-between gap-2
                   * px-3 pb-3 pt-1`;左 `label.flex.items-center.gap-2` = 18px
                   * r6 border-2 勾选框 + `Select All` 13/600;右 Download 近白
                   * 实心钮(与 Generate 同一款)带 DownloadArrowBold 16。
                   */
                  <div
                    data-testid="assets-batch-download-bar"
                    className="flex shrink-0 items-center justify-between gap-2 px-3 pt-1 pb-3"
                  >
                    <label className="flex cursor-pointer items-center gap-2">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={allSelected}
                        aria-label="Select all"
                        onClick={() =>
                          setBatchIds(
                            allSelected
                              ? new Set()
                              : new Set(shot.versions.map((v) => v.id))
                          )
                        }
                        className={cn(
                          'flex size-[18px] cursor-pointer items-center justify-center rounded-[6px] border-2 border-solid backdrop-blur-[6px] transition-colors',
                          allSelected
                            ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
                            : 'border-white/60 bg-white/15'
                        )}
                      >
                        {allSelected ? (
                          <svg
                            width={12}
                            height={12}
                            viewBox="0 0 12 12"
                            fill="none"
                            aria-hidden
                          >
                            <path
                              d="M2 6L5 9L10 3"
                              stroke="currentColor"
                              strokeWidth={2}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : null}
                      </button>
                      <span className="text-[13px] leading-5 font-semibold text-[#edeef0]">
                        Select All
                      </span>
                    </label>
                    <DirectorButton
                      variant="solid"
                      icon={IconDownloadArrowBold}
                      disabled={batchDownloading || liveBatchIds.size === 0}
                      onClick={() => {
                        const picked = shot.versions.filter((v) =>
                          liveBatchIds.has(v.id)
                        );
                        setBatchDownloading(true);
                        void downloadVersions(picked).finally(() =>
                          setBatchDownloading(false)
                        );
                      }}
                      className="opacity-90 hover:opacity-100 active:opacity-80"
                    >
                      Download
                    </DirectorButton>
                  </div>
                ) : (
                  <DirectorPanelFooter
                    disabled={locked || importing || !shot}
                    generateTitle={lockedTitle}
                    uploadTitle={lockedTitle}
                    onGenerate={onGenerate}
                    onUpload={() => setImportOpen(true)}
                  />
                )}
              </>
            )}
          </DirectorPanelCard>
        </div>

        <div
          role="separator"
          aria-orientation="horizontal"
          aria-valuenow={prefs.assetsPanelTopHeight}
          tabIndex={0}
          onPointerDown={dragTop}
          className="group relative flex h-2 w-full cursor-row-resize items-center justify-center"
        >
          <span className="h-[2px] w-full origin-top scale-y-0 bg-[#fb23c2] opacity-0 transition-transform duration-500 group-hover:scale-y-100 group-hover:opacity-100" />
        </div>

        <div
          data-testid="assets-panel-bottom-slot"
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <CharactersWorldCard
            onEdit={setEditingEntity}
            onVersions={setVersioningEntity}
            entities={storyEntities.entities}
            locked={locked}
            onAdd={() => setPickerOpen(true)}
            onRemove={(entityId) =>
              void storyEntities.detach(entityId).then((ok) => {
                if (!ok) toast.error('Could not remove that from the story.');
              })
            }
          />
        </div>
      </aside>

      {/*
       * Import Media 也在右栏**之外**(与下面的实体选取面板同一条理由:
       * pointer-events 继承 + 不该被 320px 的列宽挤扁)。
       *
       * `max` 不给 = 1:这颗钮是「给**这一镜**再加一版」,一次一条;多选的
       * 是资源面板底栏那颗(它入池,不挂镜头)。
       */}
      <ImportMediaDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelect={attachToShot}
        defaultMediaType="video"
        videoFirst
      />

      {/*
       * 实体选取面板放在 pointer-events-none 的右栏**之外**:pointer-events
       * 是继承属性,留在里面整块面板点不动(对抗审查 blocker);它自己是
       * 全屏 fixed 遮罩,也不该被 320px 的列宽挤扁。
       */}
      <EntityPickerDialog
        open={pickerOpen}
        remainingSlots={99}
        onClose={() => setPickerOpen(false)}
        onPick={(_refs, entity) => {
          setPickerOpen(false);
          void storyEntities.attach(entity.id).then((ok) => {
            // 失败静默 = 用户以为选了却什么都没发生(审查实锤)。
            if (!ok) toast.error('Could not add that to the story.');
          });
        }}
      />

      <EntityEditDialog
        entity={editingEntity}
        onOpenChange={(open) => {
          if (!open) setEditingEntity(null);
        }}
        onSaved={() => {
          setEditingEntity(null);
          void storyEntities.reload();
        }}
      />

      {versioningEntity ? (
        <CreativeEntityVersionEditor
          key={versioningEntity.id}
          entity={versioningEntity}
          onClose={() => setVersioningEntity(null)}
          onSaved={() => void storyEntities.reload()}
        />
      ) : null}
      {specShot ? (
        <DirectorShotSpecEditor
          key={specShot.id}
          shot={specShot}
          sceneShots={
            scenes.find((scene) => scene.id === specShot.sceneId)?.shots ?? []
          }
          entities={storyEntities.entities}
          aspectRatio={board.board?.story.aspectRatio}
          onClose={() => setSpecShot(null)}
          onSaved={() => void board.reload()}
        />
      ) : null}

      <AssetConfirmDialog
        open={pendingDelete != null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Delete this version?"
        description="This take will be removed from the shot. This can't be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          const id = pendingDelete;
          setPendingDelete(null);
          if (id) void board.deleteVersion(id);
        }}
      />
    </>
  );
}
