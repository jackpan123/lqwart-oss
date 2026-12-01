'use client';

/**
 * 「抬起面」外壳(RAISED_SURFACE 三件套)→ 卡头 / 筛选行 / 列表 → 底栏。
 * 之前我们在 director-asset-drawer 与 director-right-panel 各抄了一份,
 * 词表与类名全对不上;这里收成一处,两边共用。
 *
 * 语义色变量):
 *   panel-base #121314 / page-base #090a0a / overlay-base #1b1d1f
 *   neutral-solid-high-contrast #edeef0 / 其上文字 #111113
 *   neutral-soft rgba(221,234,248,.08) / -hover rgba(211,237,248,.11)
 *   / -active rgba(217,237,254,.15);brand-solid #fb23c2
 */
import { useEffect, useRef, useState } from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { cn } from '@/shared/lib/utils';

import {
  IconArrowDownBold,
  IconArrowDownExtra,
  IconArrowLeftBold,
  IconArrowRightBold,
  IconEnhance1,
  IconMore,
  IconUploadArrowExtra,
} from './director-panel-icons';
import { useDirectorStudioT } from './director-studio-i18n';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/* ------------------------------------------------------------------ */
/* 面板底面(RAISED_SURFACE 三件套)。                                  */
/* ------------------------------------------------------------------ */

/**
 * panel-base)+ GRADIENT + OUTER_HIGHLIGHT 三条,但**渲染出来的 DOM 里没有
 */
export const PANEL_SURFACE = cn(
  'rounded-[16px]',
  'bg-gradient-to-b from-[rgba(214,225,255,0.04)] from-25% to-[rgba(214,225,255,0.08)]',
  'shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]'
);

/** 面板里嵌套卡(音频行 / 空态卡)的顶部高光。 */
export const PANEL_NESTED_HIGHLIGHT =
  'shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]';

export const PANEL_IMAGES = {
  /** 3DEmpty —— Media/Music/Voiceover/Caption 空态。 */
  empty: showcaseMediaUrl('suite/presets/director/v1/panel-empty.webp') ?? '',
  /** 3DEmptyGray —— Current Shot 的 Empty shot 空态。 */
  emptyGray:
    showcaseMediaUrl('suite/presets/director/v1/panel-empty-gray.webp') ?? '',
  /** 3DStory —— Current Shot 卡头。 */
  story: showcaseMediaUrl('suite/presets/director/v1/panel-story.webp') ?? '',
  /** 3DFolder —— Assets 卡头。 */
  folder:
    showcaseMediaUrl('suite/presets/director/v1/panel-folder.webp') ?? '',
  /** 3DCharacter —— Characters & World 卡头。 */
  character:
    showcaseMediaUrl('suite/presets/director/v1/panel-character.webp') ?? '',
  cellGeneratingBg:
    showcaseMediaUrl('suite/presets/director/v1/cell-generating-bg.webp') ?? '',
  cellErrorBg:
    showcaseMediaUrl('suite/presets/director/v1/cell-error-bg.webp') ?? '',
  cellErrorGlyph:
    showcaseMediaUrl('suite/presets/director/v1/cell-error-glyph.webp') ?? '',
} as const;

/**
 * 三点容易抄漏:
 *   上只说钱退了(说明原因那句话在音频行上,措辞也不同:那边是
 *   `Generation failed` + `Credits refunded` 两行)。
 * - **但这句话不许写成常量。** 退款只有在预留真被 RELEASE 之后才成立:
 *   director-resources.ts 头注写死了口径 —— `HELD` 是还没结算、`CAPTURED`
 *   是真扣了(成功后不退),这两种都没有一分钱回到用户账上。无条件渲染
 *   `Credits refunded` 就是对着用户讲一句关于钱的假话。所以这里跟音频行
 *   `AudioFailedRow` **判据**同口径:都读服务端算好的
 *   `failure.refundedCredits`,只有 RELEASED 才是数字。
 *   但**形态不同,别照着改**:音频行 `Generation failed` 与
 *   `Credits refunded` 是并存的两行,画面格只写得下一句,所以是二选一 ——
 *   有值说 `Credits refunded`,没值说 `Generation failed`。
 * - 排队与生成中是**两句不同的话**(`Queued` / `Generating...`),不是同一
 */
