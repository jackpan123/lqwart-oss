'use client';

/**
 * `Add Brand Kit` 面板 —— 参考图区 `From Brand Kit` 来源的落点。
 *
 * 搭的,把品牌套件当成一堆可勾的图,与真件差了一整层):
 *
 *   黄条「Note: Brand Kit is only available with <模型名>.」
 *   套件下拉(Brand kit 3 ▾,列表 = 用户全部 kit)
 *   药丸 All / Colors and rules / Typography / Logo / Brand Assets / Style reference
 *   ── Colors and rules:两条折叠行「Colors」「Brand Rules」各带**总开关**
 *   ── Typography:单选,首格是「无」(⊘)
 *   ── Logo:单选;区头右侧 `Position : Auto ▾` 开十格位置浮层
 *   ── Brand Assets:多选(勾选框)
 *   ── Style reference (n/3):多选,封顶三张
 *   kit 一件东西都没有时:插画 + 「Nothing here yet」+ `✦ Go Create ›`
 *
 * 选择态由宿主持有(`selection` / `onChange`):宿主据它在面板上摆「Brand kit N
 * Brand kit」那一行、给瓦片打品牌角标、把 `brandKit` 放进提交体。本组件只负责
 * 拉 kits 列表、画面、回报变化;kit 的数据也一并回给宿主(展开提交体要用)。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Info,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { z } from 'zod';

import { Link } from '@/core/i18n/navigation';
import { useGoogleFontPreview } from '@/shared/blocks/assets/use-google-font-preview';
import {
  BrandKitView,
  type BrandKitItem,
} from '@/shared/contracts/asset-actions';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import {
  BRAND_LOGO_POSITION_LABELS,
  BRAND_LOGO_POSITIONS,
  BRAND_STYLE_REF_MAX,
  brandRuleKindLabel,
  emptyBrandKitSelection,
  type BrandKitSelection,
  type BrandLogoPosition,
} from '@/shared/models/brand-kit-selection';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

const KitsEnvelope = itemEnvelope(z.object({ kits: z.array(BrandKitView) }));

const EMPTY_ILLUSTRATION =
  showcaseMediaUrl('suite/presets/brand-kit/v1/empty-folder.webp') ?? '';

type Tab =
  | 'all'
  | 'colors_rules'
  | 'typography'
  | 'logo'
  | 'reference'
  | 'style_ref';

const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'colors_rules', label: 'Colors and rules' },
  { value: 'typography', label: 'Typography' },
  { value: 'logo', label: 'Logo' },
  { value: 'reference', label: 'Brand Assets' },
  { value: 'style_ref', label: 'Style reference' },
];

const ASSET_GRID =
  'grid grid-cols-3 gap-1 @[380px]/bkgrid:grid-cols-4 @[420px]/bkgrid:grid-cols-5 @[530px]/bkgrid:grid-cols-6';

export function BrandKitPanel({
  open,
  onClose,
  modelLabel,
  selection,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  /**
   * 模型名;我们按当前面上真带 Brand Kit 的模型填,不给就不出黄条。
   */
  modelLabel?: string;
  /** 宿主持有的选择态;null = 还没选过。 */
  selection: BrandKitSelection | null;
  /** 任一控件变化即回报(连同 kit 数据,宿主展开提交体 / 瓦片要用)。 */
  onChange: (next: BrandKitSelection, kit: BrandKitView) => void;
}) {
  const [kits, setKits] = useState<BrandKitView[] | null>(null);
  const [kitId, setKitId] = useState<string | null>(selection?.kitId ?? null);
  const [tab, setTab] = useState<Tab>('all');
  const [kitMenuOpen, setKitMenuOpen] = useState(false);
  const [positionOpen, setPositionOpen] = useState(false);
  const [colorsExpanded, setColorsExpanded] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(false);

  const load = useCallback(async () => {
    setKits(null);
    try {
      const res = await fetch('/api/brand-kit');
      const parsed = KitsEnvelope.safeParse(await res.json());
      // 未登录(401)与「一个 kit 都没有」在这里同形:空态文案对两种情况
      // 都是实话,而多一条「请先登录」要多一条它自己的读态。
      setKits(parsed.success ? parsed.data.data.kits : []);
    } catch {
      setKits([]);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setKitMenuOpen(false);
    setPositionOpen(false);
    void load();
  }, [open, load]);

  // 宿主的选择态指着哪个 kit,下拉就跟到哪个(编辑态重开时回到原 kit)。
  useEffect(() => {
    if (selection?.kitId) setKitId(selection.kitId);
  }, [selection?.kitId]);

  useEffect(() => {
    if (!kitMenuOpen && !positionOpen) return;
    const close = () => {
      setKitMenuOpen(false);
      setPositionOpen(false);
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-bk-popover]')) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [kitMenuOpen, positionOpen]);

  const kit = useMemo(
    () => kits?.find((entry) => entry.id === kitId) ?? kits?.[0] ?? null,
    [kits, kitId]
  );

  /** 当前 kit 的选择态:宿主给的对得上就用,否则从空白起。 */
  const current = useMemo<BrandKitSelection | null>(() => {
    if (!kit) return null;
    return selection && selection.kitId === kit.id
      ? selection
      : emptyBrandKitSelection(kit.id);
  }, [kit, selection]);

  const fonts = useMemo(
    () =>
      (kit?.items ?? [])
        .filter((item) => item.slot === 'font' && item.value)
        .map((item) => item.value as string),
    [kit]
  );
  useGoogleFontPreview(fonts);

  if (!open) return null;

  const update = (patch: Partial<BrandKitSelection>) => {
    if (!kit || !current) return;
    onChange({ ...current, ...patch, kitId: kit.id }, kit);
  };

  const items = kit?.items ?? [];
  const bySlot = (slot: BrandKitItem['slot']) =>
    items.filter((item) => item.slot === slot);
  const colors = bySlot('color');
  const rules = bySlot('rule');
  const fontItems = bySlot('font');
  const logos = bySlot('logo').filter((item) => item.url);
  const assets = bySlot('image').filter((item) => item.url);
  const styleRefs = bySlot('style').filter((item) => item.url);
  const kitEmpty = kits !== null && items.length === 0;

  const show = (section: Exclude<Tab, 'all'>) =>
    tab === 'all' || tab === section;

  const toggleId = (list: readonly string[], id: string, max?: number) => {
    if (list.includes(id)) return list.filter((entry) => entry !== id);
    if (max !== undefined && list.length >= max) return [...list];
    return [...list, id];
  };

  return (
    <div
      role="dialog"
      aria-label="Add brand kit"
      aria-modal="true"
      data-testid="brand-kit-panel"
      className="absolute top-2 bottom-2 left-2 z-20 flex w-[min(800px,calc(100%-16px))] flex-col rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_8px_64px_0px_rgba(0,0,0,0.55)]"
    >
      <div className="flex h-[56px] shrink-0 items-center gap-2 px-[19px]">
        <h2 className="min-w-0 flex-1 truncate text-[16px] leading-6 font-semibold text-white">
          Add Brand Kit
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close add brand kit"
          data-testid="brand-kit-close"
          className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-white/5"
        >
          <X size={16} />
        </button>
      </div>

      <div className="@container/bkgrid min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3 px-2 pb-3">
          {modelLabel && (
            <div className="flex items-start gap-2 rounded-[12px] bg-[#fa8200]/[0.13] p-3">
              <Info size={16} className="shrink-0 text-[#ffca16]" />
              <p className="flex-1 text-[12px] leading-4 tracking-[0.05px] text-[#ffca16]">
                Note: Brand Kit is only available with {modelLabel}.
              </p>
            </div>
          )}

          {kits && kits.length > 0 && (
            <div className="relative" data-bk-popover>
              <button
                type="button"
                role="combobox"
                aria-expanded={kitMenuOpen}
                aria-controls="brand-kit-list"
                aria-label="Brand kit"
                data-testid="brand-kit-select"
                onClick={() => setKitMenuOpen((value) => !value)}
                className="flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-[10px] bg-[#ddeaf8]/[0.08] py-2.5 pr-2.5 pl-3.5 text-left transition-colors hover:bg-[#ddeaf8]/[0.12]"
              >
                <span className="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium tracking-[-0.03px] text-[#edeef0]">
                  {kit?.name}
                </span>
                <ChevronDown size={16} className="text-[#b0b4ba]" />
              </button>
              {kitMenuOpen && (
                <div
                  id="brand-kit-list"
                  role="listbox"
                  className="absolute top-[46px] right-0 left-0 z-30 flex flex-col gap-0.5 rounded-[16px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] p-2 shadow-[0px_9px_32px_0px_rgba(0,0,0,0.45)]"
                >
                  {kits.map((entry) => (
                    <div
                      key={entry.id}
                      role="option"
                      aria-selected={entry.id === kit?.id}
                      tabIndex={-1}
                      onClick={() => {
                        setKitId(entry.id);
                        setKitMenuOpen(false);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setKitId(entry.id);
                          setKitMenuOpen(false);
                        }
                      }}
                      className={`flex h-8 cursor-pointer items-center rounded-[8px] p-2 text-[12px] leading-4 font-medium tracking-[0.05px] text-[#edeef0] transition-colors hover:bg-[#ddeaf8]/[0.08] ${
                        entry.id === kit?.id ? 'bg-[#ddeaf8]/[0.08]' : ''
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {entry.name}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="scrollbar-hide flex w-full items-center overflow-x-auto overflow-y-hidden px-[4px] py-[8px]">
            <div
              role="tablist"
              aria-orientation="horizontal"
              className="flex shrink-0 items-center gap-[2px] rounded-full border border-[#d6e1ff]/[0.02] bg-[#d3edf8]/[0.11]"
            >
              {TABS.map((entry) => {
                const active = tab === entry.value;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(entry.value)}
                    data-testid={`brand-kit-tab-${entry.value}`}
                    className={`flex cursor-pointer items-center justify-center rounded-full px-[10px] py-[8px] text-[12px] leading-4 whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-white font-semibold text-[#111113]'
                        : 'font-medium text-[#b0b4ba] hover:opacity-80'
                    }`}
                  >
                    {entry.label}
                  </button>
                );
              })}
            </div>
          </div>

          {kits === null ? (
            <p className="py-8 text-center text-[13px] text-[#5c6166]">
              <Loader2 size={16} className="mx-auto animate-spin" />
            </p>
          ) : kitEmpty || !kit || !current ? (
            <div
              data-testid="brand-kit-empty"
              className="flex flex-col items-center justify-center gap-5 py-10"
            >
              <div className="flex flex-col items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- R2 上的静态插画 */}
                <img
                  src={EMPTY_ILLUSTRATION}
                  alt=""
                  width={108}
                  height={108}
                  className="size-[108px]"
                />
                <p className="text-[14px] leading-5 font-medium tracking-[-0.03px] text-[#696e77]">
                  Nothing here yet
                </p>
              </div>
              <Link
                href="/suite/brand-kit"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-[10px] bg-[#fb23c2] px-8 py-3 text-[16px] leading-6 font-bold text-white transition-colors hover:bg-[#ff4bcf]"
              >
                <Sparkles size={20} />
                Go Create
                <ChevronRight size={16} />
              </Link>
            </div>
          ) : (
            <>
              {show('colors_rules') &&
                (colors.length > 0 || rules.length > 0) && (
                  <Section title="Colors and rules">
                    {colors.length > 0 && (
                      <ToggleRow
                        title="Colors"
                        testId="colors"
                        expanded={colorsExpanded}
                        onExpand={() => setColorsExpanded((value) => !value)}
                        checked={current.applyColors}
                        onCheckedChange={(applyColors) =>
                          update({ applyColors })
                        }
                      >
                        <div className="px-3 pb-3">
                          <div className={ASSET_GRID}>
                            {colors.map((item) => (
                              <div
                                key={item.id}
                                data-testid="brand-kit-color"
                                className="relative flex flex-col gap-0.5 overflow-clip rounded-[16px] bg-[#d8f4f6]/[0.04] p-1"
                              >
                                <span
                                  className="block aspect-[4/3] w-full rounded-[12px]"
                                  style={{
                                    backgroundColor: item.value ?? '#333',
                                  }}
                                />
                                <span className="flex w-full items-start p-1">
                                  <span className="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium tracking-[-0.03px] text-[#edeef0]">
                                    {item.value}
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </ToggleRow>
                    )}
                    {rules.length > 0 && (
                      <ToggleRow
                        title="Brand Rules"
                        testId="rules"
                        expanded={rulesExpanded}
                        onExpand={() => setRulesExpanded((value) => !value)}
                        checked={current.applyRules}
                        onCheckedChange={(applyRules) => update({ applyRules })}
                      >
                        <div className="flex flex-col gap-1.5 px-2 pb-3">
                          {rules.map((item) => (
                            <div
                              key={item.id}
                              data-testid="brand-kit-rule"
                              className="flex flex-col gap-0.5 rounded-[10px] bg-[#d8f4f6]/[0.04] px-3 py-2"
                            >
                              <span className="text-[12px] leading-4 font-medium tracking-[0.05px] text-[#696e77]">
                                {brandRuleKindLabel(item.label)}
                              </span>
                              <p className="text-[12px] leading-4 tracking-[0.05px] text-[#edeef0]">
                                {item.value}
                              </p>
                            </div>
                          ))}
                        </div>
                      </ToggleRow>
                    )}
                  </Section>
                )}

              {show('typography') && fontItems.length > 0 && (
                <Section title="Typography">
                  <div className="px-2">
                    <div className={ASSET_GRID}>
                      <TypographyCard
                        selected={current.typographyId === null}
                        onClick={() => update({ typographyId: null })}
                        label="No typography"
                      >
                        <Ban size={32} className="text-[#b0b4ba]" />
                      </TypographyCard>
                      {fontItems.map((item) => (
                        <TypographyCard
                          key={item.id}
                          selected={current.typographyId === item.id}
                          onClick={() => update({ typographyId: item.id })}
                          label={item.value ?? 'Font'}
                          caption={item.value ?? undefined}
                        >
                          <span
                            className="text-[32px] leading-none text-[#edeef0]"
                            style={
                              item.value
                                ? { fontFamily: `'${item.value}', sans-serif` }
                                : undefined
                            }
                          >
                            Aa
                          </span>
                        </TypographyCard>
                      ))}
                    </div>
                  </div>
                </Section>
              )}

              {show('logo') && logos.length > 0 && (
                <Section
                  title="Logo"
                  action={
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      aria-expanded={positionOpen}
                      disabled={current.logoId === null}
                      data-testid="brand-kit-logo-position"
                      onClick={() => setPositionOpen((value) => !value)}
                      className="flex h-7 cursor-pointer items-center gap-1 rounded-[8px] bg-[#d9edfe]/[0.15] py-1 pr-2 pl-2.5 text-[12px] leading-4 font-medium tracking-[0.05px] transition-colors hover:bg-[#d9edfe]/[0.2] disabled:cursor-default disabled:opacity-50"
                    >
                      <span className="text-[#696e77]">Position :</span>
                      <span className="text-[#edeef0]">
                        {BRAND_LOGO_POSITION_LABELS[current.logoPosition]}
                      </span>
                      <ChevronDown size={14} className="text-[#b0b4ba]" />
                    </button>
                  }
                  overlay={
                    positionOpen ? (
                      <LogoPositionPicker
                        value={current.logoPosition}
                        onPick={(logoPosition) => {
                          update({ logoPosition });
                          setPositionOpen(false);
                        }}
                      />
                    ) : null
                  }
                >
                  <div className="px-2">
                    <div className={ASSET_GRID}>
                      {logos.map((item) => {
                        const selected = current.logoId === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-pressed={selected}
                            aria-label={item.label ?? 'Brand logo'}
                            data-testid="brand-kit-logo"
                            onClick={() =>
                              update({ logoId: selected ? null : item.id })
                            }
                            className={`relative aspect-square cursor-pointer overflow-hidden rounded-[12px] ${
                              selected
                                ? 'border-2 border-[#ff24c5]/[0.98]!'
                                : 'border-2 border-transparent!'
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element -- 用户品牌库里的图 */}
                            <img
                              src={item.url ?? ''}
                              alt=""
                              className="size-full rounded-[10px] object-cover"
                              loading="lazy"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </Section>
              )}

              {show('reference') && assets.length > 0 && (
                <Section title="Brand Assets">
                  <div className="px-2">
                    <div className={ASSET_GRID}>
                      {assets.map((item) => (
                        <CheckTile
                          key={item.id}
                          item={item}
                          testId="brand-kit-asset"
                          checked={current.assetIds.includes(item.id)}
                          onToggle={() =>
                            update({
                              assetIds: toggleId(current.assetIds, item.id),
                            })
                          }
                        />
                      ))}
                    </div>
                  </div>
                </Section>
              )}

              {show('style_ref') && styleRefs.length > 0 && (
                <Section
                  title={`Style reference (${current.styleRefIds.length}/${BRAND_STYLE_REF_MAX})`}
                >
                  <div className="px-2">
                    <div className={ASSET_GRID}>
                      {styleRefs.map((item) => {
                        const checked = current.styleRefIds.includes(item.id);
                        return (
                          <CheckTile
                            key={item.id}
                            item={item}
                            testId="brand-kit-style"
                            checked={checked}
                            disabled={
                              !checked &&
                              current.styleRefIds.length >= BRAND_STYLE_REF_MAX
                            }
                            onToggle={() =>
                              update({
                                styleRefIds: toggleId(
                                  current.styleRefIds,
                                  item.id,
                                  BRAND_STYLE_REF_MAX
                                ),
                              })
                            }
                          />
                        );
                      })}
                    </div>
                  </div>
                </Section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 局部件
 * ------------------------------------------------------------------ */

function Section({
  title,
  action,
  overlay,
  children,
}: {
  title: string;
  /** 区头右侧的控件(Logo 区的 `Position : Auto ▾`)。 */
  action?: ReactNode;
  /** 锚在区头下沿、横跨整区宽的浮层(Logo 位置十格)。 */
  overlay?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div
        className="relative flex items-center justify-between px-2"
        data-bk-popover
      >
        <span className="px-1 text-[12px] leading-4 font-medium tracking-[0.05px] text-[#b0b4ba]">
          {title}
        </span>
        {action}
        {overlay}
      </div>
      {children}
    </div>
  );
}

/** 「Colors」「Brand Rules」那种折叠行:左边 chevron + 标题可点展开,右边总开关。 */
function ToggleRow({
  title,
  testId,
  expanded,
  onExpand,
  checked,
  onCheckedChange,
  children,
}: {
  title: string;
  testId: string;
  expanded: boolean;
  onExpand: () => void;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-[12px] bg-[#d6e1ff]/[0.04]">
      <div className="flex items-center justify-between px-3 py-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onExpand}
          className="flex flex-1 cursor-pointer items-center gap-1.5 py-2 text-left"
        >
          {expanded ? (
            <ChevronDown size={16} className="text-[#b0b4ba]" />
          ) : (
            <ChevronRight size={16} className="text-[#b0b4ba]" />
          )}
          <span className="text-[14px] leading-5 font-semibold tracking-[-0.03px] text-white">
            {title}
          </span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={`Apply ${title.toLowerCase()}`}
          data-testid={`brand-kit-switch-${testId}`}
          onClick={() => onCheckedChange(!checked)}
          className={`relative inline-flex h-5 w-8 shrink-0 cursor-pointer rounded-full p-[2px] transition-colors duration-200 ease-in-out ${
            checked ? 'bg-[#fb23c2]' : 'bg-white/15'
          }`}
        >
          <span
            className={`pointer-events-none block size-4 rounded-full bg-white shadow-lg transition-transform duration-200 ease-in-out ${
              checked ? 'translate-x-3' : 'translate-x-0'
            }`}
          />
        </button>
      </div>
      {expanded && children}
    </div>
  );
}

function TypographyCard({
  selected,
  onClick,
  label,
  caption,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  label: string;
  /** 卡底那行字体名;「无」卡没有。 */
  caption?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      data-testid="brand-kit-font"
      onClick={onClick}
      className={`relative flex aspect-square w-full cursor-pointer flex-col gap-0.5 overflow-clip rounded-[16px] bg-[#d8f4f6]/[0.04] p-1 ${
        selected ? 'ring-2 ring-[#fb23c2] ring-inset' : ''
      }`}
    >
      <span className="relative flex min-h-0 w-full flex-1 items-center justify-center rounded-[12px] bg-[#d6e1ff]/[0.04]">
        {children}
      </span>
      {caption && (
        <span className="relative flex w-full items-start p-1">
          <span className="min-w-0 flex-1 truncate text-left text-[14px] leading-5 font-medium tracking-[-0.03px] text-[#edeef0]">
            {caption}
          </span>
        </span>
      )}
    </button>
  );
}

/** Brand Assets / Style reference 的勾选格:整格可点,左上 24 见方勾选框。 */
function CheckTile({
  item,
  testId,
  checked,
  disabled = false,
  onToggle,
}: {
  item: BrandKitItem;
  testId: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={checked}
      aria-disabled={disabled}
      aria-label={item.label ?? 'Brand image'}
      data-testid={testId}
      onClick={() => !disabled && onToggle()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (!disabled) onToggle();
        }
      }}
      className={`relative aspect-square overflow-hidden rounded-[12px] ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 用户品牌库里的图 */}
      <img
        src={item.url ?? ''}
        alt=""
        className="size-full object-cover"
        loading="lazy"
      />
      <span
        aria-hidden
        className={`absolute top-1 left-1 flex size-6 items-center justify-center rounded-[6px] border-2 backdrop-blur-[6px] transition-colors ${
          checked
            ? 'border-[#fb23c2] bg-[#fb23c2] text-white'
            : 'border-white/60 bg-white/15'
        }`}
      >
        {checked && <Check size={14} strokeWidth={3} />}
      </span>
    </div>
  );
}

/** 「Set Logo position」浮层:十格,每格一张小画框 + 表示位置的方点。 */
function LogoPositionPicker({
  value,
  onPick,
}: {
  value: BrandLogoPosition;
  onPick: (position: BrandLogoPosition) => void;
}) {
  const dot: Record<BrandLogoPosition, string> = {
    auto: '',
    'top-left': 'top-[3px] left-[3px]',
    'top-middle': 'top-[3px] left-1/2 -translate-x-1/2',
    'top-right': 'top-[3px] right-[3px]',
    'bottom-left': 'bottom-[3px] left-[3px]',
    'bottom-middle': 'bottom-[3px] left-1/2 -translate-x-1/2',
    'bottom-right': 'bottom-[3px] right-[3px]',
    'middle-left': 'top-1/2 left-[3px] -translate-y-1/2',
    middle: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
    'middle-right': 'top-1/2 right-[3px] -translate-y-1/2',
  };
  return (
    <div
      role="dialog"
      aria-label="Set Logo position"
      data-testid="brand-kit-logo-position-picker"
      className="absolute top-full right-0 left-0 z-30 mt-1 flex flex-col gap-2 rounded-[16px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] p-2 shadow-[0px_9px_32px_0px_rgba(0,0,0,0.45)]"
    >
      <span className="p-2 text-[13px] leading-5 font-medium text-[#b0b4ba]">
        Set Logo position
      </span>
      <div className="grid grid-cols-[repeat(auto-fill,92px)] gap-1">
        {BRAND_LOGO_POSITIONS.map((position) => {
          const selected = position === value;
          return (
            <button
              key={position}
              type="button"
              aria-pressed={selected}
              onClick={() => onPick(position)}
              className="flex cursor-pointer flex-col items-center"
            >
              <span
                className={`flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] bg-[#d6e1ff]/[0.04] ${
                  selected ? 'border-2 border-[#fb23c2]' : ''
                }`}
              >
                <span className="relative flex aspect-square w-3/5 items-center justify-center overflow-hidden rounded-[8px] border border-white/10 bg-[#ddeaf8]/[0.08]">
                  {position === 'auto' ? (
                    <Sparkles size={14} className="text-[#edeef0]" />
                  ) : (
                    <span
                      className={`absolute size-3 rounded-[4px] bg-[#b0b4ba] ${dot[position]}`}
                    />
                  )}
                </span>
              </span>
              <span className="w-full px-1 py-1.5 text-center text-[12px] leading-4 tracking-[0.05px] whitespace-nowrap text-[#9ba1a6]">
                {BRAND_LOGO_POSITION_LABELS[position]}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
