'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, ChevronLeft, CopyPlus, Layers, X } from 'lucide-react';

import {
  OaAotoBold,
  OaChevronDownBold,
  OaChevronRight,
  OaClose,
  OaGalleryBold,
  OaSearch,
  OaVideoBold,
  OaVoiceSquareBold,
} from '@/shared/blocks/icons/oa';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import { useIsMobile } from '@/shared/hooks/use-mobile';

import { AUTO_MODEL_SLUG, AUTO_TAGLINE } from './data';
import {
  filterEntries,
  type SelectorChipIcon,
  type SelectorEntry,
} from './model-selector-entries';
import { ModelBrandIcon } from './provider-icons';

import './model-selector.css';

/*
 * 接入时与图片面合成同一个组件):
 *
 * - 挂在右栏容器里,身后一层遮罩盖住资产区(rgba(9,9,10,.7)),面板贴右栏
 *   左缘 +8、顶到底、宽 ≤800。
 * - `mode='full'`(大池面:Create Image / Frame to Video / Text to Video):
 *   Recommended 三卡(带右箭头)+ All models / All providers / All features /
 *   Search 工具条 + 行(厂商标 + 名 + 徽章 + 描述 + 芯片)。
 * - `mode='simple'`(小池面:Image Upscale / Motion Sync / Lip-Sync):标题 +
 *   纯行,没有推荐条、工具条与芯片。
 *   右贴(60 高),窄时芯片另起一行缩进 56(88 / 111 高)—— 所以列表不再
 *   定高虚拟化,33 行自然流式足够。
 *
 * 面板不认具体模型类型:图片 / 视频各自把模型投影成 SelectorEntry 再喂进来。
 */

const MAX_MULTI = 4;
/** 推荐卡 306 宽 + 4 间距:右箭头每次滚一张。 */
const RECOMMENDED_CARD_STEP = 310;

export type ModelSelectorMode = 'full' | 'simple';

export type ModelSelectorMenus = {
  providers: readonly string[];
  features: readonly string[];
};

const CHIP_ICONS: Record<
  SelectorChipIcon,
  (props: { size?: number; className?: string }) => ReactNode
> = {
  gallery: OaGalleryBold,
  voice: OaVoiceSquareBold,
  video: OaVideoBold,
  aoto: OaAotoBold,
};

const FEATURE_MENU_ICONS: Record<string, SelectorChipIcon> = {
  Reference: 'gallery',
  Variations: 'gallery',
  'Start/End': 'gallery',
  'Multi-shots': 'video',
  Audio: 'voice',
  '4K': 'aoto',
  SVG: 'aoto',
};

function ChipIcon({ icon }: { icon?: SelectorChipIcon }) {
  if (!icon) return null;
  const Icon = CHIP_ICONS[icon];
  return <Icon size={16} />;
}