export function DirectorPanelCellStatus({
  status,
  refundedCredits = null,
}: {
  status: 'pending' | 'processing' | 'failed';
  /**
   * 已退回的积分,来自 `DirectorStoryResource.failure.refundedCredits`
   * (只有 `credit_reservation.state='RELEASED'` 才是数字)。
   * 默认 null 是**故意的 fail-closed**:哪个调用方漏传,罩上就只说生成失败,
   * 少说一句总好过凭空说钱退了。
   */
  refundedCredits?: number | null;
}) {
  if (status === 'failed') {
    return (
      <div className="@container absolute inset-0 z-10 flex flex-col items-center justify-center gap-[clamp(2px,1.5cqw,6px)] overflow-hidden rounded-[6px] bg-[#090a0a] p-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={PANEL_IMAGES.cellErrorBg}
          alt=""
          aria-hidden
          draggable={false}
          className="absolute inset-0 size-full object-cover opacity-75"
        />
        <div className="relative z-10 aspect-square w-[clamp(28px,26cqw,56px)] shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={PANEL_IMAGES.cellErrorGlyph}
            alt=""
            aria-hidden
            draggable={false}
            className="absolute inset-0 size-full object-contain"
          />
        </div>
        <span className="relative z-10 text-center text-[clamp(10px,7cqw,13px)] leading-[1.3] font-semibold tracking-[0.15px] break-words text-[#b0b4ba]">
          {refundedCredits != null ? 'Credits refunded' : 'Generation failed'}
        </span>
      </div>
    );
  }
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[6px] bg-[#090a0a]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={PANEL_IMAGES.cellGeneratingBg}
        alt=""
        aria-hidden
        draggable={false}
        className="pointer-events-none absolute inset-0 size-full object-cover opacity-75"
      />
      <div className="relative size-5 animate-spin rounded-full border-2 border-[rgba(214,225,255,0.12)] border-t-[#ff24c5]" />
      <span className="relative text-xs text-[#b0b4ba]">
        {status === 'pending' ? 'Queued' : 'Generating...'}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* DirectorButton / DirectorIconButton。                               */
/* ------------------------------------------------------------------ */

const BUTTON_BASE = cn(
  'relative inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-2',
  'text-xs leading-4 tracking-[0.05px] whitespace-nowrap',
  'cursor-pointer outline-none disabled:cursor-not-allowed',
  'disabled:text-[rgba(217,237,255,0.36)]'
);

const BUTTON_VARIANTS = {
  solid: cn(
    'bg-[#edeef0] text-[#111113] font-semibold',
    'shadow-[inset_0_1px_0_0_rgba(255,255,255,1)]',
    'hover:opacity-[0.88] active:opacity-[0.82]',
    'disabled:bg-[rgba(221,234,248,0.08)] disabled:shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)] disabled:opacity-100'
  ),
  soft: cn(
    'bg-[rgba(221,234,248,0.08)] text-[#edeef0] font-medium',
    'shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
    'hover:bg-[rgba(217,237,254,0.15)] hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]',
    'active:opacity-[0.82]'
  ),
} as const;

export function DirectorButton({
  variant = 'solid',
  icon: Icon,
  children,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BUTTON_VARIANTS;
  icon?: (props: { className?: string }) => React.ReactElement;
}) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(BUTTON_BASE, BUTTON_VARIANTS[variant], className)}
    >
      {Icon ? <Icon className="size-4 shrink-0" /> : null}
      {children}
    </button>
  );
}

const ICON_BUTTON_COLORS = {
  gray: cn(
    'bg-[rgba(221,234,248,0.08)] text-[#edeef0]',
    'shadow-[inset_0_1px_0_0_rgba(221,234,248,0.08)]',
    'hover:bg-[rgba(217,237,254,0.15)] hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]',
    'active:opacity-[0.82]'
  ),
  white: cn(
    'bg-[#edeef0] text-[#111113] opacity-90',
    'shadow-[inset_0_1px_0_0_rgba(255,255,255,1)]',
    'hover:opacity-100 active:opacity-80'
  ),
  purple: cn(
    'bg-gradient-to-b from-[#786df2] to-[#9991f2] text-[#111113]',
    'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] active:opacity-65'
  ),
  green: cn(
    'bg-gradient-to-b from-[#9c3] to-[#b7e55c] text-[#111113]',
    'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.4)] active:opacity-65'
  ),
  beige: cn(
    'bg-gradient-to-b from-[#f2e3c2] to-[#f2eee5] text-[#111113]',
    'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.6)] active:opacity-65'
  ),
} as const;

