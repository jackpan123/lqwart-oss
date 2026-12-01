'use client';

/**
 * 三件此前没做对的事:
 * 1. **整套瓦随激活版本的媒体类型换**:视频版一套、图片版另一套、没有版本时
 *    是第三套(Create/Upload/Delete)。我们此前写死 6 条,图片版上把其中 4 条
 *    `0 0 112 66`),不是写死 67;整条也不是一个大圆角,每瓦各自 8px。
 *    (`112n+2(n-1)<=w ? 全显 : floor((w-112)/114)`)。1920 视口 6 瓦放得下,
 *
 * Multi View / Create Variation / Face Swap / 四个 Image-to-Video 子项)在我们
 * 这边**还没有可下单的后端通路**(Director 目录里只有 t2v/i2v + edit/extend/
 * upscale 三个视频工具),按工单纪律**宁可不进表也不摆灰瓦**。
 */
import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Expand,
  Hand,
  ImagePlus,
  MoreHorizontal,
  Rotate3d,
  SwitchCamera,
  Trash2,
  Upload,
  Video,
  type LucideIcon,
} from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { cn } from '@/shared/lib/utils';

import { TOOL_ICON_RECREATE, TOOL_TILE_GLOW_SVG } from './shot-assets';

/** 编辑器壳与时间线共用动作键；首帧有独立面板，视频动作沿用原面板。 */
export type DirectorShotAction =
  | 'starting-frame'
  | 'recreate'
  | 'modify'
  | 'extend'
  | 'upscale'
  | 'dub'
  | 'grab';

export interface ShotToolTile {
  key: DirectorShotAction;
  label: string;
  icon?: LucideIcon;
  imageSrc?: string;
}

export const SHOT_TILES_VIDEO: ShotToolTile[] = [
  { key: 'recreate', label: 'Recreate', imageSrc: TOOL_ICON_RECREATE },
  { key: 'modify', label: 'Modify Video', icon: Rotate3d },
  { key: 'extend', label: 'Extend Video', icon: SwitchCamera },
  { key: 'upscale', label: 'Upscale Video', icon: Expand },
  { key: 'grab', label: 'Grab Frame', icon: Hand },
];

/**
 * 「Image to Video」的语义(拿当前图当起始帧重开生成表单)。
 */
export const SHOT_TILES_IMAGE: ShotToolTile[] = [
  { key: 'recreate', label: 'Recreate', imageSrc: TOOL_ICON_RECREATE },
];

const TILE_WIDTH = 112;
const TILE_GAP = 2;

export function visibleTileCount(width: number, total: number): number {
  if (width <= 0) return total;
  if (TILE_WIDTH * total + (total - 1) * TILE_GAP <= width) return total;
  return Math.min(
    Math.max(0, Math.floor((width - TILE_GAP - TILE_WIDTH + TILE_GAP) / 114)),
    total
  );
}

const TILE_BASE =
  'relative flex cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden p-3 ' +
  'transition-[background-color,color,box-shadow,opacity] duration-150 ease-out ' +
  'bg-transparent text-[#c8cbd0] hover:text-white hover:shadow-[inset_0_1px_0_0_rgba(211,237,248,0.2)] ' +
  'active:text-white active:opacity-[0.82] active:bg-white/[0.06] active:shadow-[inset_0_1px_0_0_rgba(211,237,248,0.2)] ' +
  'group w-[112px] shrink-0 rounded-[8px] disabled:cursor-not-allowed disabled:opacity-50';

function TileGlow({ hoverGroup }: { hoverGroup?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 mix-blend-exclusion transition-opacity duration-150 ease-out',
        hoverGroup ?? 'group-hover:opacity-100 group-active:opacity-100'
      )}
      style={{ backgroundImage: TOOL_TILE_GLOW_SVG }}
    />
  );
}

function TileFace({
  label,
  icon: Icon,
  imageSrc,
}: {
  label: string;
  icon?: LucideIcon;
  imageSrc?: string;
}) {
  return (
    <>
      {imageSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageSrc}
          alt=""
          aria-hidden
          className="relative z-10 size-5 shrink-0 object-contain"
        />
      ) : Icon ? (
        <Icon className="relative z-10 size-5 shrink-0" />
      ) : null}
      <span className="relative z-10 w-full truncate text-center text-[11px] leading-4 font-medium tracking-[0.1px]">
        {label}
      </span>
    </>
  );
}

/** 普通瓦。 */
export function ShotToolTileButton({
  tile,
  disabled,
  onClick,
}: {
  tile: ShotToolTile;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={TILE_BASE}
    >
      <TileGlow />
      <TileFace label={tile.label} icon={tile.icon} imageSrc={tile.imageSrc} />
    </button>
  );
}

/**
 * 分体瓦(Recreate):主区直接执行,右侧 24px chevron 区 hover 才从 0 展开。
 */
