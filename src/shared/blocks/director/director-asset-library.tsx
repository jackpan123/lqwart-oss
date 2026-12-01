'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Filter,
  Loader2,
  Play,
  Search,
  Square,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import type { AgentComposerToolbarApi } from '@/shared/blocks/agent-chat/composer';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import { cn } from '@/shared/lib/utils';

import { DirectorPublicActors } from './director-public-actors';
import { useDirectorStudioT } from './director-studio-i18n';
import {
  DIRECTOR_VOICE_TAXONOMY,
  directorVoiceCatalog,
  matchesVoiceFilters,
  type VoiceCatalogFilters,
} from './director-voice-catalog';
import { DirectorVoiceFilters } from './director-voice-filters';
import { ImportMediaDialog, type ImportMediaItem } from './import-media-dialog';
import { notifyStoryEntitiesChanged } from './use-story-entities';

type Category = 'character' | 'world' | 'object';
type ImportRow = {
  item: ImportMediaItem;
  name: string;
  entityId?: string;
  done?: boolean;
};
const FAVORITES_KEY = 'lqwart:director:asset-favorites';
const RECENT_KEY = 'lqwart:director:recent-voices';

async function request(url: string, body?: unknown, method = 'POST') {
  const res = await fetch(
    url,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
  );
  const payload = await res.json();
  if (!res.ok || !payload.success)
    throw new Error(payload.error?.message || 'Request failed');
  return payload.data;
}

