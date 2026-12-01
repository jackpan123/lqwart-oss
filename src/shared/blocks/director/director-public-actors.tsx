'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Eye,
  Loader2,
  Play,
  SlidersHorizontal,
  Square,
  Star,
  X,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';

import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import {
  ACTOR_TAXONOMY,
  filterPublicActors,
  type PublicActor,
  type PublicActorOutfit,
} from '@/shared/contracts/director-public-actors';
import { cn } from '@/shared/lib/utils';

import { useDirectorStudioT } from './director-studio-i18n';

const GROUPS = [
  ['gender', 'age_group', 'temperament', 'species'],
  ['body_type', 'height', 'skin_tone'],
  ['hair_length', 'hair_color'],
];
export function DirectorPublicActors({
  query,
  favorites,
  onlyFavorites,
  onToggleFavorites,
  toggleFavorite,
  onUse,
  onDetailChange,
}: {
  query: string;
  favorites: string[];
  onlyFavorites: boolean;
  onToggleFavorites: () => void;
  toggleFavorite: (id: string) => void;
  onUse: (entity: CreativeEntity) => Promise<void>;
  onDetailChange: (open: boolean) => void;
}) {
  const t = useDirectorStudioT();
  const locale = useLocale();
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [group, setGroup] = useState(0);
  const [actor, setActor] = useState<PublicActor | null>(null);
  const [outfitIndex, setOutfitIndex] = useState(0);
  const [imagePage, setImagePage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const importing = useRef(false);
  const name = (item: { name: string; names?: Record<string, string> }) =>
    item.names?.[locale] || item.name;
  const results = filterPublicActors(query, filters).filter(
    (a) => !onlyFavorites || favorites.includes(`actor:${a.id}`)
  );
  const outfit = actor?.outfits[outfitIndex];
  useEffect(() => {
    onDetailChange(!!actor || filterOpen);
    return () => onDetailChange(false);
  }, [actor, filterOpen, onDetailChange]);
  useEffect(() => () => audio.current?.pause(), []);
  useEffect(() => {
    if (!actor && !filterOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      audio.current?.pause();
      setPlaying(false);
      setActor(null);
      setFilterOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [actor, filterOpen]);
  function selectActor(value: PublicActor) {
    audio.current?.pause();
    setPlaying(false);
    setActor(value);
    setOutfitIndex(0);
    setImagePage(0);
  }
  async function useActor(value: PublicActor, look: PublicActorOutfit) {
    if (importing.current) return;
    importing.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/director/public-actors/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorId: value.id, outfitId: look.id }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error();
      await onUse(body.data);
    } catch {
      toast.error(t('assetLibrary.saveError'));
    } finally {
      setBusy(false);
      importing.current = false;
    }
  }
  async function preview() {
    if (!actor?.voicePreview) return;
    audio.current?.pause();
    if (playing) {
      setPlaying(false);
      return;
    }
    const player = new Audio(actor.voicePreview);
    audio.current = player;
    player.onended = () => setPlaying(false);
    player.onerror = () => {
      setPlaying(false);
      toast.error(t('assetLibrary.previewError'));
    };
    try {
      await player.play();
      setPlaying(true);
    } catch {
      toast.error(t('assetLibrary.previewError'));
    }
  }
  const control =
    'h-9 rounded-xl border border-white/10 bg-[#222] px-3 text-xs';
  return (
    <>
      <div className="my-4 flex items-center gap-2">
        {['era_category', 'cultural_region'].map((key) => (
          <select
            key={key}
            aria-label={t(`publicActors.${key}`)}
            className={control}
            value={filters[key]?.[0] || ''}
            onChange={(e) =>
              setFilters({
                ...filters,
                [key]: e.target.value ? [e.target.value] : [],
              })
            }
          >
            <option value="">{t(`publicActors.${key}`)}</option>
            {ACTOR_TAXONOMY.find((d) => d.code === key)?.options.map((o) => (
              <option key={o.code} value={o.code}>
                {name(o)}
              </option>
            ))}
          </select>
        ))}
        <button
          type="button"
          className={`${control} ml-auto`}
          aria-label={t('assetLibrary.filters')}
          aria-expanded={filterOpen}
          onClick={() => {
            setDraft(filters);
            setFilterOpen(true);
          }}
        >
          <SlidersHorizontal size={16} />
        </button>
        <button
          type="button"
          onClick={onToggleFavorites}
          aria-label={t('assetLibrary.favorites')}
          aria-pressed={onlyFavorites}
          className={control}
        >
          <Star
            size={16}
            className={onlyFavorites ? 'fill-[#b5f84a] text-[#b5f84a]' : ''}
          />
        </button>
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        data-testid="public-actor-grid"
      >
        <div className="grid grid-cols-3 gap-3">
          {results.map((a) => (
            <div
              key={a.id}
              className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-[#252525]"
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => void useActor(a, a.outfits[0])}
                aria-label={`${t('assetLibrary.use')} ${name(a)}`}
                className="size-full text-left"
              >
                <img
                  src={a.outfits[0].images.portrait}
                  alt={name(a)}
                  loading="lazy"
                  className="size-full object-cover"
                />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-3 pt-8 pb-2 text-xs">
                  {name(a)}
                </span>
              </button>
              <button
                type="button"
                aria-label={`${t('publicActors.preview')} ${name(a)}`}
                onClick={() => selectActor(a)}
                className="absolute top-2 right-10 rounded-full bg-black/50 p-1.5 opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                <Eye size={14} />
              </button>
              <button
                type="button"
                aria-label={`${t('assetLibrary.favorite')} ${name(a)}`}
                aria-pressed={favorites.includes(`actor:${a.id}`)}
                onClick={() => toggleFavorite(`actor:${a.id}`)}
                className="absolute top-2 right-2 rounded-full bg-black/50 p-1.5 opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                <Star
                  size={14}
                  className={
                    favorites.includes(`actor:${a.id}`)
                      ? 'fill-[#b5f84a] text-[#b5f84a]'
                      : ''
                  }
                />
              </button>
            </div>
          ))}
        </div>
        {!results.length && (
          <p className="p-6 text-center text-sm text-[#888]">
            {t('assetLibrary.empty')}
          </p>
        )}
      </div>
      {filterOpen && (
        <div
          role="dialog"
          aria-label={t('publicActors.advanced')}
          className="absolute inset-0 z-10 flex flex-col rounded-[26px] bg-[#1a1a1a] p-5"
        >
          <div className="flex justify-between">
            <h2>{t('publicActors.advanced')}</h2>
            <button
              type="button"
              aria-label={t('assetLibrary.close')}
              onClick={() => setFilterOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          <div role="tablist" className="my-4 flex gap-4">
            {['basic', 'appearance', 'hair'].map((g, i) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={group === i}
                onClick={() => setGroup(i)}
                className={cn('text-sm', group !== i && 'text-[#777]')}
              >
                {t(`publicActors.${g}`)}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-auto">
            {GROUPS[group].map((key) => {
              const dimension = ACTOR_TAXONOMY.find((d) => d.code === key);
              return (
                dimension && (
                  <fieldset key={key}>
                    <legend className="mb-2 text-sm">{name(dimension)}</legend>
                    <div className="flex flex-wrap gap-2">
                      {dimension.options.map((o) => (
                        <button
                          key={o.code}
                          type="button"
                          role="checkbox"
                          aria-checked={draft[key]?.includes(o.code) || false}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              [key]: draft[key]?.includes(o.code)
                                ? draft[key].filter((v) => v !== o.code)
                                : [...(draft[key] || []), o.code],
                            })
                          }
                          className={cn(
                            control,
                            draft[key]?.includes(o.code) &&
                              'border-[#b5f84a] text-[#b5f84a]'
                          )}
                        >
                          {name(o)}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )
              );
            })}
          </div>
          <div className="mt-4 flex justify-between">
            <button type="button" onClick={() => setDraft({})}>
              {t('publicActors.clear')}
            </button>
            <button
              type="button"
              className="rounded-full bg-[#b5f84a] px-6 py-2 text-black"
              onClick={() => {
                setFilters(draft);
                setFilterOpen(false);
              }}
            >
              {t('publicActors.confirm')}
            </button>
          </div>
        </div>
      )}
      {actor && outfit && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-6"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) {
              e.stopPropagation();
              setActor(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={name(actor)}
            className="flex max-h-[90vh] w-[1120px] max-w-full flex-col rounded-[24px] border border-white/10 bg-[#191919] p-6"
          >
            <div className="mb-5 flex justify-between">
              <h2 className="text-lg">{name(actor)}</h2>
              <button
                type="button"
                disabled={busy}
                aria-label={t('assetLibrary.close')}
                onClick={() => {
                  audio.current?.pause();
                  setPlaying(false);
                  setActor(null);
                }}
              >
                <X size={20} />
              </button>
            </div>
            <div className="relative grid min-h-0 grid-cols-3 gap-3 overflow-auto">
              {(imagePage === 0
                ? ['portrait', 'expressionSheet', 'threeView']
                : ['fullBody', 'headshot']
              )
                .filter((k) => outfit.images[k])
                .map((k) => (
                  <img
                    key={`${outfit.id}:${k}`}
                    src={outfit.images[k]}
                    alt={t(`publicActors.${k}`)}
                    className="aspect-[3/4] max-h-[45vh] w-full rounded-xl bg-black object-contain"
                  />
                ))}
              <button
                type="button"
                aria-label={t('publicActors.nextImages')}
                onClick={() => setImagePage(imagePage ? 0 : 1)}
                className="absolute top-1/2 right-2 rounded-full bg-black/70 p-2"
              >
                <ChevronRight />
              </button>
            </div>
            <div className="my-4 flex items-center gap-3">
              <div
                role="tablist"
                aria-label={t('publicActors.outfits')}
                className="flex gap-2"
              >
                {actor.outfits.map((o, i) => (
                  <button
                    key={o.id}
                    type="button"
                    role="tab"
                    aria-selected={i === outfitIndex}
                    onClick={() => {
                      setOutfitIndex(i);
                      setImagePage(0);
                    }}
                    className={cn(
                      control,
                      i === outfitIndex && 'border-white/60 bg-white/10'
                    )}
                  >
                    {t('publicActors.outfit', { n: i + 1 })}
                  </button>
                ))}
              </div>
              {actor.voicePreview && (
                <button
                  type="button"
                  onClick={() => void preview()}
                  aria-label={t('publicActors.playVoice')}
                  className="ml-auto flex items-center gap-2 text-xs"
                >
                  {playing ? <Square size={16} /> : <Play size={16} />}{' '}
                  {t('publicActors.voice')}
                </button>
              )}
              <button
                type="button"
                onClick={() => toggleFavorite(`actor:${actor.id}`)}
                aria-label={t('assetLibrary.favorites')}
                aria-pressed={favorites.includes(`actor:${actor.id}`)}
              >
                <Star
                  size={18}
                  className={
                    favorites.includes(`actor:${actor.id}`)
                      ? 'fill-[#b5f84a] text-[#b5f84a]'
                      : ''
                  }
                />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void useActor(actor, outfit)}
                className="rounded-full bg-[#b5f84a] px-8 py-2 text-black"
              >
                {busy ? (
                  <Loader2 className="animate-spin" size={18} />
                ) : (
                  t('assetLibrary.use')
                )}
              </button>
            </div>
            <div
              role="listbox"
              aria-label={t('publicActors.switchActor')}
              className="flex shrink-0 gap-2 overflow-x-auto"
            >
              {results.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="option"
                  aria-selected={a.id === actor.id}
                  aria-label={name(a)}
                  onClick={() => selectActor(a)}
                  className={cn(
                    'w-20 shrink-0 overflow-hidden rounded-lg border text-xs',
                    a.id === actor.id
                      ? 'border-[#b5f84a]'
                      : 'border-transparent'
                  )}
                >
                  <img
                    loading="lazy"
                    src={a.outfits[0].images.portrait}
                    alt=""
                    className="h-16 w-full object-cover"
                  />
                  <span className="block truncate p-1">{name(a)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
