'use client';

import { useRef, useState } from 'react';
import { Check } from 'lucide-react';

import { OaChevronDownBold } from '@/shared/blocks/icons/oa';
import type { AssetLibraryFilter } from '@/shared/contracts/asset-library';
import type { AssetFacetsView } from '@/shared/hooks/use-asset-collections';

import {
  AssetAnchoredPopover,
  type AssetPopoverAnchor,
} from './asset-anchored-popover';
import { handleMenuArrowKeys } from './asset-collection-picker';
import type { AssetFacetOption } from './asset-facet-labels';

/**
 * `Date Range` · `Tool` · `Model` · `Clear filters`(无筛选时禁用),宽约 260px。
 *
 * 1. **Tool / Model 的档位来自 `GET /api/assets/facets` 的真实 DISTINCT,不是
 *    与前端 `data.ts` 那套 slug 的交集只有 `edit-image` 一个。假档位比少一个
 *    档位坏得多:用户选了、页面空了,他会认为**资产没了**,而不是筛错了。
 *    与此配套的硬规则在 `asset-facet-labels.ts`:档位一条都不许过滤掉。
 * 2. **Date Range 只给 6 个预设区间,没有日历**。仓库里没有 calendar 组件、
 *    也没有 `react-day-picker`,为这一个入口引一个日期选择器不划算。
 *
 * ## 日界按 UTC,与 `groupKey` 同一套口径
 *
 * 服务端的 `dateFrom/dateTo` 按 UTC 天展开,月份分组键也是 UTC 算的。这里若
 * 按浏览器本地时区算「今天」,UTC+8 的用户在早上 8 点前选 `Today` 会得到一个
 * 与他看到的月份分组错开一天的结果 —— 两处口径必须是同一个,所以这里也一律
 * 走 `getUTC*`。(要不要收一个时区偏移参数是方案 §7.3 留给 owner 的开放问题。)
 *
 * ## 选项为什么是 `menuitemradio` 而不是 `option`
 *
 * `edit-image-live.spec.ts:107` 有一条**未 scope** 的 `getByRole('option')`,
 * 多出一个可见的 option 就把那条 spec 打红(方案 fe-m11)。三组都是单选,
 * `menuitemradio` 的语义也更准。
 *
 * ## 三个下拉是嵌套浮层,不是就地展开
 *
 * 面板本身 260px,而 Tool 的档位可能十几条;就地展开会把面板顶到视口外,
 * 而 `AssetAnchoredPopover` 的翻转是按整块面板算的,翻完仍然放不下。嵌套一层
 * 嵌套是安全的:内层浮层在 DOM 上是外层的后代,所以点内层不会触发外层的
 * 「点外部关闭」;Esc 由底座的 `defaultPrevented` 保证只关最里那层。
 */

/** 面板里三个筛选维度 —— 与查询契约同名同型,装配层可以整块交给 reducer。 */
export type AssetFilterDimensions = Pick<
  AssetLibraryFilter,
  'dateFrom' | 'dateTo' | 'tool' | 'model'
>;

type FilterGroup = 'date' | 'tool' | 'model';

/** 组标题。**`Model` 必须是单数** —— 见文件末尾那条 e2e 地雷注释。 */
const GROUP_LABEL: Record<FilterGroup, string> = {
  date: 'Date Range',
  tool: 'Tool',
  model: 'Model',
};

export type AssetDatePresetId = 'any' | 'today' | '7d' | '30d' | 'month' | '3m';

const DATE_PRESETS: readonly { id: AssetDatePresetId; label: string }[] = [
  { id: 'any', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: '3m', label: 'Last 3 months' },
];

/** 未选区间时的占位文案(实测原文)。 */
const DATE_PLACEHOLDER = 'Pick a date range';

/** `YYYY-MM-DD`(UTC)。正好是契约里 `QueryDate` 的形状。 */
function utcDayString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/**
 * 往回推 N 个月。**必须夹回月末**:直接 `setUTCMonth(m - 3)` 时 5/31 会溢出成
 * 3/3(2 月没有 31 号),于是「最近三个月」少算两天而且没人看得出来。
 */
function shiftUtcMonths(date: Date, months: number): Date {
  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)
  );
  const daysInTarget = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), daysInTarget));
  return target;
}

/**
 * 预设 → 区间。纯函数(`today` 由调用方注入),所以它可测、也不会在渲染期
 * 因为读了一次挂钟而变得不可复现。两端都是闭区间,与服务端谓词一致。
 */