export function DirectorIconButton({
  color = 'gray',
  icon: Icon,
  tooltip,
  className,
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'color'> & {
  color?: keyof typeof ICON_BUTTON_COLORS;
  icon: (props: { className?: string }) => React.ReactElement;
  tooltip?: string;
}) {
  return (
    <button
      type="button"
      title={tooltip}
      aria-label={rest['aria-label'] ?? tooltip}
      {...rest}
      className={cn(
        'relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full',
        'transition-[background-color,color,opacity,box-shadow] duration-150 ease-out',
        'disabled:cursor-not-allowed disabled:bg-[rgba(221,234,248,0.08)] disabled:text-[rgba(217,237,255,0.36)]',
        ICON_BUTTON_COLORS[color],
        className
      )}
    >
      <Icon className="relative size-4 shrink-0" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 底栏:Generate + Upload(Media / Music / Voiceover 三 tab 共用 `lW`)。*/
/* ------------------------------------------------------------------ */

export function DirectorPanelFooter({
  generateLabel,
  onGenerate,
  onUpload,
  disabled,
  generateTitle,
  uploadTitle,
  className,
  children,
}: {
  generateLabel?: string;
  onGenerate?: () => void;
  onUpload?: () => void;
  disabled?: boolean;
  generateTitle?: string;
  uploadTitle?: string;
  className?: string;
  /** 传了就替掉左侧的 Generate(Music 的面板内生成表单要占这个位)。 */
  children?: React.ReactNode;
}) {
  /*
   * null,同一纪律 —— 永久禁用的钮就是假钮(本仓被点名过一次)。
   * `disabled`(example 只读态)是另一回事:那是真控件的锁定态,照画。
   */
  const t = useDirectorStudioT();
  const showGenerate = Boolean(children) || Boolean(onGenerate) || disabled;
  const showUpload = Boolean(onUpload) || disabled;
  if (!showGenerate && !showUpload) return null;

  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1 px-3 pt-1 pb-3',
        className
      )}
    >
      {showGenerate
        ? (children ?? (
            <DirectorButton
              variant="solid"
              icon={IconEnhance1}
              disabled={disabled || !onGenerate}
              title={generateTitle}
              onClick={onGenerate}
              className="w-full flex-1 justify-center opacity-90 hover:opacity-100 active:opacity-80"
            >
              {generateLabel ?? t('editor.generate')}
            </DirectorButton>
          ))
        : null}
      {showUpload ? (
        <DirectorButton
          variant="solid"
          icon={IconUploadArrowExtra}
          aria-label={t('editor.upload')}
          disabled={disabled || !onUpload}
          title={uploadTitle}
          onClick={onUpload}
          className="opacity-90 hover:opacity-100 active:opacity-80"
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export function DirectorPanelEmptyState({
  image = PANEL_IMAGES.empty,
  title,
  description,
  className,
}: {
  image?: string;
  title: string;
  description: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'relative mx-3 flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-[8px] px-6 pt-3 pb-6 text-center',
        'bg-gradient-to-b from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0)] to-75%',
        PANEL_NESTED_HIGHLIGHT,
        className
      )}
    >
      <div className="relative size-12 shrink-0 opacity-65">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-contain object-bottom"
        />
      </div>
      <div className="flex w-full flex-col items-center gap-1">
        <p className="truncate text-[13px] leading-5 font-semibold text-[#edeef0]">
          {title}
        </p>
        <p className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[#696e77]">
          {description}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export interface FilterPillOption {
  value: string;
  label: string;
  triggerLabel?: string;
}

/**
 * 三个筛选走 Radix DropdownMenu + Portal。
 *
 * 为什么必须 Portal:它住在 `overflow-hidden` 的面板里,absolute 浮层会被
 * 祖先静默裁掉(本仓栽过三次:卡片 overflow-hidden 裁 absolute / Radix
 * Dialog 裁 fixed 后代 / Use 菜单 #179)。而且 USED IN 是**每个镜头一条**,
 * 镜头一多必须能自己滚,所以 Group 上带 max-height。
 */
export function DirectorFilterPill({
  options,
  value,
  onChange,
  align = 'start',
}: {
  options: FilterPillOption[];
  value: string;
  onChange: (value: string) => void;
  align?: 'start' | 'end';
}) {
  const current = options.find((o) => o.value === value);
  const label =
    current?.triggerLabel ??
    current?.label ??
    options[0]?.triggerLabel ??
    options[0]?.label;
  /*
   * 选中项从词表里消失了就回落到首项(约定俗成的「All」哨兵)。
   *
   * 为什么必须有这条:USED IN 是**动态**词表(每个镜头一条),镜头一删,
   * `usedIn` 还钉在 `shot:<已删的 id>` 上 —— 上面那条 label 兜底让药丸照写
   * `All`,可 `filterPanelMediaItems` 仍按那个死 id 筛,于是网格空掉、只剩
   * 一句「No assets match the current filters.」,用户根本看不出是谁在拦。
   * 复位必须落在 state 上,光改显示是在骗人。
   *
   * `options.length === 0` 必须放行,不许被顺手优化掉:词表是异步来的
   * (USED IN 由 `numberedShots(board)` 派生,board 首载前是 null),把
   * 「还没加载完」当成「选项失效」会无故清掉用户刚点的筛选。USED IN 恒
   * 带 All/Unused 两条打底,真正吃到这条守卫的是将来任何全动态的词表。
   *
   * 依赖写成派生出来的两个原始值(不是 `options` 数组本身):TYPE/SOURCE
   * 那两个药丸传的是 `[...CONST]`,每次渲染都是新数组,直接依赖数组会让
   * 这条 effect 每帧空跑一遍。
   */
  const fallbackValue = options[0]?.value;
  const stale = options.length > 0 && current === undefined;
  useEffect(() => {
    if (stale && fallbackValue !== undefined) onChange(fallbackValue);
  }, [stale, fallbackValue, onChange]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'group/pill relative flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-0.5',
          'rounded-[6px] py-1.5 pr-1.5 pl-2.5',
          'text-[11px] leading-4 font-bold tracking-[0.1px] whitespace-nowrap text-[#edeef0]',
          'bg-gradient-to-b from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0.12)]',
          'shadow-[inset_0_1px_0_0_rgba(211,237,248,0.11)]',
          'transition-[background-color,box-shadow] duration-200 ease-out',
          'hover:from-[rgba(211,237,248,0.11)] hover:to-[rgba(211,237,248,0.11)]',
          'hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]',
          'data-[state=open]:from-[rgba(217,237,254,0.15)] data-[state=open]:to-[rgba(217,237,254,0.15)]',
          'focus-visible:ring-2 focus-visible:ring-[#ff24c5] focus-visible:outline-none'
        )}
      >
        <span className="relative min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
          {label}
        </span>
        <IconArrowDownExtra className="relative size-2.5 shrink-0 transition-transform duration-200 ease-out group-data-[state=open]/pill:rotate-180" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        side="bottom"
        collisionPadding={8}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className={cn(
          'z-50 max-w-[256px] min-w-[160px] overflow-hidden rounded-[12px] p-2',
          'border-[rgba(214,225,255,0.12)] bg-[#1b1d1f]',
          'shadow-[0_9px_32px_rgba(0,0,0,0.45)]'
        )}
      >
        <div className="flex max-h-[min(320px,var(--radix-dropdown-menu-content-available-height))] flex-col gap-0.5 overflow-y-auto">
          {options.map((option) => (
            <DropdownMenuItem
              key={option.value}
              onSelect={() => onChange(option.value)}
              className={cn(
                'cursor-pointer gap-2.5 rounded-[8px] p-2',
                'text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0]',
                'focus:bg-[rgba(211,237,248,0.11)] focus:text-[#edeef0]',
                option.value === value && 'bg-[rgba(211,237,248,0.11)]'
              )}
            >
              {option.label}
            </DropdownMenuItem>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export function DirectorPanelCard({
  image,
  title,
  titleSlot,
  back,
  collapsed,
  onToggleCollapsed,
  className,
  children,
}: {
  image: string;
  /** 纯文字标题(Characters & World / Assets)。 */
  title?: string;
  /** 可切换标题(Shot 态的 Current Shot ⌄);给了就顶掉 title。 */
  titleSlot?: React.ReactNode;
  /**
   * 图标位换成 28px 圆底返回钮(`h-7 w-7 rounded-full` + ArrowLeftBold 16),
   * 标题换成 `title`(那边是 `Batch`),折叠钮不画。给了就走这一形态。
   */
  back?: { label: string; onBack: () => void; testId?: string };
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        'group/panel-card relative flex min-h-0 flex-col overflow-hidden',
        PANEL_SURFACE,
        className
      )}
    >
      <header className="flex h-14 shrink-0 items-center gap-2.5 px-3">
        {back ? (
          <button
            type="button"
            aria-label={back.label}
            data-testid={back.testId}
            onClick={back.onBack}
            className={cn(
              'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full',
              'bg-[rgba(221,234,248,0.08)] text-[#b0b4ba]',
              'hover:bg-[rgba(217,237,254,0.15)] active:bg-[rgba(217,237,254,0.2)]'
            )}
          >
            <IconArrowLeftBold className="size-4" />
          </button>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt=""
            draggable={false}
            className="size-[22px] shrink-0 object-contain"
          />
        )}
        {back ? (
          <h3 className="min-w-0 flex-1 truncate text-[13px] leading-5 font-bold text-[#edeef0]">
            {title}
          </h3>
        ) : (
          (titleSlot ?? (
            <h3 className="min-w-0 flex-1 truncate text-[13px] leading-5 font-bold text-[#edeef0]">
              {title}
            </h3>
          ))
        )}
        {onToggleCollapsed && !back ? (
          <button
            type="button"
            aria-label={collapsed ? 'Expand panel' : 'Collapse panel'}
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
            className={cn(
              'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full',
              'bg-[rgba(221,234,248,0.08)] text-[#b0b4ba]',
              'hover:bg-[rgba(217,237,254,0.15)]',
              'transition-opacity duration-150',
              'opacity-0 group-hover/panel-card:opacity-100 focus-visible:opacity-100'
            )}
          >
            {collapsed ? (
              <IconArrowRightBold className="size-4" />
            ) : (
              <IconArrowDownBold className="size-4" />
            )}
          </button>
        ) : null}
      </header>
      {collapsed ? null : (
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export interface PanelMenuItem {
  key: string;
  label: string;
  icon?: (props: { className?: string }) => React.ReactElement;
  disabled?: boolean;
  destructive?: boolean;
  items?: Array<{ key: string; label: string; onSelect: () => void }>;
  onSelect?: () => void;
}

const MENU_CONTENT_CLASS = cn(
  'z-50 max-w-[256px] min-w-[180px] overflow-hidden rounded-[12px] p-2',
  'border-[rgba(214,225,255,0.12)] bg-[#1b1d1f]',
  'shadow-[0_9px_32px_rgba(0,0,0,0.45)]'
);

const MENU_ITEM_CLASS = cn(
  'cursor-pointer gap-2.5 rounded-[8px] p-2',
  'text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0]',
  'focus:bg-[rgba(211,237,248,0.11)] focus:text-[#edeef0]'
);

/**
 * 触发钮 = 16px 黑底玻璃方块,hover / 菜单打开时才现;打开时给最近的
 * `[data-menu-host]` 打上 `data-menu-open="true"`,让卡片跟着换边框
 */
export function PanelMoreMenu({
  items,
  className,
  onOpenChange,
  align = 'end',
}: {
  items: PanelMenuItem[];
  className?: string;
  onOpenChange?: (open: boolean) => void;
  align?: 'start' | 'end';
}) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        aria-label="More"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className={cn(
          'flex size-4 cursor-pointer items-center justify-center rounded-[4px]',
          'bg-[rgba(0,0,0,0.5)] text-[rgba(255,255,255,0.95)] hover:bg-[rgba(0,0,0,0.6)]',
          'shadow-[0_2px_4px_rgba(0,0,0,0.15)] backdrop-blur-[6px]',
          'focus-visible:outline-none',
          className
        )}
      >
        <IconMore className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        side="bottom"
        collisionPadding={8}
        className={MENU_CONTENT_CLASS}
      >
        {items.map((item) =>
          item.items ? (
            <DropdownMenuSub key={item.key}>
              <DropdownMenuSubTrigger
                disabled={item.disabled || item.items.length === 0}
                className={MENU_ITEM_CLASS}
              >
                {item.icon ? <item.icon className="size-4 shrink-0" /> : null}
                {item.label}
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent className={MENU_CONTENT_CLASS}>
                  {item.items.map((sub) => (
                    <DropdownMenuItem
                      key={sub.key}
                      onSelect={sub.onSelect}
                      className={MENU_ITEM_CLASS}
                    >
                      {sub.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem
              key={item.key}
              disabled={item.disabled}
              onSelect={item.onSelect}
              className={cn(
                MENU_ITEM_CLASS,
                item.destructive &&
                  'text-[#ff6369] focus:bg-[rgba(255,99,105,0.12)] focus:text-[#ff6369]'
              )}
            >
              {item.icon ? <item.icon className="size-4 shrink-0" /> : null}
              {item.label}
            </DropdownMenuItem>
          )
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

const MEDIA_SKELETON_KEYS = ['sk-1', 'sk-2', 'sk-3', 'sk-4', 'sk-5', 'sk-6'];
const ROW_SKELETON_KEYS = ['sk-1', 'sk-2', 'sk-3', 'sk-4'];

export function MediaGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-0.5">
      {MEDIA_SKELETON_KEYS.map((key) => (
        <div
          key={key}
          className="aspect-[160/90] animate-pulse rounded-[6px] bg-[rgba(221,234,248,0.08)]"
        />
      ))}
    </div>
  );
}

export function RowListSkeleton() {
  return (
    <div className="flex flex-col">
      {ROW_SKELETON_KEYS.map((key) => (
        <div key={key} className="pb-1">
          <div className="h-12 animate-pulse rounded-[8px] border border-[#16181a] bg-[#16181a]" />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export interface PanelViewerItem {
  id: string;
  url: string;
  type: 'video' | 'image';
}

/**
 * 头部动作在 Director 里本来就是隐藏的(`headerActionsVisibility`),
 * 其余编辑动作我们没有对应实现,不摆点不动的假钮。
 */
export function PanelMediaViewer({
  items,
  activeId,
  onActiveIdChange,
}: {
  items: PanelViewerItem[];
  activeId: string | null;
  onActiveIdChange: (id: string | null) => void;
}) {
  const index = items.findIndex((i) => i.id === activeId);
  /* 键盘处理器只挂一次:把「当前下标 + 列表」放进 ref,免得每次翻页都
     解绑重绑(翻到一半按住方向键会丢事件)。 */
  const stateRef = useRef({ index, items });
  stateRef.current = { index, items };
  const go = (delta: number) => {
    const { index: at, items: list } = stateRef.current;
    const next = at + delta;
    if (next >= 0 && next < list.length) onActiveIdChange(list[next].id);
  };

  useEffect(() => {
    if (activeId === null) return;
    const onKey = (event: KeyboardEvent) => {
      const { index: at, items: list } = stateRef.current;
      if (event.key === 'Escape') onActiveIdChange(null);
      if (event.key === 'ArrowLeft' && at > 0) {
        onActiveIdChange(list[at - 1].id);
      }
      if (event.key === 'ArrowRight' && at < list.length - 1) {
        onActiveIdChange(list[at + 1].id);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeId, onActiveIdChange]);

  const item = index >= 0 ? items[index] : null;
  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90"
      onClick={() => onActiveIdChange(null)}
    >
      <div
        className="relative flex h-[92vh] w-[92vw] items-center justify-center"
        onClick={(event) => event.stopPropagation()}
      >
        {item.type === 'video' ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            key={item.id}
            src={item.url}
            controls
            autoPlay
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={item.id}
            src={item.url}
            alt=""
            className="max-h-full max-w-full object-contain"
          />
        )}
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={() => onActiveIdChange(null)}
        className="absolute top-4 right-4 flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
      >
        ×
      </button>
      {index > 0 ? (
        <button
          type="button"
          aria-label="Previous"
          onClick={(e) => {
            e.stopPropagation();
            go(-1);
          }}
          className="absolute left-4 flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
        >
          ‹
        </button>
      ) : null}
      {index < items.length - 1 ? (
        <button
          type="button"
          aria-label="Next"
          onClick={(e) => {
            e.stopPropagation();
            go(1);
          }}
          className="absolute right-4 flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
        >
          ›
        </button>
      ) : null}
    </div>
  );
}

/** 受控开合的小工具:Radix 菜单开着时给宿主卡打标(hover 罩要跟着亮)。 */
export function useMenuOpenFlag() {
  const [open, setOpen] = useState(false);
  return { open, onOpenChange: setOpen } as const;
}
