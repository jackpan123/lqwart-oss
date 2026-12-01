'use client';

/**
 * `Aspect Ratio` 面板 —— Expand Image 的比例/尺寸选取面。
 *
 * `Image History` / `Add visual references` 同一形态的右区大面板(640px 宽、
 * 顶到底、圆角 20、深底 + 大投影),里面三段:
 *
 * 1. `Custom` —— Width / 链接钮 / Height / `PX`。链接钮亮 = 锁定当前比例,
 *    改一边另一边跟着算;熄灭 = 两边自由填,比例随之改变。
 *    格子 120×120(aspect-square,5 列 gap 4),选中态只换 2px 品牌色描边。
 *    格内图形是按比例缩放的圆角矩形(长边恒 24px、1.5px 描边、圆角 4)。
 * 3. `Social Media` —— 17 个平台版位,图形改成按比例缩放的**实底**圆角块
 *    (长边 56px、圆角 8、平台图标 16px 居中),标签两行:名称 + 比例。
 */

import { useEffect, useRef, useState } from 'react';
import {
  Facebook,
  Instagram,
  Linkedin,
  Lock,
  LockOpen,
  Scan,
  SquareDashed,
  Twitter,
  X,
  Youtube,
  type LucideIcon,
} from 'lucide-react';

import { canvasLimit, type RatioValue, type Size } from './expand-geometry';

export const COMMON_RATIOS: { label: string; value: RatioValue }[] = [
  { label: 'Original', value: null },
  { label: '9:16', value: 9 / 16 },
  { label: '2:3', value: 2 / 3 },
  { label: '3:4', value: 3 / 4 },
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:2', value: 3 / 2 },
  { label: '16:9', value: 16 / 9 },
];

type SocialBrand = 'instagram' | 'youtube' | 'facebook' | 'linkedin' | 'x';

export interface SocialPreset {
  name: string;
  /** 展示用比例文案(`2.6:1` 这种非整数档只出现在这里)。 */
  ratioLabel: string;
  value: number;
  brand: SocialBrand;
}

export const SOCIAL_PRESETS: SocialPreset[] = [
  { name: 'Instagram Story', ratioLabel: '9:16', value: 9 / 16, brand: 'instagram' },
  { name: 'Instagram Square', ratioLabel: '1:1', value: 1, brand: 'instagram' },
  { name: 'Instagram Post', ratioLabel: '4:5', value: 4 / 5, brand: 'instagram' },
  { name: 'Youtube Thumbnail', ratioLabel: '16:9', value: 16 / 9, brand: 'youtube' },
  { name: 'Youtube End Screen', ratioLabel: '16:9', value: 16 / 9, brand: 'youtube' },
  { name: 'Youtube Intro', ratioLabel: '16:9', value: 16 / 9, brand: 'youtube' },
  { name: 'Youtube Profile', ratioLabel: '1:1', value: 1, brand: 'youtube' },
  { name: 'Facebook Profile', ratioLabel: '1:1', value: 1, brand: 'facebook' },
  { name: 'Facebook Post', ratioLabel: '2:1', value: 2, brand: 'facebook' },
  { name: 'Facebook Story', ratioLabel: '9:16', value: 9 / 16, brand: 'facebook' },
  { name: 'Facebook Cover', ratioLabel: '2.6:1', value: 2.6, brand: 'facebook' },
  { name: 'Facebook Event', ratioLabel: '2:1', value: 2, brand: 'facebook' },
  { name: 'LinkedIn Personal', ratioLabel: '1:1', value: 1, brand: 'linkedin' },
  { name: 'LinkedIn Company', ratioLabel: '1:1', value: 1, brand: 'linkedin' },
  { name: 'X Post', ratioLabel: '16:9', value: 16 / 9, brand: 'x' },
  { name: 'X Header', ratioLabel: '3:1', value: 3, brand: 'x' },
  { name: 'X Profile', ratioLabel: '1:1', value: 1, brand: 'x' },
];