export function assetDateRange(
  id: AssetDatePresetId,
  today: Date
): Pick<AssetFilterDimensions, 'dateFrom' | 'dateTo'> {
  const to = utcDayString(today);
  switch (id) {
    case 'any':
      return { dateFrom: undefined, dateTo: undefined };
    case 'today':
      return { dateFrom: to, dateTo: to };
    case '7d':
      // 含今天在内的 7 天,所以是 -6 而不是 -7。
      return { dateFrom: utcDayString(addUtcDays(today, -6)), dateTo: to };
    case '30d':
      return { dateFrom: utcDayString(addUtcDays(today, -29)), dateTo: to };
    case 'month':
      // `to` 已经是 UTC 的 `YYYY-MM-DD`,切前 7 位就是当月,不必再算一次时区。
      return { dateFrom: `${to.slice(0, 7)}-01`, dateTo: to };
    case '3m':
      return { dateFrom: utcDayString(shiftUtcMonths(today, -3)), dateTo: to };
  }
}

/**
 * 空串与缺省同义(查询串里 `tool=` 就是没筛)。
 *
 * 写成类型谓词是有用的:下面几处「筛了才去查显示名」的分支因此不必写
 * `value.tool!` —— 非空断言在这里恰恰是最不该用的东西,它压住的正是
 * 「这一维到底筛没筛」这个判断本身。
 */
function isSet(value: string | undefined): value is string {
  return value !== undefined && value !== '';
}

/**
 * 这三维里有没有生效的筛选。
 *
 * 导出是因为**两个地方要用同一条判据**:面板底部的 `Clear filters` 要据此
 * 禁用,工具条的 `Filters` 钮要据此点亮。两处各写一遍的失败形态很具体 ——
 * 钮亮着而清除钮是灰的,用户看得见筛选存在却点不掉它。
 */
export function hasAssetFilters(value: AssetFilterDimensions): boolean {
  return (
    isSet(value.dateFrom) ||
    isSet(value.dateTo) ||
    isSet(value.tool) ||
    isSet(value.model)
  );
}

/** 当前区间落在哪个预设上;深链带来的自定义区间返回 null。 */
function matchDatePreset(
  value: AssetFilterDimensions,
  today: Date
): AssetDatePresetId | null {
  for (const preset of DATE_PRESETS) {
    const range = assetDateRange(preset.id, today);
    if (range.dateFrom === value.dateFrom && range.dateTo === value.dateTo) {
      return preset.id;
    }
  }
  return null;
}

interface MenuOption {
  /** 同时是 `asset-lib-filter-option-{value}` 的那个 value。 */
  key: string;
  label: string;
  checked: boolean;
  onSelect: () => void;
}

/**
 * 触发钮上显示的那一行。查不到显示名就**原样显示 slug**:档位是真实存在的,
 * 只是这一份 facets 还没到(或它已被别的维度排掉了)。显示 slug 不好看,
 * 显示 `All` 是撒谎 —— 用户会以为自己没筛,却对着一个筛过的列表。
 */
function facetDisplay(
  options: readonly AssetFacetOption[],
  current: string | undefined
): string {
  if (!isSet(current)) return 'All';
  return options.find((option) => option.value === current)?.label ?? current;
}

/** `All` 恒在最前 —— 它是取消这一维筛选的唯一出口。 */
function facetOptions(
  options: readonly AssetFacetOption[],
  current: string | undefined,
  apply: (next: string | undefined) => void
): MenuOption[] {
  return [
    {
      key: 'all',
      label: 'All',
      checked: !isSet(current),
      onSelect: () => apply(undefined),
    },
    ...options.map((option) => ({
      key: option.value,
      label: option.label,
      checked: current === option.value,
      onSelect: () => apply(option.value),
    })),
  ];
}

export interface AssetFiltersPopoverProps {
  /** `Filters` 钮本身;浮层是 fixed 的,必须有锚点元素。 */
  anchor: AssetPopoverAnchor;
  onClose: () => void;
  value: AssetFilterDimensions;
  /** 直接来自 `useAssetCollections().facets`。 */
  facets: AssetFacetsView;
  /** 部分补丁:只带这次改动的维度,其余原样。 */
  onChange: (patch: AssetFilterDimensions) => void;
  /** 只清这三维,不动 kind / favorite / q —— 那三个在工具条上各有各的开关。 */
  onClear: () => void;
}