/** Reuses owned assets and existing voice previews; never starts generation. */
export function DirectorAssetLibrary({
  storyId,
  api,
  anchor,
  onClose,
}: {
  storyId: string;
  api: AgentComposerToolbarApi;
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const t = useDirectorStudioT();
  const locale = useLocale();
  const [voiceSource, setVoiceSource] = useState<'public' | 'connected'>(
    'public'
  );
  const [voiceFilters, setVoiceFilters] = useState<VoiceCatalogFilters>({});
  const accent =
    voiceFilters.languages?.length === 1 ? voiceFilters.languages[0] : '';
  const useCase =
    voiceFilters.use_cases?.length === 1 ? voiceFilters.use_cases[0] : '';
  const setAccent = (value: string) =>
    setVoiceFilters((current) => ({
      ...current,
      languages: value ? [value] : [],
      accent: [],
    }));
  const setUseCase = (value: string) =>
    setVoiceFilters((current) => ({
      ...current,
      use_cases: value ? [value] : [],
    }));
  const DIRECTOR_VOICES = directorVoiceCatalog(locale, voiceSource);
  const voiceLabel = (dimension: string, code: string) => {
    const names = DIRECTOR_VOICE_TAXONOMY.find(
      (d) =>
        d.code === (dimension === 'voice_types' ? 'voice_styles' : dimension)
    )?.options.find((o) => o.code === code)?.nameI18n as
      | Record<string, string>
      | undefined;
    return names?.[locale] || names?.zh || code;
  };
  const root = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [actorDetailOpen, setActorDetailOpen] = useState(false);
  const [tab, setTab] = useState<'assets' | 'actors' | 'voices'>('assets');
  const [category, setCategory] = useState<Category>('character');
  const [query, setQuery] = useState('');
  const [entities, setEntities] = useState<CreativeEntity[]>([]);
  const [storyIds, setStoryIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [imports, setImports] = useState<ImportRow[]>([]);
  const importsRef = useRef<ImportRow[]>([]);
  const [importCategory, setImportCategory] = useState<Category>('character');
  const [targetCharacter, setTargetCharacter] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [onlyRecent, setOnlyRecent] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [playing, setPlaying] = useState('');
  const [position, setPosition] = useState({ left: 20, bottom: 74 });

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const [global, local] = await Promise.all([
        request('/api/creative-entities'),
        request(`/api/director/stories/${storyId}/entities`),
      ]);
      const own = local.entities as CreativeEntity[];
      setStoryIds(own.map((e) => e.id));
      setEntities([
        ...new Map([...global.entities, ...own].map((e) => [e.id, e])).values(),
      ] as CreativeEntity[]);
    } catch {
      setError(t('assetLibrary.loadError'));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
  }, [storyId]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
      if (Array.isArray(saved))
        setFavorites(saved.filter((x) => typeof x === 'string'));
    } catch {
      /* local favorites are optional */
    }
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      if (Array.isArray(saved))
        setRecent(saved.filter((x) => typeof x === 'string'));
    } catch {}
    return () => {
      audio.current?.pause();
    };
  }, []);
  useEffect(() => {
    const place = () => {
      const rect = anchor?.getBoundingClientRect();
      setPosition({
        left: Math.max(
          16,
          Math.min((rect?.left ?? 36) - 16, window.innerWidth - 656)
        ),
        bottom: Math.max(
          16,
          Math.min(
            window.innerHeight - (rect?.top ?? window.innerHeight - 64) + 8,
            window.innerHeight - 240
          )
        ),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (
        busy ||
        actorDetailOpen ||
        filtersOpen ||
        importOpen ||
        imports.length
      )
        return;
      if (
        e.target instanceof Node &&
        !root.current?.contains(e.target) &&
        !anchor?.contains(e.target)
      )
        onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !busy &&
        !actorDetailOpen &&
        !filtersOpen &&
        !importOpen &&
        !imports.length
      )
        onClose();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', key);
    };
  }, [
    onClose,
    anchor,
    busy,
    actorDetailOpen,
    filtersOpen,
    importOpen,
    imports.length,
  ]);

  function toggleFavorite(id: string) {
    const next = favorites.includes(id)
      ? favorites.filter((x) => x !== id)
      : [...favorites, id];
    setFavorites(next);
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    } catch {
      /* optional */
    }
  }
  async function useEntity(entity: CreativeEntity) {
    setBusy(true);
    try {
      if (!storyIds.includes(entity.id))
        await request(`/api/director/stories/${storyId}/entities`, {
          entityId: entity.id,
        });
      notifyStoryEntitiesChanged(storyId);
      api.insertReference?.({
        kind: 'entity',
        id: entity.id,
        label: entity.name,
      });
      onClose();
    } catch {
      toast.error(t('assetLibrary.saveError'));
    } finally {
      setBusy(false);
    }
  }
  function stageImport(items: ImportMediaItem[]) {
    if (items.some((item) => item.type !== 'image')) {
      toast.error(t('assetLibrary.imagesOnly'));
      throw new Error(t('assetLibrary.imagesOnly'));
    }
    const rows = items.map((item, i) => ({
      item,
      name: `${t(`assetLibrary.${category}`)} ${i + 1}`,
    }));
    setImportCategory(category);
    importsRef.current = rows;
    setImports(rows);
    setImportOpen(false);
  }
  async function saveImports() {
    setBusy(true);
    try {
      // Keep successful IDs on partial failure so retry never duplicates an entity.
      for (const row of importsRef.current) {
        if (row.done) continue;
        if (!row.entityId) {
          const entity = await request('/api/creative-entities', {
            kind: importCategory,
            name: row.name.trim(),
            refs: [row.item.url],
            thumbUrl: row.item.url,
          });
          row.entityId = entity.id;
        }
        await request(`/api/director/stories/${storyId}/entities`, {
          entityId: row.entityId,
        });
        row.done = true;
        notifyStoryEntitiesChanged(storyId);
      }
      importsRef.current = [];
      setImports([]);
      await reload();
      toast.success(t('assetLibrary.saved'));
    } catch {
      setImports([...importsRef.current]);
      toast.error(t('assetLibrary.saveError'));
    } finally {
      setBusy(false);
    }
  }
  function rememberVoice(id: string) {
    setRecent((previous) => {
      const next = [id, ...previous.filter((item) => item !== id)].slice(0, 80);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }
  async function bindVoice(id: string, name: string) {
    if (!targetCharacter) return;
    setBusy(true);
    try {
      await request(
        `/api/creative-entities/${targetCharacter}`,
        { voiceId: id, voiceName: name, voiceAssetId: null },
        'PATCH'
      );
      notifyStoryEntitiesChanged(storyId);
      await reload();
      rememberVoice(id);
      toast.success(t('assetLibrary.voiceSaved'));
    } catch {
      toast.error(t('assetLibrary.saveError'));
    } finally {
      setBusy(false);
    }
  }
  async function preview(id: string, url: string) {
    audio.current?.pause();
    if (playing === id) {
      setPlaying('');
      return;
    }
    const player = new Audio(url);
    audio.current = player;
    setPlaying(id);
    player.onended = () => setPlaying('');
    player.onerror = () => {
      setPlaying('');
      toast.error(t('assetLibrary.previewError'));
    };
    try {
      await player.play();
      rememberVoice(id);
    } catch {
      setPlaying('');
      toast.error(t('assetLibrary.previewError'));
    }
  }
  const matchesCategory = (e: CreativeEntity, kind: Category) =>
    kind === 'world'
      ? ['world', 'background'].includes(e.kind)
      : e.kind === kind;
  const filtered = entities.filter(
    (e) =>
      (tab === 'actors'
        ? e.kind === 'character'
        : matchesCategory(e, category)) &&
      `${e.name} ${e.description ?? ''}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()) &&
      (!onlyFavorites || favorites.includes(e.id))
  );
  const characters = entities.filter(
    (e) => e.kind === 'character' && storyIds.includes(e.id)
  );
  const voices = DIRECTOR_VOICES.filter(
    (v) =>
      `${v.name} ${v.id} ${v.tags.join(' ')}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()) &&
      (!onlyRecent || recent.includes(v.id)) &&
      matchesVoiceFilters(v, voiceFilters) &&
      (!onlyFavorites || favorites.includes(v.id))
  );
  const selectClass =
    'h-9 min-w-0 rounded-xl border border-white/10 bg-[#222] px-2 text-xs text-[#bbb]';
  return createPortal(
    <>
      <div
        ref={root}
        role="dialog"
        aria-label={t('assetLibrary.title')}
        style={position}
        className="fixed z-[65] flex h-[660px] max-h-[calc(100vh-110px)] w-[640px] max-w-[calc(100vw-32px)] flex-col rounded-[26px] border border-white/10 bg-[#1a1a1a] p-5 text-[#ddd] shadow-2xl"
      >
        <div className="flex shrink-0 items-center gap-5">
          <div role="tablist" className="flex gap-5">
            {(['assets', 'actors', 'voices'] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => {
                  setTab(key);
                  setQuery('');
                }}
                className={cn(
                  'text-base font-medium',
                  tab === key ? 'text-white' : 'text-[#707070]'
                )}
              >
                {t(`assetLibrary.${key}`)}
              </button>
            ))}
          </div>
          <label className="ml-auto flex min-w-0 items-center gap-2 rounded-full border border-white/10 px-3 py-1.5">
            <input
              aria-label={t('assetLibrary.search')}
              placeholder={t(`assetLibrary.search_${tab}`)}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-24 min-w-0 bg-transparent text-xs outline-none"
            />
            <Search size={14} />
          </label>
          <button
            type="button"
            aria-label={t('assetLibrary.close')}
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div
          className={cn(
            'my-4 flex shrink-0 items-center gap-2',
            tab === 'actors' && 'hidden'
          )}
        >
          {tab === 'assets' ? (
            (['character', 'world', 'object'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setCategory(kind)}
                className={cn(
                  selectClass,
                  category === kind && 'bg-[#303030] text-white'
                )}
              >
                {t(`assetLibrary.${kind}`)} (
                {entities.filter((e) => matchesCategory(e, kind)).length})
              </button>
            ))
          ) : tab === 'actors' ? (
            <span className="text-xs text-[#888]">
              {t('publicActors.catalog')}
            </span>
          ) : (
            <>
              <select
                aria-label={t('assetLibrary.language')}
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                className={selectClass}
              >
                <option value="">{t('assetLibrary.language')}</option>
                {[...new Set(DIRECTOR_VOICES.map((v) => v.accent))]
                  .filter(Boolean)
                  .sort()
                  .map((a) => (
                    <option key={a} value={a}>
                      {voiceLabel('languages', a)}
                    </option>
                  ))}
              </select>
              <select
                aria-label={t('assetLibrary.useCases')}
                value={useCase}
                onChange={(e) => setUseCase(e.target.value)}
                className={selectClass}
              >
                <option value="">{t('assetLibrary.useCases')}</option>
                {[...new Set(DIRECTOR_VOICES.flatMap((v) => v.useCases))]
                  .filter(Boolean)
                  .sort()
                  .map((item) => (
                    <option key={item} value={item}>
                      {voiceLabel('use_cases', item)}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                aria-pressed={onlyRecent}
                onClick={() => setOnlyRecent(!onlyRecent)}
                className={cn(
                  selectClass,
                  onlyRecent && 'bg-[#303030] text-white'
                )}
              >
                {t('assetLibrary.recent')}
              </button>
            </>
          )}
          <button
            type="button"
            aria-label={t('assetLibrary.favorites')}
            aria-pressed={onlyFavorites}
            onClick={() => setOnlyFavorites(!onlyFavorites)}
            className="ml-auto p-2"
          >
            <Star
              size={16}
              className={onlyFavorites ? 'fill-[#b5f84a] text-[#b5f84a]' : ''}
            />
          </button>
          {tab === 'voices' ? (
            <button
              type="button"
              aria-label={t('assetLibrary.filters')}
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(!filtersOpen)}
              className="p-2"
            >
              <Filter size={16} />
            </button>
          ) : null}
        </div>
        {error ? (
          <div role="alert" className="p-4 text-sm text-red-300">
            {error}{' '}
            <button type="button" onClick={() => void reload()}>
              {t('assetLibrary.retry')}
            </button>
          </div>
        ) : null}
        {tab === 'actors' ? (
          <DirectorPublicActors
            query={query}
            favorites={favorites}
            onlyFavorites={onlyFavorites}
            onToggleFavorites={() => setOnlyFavorites(!onlyFavorites)}
            toggleFavorite={toggleFavorite}
            onUse={useEntity}
            onDetailChange={setActorDetailOpen}
          />
        ) : loading ? (
          <Loader2 className="mx-auto my-8 animate-spin" />
        ) : tab === 'voices' ? (
          <>
            {filtersOpen ? (
              <DirectorVoiceFilters
                key={voiceSource}
                value={voiceFilters}
                connectedVoices={
                  voiceSource === 'connected' ? DIRECTOR_VOICES : undefined
                }
                anchor={root.current}
                onClose={() => setFiltersOpen(false)}
                onConfirm={(value) => {
                  setVoiceFilters(value);
                  setFiltersOpen(false);
                }}
              >
                <div className="mb-3 flex items-center gap-2 text-xs">
                  <select
                    aria-label={t('voiceCatalog.source')}
                    value={voiceSource}
                    onChange={(e) => {
                      setVoiceSource(e.target.value as 'public' | 'connected');
                      setVoiceFilters({});
                    }}
                    className={selectClass}
                  >
                    <option value="public">{t('voiceCatalog.public')}</option>
                    <option value="connected">
                      {t('voiceCatalog.connected')}
                    </option>
                  </select>
                  <span className="text-[#888]">{voices.length}</span>
                </div>
                <label className="mb-3 flex items-center gap-2 text-xs">
                  {t('assetLibrary.bindTo')}
                  <select
                    aria-label={t('assetLibrary.bindTo')}
                    value={targetCharacter}
                    onChange={(e) => setTargetCharacter(e.target.value)}
                    className={cn(selectClass, 'flex-1')}
                  >
                    <option value="">
                      {t('assetLibrary.chooseCharacter')}
                    </option>
                    {characters.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                        {e.voiceName ? ` · ${e.voiceName}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </DirectorVoiceFilters>
            ) : null}
            {targetCharacter && !filtersOpen ? (
              <label className="mb-3 flex items-center gap-2 text-xs">
                {t('assetLibrary.bindTo')}
                <select
                  aria-label={t('assetLibrary.bindTo')}
                  value={targetCharacter}
                  onChange={(e) => setTargetCharacter(e.target.value)}
                  className={cn(selectClass, 'flex-1')}
                >
                  <option value="">{t('assetLibrary.chooseCharacter')}</option>
                  {characters.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                      {e.voiceName ? ` · ${e.voiceName}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {voiceSource === 'public' && targetCharacter ? (
              <p className="mb-2 text-xs text-[#999]">
                {t('voiceCatalog.previewOnly')}
              </p>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto pr-2">
              <div className="grid grid-cols-2 gap-2 pb-3">
                {voices.map((v) => (
                  <div
                    key={v.id}
                    className="group flex min-w-0 items-center gap-2 rounded-[12px] bg-white/[0.03] px-2 py-1.5"
                  >
                    {v.avatarUrl ? (
                      <img
                        src={v.avatarUrl}
                        alt=""
                        loading="lazy"
                        className="size-10 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span
                        className="flex size-10 shrink-0 items-center justify-center rounded-full text-sm text-black"
                        style={{ background: v.gradient }}
                        aria-hidden="true"
                      >
                        {v.name.slice(0, 1)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{v.name}</p>
                      <p className="truncate text-xs text-[#888]">{v.meta}</p>
                    </div>
                    <button
                      type="button"
                      aria-label={`${t('assetLibrary.favorite')} ${v.name}`}
                      aria-pressed={favorites.includes(v.id)}
                      onClick={() => toggleFavorite(v.id)}
                      className={cn(
                        'shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100',
                        favorites.includes(v.id) && 'opacity-100'
                      )}
                    >
                      <Star
                        size={14}
                        className={
                          favorites.includes(v.id)
                            ? 'fill-[#b5f84a] text-[#b5f84a]'
                            : ''
                        }
                      />
                    </button>
                    {v.previewUrl ? (
                      <button
                        type="button"
                        aria-label={`${t('assetLibrary.preview')} ${v.name}`}
                        onClick={() => void preview(v.id, v.previewUrl!)}
                        className="shrink-0 p-1"
                      >
                        {playing === v.id ? (
                          <Square size={16} />
                        ) : (
                          <Play size={18} className="fill-current text-white" />
                        )}
                      </button>
                    ) : null}
                    {targetCharacter ? (
                      <button
                        type="button"
                        disabled={busy || !v.bindable}
                        title={
                          !v.bindable
                            ? t('voiceCatalog.previewOnly')
                            : undefined
                        }
                        onClick={() => void bindVoice(v.id, v.name)}
                        className="rounded-full bg-white/10 px-3 py-1 text-xs disabled:opacity-30"
                      >
                        {t(
                          v.bindable
                            ? 'assetLibrary.use'
                            : 'voiceCatalog.notConnected'
                        )}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
              {!voices.length ? (
                <p className="p-6 text-center text-sm text-[#888]">
                  {t('assetLibrary.empty')}
                </p>
              ) : null}
            </div>
          </>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {imports.length ? (
              <div className="mb-4 space-y-2 rounded-xl border border-white/10 p-3">
                <p className="text-xs text-[#aaa]">
                  {t('assetLibrary.nameImports')}
                </p>
                {imports.map((row, i) => (
                  <label key={row.item.url} className="flex items-center gap-3">
                    <img
                      src={row.item.url}
                      alt=""
                      className="size-10 rounded object-cover"
                    />
                    <input
                      disabled={busy || !!row.entityId}
                      aria-label={`${t('assetLibrary.name')} ${i + 1}`}
                      maxLength={100}
                      value={row.name}
                      onChange={(e) => {
                        importsRef.current[i].name = e.target.value;
                        setImports([...importsRef.current]);
                      }}
                      className={cn(selectClass, 'flex-1')}
                    />
                  </label>
                ))}
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setImports([]);
                      importsRef.current = [];
                    }}
                  >
                    {t('assetLibrary.cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={busy || imports.some((r) => !r.name.trim())}
                    onClick={() => void saveImports()}
                    className="rounded-full bg-[#b5f84a] px-3 py-1 text-sm text-black disabled:opacity-30"
                  >
                    {t('assetLibrary.save')}
                  </button>
                </div>
              </div>
            ) : null}
            <div className="grid grid-cols-3 gap-3">
              {tab === 'assets' ? (
                <button
                  type="button"
                  disabled={busy || !!imports.length}
                  onClick={() => setImportOpen(true)}
                  className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-white/5 text-xs"
                >
                  <Upload size={18} />
                  {t('assetLibrary.import')}
                </button>
              ) : null}
              {filtered.map((e) => (
                <div
                  key={e.id}
                  className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-[#252525]"
                >
                  <button
                    type="button"
                    disabled={busy || !api.insertReference}
                    onClick={() => void useEntity(e)}
                    aria-label={`${t('assetLibrary.use')} ${e.name}`}
                    className="size-full text-left"
                  >
                    {e.thumbUrl || e.refs[0] ? (
                      <img
                        src={e.thumbUrl || e.refs[0]}
                        alt={e.name}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : null}
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-3 pt-8 pb-2 text-xs">
                      {e.name}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${t('assetLibrary.favorite')} ${e.name}`}
                    aria-pressed={favorites.includes(e.id)}
                    onClick={() => toggleFavorite(e.id)}
                    className="absolute top-2 right-2 rounded-full bg-black/50 p-1.5"
                  >
                    <Star
                      size={13}
                      className={
                        favorites.includes(e.id)
                          ? 'fill-[#b5f84a] text-[#b5f84a]'
                          : ''
                      }
                    />
                  </button>
                </div>
              ))}
            </div>
            {!filtered.length ? (
              <p className="p-6 text-center text-sm text-[#888]">
                {t('assetLibrary.empty')}
              </p>
            ) : null}
          </div>
        )}
      </div>
      <ImportMediaDialog
        open={importOpen}
        translate={(key, values) => t(`mediaImport.${key}`, values)}
        onClose={() => setImportOpen(false)}
        onSelect={stageImport}
        defaultMediaType="image"
        max={12}
      />
    </>,
    document.body
  );
}
