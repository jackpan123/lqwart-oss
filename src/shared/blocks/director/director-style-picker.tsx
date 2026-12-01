'use client';

/**
 * 最近使用」、分类 chip(漫剧/真人剧/3D/国风/2D/Q版/游戏/日漫/欧美/韩流)、
 * 搜索框;风格卡 = 示例图(悬停换第二张)+ Hot/New 角标 + 名称,卡下作者与
 * 使用量。示例图在我们的 R2(director-styles.ts 头注)。
 */
import { useMemo, useState } from 'react';
import { Check, Play, Search, X } from 'lucide-react';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DIRECTOR_STYLE_CATEGORIES,
  DIRECTOR_STYLES,
  type DirectorStyle,
  type DirectorStyleCategory,
} from '@/shared/contracts/director-styles';

import { useDirectorStudioT } from './director-studio-i18n';

const RECENT_KEY = 'lqwart:director:recent-styles';

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function rememberRecent(id: string) {
  try {
    const next = [id, ...readRecent().filter((item) => item !== id)].slice(
      0,
      24
    );
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* 浏览器存储不可用时只是没有「最近使用」。 */
  }
}

function StyleCard({
  style,
  selected,
  onPick,
}: {
  style: DirectorStyle;
  selected: boolean;
  onPick: () => void;
}) {
  const t = useDirectorStudioT();
  const [hover, setHover] = useState(false);
  const key = (hover && style.images[1]) || style.images[0];
  const src = key ? assetUrl(key) : null;
  return (
    <button
      type="button"
      onClick={onPick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      aria-pressed={selected}
      className="flex flex-col text-left"
    >
      <span
        className={`relative block aspect-[3/4] w-full overflow-hidden rounded-[12px] bg-white/[0.04] ${
          selected ? 'ring-2 ring-[#fb23c2]' : ''
        }`}
      >
        {src ? (
          <img
            src={src}
            alt={style.name}
            loading="lazy"
            draggable={false}
            className="h-full w-full object-cover"
          />
        ) : null}
        {style.badge ? (
          <span
            className={`absolute top-2 left-2 rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold text-white ${
              style.badge === 'hot' ? 'bg-[#fb23c2]' : 'bg-[#8b5cf6]'
            }`}
          >
            {style.badge === 'hot' ? 'Hot' : 'New'}
          </span>
        ) : null}
        {selected ? (
          <span className="absolute top-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">
            <Check size={11} />
            {t('styleLibrary.selected')}
          </span>
        ) : null}
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pt-6 pb-2 text-[14px] font-semibold text-white">
          {style.name}
        </span>
      </span>
      <span className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-white/45">
        <span className="min-w-0 truncate">{style.author}</span>
        <span className="flex shrink-0 items-center gap-0.5">
          <Play size={10} />
          {style.uses}
        </span>
      </span>
    </button>
  );
}

export function DirectorStylePicker({
  open,
  value,
  onOpenChange,
  onChange,
}: {
  open: boolean;
  value: string | null;
  onOpenChange: (open: boolean) => void;
  onChange: (styleId: string | null) => void;
}) {
  const t = useDirectorStudioT();
  const [tab, setTab] = useState<'all' | 'recent'>('all');
  const [category, setCategory] = useState<DirectorStyleCategory | null>(null);
  const [query, setQuery] = useState('');

  const styles = useMemo(() => {
    const base =
      tab === 'recent'
        ? readRecent()
            .map((id) => DIRECTOR_STYLES.find((style) => style.id === id))
            .filter((style): style is DirectorStyle => Boolean(style))
        : DIRECTOR_STYLES;
    const q = query.trim().toLowerCase();
    return base.filter(
      (style) =>
        (!category || style.categories.includes(category)) &&
        (!q ||
          style.name.toLowerCase().includes(q) ||
          style.author.toLowerCase().includes(q))
    );
    // readRecent 每次打开重读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, category, query, open]);

  const pick = (id: string | null) => {
    if (id) rememberRecent(id);
    onChange(id);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(860px,calc(100vh-48px))] w-[calc(100vw-32px)] max-w-[1680px] flex-col gap-0 rounded-[20px] border-white/10 bg-[#161616] p-0 text-white sm:max-w-[1680px]"
      >
        <div className="flex flex-wrap items-center gap-6 px-6 pt-5">
          <DialogTitle className="sr-only">{t('styleLibrary.all')}</DialogTitle>
          {(['all', 'recent'] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={`text-[16px] ${tab === key ? 'font-bold text-white' : 'text-white/45 hover:text-white'}`}
            >
              {t(`styleLibrary.${key}`)}
            </button>
          ))}
          <span className="flex-1" />
          <label className="flex h-9 w-[260px] items-center gap-2 rounded-full bg-white/[0.06] px-3">
            <Search size={14} className="text-white/40" />
            <input
              aria-label={t('styleLibrary.search')}
              placeholder={t('styleLibrary.search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-white/35"
            />
          </label>
          <button
            type="button"
            aria-label={t('styleLibrary.close')}
            onClick={() => onOpenChange(false)}
            className="flex size-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/15"
          >
            <X size={15} />
          </button>
        </div>
        <div className="flex flex-wrap gap-2 px-6 pt-4">
          <button
            type="button"
            aria-pressed={value === null}
            onClick={() => pick(null)}
            className={`h-8 rounded-[8px] border px-3 text-[12px] ${value === null ? 'border-white/60 text-white' : 'border-white/15 text-white/60 hover:text-white'}`}
          >
            {t('styleLibrary.none')}
          </button>
          {DIRECTOR_STYLE_CATEGORIES.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={category === key}
              onClick={() => setCategory(category === key ? null : key)}
              className={`h-8 rounded-[8px] border px-3 text-[12px] ${category === key ? 'border-white/60 bg-white/10 text-white' : 'border-white/15 text-white/60 hover:text-white'}`}
            >
              {t(`entry.styles.${key}`)}
            </button>
          ))}
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {styles.length === 0 ? (
            <p className="m-0 py-16 text-center text-[13px] text-white/45">
              {t('styleLibrary.empty')}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
              {styles.map((style) => (
                <StyleCard
                  key={style.id}
                  style={style}
                  selected={style.id === value}
                  onPick={() => pick(style.id)}
                />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