export function AssetFiltersPopover({
  anchor,
  onClose,
  value,
  facets,
  onChange,
  onClear,
}: AssetFiltersPopoverProps) {
  /*
   * 「今天」在面板打开的那一刻定下来,整个生命周期不变:每次渲染现取的话,
   * 「当前选中的是哪个预设」这条判据会在跨午夜的那一帧突然翻脸。
   */
  const [today] = useState(() => new Date());
  const [openGroup, setOpenGroup] = useState<FilterGroup | null>(null);

  const dateRef = useRef<HTMLButtonElement>(null);
  const toolRef = useRef<HTMLButtonElement>(null);
  const modelRef = useRef<HTMLButtonElement>(null);
  const GROUP_ANCHOR: Record<FilterGroup, AssetPopoverAnchor> = {
    date: dateRef,
    tool: toolRef,
    model: modelRef,
  };

  const activePreset = matchDatePreset(value, today);
  const dateDisplay =
    activePreset === null
      ? // 自定义区间(深链)照原样显示两端,比一句 `Custom` 多告诉用户真实边界。
        `${value.dateFrom ?? '…'} → ${value.dateTo ?? '…'}`
      : activePreset === 'any'
        ? DATE_PLACEHOLDER
        : (DATE_PRESETS.find((preset) => preset.id === activePreset)?.label ??
          DATE_PLACEHOLDER);

  const toolOptions = facetOptions(facets.tools, value.tool, (next) =>
    onChange({ tool: next })
  );
  const modelOptions = facetOptions(facets.models, value.model, (next) =>
    onChange({ model: next })
  );
  const dateOptions: MenuOption[] = DATE_PRESETS.map((preset) => ({
    key: preset.id,
    label: preset.label,
    checked: activePreset === preset.id,
    onSelect: () => onChange(assetDateRange(preset.id, today)),
  }));

  const GROUP_OPTIONS: Record<FilterGroup, MenuOption[]> = {
    date: dateOptions,
    tool: toolOptions,
    model: modelOptions,
  };

  return (
    <AssetAnchoredPopover
      anchor={anchor}
      onClose={onClose}
      testId="asset-lib-filters-panel"
      side="bottom"
      align="end"
      // 面板里是三个下拉钮加一个普通按钮,不是一列菜单项 —— 标成 menu 会让
      // 读屏把 `Clear filters` 当成菜单项去期待上下键漫游。
      role="group"
      ariaLabel="Filters"
      className="w-[260px]"
    >
      <div className="flex flex-col gap-3 p-3">
        {facets.error !== null && (
          // 不用 role="alert":库里已有三处,e2e 里未 scope 的 getByRole('alert')
          // 会互撞(方案 §3.7)。polite 一样到得了读屏。
          <p aria-live="polite" className="text-[12px] text-[#ff6b81]">
            {facets.error}
          </p>
        )}

        <FilterSelect
          triggerRef={dateRef}
          group="date"
          display={dateDisplay}
          expanded={openGroup === 'date'}
          onToggle={() =>
            setOpenGroup((current) => (current === 'date' ? null : 'date'))
          }
        />
        <FilterSelect
          triggerRef={toolRef}
          group="tool"
          display={facetDisplay(facets.tools, value.tool)}
          expanded={openGroup === 'tool'}
          busy={facets.loading}
          // 只有 `All` 一项时点开是个什么都选不了的空壳:如实说明为什么。
          emptyReason={
            facets.tools.length === 0
              ? facets.loading
                ? 'Loading options…'
                : 'No tools recorded yet.'
              : undefined
          }
          onToggle={() =>
            setOpenGroup((current) => (current === 'tool' ? null : 'tool'))
          }
        />
        <FilterSelect
          triggerRef={modelRef}
          group="model"
          display={facetDisplay(facets.models, value.model)}
          expanded={openGroup === 'model'}
          busy={facets.loading}
          emptyReason={
            facets.models.length === 0
              ? facets.loading
                ? 'Loading options…'
                : 'No models recorded yet.'
              : undefined
          }
          onToggle={() =>
            setOpenGroup((current) => (current === 'model' ? null : 'model'))
          }
        />

        <div className="flex justify-center pt-1">
          <button
            type="button"
            data-testid="asset-lib-filters-clear"
            // 这里用原生 disabled(不是 aria-disabled):它不在菜单里,没有
            // 「禁用项会从上下键漫游中消失」的问题,而 disabled 恰好说清了
            // 「现在没有东西可清」。
            disabled={!hasAssetFilters(value)}
            onClick={onClear}
            className="cursor-pointer rounded-[8px] px-3 py-1.5 text-[13px] font-medium text-[#edeef0] transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:text-[#5c6166] disabled:hover:bg-transparent"
          >
            Clear filters
          </button>
        </div>
      </div>

      {openGroup !== null && (
        <AssetAnchoredPopover
          anchor={GROUP_ANCHOR[openGroup]}
          onClose={() => setOpenGroup(null)}
          /*
           * 命名表(§3.7)只给了触发钮 `asset-lib-filter-{date|tool|model}` 与
           * 选项 `asset-lib-filter-option-{value}`;内层浮层壳自己也需要一个
           * testid(底座是必填 prop),按同族前缀补 `-menu`。登记为命名表的
           * 一处扩展,不是新族。
           */
          testId={`asset-lib-filter-${openGroup}-menu`}
          side="bottom"
          align="start"
          role="menu"
          ariaLabel={GROUP_LABEL[openGroup]}
          matchAnchorWidth
        >
          {/* 上下键漫游挂在容器上(项是动态的,挂在项上得让每项知道自己的序号)。 */}
          <div onKeyDown={handleMenuArrowKeys} className="flex flex-col py-1">
            {GROUP_OPTIONS[openGroup].map((option) => (
              <button
                key={option.key}
                type="button"
                role="menuitemradio"
                aria-checked={option.checked}
                data-testid={`asset-lib-filter-option-${option.key}`}
                onClick={() => {
                  option.onSelect();
                  setOpenGroup(null);
                }}
                className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px] text-[#edeef0] transition-colors hover:bg-white/[0.06]"
              >
                <span
                  aria-hidden="true"
                  className="flex size-4 shrink-0 items-center justify-center text-[#fb23c2]"
                >
                  {option.checked ? <Check size={14} /> : null}
                </span>
                <span className="truncate">{option.label}</span>
              </button>
            ))}
          </div>
        </AssetAnchoredPopover>
      )}
    </AssetAnchoredPopover>
  );
}