function FilterDropdown({
  label,
  options,
  value,
  onChange,
  withIcons = false,
}: {
  label: string;
  options: readonly string[];
  value: string | null;
  onChange: (value: string | null) => void;
  /** All features 菜单项带功能图标;All providers 纯文字。 */
  withIcons?: boolean;
}) {
  const formCopy = useSharedFormCopy();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  return (
    <div
      className="oa-filter"
      ref={root}
      onKeyDown={(event) => {
        // 菜单开着时 Escape 只关菜单,不让面板的 Escape 监听把整个面板关掉。
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="oa-chip"
        data-active={Boolean(value) || open}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((current) => !current)}
        onBlur={(event) => {
          if (!root.current?.contains(event.relatedTarget as Node))
            setOpen(false);
        }}
      >
        {value ?? label}
        <OaChevronDownBold size={16} />
      </button>
      {open && (
        <div
          className="oa-filter-menu"
          role="menu"
          aria-label={formCopy(label)}
        >
          {options.map((option) => {
            const isAll = option === label;
            const selected = isAll ? !value : value === option;
            const icon = withIcons ? FEATURE_MENU_ICONS[option] : undefined;
            return (
              <button
                key={option}
                type="button"
                role="menuitem"
                className="oa-filter-option"
                data-selected={selected}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(isAll ? null : option);
                  setOpen(false);
                }}
              >
                <ChipIcon icon={icon} />
                {option}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * 失焦后收回按钮。
 */
function SearchChip({
  query,
  onChange,
}: {
  query: string;
  onChange: (value: string) => void;
}) {
  const formCopy = useSharedFormCopy();
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  if (!open && !query) {
    return (
      <button
        type="button"
        className="oa-chip oa-search-button"
        onClick={() => setOpen(true)}
      >
        <OaSearch size={16} />
        {formCopy('Search')}
      </button>
    );
  }
  return (
    <label className="oa-search">
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          if (!query.trim()) setOpen(false);
        }}
        placeholder={formCopy('Search...')}
        aria-label={formCopy('Search models')}
      />
    </label>
  );
}

export function ModelSelector({
  open,
  title,
  mode,
  entries,
  selected,
  menus,
  allowAuto = false,
  multi = false,
  onClose,
  onSelect,
  onToggleMulti,
  onEnterMulti,
  onExitMulti,
}: {
  open: boolean;
  title: string;
  mode: ModelSelectorMode;
  entries: readonly SelectorEntry[];
  selected: readonly string[];
  /** All providers / All features 菜单项(首项即「全部」);full 模式必给。 */
  menus?: ModelSelectorMenus;
  /**
   * Auto 首行 + 多选(Select Multiple)只在 create-image 出(create-image:auto
   * 是唯一注册的 auto 表单;其余工具选中 Auto = 提交 400 + 死 URL)。
   */
  allowAuto?: boolean;
  multi?: boolean;
  onClose: () => void;
  onSelect: (slug: string) => void;
  onToggleMulti?: (slug: string) => void;
  onEnterMulti?: () => void;
  onExitMulti?: () => void;
}) {
  const formCopy = useSharedFormCopy();
  const [query, setQuery] = useState('');
  const [vendor, setVendor] = useState<string | null>(null);
  const [feature, setFeature] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  const rows = useMemo(
    () => filterEntries(entries, { query, vendor, feature }),
    [entries, query, vendor, feature]
  );
  const recommended = useMemo(
    () => entries.filter((entry) => entry.recommended).slice(0, 3),
    [entries]
  );

  /*
   * 目录的**内容**签名。不能直接拿 entries 引用做依赖:workbench 传进来的
   * 数组多半没有 memo,每次渲染都是新数组,按引用复位会把搜索词一个字一个字
   * 清掉。换目录(Create Image ⇄ Image Variations 零导航切换)就清筛选:上一面
   * 的厂商/搜索词在新目录里大概率一个都匹配不到,面板整片「无匹配」,chip 上
   * 却还写着上一面的条件。
   */
  const entriesKey = useMemo(
    () => entries.map((entry) => entry.slug).join('|'),
    [entries]
  );
  useEffect(() => {
    setQuery('');
    setVendor(null);
    setFeature(null);
  }, [entriesKey]);

  // 重开 / 换筛选 / 换目录都回到列表顶部(关闭时组件仍挂载,滚动位置会活过关闭)。
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (list && typeof list.scrollTo === 'function') list.scrollTo({ top: 0 });
  }, [open, query, vendor, feature, multi, entriesKey]);

  // 菜单自己吃掉 Escape 只关菜单(见 FilterDropdown)。
  useEffect(() => {
    if (!open || isMobile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, isMobile]);

  if (!open) return null;

  const full = mode === 'full';
  const showAuto = allowAuto && !multi && !vendor && !feature && !query.trim();
  const pick = (entry: SelectorEntry) => {
    if (entry.available === false) return;
    if (multi) onToggleMulti?.(entry.slug);
    else onSelect(entry.slug);
  };

  const heading = (
    <h2>{formCopy(multi ? 'Select Models (up to 4)' : title)}</h2>
  );
  const content = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={formCopy(title)}
      data-multi={multi}
      data-mode={mode}
      className="oa-model-dialog"
    >
      <header className="oa-model-header">
        {isMobile ? <Dialog.Title asChild>{heading}</Dialog.Title> : heading}
        <div className="oa-model-header-actions">
          {allowAuto &&
            (multi ? (
              <>
                <button
                  type="button"
                  className="oa-model-plain-button"
                  onClick={onExitMulti}
                >
                  <ChevronLeft size={14} /> {formCopy(' Exit multi-select')}
                </button>
                <button
                  type="button"
                  className="oa-model-plain-button oa-model-done"
                  onClick={onClose}
                >
                  {formCopy('Done')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="oa-model-plain-button"
                onClick={onEnterMulti}
              >
                <CopyPlus size={14} />
                <span className="oa-multi-label">
                  {formCopy('Select Multiple (Up to ')}
                  {MAX_MULTI})
                </span>
              </button>
            ))}
          <button
            type="button"
            className="oa-model-plain-button oa-model-close"
            aria-label={formCopy('Close')}
            onClick={onClose}
          >
            {isMobile ? <OaClose size={24} /> : <X size={16} />}
          </button>
        </div>
      </header>

      {full && !multi && !isMobile && recommended.length > 0 && (
        <section className="oa-recommended">
          <p className="oa-recommended-label">{formCopy('Recommended')}</p>
          <div className="oa-recommended-viewport">
            <div
              className="oa-recommended-strip"
              data-testid="recommended-strip"
              ref={stripRef}
            >
              {recommended.map((entry) => {
                const media = entry.recommendedMedia;
                // hover 播放挂在卡上,不挂在 <video> 上:遮罩 / 标题层盖在
                // 视频上面,指针命中的是它们,<video> 自己收不到 mouseenter
                // (2026-09-09 生产验收当场踩的)。
                const hoverPlay =
                  media?.mediaType === 'video' && Boolean(media.poster);
                return (
                  <button
                    key={entry.slug}
                    type="button"
                    className="oa-recommended-card"
                    data-selected={selected.includes(entry.slug)}
                    aria-pressed={selected.includes(entry.slug)}
                    disabled={entry.available === false}
                    onClick={() => pick(entry)}
                    onMouseEnter={
                      hoverPlay
                        ? (event) => {
                            void event.currentTarget
                              .querySelector('video')
                              ?.play()
                              .catch(() => {});
                          }
                        : undefined
                    }
                    onMouseLeave={
                      hoverPlay
                        ? (event) =>
                            event.currentTarget.querySelector('video')?.pause()
                        : undefined
                    }
                  >
                    <span className="oa-recommended-media">
                      {media?.mediaType === 'video' ? (
                        // poster、hover 才 play、离开 pause,preload=metadata。
                        // 没配 poster 的素材(图片面三卡待补)沿用自动播,
                        // 否则静止态是一块黑。
                        <video
                          src={media.src}
                          poster={media.poster}
                          autoPlay={!media.poster}
                          muted
                          loop
                          playsInline
                          preload={media.poster ? 'metadata' : 'auto'}
                        />
                      ) : media ? (
                        <img src={media.src} alt="" />
                      ) : (
                        // 无展示素材的推荐位给渐变底,不渲染纯黑裸卡。
                        <span className="oa-recommended-fallback" aria-hidden />
                      )}
                      <span className="oa-recommended-shade" aria-hidden />
                      <span className="oa-recommended-title">{entry.name}</span>
                      <span className="oa-recommended-copy">
                        {entry.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {/* 三卡 926 宽,面板最宽 800:右箭头常在,一次滚一张。 */}
            <button
              type="button"
              className="oa-recommended-arrow"
              aria-label={formCopy('Scroll right')}
              onClick={() =>
                stripRef.current?.scrollBy({
                  left: RECOMMENDED_CARD_STEP,
                  behavior: 'smooth',
                })
              }
            >
              <OaChevronRight size={16} />
            </button>
          </div>
        </section>
      )}

      <section className="oa-lower">
        {full && (
          <div className="oa-toolbar">
            <div role="tablist" aria-label={formCopy('Model groups')}>
              <span
                className="oa-chip oa-chip-all"
                role="tab"
                aria-selected="true"
              >
                {formCopy('All models')}
              </span>
            </div>
            <span className="oa-toolbar-spacer" />
            <FilterDropdown
              label={formCopy('All providers')}
              options={menus?.providers ?? ['All providers']}
              value={vendor}
              onChange={setVendor}
            />
            <FilterDropdown
              label={formCopy('All features')}
              options={menus?.features ?? ['All features']}
              value={feature}
              onChange={setFeature}
              withIcons
            />
            <SearchChip query={query} onChange={setQuery} />
          </div>
        )}

        <div className={`oa-list${full ? '' : 'oa-list-simple'}`} ref={listRef}>
          {rows.length === 0 && !showAuto ? (
            <p className="oa-empty">
              {formCopy('No model matches that search.')}
            </p>
          ) : (
            <>
              {showAuto && (
                <button
                  type="button"
                  data-testid="model-row"
                  data-slug={AUTO_MODEL_SLUG}
                  className="oa-model-row"
                  data-selected={selected.includes(AUTO_MODEL_SLUG)}
                  aria-pressed={selected.includes(AUTO_MODEL_SLUG)}
                  onClick={() => onSelect(AUTO_MODEL_SLUG)}
                >
                  <span className="oa-model-main">
                    <span className="oa-model-icon oa-auto-icon">
                      <Layers size={18} />
                    </span>
                    <span className="oa-model-copy">
                      <span className="oa-model-name-line">
                        <span className="oa-model-name">
                          {formCopy('Auto')}
                        </span>
                      </span>
                      <span className="oa-model-description">
                        {AUTO_TAGLINE}
                      </span>
                    </span>
                  </span>
                </button>
              )}
              {rows.map((entry) => {
                const checked = selected.includes(entry.slug);
                const disabled =
                  entry.available === false ||
                  (multi && !checked && selected.length >= MAX_MULTI);
                return (
                  <ModelRow
                    key={entry.slug}
                    entry={entry}
                    multi={multi}
                    checked={checked}
                    disabled={disabled}
                    showChips={full && !isMobile}
                    onClick={() => pick(entry)}
                  />
                );
              })}
            </>
          )}
        </div>
      </section>
    </div>
  );
  if (isMobile) {
    return (
      <Dialog.Root
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="oa-model-overlay" />
          <Dialog.Content
            asChild
            aria-describedby={undefined}
            onEscapeKeyDown={(event) => {
              if (dialogRef.current?.querySelector('.oa-filter-menu'))
                event.preventDefault();
            }}
          >
            {content}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }
  return (
    <>
      <div className="oa-model-overlay" aria-hidden="true" onClick={onClose} />
      {content}
    </>
  );
}

function ModelRow({
  entry,
  multi,
  checked,
  disabled,
  showChips,
  onClick,
}: {
  entry: SelectorEntry;
  multi: boolean;
  checked: boolean;
  disabled: boolean;
  showChips: boolean;
  onClick: () => void;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      data-testid="model-row"
      data-slug={entry.slug}
      className="oa-model-row"
      disabled={disabled}
      data-selected={checked}
      aria-pressed={checked}
      onClick={onClick}
    >
      <span className="oa-model-main">
        {multi && (
          <span
            className="oa-checkbox"
            data-checked={checked}
            aria-hidden="true"
          >
            {checked && <Check size={11} />}
          </span>
        )}
        <ModelBrandIcon
          slug={entry.slug}
          provider={entry.provider}
          name={entry.name}
          // 面板行图标覆盖(LQW-71:lip-sync 的 Omni 行挂 Cube);缺省按品牌。
          icon={entry.panelIcon}
          className="oa-model-icon"
        />
        <span className="oa-model-copy">
          <span className="oa-model-name-line">
            <span className="oa-model-name">{entry.name}</span>
            {entry.flags.map((flag) => (
              <span
                key={flag}
                className={`oa-flag oa-flag-${flag.toLowerCase()}`}
              >
                {flag}
              </span>
            ))}
            {entry.available === false && (
              <span className="oa-tag oa-unavailable">
                {formCopy('Unavailable')}
              </span>
            )}
          </span>
          <span className="oa-model-description">{entry.description}</span>
        </span>
      </span>
      {showChips && entry.chips.length > 0 && (
        <span className="oa-model-chips">
          {entry.chips.map((chip) => (
            <span
              key={chip.label}
              className="oa-tag"
              data-chip=""
              data-icon={chip.icon}
            >
              <ChipIcon icon={chip.icon} />
              {chip.label}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}
