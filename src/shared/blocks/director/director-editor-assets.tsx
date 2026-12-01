'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Music,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

import type {
  DirectorBoard,
  DirectorClip,
  DirectorResourceKind,
  DirectorStoryResource,
} from '@/shared/contracts/director';
import { DIRECTOR_FILTERS } from '@/shared/contracts/director-filter';
import { loadDirectorLut } from '@/shared/lib/director-lut';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';

import { useDirectorStudioT } from './director-studio-i18n';
import {
  ImportAudioPopover,
  type ImportAudioItem,
} from './import-audio-popover';
import { ImportMediaDialog, type ImportMediaItem } from './import-media-dialog';
import { probeMediaMetadataFromUrl } from './use-director-board';
import { useDirectorStoryResources } from './use-director-resources';
import type { DirectorTimelineApi } from './use-director-timeline';

export const DIRECTOR_FILTER_NAMES = DIRECTOR_FILTERS.map((f) => f.name);
const KINDS: DirectorResourceKind[] = ['image', 'video', 'audio'];
const TABS = ['media', 'filters', 'caption', 'details'] as const;
type Tab = (typeof TABS)[number];

export function DirectorEditorAssets({
  board,
  timeline,
  selected,
  details,
  locked,
  onAddCaption,
  playheadMs = 0,
  onSelectClip,
  onCollapse,
}: {
  board: DirectorBoard | null;
  timeline: DirectorTimelineApi;
  selected: DirectorClip | null;
  details: ReactNode;
  onCollapse?: (collapsed: boolean) => void;
  locked?: boolean;
  onAddCaption: () => void;
  playheadMs?: number;
  onSelectClip: (id: string) => void;
}) {
  const t = useDirectorStudioT();
  const [tab, setTab] = useState<Tab>('media');
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [importOpen, setImportOpen] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const keepFilterTab = useRef(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const resources = useDirectorStoryResources(
    board?.story.id ?? null,
    KINDS,
    !locked
  );
  useEffect(() => {
    if (selected) {
      if (keepFilterTab.current) {
        keepFilterTab.current = false;
        return;
      }
      setTab('details');
      setCollapsed(false);
      onCollapse?.(false);
    }
  }, [selected?.id]);
  const name = (item: DirectorStoryResource) =>
    item.title?.trim() ||
    item.prompt?.trim().slice(0, 40) ||
    t(`editor.assetPanel.${item.kind === 'audio' ? 'audio' : item.kind}`);
  const items = resources.resources.filter(
    (item) =>
      item.status !== 'paused' &&
      (kind === 'all' || item.kind === kind) &&
      name(item).toLocaleLowerCase().includes(query.toLocaleLowerCase())
  );
  const importItems = async (
    items: Array<ImportMediaItem | ImportAudioItem>
  ) => {
    if (!board || locked) return;
    const res = await fetch(
      `/api/director/stories/${board.story.id}/resources`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          assetIds: items.map((item) => item.assetId),
          ...(kind === 'audio' ? { audioCategory: 'music' } : {}),
        }),
      }
    );
    const payload = await res.json();
    if (!res.ok || !payload.success)
      throw new Error(t('editor.assetPanel.importFailed'));
    if (payload.data?.skipped?.length)
      toast.warning(t('editor.assetPanel.importSkipped'));
    await resources.reload();
  };
  const add = async (item: DirectorStoryResource) => {
    if (locked || busyRef.current || !item.url || item.status !== 'completed')
      return;
    busyRef.current = true;
    setBusy(true);
    try {
      const track =
        item.kind === 'audio'
          ? item.audioCategory === 'voiceover'
            ? 'vo'
            : 'bgm'
          : 'video';
      const end = timeline.clips
        .filter((c) => c.trackId.endsWith(`:${track}`))
        .reduce(
          (n, c) => Math.max(n, c.timelineStartMs + directorClipDurationMs(c)),
          0
        );
      let duration = item.kind === 'image' ? 4000 : item.durationMs;
      if (!duration || duration <= 0) {
        if (item.kind === 'video')
          duration = Math.round(
            ((await probeMediaMetadataFromUrl(item.url, 'video'))?.duration ??
              0) * 1000
          );
        else
          duration = await new Promise<number>((resolve) => {
            const audio = new Audio();
            let finished = false;
            const done = (n: number) => {
              if (finished) return;
              finished = true;
              clearTimeout(timer);
              audio.removeAttribute('src');
              audio.load();
              resolve(n);
            };
            const timer = setTimeout(() => done(0), 15000);
            audio.onloadedmetadata = () =>
              done(
                Number.isFinite(audio.duration)
                  ? Math.round(audio.duration * 1000)
                  : 0
              );
            audio.onerror = () => done(0);
            audio.src = item.url!;
          });
      }
      if (!duration || duration <= 0)
        throw new Error(t('editor.durationUnavailable'));
      const id = await timeline.createClip({
        track,
        kind: 'resource',
        shotId: item.usedIn?.find((usage) => usage.type === 'shot')?.shotId,
        resourceUrl: item.url,
        resourceType: item.kind as 'audio' | 'video' | 'image',
        timelineStartMs: end,
        durationMs: duration,
        ...(item.kind !== 'image'
          ? { sourceInMs: 0, sourceOutMs: duration }
          : {}),
        speed: 1,
        volume: 1,
      });
      if (!id) throw new Error(t('editor.assetPanel.addFailed'));
      onSelectClip(id);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('editor.assetPanel.addFailed')
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <div
      ref={anchorRef}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#111] text-[#eee]"
    >
      <div className="flex h-12 shrink-0 items-center px-4">
        <div
          role="tablist"
          aria-label={t('editor.assetPanel.tabs')}
          className={collapsed ? 'hidden' : 'flex flex-1 gap-4'}
        >
          {TABS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => {
                setTab(key);
                setCollapsed(false);
                setQuery('');
              }}
              className={`cursor-pointer text-xs ${tab === key ? 'text-white' : 'text-[#777] hover:text-white'}`}
            >
              {t(`editor.tabs.${key}`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label={t(
            collapsed
              ? 'editor.assetPanel.expand'
              : 'editor.assetPanel.collapse'
          )}
          aria-expanded={!collapsed}
          onClick={() => {
            setCollapsed(!collapsed);
            onCollapse?.(!collapsed);
          }}
          className="text-[#777] hover:text-white"
        >
          {collapsed ? (
            <PanelRightOpen size={16} />
          ) : (
            <PanelRightClose size={16} />
          )}
        </button>
      </div>
      {!collapsed && (
        <div
          role="tabpanel"
          aria-label={t(`editor.tabs.${tab}`)}
          className="flex min-h-0 flex-1 flex-col"
        >
          {tab === 'media' && (
            <>
              <div className="flex shrink-0 gap-2 px-4 pb-3">
                <button
                  type="button"
                  disabled={locked || busy}
                  title={t('editor.uploadMedia')}
                  aria-label={t('editor.uploadMedia')}
                  onClick={() =>
                    kind === 'audio' ? setAudioOpen(true) : setImportOpen(true)
                  }
                  className="flex items-center gap-1 rounded-lg bg-[#252525] px-2 text-xs"
                >
                  <Plus size={14} />
                  {t('editor.assetPanel.import')}
                </button>
                <select
                  aria-label={t('editor.assetPanel.type')}
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  className="w-20 rounded-lg bg-[#252525] px-2 text-xs"
                >
                  {['all', 'image', 'video', 'audio'].map((k) => (
                    <option key={k} value={k}>
                      {t(`editor.assetPanel.${k}`)}
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  aria-label={t('editor.assetPanel.search')}
                  placeholder={t('editor.assetPanel.search')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-full bg-[#252525] px-3 text-xs outline-none"
                />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                {resources.isLoading ? (
                  <p className="p-4 text-xs text-[#888]">
                    {t('editor.assetPanel.loading')}
                  </p>
                ) : null}
                {!resources.isLoading && items.length === 0 ? (
                  <p className="p-4 text-xs text-[#888]">
                    {t(
                      query
                        ? 'editor.assetPanel.noMatches'
                        : 'editor.assetPanel.empty'
                    )}
                  </p>
                ) : null}
                <div className="grid grid-cols-3 gap-2">
                  {items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={
                        locked ||
                        busy ||
                        item.status !== 'completed' ||
                        !item.url
                      }
                      onClick={() => void add(item)}
                      aria-label={t(
                        timeline.clips.some((c) => c.resourceUrl === item.url)
                          ? 'editor.assetPanel.addAgain'
                          : 'editor.assetPanel.add',
                        { name: name(item) }
                      )}
                      className="group flex min-w-0 flex-col gap-1 text-left disabled:opacity-50"
                      title={name(item)}
                    >
                      <span className="relative block aspect-[4/3] w-full overflow-hidden rounded-lg bg-[#222]">
                        {item.thumbnailUrl ||
                        (item.kind === 'image' && item.url) ? (
                          <img
                            src={item.thumbnailUrl || item.url!}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center">
                            {item.kind === 'audio' ? (
                              <Music size={24} />
                            ) : (
                              <span>
                                {t(
                                  `editor.assetPanel.${item.kind === 'video' ? 'video' : 'image'}`
                                )}
                              </span>
                            )}
                          </div>
                        )}
                        <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100">
                          <Plus size={24} />
                        </span>
                      </span>
                      <span className="w-full truncate text-[11px] leading-4 text-[#888]">
                        {item.status === 'completed'
                          ? name(item)
                          : t(
                              `editor.assetPanel.${item.status === 'failed' ? 'failed' : 'processing'}`
                            )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {tab === 'filters' && (
            <>
              <input
                type="search"
                aria-label={t('editor.assetPanel.searchFilters')}
                placeholder={t('editor.assetPanel.searchFilters')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="mx-4 h-9 shrink-0 rounded-full bg-[#252525] px-3 text-xs outline-none"
              />
              <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
                <div className="grid grid-cols-4 gap-2">
                  {DIRECTOR_FILTERS.filter((f) => f.name.includes(query)).map(
                    (f) => (
                      <button
                        key={f.id}
                        type="button"
                        disabled={locked || busy}
                        aria-label={t(
                          timeline.clips.some(
                            (c) => c.style?.filter?.id === f.id
                          )
                            ? 'editor.assetPanel.addAgain'
                            : 'editor.filter.add',
                          { name: f.name }
                        )}
                        title={f.name}
                        className="group flex min-w-0 flex-col gap-1 text-left disabled:opacity-50"
                        onClick={async () => {
                          if (busyRef.current) return;
                          busyRef.current = true;
                          setBusy(true);
                          try {
                            await loadDirectorLut(f.id);
                            const id = await timeline.createClip({
                              track: 'filters',
                              kind: 'filter',
                              timelineStartMs: Math.max(
                                0,
                                Math.round(playheadMs)
                              ),
                              durationMs: 3000,
                              speed: 1,
                              volume: 1,
                              text: f.name,
                              style: {
                                filter: { id: f.id, intensity: f.intensity },
                              },
                            });
                            if (!id)
                              throw new Error(t('editor.assetPanel.addFailed'));
                            keepFilterTab.current = true;
                            onSelectClip(id);
                          } catch {
                            toast.error(t('editor.filter.failed'));
                          } finally {
                            busyRef.current = false;
                            setBusy(false);
                          }
                        }}
                      >
                        <span className="relative aspect-square w-full overflow-hidden rounded-lg bg-[#222]">
                          <img
                            src={f.coverUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100">
                            <Plus size={20} />
                          </span>
                        </span>
                        <span className="w-full truncate text-[10px] text-[#999]">
                          {f.name}
                        </span>
                      </button>
                    )
                  )}
                </div>
              </div>
            </>
          )}
          {tab === 'caption' && (
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
              <button
                type="button"
                disabled={locked}
                onClick={onAddCaption}
                className="flex items-center justify-center gap-2 rounded-lg bg-white py-2 text-xs text-black"
              >
                <Plus size={16} />
                {t('editor.addCaption')}
              </button>
              <p className="text-xs text-[#888]">
                {t('editor.autoCaptionsUnavailable')}
              </p>
              <div className="min-h-0 overflow-y-auto">
                {timeline.clips
                  .filter((c) => c.kind === 'text')
                  .map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() => onSelectClip(c.id)}
                      className="mb-2 w-full truncate rounded-lg bg-[#252525] p-3 text-left text-xs"
                    >
                      {c.text || t('editor.caption')}
                    </button>
                  ))}
              </div>
            </div>
          )}
          {tab === 'details' &&
            (selected ? (
              details
            ) : (
              <p className="p-4 text-xs text-[#888]">
                {t('editor.assetPanel.selectClip')}
              </p>
            ))}
        </div>
      )}
      <ImportMediaDialog
        translate={(key, values) => t(`mediaImport.${key}`, values)}
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelect={importItems}
        defaultMediaType={kind === 'image' ? 'image' : 'video'}
        videoFirst
      />
      <ImportAudioPopover
        max={24}
        open={audioOpen}
        onClose={() => setAudioOpen(false)}
        anchorRef={anchorRef}
        onConfirm={importItems}
      />
    </div>
  );
}