function ShotSplitTile({
  tile,
  onPrimary,
  onUpload,
}: {
  tile: ShotToolTile;
  onPrimary: () => void;
  onUpload: () => void;
}) {
  /* data-state 挂在整条上:菜单开着时 chevron 区要保持展开(否则鼠标一挪*/
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      data-state={menuOpen ? 'open' : 'closed'}
      className="group/split relative flex w-[112px] shrink-0 items-stretch overflow-hidden rounded-[8px] transition-[gap] duration-[250ms] ease-in-out hover:gap-px data-[state=open]:gap-px"
    >
      <button
        type="button"
        onClick={onPrimary}
        className={cn(
          'group/main relative flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden rounded-l-[8px] border-t border-transparent p-3',
          'text-[#c8cbd0] group-hover/split:border-[rgba(211,237,248,0.2)] group-hover/split:text-white',
          'active:bg-white/[0.06] active:opacity-[0.82] active:shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
          'transition-[width,background-color,border-color,color,box-shadow] duration-[250ms] ease-in-out'
        )}
      >
        <TileGlow hoverGroup="group-hover/split:opacity-100 group-data-[state=open]/split:opacity-100" />
        <TileFace
          label={tile.label}
          icon={tile.icon}
          imageSrc={tile.imageSrc}
        />
      </button>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-4 left-[68px] z-20 flex size-3 items-center justify-center text-[#c8cbd0] opacity-100 transition-opacity duration-150 ease-out group-hover/split:opacity-0"
      >
        <ChevronDown className="size-full" />
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`${tile.label} options`}
          className="relative flex w-0 shrink-0 cursor-pointer items-center justify-center self-stretch overflow-hidden rounded-r-[8px] border-t border-transparent bg-transparent text-[#c8cbd0] transition-[width,background-color,border-color,color] duration-[250ms] ease-in-out outline-none group-hover/split:w-6 group-hover/split:border-[rgba(211,237,248,0.2)] group-hover/split:bg-white/[0.06] group-hover/split:text-white data-[state=open]:w-6 data-[state=open]:border-[rgba(211,237,248,0.2)] data-[state=open]:bg-white/[0.06]"
        >
          <ChevronDown className="size-3 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[180px]">
          <DropdownMenuItem onSelect={onPrimary}>{tile.label}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onUpload}>
            <Upload size={13} />
            Upload Media
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** 有版本时的动作瓦条(含溢出收纳)。 */
export function ShotToolTiles({
  tiles,
  onAction,
  onUpload,
}: {
  tiles: ShotToolTile[];
  onAction: (key: DirectorShotAction) => void;
  onUpload: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(tiles.length);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () =>
      setVisible(visibleTileCount(node.clientWidth, tiles.length));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [tiles.length]);

  const shown = tiles.slice(0, Math.max(1, visible));
  const overflow = tiles.slice(shown.length);

  return (
    <div
      ref={ref}
      data-testid="shot-editor-tool-tiles"
      className="flex shrink-0 items-stretch justify-center gap-0.5 pt-2"
    >
      {shown.map((tile) =>
        tile.key === 'recreate' ? (
          <ShotSplitTile
            key={tile.key}
            tile={tile}
            onPrimary={() => onAction(tile.key)}
            onUpload={onUpload}
          />
        ) : (
          <ShotToolTileButton
            key={tile.key}
            tile={tile}
            onClick={() => onAction(tile.key)}
          />
        )
      )}
      {overflow.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="More Tools" className={TILE_BASE}>
            <TileGlow />
            <MoreHorizontal className="relative z-10 size-5 shrink-0" />
            <span className="relative z-10 w-full truncate text-center text-[11px] leading-4 font-medium tracking-[0.1px]">
              More Tools
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[180px]">
            {overflow.map((tile) => (
              <DropdownMenuItem
                key={tile.key}
                onSelect={() => onAction(tile.key)}
              >
                {tile.icon ? <tile.icon size={13} /> : null}
                {tile.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** 空镜动作直接进入对应的镜头生成面板。 */
export function EmptyShotToolBar({
  onCreateFrame,
  onCreateVideo,
  onUpload,
  onDelete,
}: {
  onCreateFrame: () => void;
  onCreateVideo: () => void;
  onUpload: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      data-testid="empty-shot-tool-bar"
      className="flex shrink-0 flex-wrap items-stretch justify-center gap-0.5 pt-2"
    >
      <button
        type="button"
        onClick={onCreateFrame}
        className={cn(TILE_BASE, 'w-[144px]')}
      >
        <TileGlow />
        <TileFace label="Create starting frame" icon={ImagePlus} />
      </button>
      <button type="button" onClick={onCreateVideo} className={TILE_BASE}>
        <TileGlow />
        <TileFace label="Create Video" icon={Video} />
      </button>
      <button type="button" onClick={onUpload} className={TILE_BASE}>
        <TileGlow />
        <TileFace label="Upload Media" icon={Upload} />
      </button>
      <div aria-hidden="true" className="flex items-center px-2">
        <div className="h-8 w-px bg-white/10" />
      </div>
      <button type="button" onClick={onDelete} className={TILE_BASE}>
        <TileGlow />
        <TileFace label="Delete Shot" icon={Trash2} />
      </button>
    </div>
  );
}