/** Brand marks for the social presets (Lucide). */
const BRAND_ICONS: Record<SocialBrand, LucideIcon> = {
  instagram: Instagram,
  youtube: Youtube,
  facebook: Facebook,
  linkedin: Linkedin,
  x: Twitter,
};

function SocialBrandMark({ brand }: { brand: SocialBrand }) {
  const Icon = BRAND_ICONS[brand];
  return <Icon size={16} aria-hidden="true" className="block shrink-0" />;
}

/**
 * 选中项的**身份**,不是数值。
 *
 * 那格并**不**跟着亮;反过来选常用档的 16:9 时,三个同样 16:9 的 Youtube 版位
 * 也不亮。按数值判断选中会一次点亮一串,所以这里按 key 走。
 */
export type RatioSelection =
  | 'original'
  | `ratio:${string}`
  | `social:${string}`
  | 'custom';

/** 社交版位名 → 档位定义(工作台拿它算卡上的文案)。 */
export function socialPresetByName(name: string): SocialPreset | undefined {
  return SOCIAL_PRESETS.find((preset) => preset.name === name);
}

const GLYPH_EDGE = 24;
const SOCIAL_GLYPH_EDGE = 56;
const SOCIAL_GLYPH_MIN = 20;

/** 按比例把长边钉在 `edge` 上的图形尺寸;`min` = 短边下限(社交块 20)。 */
function glyphBox(ratio: number, edge: number, min = 0) {
  return ratio >= 1
    ? { width: edge, height: Math.max(min, Math.round(edge / ratio)) }
    : { width: Math.max(min, Math.round(edge * ratio)), height: edge };
}

/**
 * 2026-09-01):实心描边圆角外框 + 框内左上/右下两枚内角括号 —— 不是 lucide
 * 的纯虚线方框(SquareDashed 既没有内角括号,也是 stroke 不是 fill)。
 */
function AutoFrameGlyph({ size = GLYPH_EDGE }: { size?: number }) {
  return (
    <Scan size={size} aria-hidden="true" className="block shrink-0" />
  );
}

function CustomFrameGlyph({ size = GLYPH_EDGE }: { size?: number }) {
  return (
    <SquareDashed size={size} aria-hidden="true" className="block shrink-0" />
  );
}

/**
 * 比例图形:按比例缩放的圆角描边矩形;`null` 出 Original 的 IconAoto 同款
 * (自定义尺寸态由 `custom` 入参切到虚线框)。比例卡左侧那枚图标与面板
 * `edge` 只作用于比例矩形。
 */
export function RatioGlyph({
  ratio,
  edge = GLYPH_EDGE,
  custom = false,
}: {
  ratio: RatioValue;
  edge?: number;
  /** 自定义尺寸态(手填 W×H):出 IconAspectRatioCustom 而不是 IconAoto。 */
  custom?: boolean;
}) {
  if (ratio === null) {
    return custom ? <CustomFrameGlyph /> : <AutoFrameGlyph />;
  }
  const box = glyphBox(ratio, edge);
  return (
    <span
      className="block shrink-0 rounded-[4px] border-[1.5px] border-current"
      style={{ width: box.width, height: box.height }}
    />
  );
}

const TILE_BASE =
  'relative aspect-square w-full cursor-pointer overflow-hidden rounded-[12px] border-2 bg-white/[0.05] p-0 text-center transition-colors';

/*
 * 边框色一律带 `!`:global.css 的 `button { @apply border-border … }` 是**无层**
 * 规则,优先级压过 Tailwind 的 `@layer utilities`,画在 <button> 上的 border
 * 颜色类会被它整个吃掉(线上第一版就是选中格描不出粉边、未选中格反而多一条
 * 灰边)。同一坑在 fields.tsx / brand-kit-panel.tsx 已按同样办法处理过。
 */
function tileTone(active: boolean) {
  return active
    ? 'border-[#ff3bcd]! text-white'
    : 'border-transparent! text-[#9ba1a6] hover:bg-white/[0.09] hover:text-white';
}