/**
 * 一组的标题 + 那个 `[ … ⌄ ]` 触发钮。
 *
 * 标题用 `<p>` 不用 `h1~h6`:`image-suite.spec.ts:31` 按可访问名找标题,
 * 面板里多一个 heading 只会给那条断言添噪(方案 §3.7)。
 *
 * 档位为空时用 `aria-disabled` + `title` 而不是原生 `disabled`:被原生禁用的
 * 元素在多数浏览器上不派发鼠标事件,`title` 那句解释因此**永远浮不出来**——
 * 用户只看到一个点不动的灰钮,不知道是坏了还是没数据。
 */
function FilterSelect({
  triggerRef,
  group,
  display,
  expanded,
  busy = false,
  emptyReason,
  onToggle,
}: {
  /**
   * 叫 `triggerRef` 而不是 `ref`:React 19 确实支持 ref 当普通 prop,但那个名字
   * 在 React 里仍有特殊含义,借它传一个「给浮层当锚点用」的引用会让读的人
   * 以为这是转发 —— 这个 ref 从来不指向 `FilterSelect` 本身,只指向里面那个钮。
   */
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  group: FilterGroup;
  display: string;
  expanded: boolean;
  busy?: boolean;
  /** 有值即禁用,且这句就是禁用的理由。 */
  emptyReason?: string;
  onToggle: () => void;
}) {
  const disabled = emptyReason !== undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12px] font-medium text-[#b0b4ba]">
        {GROUP_LABEL[group]}
      </p>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`asset-lib-filter-${group}`}
        aria-haspopup="menu"
        aria-expanded={expanded}
        aria-disabled={disabled || undefined}
        aria-busy={busy || undefined}
        title={emptyReason}
        onClick={disabled ? undefined : onToggle}
        className={`flex h-8 w-full items-center justify-between gap-1 rounded-[8px] bg-white/[0.04] px-2.5 text-[13px] transition-colors ${
          disabled
            ? 'cursor-not-allowed text-[#5c6166]'
            : 'cursor-pointer text-[#edeef0] hover:bg-white/[0.08]'
        }`}
      >
        <span className="min-w-0 truncate">{display}</span>
        <OaChevronDownBold size={16} className="shrink-0 text-[#696e77]" />
      </button>
    </div>
  );
}

/*
 * ⚠️ 本文件的一条硬规则:**不得出现整节点文本恰为 `Models` 的元素**。
 * `image-suite.spec.ts:69` 是一条全页 `getByText('Models', { exact: true })`
 * (它守的是 create-image 多模型态的那张卡),资产库里再冒出第二个同名节点会让
 * Playwright 的严格模式当场判定选择器歧义 —— 那条 spec 会红在一个与本功能
 * 毫不相干的地方。所以组标题一律写单数 `Model`。
 */