function RatioTile({
  label,
  ratio,
  active,
  onSelect,
}: {
  label: string;
  ratio: RatioValue;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={`${TILE_BASE} ${tileTone(active)}`}
    >
      <span className="absolute inset-x-0 top-0 flex h-[80px] items-center justify-center">
        <RatioGlyph ratio={ratio} />
      </span>
      <span className="absolute inset-x-2 bottom-[14px] block truncate text-[12px] leading-[16px] font-medium">
        {label}
      </span>
    </button>
  );
}

function SocialTile({
  preset,
  active,
  onSelect,
}: {
  preset: SocialPreset;
  active: boolean;
  onSelect: () => void;
}) {
  const box = glyphBox(preset.value, SOCIAL_GLYPH_EDGE, SOCIAL_GLYPH_MIN);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={`${TILE_BASE} ${tileTone(active)}`}
    >
      <span className="absolute inset-x-0 top-0 flex h-[65px] items-center justify-center">
        <span
          className="flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-[#d6e1ff]/[0.04] bg-[#ddeaf8]/[0.08]"
          style={{ width: box.width, height: box.height }}
        >
          <SocialBrandMark brand={preset.brand} />
        </span>
      </span>
      <span className="absolute inset-x-[2px] bottom-[10px] block">
        <span className="block truncate px-1 text-[12px] leading-[16px] font-medium">
          {preset.name}
        </span>
        <span className="block text-[11px] leading-[16px] text-[#9ba1a6]">
          {preset.ratioLabel}
        </span>
      </span>
    </button>
  );
}

function SizeInput({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(Math.round(value));

  const commit = () => {
    if (draft === null) return;
    const next = Number(draft);
    setDraft(null);
    if (Number.isFinite(next) && next > 0) onCommit(Math.round(next));
  };

  return (
    <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-white/[0.06] px-3">
      <span className="shrink-0 text-[13px] text-[#9ba1a6]">{label}</span>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        disabled={disabled}
        value={shown}
        onChange={(event) => setDraft(event.target.value.replace(/[^\d]/g, ''))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            (event.target as HTMLInputElement).blur();
          }
        }}
        // `bg-transparent!`:global.css 的 `input,select,textarea { @apply
        // bg-background }` 同样是无层规则,不加重要修饰会在字段里描出一条黑条。
        className="min-w-0 flex-1 bg-transparent! text-right text-[14px] font-semibold text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  );
}

export function AspectRatioPanel({
  open,
  onClose,
  selection,
  onSelect,
  size,
  onSizeChange,
  hasImage,
  natural,
  onRequireImage,
  onSizeRejected,
}: {
  open: boolean;
  onClose: () => void;
  /** 当前选中格的身份(见 `RatioSelection`)。 */
  selection: RatioSelection;
  onSelect: (selection: RatioSelection, ratio: RatioValue) => void;
  /** 当前输出尺寸(由倍率+比例算出来的,面板只是显示与手改)。 */
  size: Size;
  onSizeChange: (size: Size) => void;
  hasImage: boolean;
  /** 源图原始像素 —— 手填尺寸的上下限依据(canvasLimit / 不小于源图)。 */
  natural: Size;
  onRequireImage?: () => void;
  /** 手填尺寸越界(max = 超 canvasLimit / min = 小于源图),值已回退。 */
  onSizeRejected?: (reason: 'max' | 'min') => void;
}) {
  const [linked, setLinked] = useState(true);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const currentRatio = size.height > 0 ? size.width / size.height : 1;

  /**
   * 与 4096 取大)→ 拒收报 max;任一边小于源图 → 拒收报 min;都过才写值。
   * 拒收时不写值 —— SizeInput 的 draft 已清,输入框自动回填当前尺寸。
   */
  const applySize = (candidate: Size) => {
    const limit = canvasLimit(natural);
    if (candidate.width > limit.width || candidate.height > limit.height) {
      onSizeRejected?.('max');
      return;
    }
    if (candidate.width < natural.width || candidate.height < natural.height) {
      onSizeRejected?.('min');
      return;
    }
    onSizeChange(candidate);
  };

  /** 链接态改一边 = 按当前比例推另一边;非链接态 = 比例跟着变。 */
  const commitWidth = (width: number) => {
    const height = linked ? Math.round(width / currentRatio) : size.height;
    applySize({ width, height: Math.max(1, height) });
  };
  const commitHeight = (height: number) => {
    const width = linked ? Math.round(height * currentRatio) : size.width;
    applySize({ width: Math.max(1, width), height });
  };

  const guardedSelect = (key: RatioSelection, value: RatioValue) => {
    if (!hasImage) {
      onRequireImage?.();
      return;
    }
    onSelect(key, value);
  };

  return (
    <>
      {/*
       * 压暗 + 高斯模糊(--color-background-container-mask-base = #09090ab3、
       * backdrop-blur-lg = 16px),点遮罩即关。挂在与面板同一个 relative
       * 容器里(workbench 右区),此前没有这层,面板开着时网格照常可点。
       */}
      <div
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 z-10 bg-[#09090a]/70 backdrop-blur-[16px]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Aspect Ratio"
        aria-modal="true"
        data-testid="aspect-ratio-panel"
        className="absolute top-2 bottom-2 left-2 z-20 flex w-[min(640px,calc(100%-16px))] flex-col rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
      >
        <div className="flex h-[56px] shrink-0 items-center px-[19px]">
          <h2 className="text-[16px] leading-[24px] font-semibold text-white">
            Aspect Ratio
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="ml-auto flex size-8 cursor-pointer items-center justify-center rounded-full text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-[19px] pb-[19px]">
          <section>
            <p className="mb-2 text-[13px] text-[#9ba1a6]">Custom</p>
            <div className="flex items-center gap-2">
              <SizeInput
                label="Width"
                value={size.width}
                disabled={!hasImage}
                onCommit={commitWidth}
              />
              {/*
               * 40×40 ghost 钮 + tooltip),文案是 Lock/Unlock aspect ratio ——
               * 不是链条(Link2)也不是「链接宽高」措辞。
               */}
              <button
                type="button"
                aria-label={linked ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                title={linked ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                aria-pressed={linked}
                onClick={() => setLinked((value) => !value)}
                className={`flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border transition-colors ${
                  linked
                    ? 'border-[#ff3bcd]! bg-[#ff3bcd]/10 text-[#ff3bcd]'
                    : 'border-white/10! bg-white/[0.06] text-[#9ba1a6] hover:text-white'
                }`}
              >
                {linked ? <Lock size={16} /> : <LockOpen size={16} />}
              </button>
              <SizeInput
                label="Height"
                value={size.height}
                disabled={!hasImage}
                onCommit={commitHeight}
              />
              <span className="shrink-0 text-[13px] text-[#9ba1a6]">PX</span>
            </div>
          </section>

          <section>
            <p className="mb-2 text-[13px] text-[#9ba1a6]">Common Ratio</p>
            <div className="grid grid-cols-3 gap-[4px] sm:grid-cols-4 md:grid-cols-5">
              {COMMON_RATIOS.map((item) => {
                const key: RatioSelection =
                  item.value === null ? 'original' : `ratio:${item.label}`;
                return (
                  <RatioTile
                    key={item.label}
                    label={item.label}
                    ratio={item.value}
                    active={selection === key}
                    onSelect={() => guardedSelect(key, item.value)}
                  />
                );
              })}
            </div>
          </section>

          <section>
            <p className="mb-2 text-[13px] text-[#9ba1a6]">Social Media</p>
            <div className="grid grid-cols-3 gap-[4px] sm:grid-cols-4 md:grid-cols-5">
              {SOCIAL_PRESETS.map((preset) => (
                <SocialTile
                  key={preset.name}
                  preset={preset}
                  active={selection === `social:${preset.name}`}
                  onSelect={() =>
                    guardedSelect(`social:${preset.name}`, preset.value)
                  }
                />
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
