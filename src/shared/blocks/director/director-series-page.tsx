'use client';

/**
 * `/suite/director/projects/[projectId]` —— Series 剧集管理页(0107,ADR 0008)。
 *
 * episodes 路由头注同一段),不适用 ADR 0007 的 parity 字面要求;视觉件全部
 * 复用既有项目卡/令牌,不新造设计语言。
 *
 * 一页三件套:
 * 1. **头部**:剧名就地改名(PATCH projects/[id] 的 `name` 键 —— 只写
 *    project.name,绝不碰各集 story.title)+ 网格 | 批量生产表切换。
 * 2. **Series bible**:整部剧的设定圣经,存 PATCH projects/[id] 的
 *    `seriesBible` 键;建下一集时模型层把它拼进集级 brief(0107)。
 * 3. **剧集网格 / 批量生产表**:数据同一份 `GET …/episodes`
 *    (DirectorEpisodeList)。网格复用 DirectorProjectCard,加 EP{n} 角标与
 *    状态行;表是量产主视图,一屏纵览进度/导出/两本连载文本。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { LayoutGrid, Loader2, Plus, Table2 } from 'lucide-react';
import { toast } from 'sonner';

import { Link, useRouter } from '@/core/i18n/navigation';
import { useAppContext } from '@/shared/contexts/app';
import type {
  DirectorEpisodeList,
  DirectorEpisodeSummary,
  DirectorProject,
  DirectorStory,
} from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import {
  DirectorEpisodePlan,
  DirectorEpisodeReview,
} from './director-episode-review';
import {
  DirectorProjectCard,
  DirectorProjectCardSkeleton,
} from './director-project-card';
import { RAISED_SURFACE_CLASS } from './director-project-cover';
import { IconArrowLeft01Bold } from './director-project-icons';
import { UNTITLED_PROJECT } from './director-project-meta';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

type View = 'grid' | 'batch';

/** 网格卡的状态行:草稿 / 渲染中 x/y 镜 / 已导出(导出中单列)。 */
function episodeStatusText(episode: DirectorEpisodeSummary): string {
  if (episode.latestExportStatus === 'done') {
    if (
      episode.latestExportStale ||
      episode.renderedShotCount < episode.shotCount
    ) {
      return `${episode.renderedShotCount}/${episode.shotCount} shots rendered · Previous export`;
    }
    return 'Exported';
  }
  if (
    episode.latestExportStatus === 'running' ||
    episode.latestExportStatus === 'queued'
  ) {
    return 'Exporting…';
  }
  if (episode.latestExportStatus === 'failed') return 'Export failed';
  if (episode.shotCount === 0) return 'Draft';
  return `${episode.renderedShotCount}/${episode.shotCount} shots rendered`;
}

/** 批量表的「最新导出」列:只看导出单,没导过就是空。 */
function episodeExportText(episode: DirectorEpisodeSummary): string {
  switch (episode.latestExportStatus) {
    case 'done':
      return episode.latestExportStale ||
        episode.renderedShotCount < episode.shotCount
        ? 'Previous export · Needs new export'
        : 'Exported';
    case 'running':
    case 'queued':
      return 'Exporting…';
    case 'failed':
      return 'Export failed';
    default:
      return '—';
  }
}

function episodeHref(projectId: string, storyId: string): string {
  return `/suite/director/${storyId}?mode=chat&projectId=${projectId}`;
}

/**
 * 剧名输入框:非聚焦态读作 h1,聚焦态是同尺寸输入框(顶栏 `commitTitle`
 * 的同款纪律 —— Enter/blur 提交、Escape 还原、空串视为没改)。
 */
function SeriesNameInput({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const cancelBlur = useRef(false);

  useEffect(() => {
    setDraft(name);
  }, [name]);

  const commit = () => {
    if (cancelBlur.current) {
      cancelBlur.current = false;
      return;
    }
    const next = draft.trim();
    if (next && next !== name) onCommit(next);
    else setDraft(name);
  };

  return (
    <input
      aria-label="Series name"
      value={draft}
      maxLength={100}
      placeholder={UNTITLED_PROJECT}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelBlur.current = true;
          setDraft(name);
          event.currentTarget.blur();
        }
      }}
      onBlur={commit}
      className="font-display min-w-0 flex-1 truncate rounded-[8px] border border-transparent bg-transparent px-[4px] py-0 text-[20px] leading-[28px] font-semibold tracking-[-0.48px] text-white transition-colors outline-none selection:bg-[#fb23c2]/30 placeholder:text-[#8a9095] hover:border-white/15 focus:border-[#fb23c2] sm:text-[24px] sm:leading-[32px]"
    />
  );
}

export function DirectorSeriesPage({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { user, isCheckSign, openSignModal } = useAppContext();
  const [project, setProject] = useState<DirectorProject | null>(null);
  const [episodes, setEpisodes] = useState<DirectorEpisodeSummary[] | null>(
    null
  );
  const [missing, setMissing] = useState(false);
  const [view, setView] = useState<View>('grid');
  const [creating, setCreating] = useState(false);
  const [bibleDraft, setBibleDraft] = useState('');
  const [savedBible, setSavedBible] = useState('');
  const [savingBible, setSavingBible] = useState(false);
  const [plan, setPlan] = useState<DirectorEpisodeList['plan']>(null);
  const [productionNotes, setProductionNotes] = useState('');
  const [exporting, setExporting] = useState(false);
  const [reviewStory, setReviewStory] = useState<DirectorStory | null>(null);
  const notesRevision = useRef(0);

  const updateEpisodeNotes = (story: DirectorStory) => {
    notesRevision.current += 1;
    setEpisodes(
      (previous) =>
        previous?.map((episode) =>
          episode.story.id === story.id ? { ...episode, story } : episode
        ) ?? null
    );
  };

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    let first = true;
    const refresh = async () => {
      const revision = notesRevision.current;
      try {
        if (!first && document.visibilityState === 'hidden') return;
        const res = await fetch(
          `/api/director/projects/${projectId}/episodes`,
          {
            signal: controller.signal,
            cache: 'no-store',
          }
        );
        const payload = (await res.json()) as Envelope<DirectorEpisodeList>;
        if (cancelled) return;
        if (!payload.success || !payload.data?.project)
          throw new Error('load failed');
        if (revision === notesRevision.current) setEpisodes(payload.data.items);
        setPlan(payload.data.plan);
        if (first) {
          setProject(payload.data.project);
          setBibleDraft(payload.data.project.seriesBible ?? '');
          setSavedBible(payload.data.project.seriesBible ?? '');
          setMissing(false);
          first = false;
        }
      } catch {
        if (!cancelled && first) setMissing(true);
      } finally {
        if (!cancelled) timer = setTimeout(() => void refresh(), 5000);
      }
    };
    setProject(null);
    setEpisodes(null);
    setMissing(false);
    setReviewStory(null);
    void refresh();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [user, projectId]);

  const exportEpisodes = async () => {
    setExporting(true);
    try {
      const res = await fetch(
        `/api/director/projects/${projectId}/export-all`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ resolution: '720p' }),
        }
      );
      const payload = (await res.json()) as Envelope<{
        queued: string[];
        skipped: { storyId: string; reason: string }[];
      }>;
      if (!payload.success || !payload.data)
        throw new Error(payload.error?.message ?? 'export failed');
      toast.success(
        `${payload.data.queued.length} exports queued; ${payload.data.skipped.length} skipped. Status updates automatically.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Couldn't export the series."
      );
    } finally {
      setExporting(false);
    }
  };

  /** 剧名改名:走 projects PATCH 的 name 键(只写 project.name)。 */
  const commitName = async (next: string) => {
    const previous = project?.name ?? '';
    setProject((prev) => (prev ? { ...prev, name: next } : prev));
    try {
      const res = await fetch(`/api/director/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: next }),
      });
      const payload = (await res.json()) as Envelope<unknown>;
      if (!payload.success) throw new Error('rename failed');
      toast.success('Story renamed');
    } catch {
      setProject((prev) => (prev ? { ...prev, name: previous } : prev));
      toast.error("Couldn't rename the story.");
    }
  };

  const saveBible = async () => {
    const next = bibleDraft;
    setSavingBible(true);
    try {
      const res = await fetch(`/api/director/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ seriesBible: next }),
      });
      const payload = (await res.json()) as Envelope<unknown>;
      if (!payload.success) throw new Error('save failed');
      setSavedBible(next);
      setProject((prev) => (prev ? { ...prev, seriesBible: next } : prev));
      toast.success('Series bible saved');
    } catch {
      toast.error("Couldn't save the series bible.");
    } finally {
      setSavingBible(false);
    }
  };

  /** 建下一集:body 可空,集号/画幅继承由 createDirectorEpisode 收口。 */
  const createEpisode = useCallback(async () => {
    setCreating(true);
    try {
      const res = await fetch(`/api/director/projects/${projectId}/episodes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brief: productionNotes.trim() || undefined }),
      });
      const payload = (await res.json()) as Envelope<{
        story: { id: string };
      }>;
      if (!payload.success || !payload.data) {
        throw new Error(payload.error?.message ?? 'create failed');
      }
      router.push(
        `/suite/director/${payload.data.story.id}?projectId=${projectId}`
      );
    } catch (err) {
      setCreating(false);
      toast.error(
        err instanceof Error ? err.message : "Couldn't create the episode."
      );
    }
  }, [projectId, router, productionNotes]);

  /* 会话还在检查 / 数据在飞:骨架,不闪空态。 */
  if (isCheckSign || (user && (!project || !episodes) && !missing)) {
    return (
      <div className="mx-auto flex w-full max-w-[1800px] flex-col gap-[24px] px-[16px] pb-[80px] sm:px-[24px] lg:px-[60px]">
        <div className="sticky top-0 z-10 flex items-center gap-[8px] bg-[#090a0a] pt-[12px] pb-[8px] md:pt-[24px]">
          <div className="size-[32px] animate-pulse rounded-[8px] bg-white/[0.06]" />
          <div className="h-[28px] w-[240px] animate-pulse rounded-[8px] bg-white/[0.06]" />
        </div>
        <div className="grid grid-cols-2 gap-[16px] md:grid-cols-3 lg:grid-cols-4">
          {['sk-1', 'sk-2', 'sk-3', 'sk-4'].map((key) => (
            <DirectorProjectCardSkeleton key={key} layout="grid" />
          ))}
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-[12px] px-[24px] py-[80px] text-center">
        <p className="font-display text-[18px] leading-[26px] font-semibold text-white">
          Sign in to view this series
        </p>
        <p className="text-[13px] leading-[20px] text-[#b0b4ba]">
          Your Director projects live in your account.
        </p>
        <button
          type="button"
          onClick={() => openSignModal()}
          className="mt-[4px] flex h-[36px] cursor-pointer items-center rounded-full bg-white px-[16px] text-[13px] font-bold text-[#0b0c0e] transition-colors hover:bg-white/90"
        >
          Sign in
        </button>
      </div>
    );
  }

  if (missing || !project || !episodes) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-[12px] px-[24px] py-[80px] text-center">
        <p className="font-display text-[18px] leading-[26px] font-semibold text-white">
          Couldn&apos;t load this series
        </p>
        <p className="text-[13px] leading-[20px] text-[#b0b4ba]">
          It may have been deleted, or something went wrong on our side.
        </p>
        <Link
          href="/suite/director/projects"
          className="mt-[4px] flex h-[36px] cursor-pointer items-center rounded-full bg-white px-[16px] text-[13px] font-bold text-[#0b0c0e] transition-colors hover:bg-white/90"
        >
          Back to Director Projects
        </Link>
      </div>
    );
  }

  const bibleDirty = bibleDraft !== savedBible;
  const nextEpisodeNo =
    Math.max(0, ...episodes.map((episode) => episode.story.episodeNo ?? 0)) + 1;
  const planComplete = Boolean(
    plan?.episodeCount && nextEpisodeNo > plan.episodeCount
  );
  const nextPlanned = plan?.episodes.find(
    (episode) => episode.index === nextEpisodeNo
  );
  const readyEpisodes = episodes.filter(
    (episode) => episode.renderedShotCount > 0
  ).length;

  return (
    <div className="mx-auto flex w-full max-w-[1800px] flex-col gap-[24px] px-[16px] pb-[80px] sm:px-[24px] lg:px-[60px]">
      {/* 头部:返回 + 剧名(就地改名)+ 视图切换。外壳值与全量页同一份。 */}
      <div className="sticky top-0 z-10 flex items-center gap-[8px] bg-[#090a0a] pt-[12px] pb-[8px] md:pt-[24px]">
        <Link
          href="/suite/director/projects"
          aria-label="Back to Director Projects"
          className="flex size-[32px] shrink-0 items-center justify-center rounded-[8px] text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <IconArrowLeft01Bold className="size-[16px]" />
        </Link>
        <SeriesNameInput
          name={project.name || UNTITLED_PROJECT}
          onCommit={(next) => void commitName(next)}
        />
        <span className="hidden shrink-0 text-[12px] whitespace-nowrap text-[#8b8d98] sm:block">
          {episodes.length} {episodes.length === 1 ? 'episode' : 'episodes'}
        </span>
        <div
          role="tablist"
          aria-label="Series view"
          className="flex shrink-0 rounded-full border border-[#d6e1ff1f] bg-[#101112] p-[2px]"
        >
          {(
            [
              { key: 'grid', label: 'Grid', Icon: LayoutGrid },
              { key: 'batch', label: 'Batch', Icon: Table2 },
            ] as const
          ).map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={cn(
                'flex h-[28px] cursor-pointer items-center gap-[6px] rounded-full px-[12px] text-[12px] font-semibold transition-colors',
                view === key
                  ? 'bg-[#d9edfe26] text-white shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]'
                  : 'text-[#8b8d98] hover:text-[#edeef0]'
              )}
            >
              <Icon className="size-[14px]" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Series bible:整部剧的设定圣经,建下一集时拼进集级 brief。 */}
      <section className="flex flex-col gap-[8px] rounded-[16px] border border-[#d6e1ff1f] bg-[#101112] p-[16px]">
        <div className="flex items-baseline justify-between gap-[12px]">
          <h2 className="text-[14px] leading-[20px] font-semibold text-white">
            Series bible
          </h2>
          <span className="text-[12px] text-[#8b8d98]">
            Shared with every new episode&apos;s brief
          </span>
        </div>
        <textarea
          value={bibleDraft}
          maxLength={10_000}
          rows={4}
          placeholder="World, characters, tone — the notes every episode should inherit."
          onChange={(event) => setBibleDraft(event.target.value)}
          className="w-full resize-y rounded-[12px] border border-white/10 bg-[#090a0a] px-[12px] py-[10px] text-[13px] leading-[20px] text-white outline-none placeholder:text-[#8a9095] focus:border-[#fb23c2]"
        />
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!bibleDirty || savingBible}
            onClick={() => void saveBible()}
            className="flex h-[32px] cursor-pointer items-center gap-[6px] rounded-full bg-white px-[14px] text-[13px] font-semibold text-black transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-50"
          >
            {savingBible ? (
              <Loader2 className="size-[14px] animate-spin" />
            ) : null}
            {savingBible ? 'Saving…' : 'Save'}
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-[12px] rounded-[16px] border border-[#d6e1ff1f] bg-[#101112] p-[16px]">
        <div className="flex flex-wrap items-center justify-between gap-[12px]">
          <h2 className="text-[14px] font-semibold text-white">
            {planComplete
              ? 'All planned episodes created'
              : `Next: EP${nextEpisodeNo}${nextPlanned ? ` — ${nextPlanned.title}` : ''}`}
          </h2>
          {plan ? (
            <span className="text-[12px] text-[#8b8d98]">
              {
                episodes.filter((episode) => episode.story.episodeNo !== null)
                  .length
              }
              /{plan.episodeCount ?? '—'} episodes ·{' '}
              {plan.episodeSeconds ?? '—'}s · 9:16
            </span>
          ) : null}
        </div>
        {nextPlanned && !planComplete ? (
          <p className="text-[13px] leading-[20px] text-[#b0b4ba]">
            {nextPlanned.synopsis}
          </p>
        ) : null}
        {!planComplete ? (
          <>
            <textarea
              aria-label="Next episode production notes"
              value={productionNotes}
              onChange={(event) => setProductionNotes(event.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Optional direction for this episode. Its script, cast and previous cliffhanger are carried over."
              className="w-full rounded-[12px] border border-white/10 bg-[#090a0a] px-[12px] py-[10px] text-[13px] text-white outline-none placeholder:text-[#8a9095] focus:border-[#fb23c2]"
            />
            <button
              type="button"
              disabled={creating}
              onClick={() => void createEpisode()}
              className="flex h-[32px] w-fit items-center gap-[6px] rounded-full bg-white px-[14px] text-[13px] font-semibold text-black disabled:opacity-50"
            >
              {creating ? (
                <Loader2 className="size-[14px] animate-spin" />
              ) : (
                <Plus className="size-[14px]" />
              )}
              {creating
                ? 'Creating…'
                : `Create EP${nextEpisodeNo} & open editor`}
            </button>
          </>
        ) : null}
        <button
          type="button"
          disabled={exporting || readyEpisodes === 0}
          onClick={() => void exportEpisodes()}
          className="flex h-[32px] w-fit items-center gap-[6px] rounded-full border border-white/20 px-[14px] text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {exporting ? <Loader2 className="size-[14px] animate-spin" /> : null}
          {exporting ? 'Queuing exports…' : `Export ready episodes (720p)`}
        </button>
      </section>

      {plan && plan.episodes.length > 0 ? (
        <section className="flex flex-col gap-[12px] rounded-[16px] border border-[#d6e1ff1f] bg-[#101112] p-[16px]">
          <h2 className="text-[14px] font-semibold text-white">
            Episode script plan
          </h2>
          <p className="text-[12px] text-[#8b8d98]">
            Review every episode before production. Continuity notes describe
            the finished cut.
          </p>
          {plan.episodes.map((planned) => {
            const created = episodes.find(
              (episode) =>
                episode.story.episodeNo === planned.index &&
                episode.story.seasonNo === 1
            );
            return (
              <details
                key={planned.index}
                className="rounded-[12px] border border-white/10 px-[12px] py-[10px]"
              >
                <summary className="cursor-pointer text-[13px] font-semibold text-white">
                  EP{planned.index} · {planned.title}{' '}
                  <span className="font-normal text-[#8b8d98]">
                    · {created ? episodeStatusText(created) : 'Planned'}
                  </span>
                </summary>
                <div className="mt-[12px] flex flex-col gap-[12px]">
                  <DirectorEpisodePlan episode={planned} />
                  {created ? (
                    <button
                      type="button"
                      onClick={() => setReviewStory(created.story)}
                      className="w-fit text-[13px] text-white underline underline-offset-2"
                    >
                      Review EP{planned.index} continuity
                    </button>
                  ) : null}
                </div>
              </details>
            );
          })}
        </section>
      ) : null}

      {view === 'grid' ? (
        <div className="grid grid-cols-2 gap-[16px] md:grid-cols-3 lg:grid-cols-4">
          {episodes.map((episode) => (
            <div
              key={episode.story.id}
              className="flex min-w-0 flex-col gap-[8px]"
            >
              <DirectorProjectCard
                key={episode.story.id}
                layout="grid"
                title={episode.story.title}
                badge={
                  episode.story.episodeNo !== null
                    ? `EP${episode.story.episodeNo}`
                    : undefined
                }
                meta={episodeStatusText(episode)}
                coverUrl={episode.coverUrl}
                href={episodeHref(projectId, episode.story.id)}
              />
              {episode.story.episodeNo !== null ? (
                <Link
                  href={episodeHref(projectId, episode.story.id)}
                  className="w-fit rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black"
                >
                  {episode.latestExportStatus === 'done' &&
                  !episode.latestExportStale &&
                  episode.renderedShotCount === episode.shotCount
                    ? '查看本集成片'
                    : '制作 / 继续本集'}
                </Link>
              ) : null}
              {episode.story.episodeNo !== null ? (
                <button
                  type="button"
                  onClick={() => setReviewStory(episode.story)}
                  className="w-fit text-[12px] text-[#b0b4ba] hover:text-white hover:underline"
                >
                  Review EP{episode.story.episodeNo} continuity
                </button>
              ) : null}
            </div>
          ))}

          {/* 轨尾的「+ New episode」卡:与「All Project →」同一张 raised surface 脸。 */}
          <div className="flex w-full flex-col gap-[12px]">
            <button
              type="button"
              disabled={creating || planComplete}
              onClick={() => void createEpisode()}
              className={`group relative flex aspect-video w-full cursor-pointer flex-col items-center justify-center rounded-[16px] border border-dashed border-white/15 transition-colors hover:border-white/30 disabled:cursor-default disabled:opacity-60 ${RAISED_SURFACE_CLASS}`}
            >
              <span className="flex items-center gap-[6px] text-[15px] leading-[24px] font-semibold whitespace-nowrap text-[#b0b4ba] transition-colors group-hover:text-white">
                {creating ? (
                  <Loader2 className="size-[16px] animate-spin" />
                ) : (
                  <Plus className="size-[16px]" />
                )}
                {planComplete
                  ? 'Plan complete'
                  : creating
                    ? 'Creating…'
                    : 'New episode'}
              </span>
            </button>
            {/* 与旁边卡的标题+meta 行等高(24 + 2 + 16),网格里不缺一角。 */}
            <div aria-hidden className="h-[42px] w-full" />
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[16px] border border-[#d6e1ff1f]">
          <table className="w-full min-w-[960px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#d6e1ff1f] text-[12px] leading-[16px] text-[#8b8d98]">
                <th className="py-[10px] pr-[12px] pl-[16px] font-medium">
                  EP
                </th>
                <th className="px-[12px] py-[10px] font-medium">Title</th>
                <th className="px-[12px] py-[10px] font-medium">Shots</th>
                <th className="px-[12px] py-[10px] font-medium">
                  Latest export
                </th>
                <th className="px-[12px] py-[10px] font-medium">Recap</th>
                <th className="px-[12px] py-[10px] font-medium">Cliffhanger</th>
                <th className="py-[10px] pr-[16px] pl-[12px] font-medium" />
              </tr>
            </thead>
            <tbody>
              {episodes.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-[16px] py-[24px] text-[13px] text-[#8b8d98]"
                  >
                    No episodes yet — use the grid view to add the first one.
                  </td>
                </tr>
              ) : (
                episodes.map((episode) => {
                  const downloadUrl =
                    episode.latestExportStatus === 'done' &&
                    episode.latestExportId
                      ? `/api/director/exports/${episode.latestExportId}/download`
                      : null;
                  return (
                    <tr
                      key={episode.story.id}
                      className="border-b border-[#d6e1ff1f] last:border-b-0 hover:bg-[#ddeaf808]"
                    >
                      <td className="py-[12px] pr-[12px] pl-[16px] align-top">
                        {episode.story.episodeNo !== null ? (
                          <span className="flex h-[20px] w-fit items-center rounded-[6px] bg-[#ddeaf814] px-[6px] text-[11px] font-bold text-[#edeef0]">
                            EP{episode.story.episodeNo}
                          </span>
                        ) : (
                          <span className="text-[12px] text-[#8b8d98]">—</span>
                        )}
                      </td>
                      <td className="max-w-[220px] px-[12px] py-[12px] align-top">
                        <span
                          data-notranslate={
                            episode.story.title ? '' : undefined
                          }
                          className="block truncate text-[13px] font-semibold text-white"
                        >
                          {episode.story.title || UNTITLED_PROJECT}
                        </span>
                      </td>
                      <td className="px-[12px] py-[12px] align-top text-[13px] whitespace-nowrap text-[#b0b4ba]">
                        {episode.shotCount === 0
                          ? '—'
                          : `${episode.renderedShotCount}/${episode.shotCount} rendered`}
                      </td>
                      <td className="px-[12px] py-[12px] align-top">
                        <span className="block text-[13px] whitespace-nowrap text-[#b0b4ba]">
                          {episodeExportText(episode)}
                        </span>
                        {downloadUrl ? (
                          <a
                            href={downloadUrl}
                            className="mt-[2px] inline-block text-[12px] font-semibold text-[#edeef0] underline decoration-white/30 underline-offset-2 hover:text-white hover:decoration-white"
                          >
                            Download
                          </a>
                        ) : null}
                      </td>
                      <td className="max-w-[220px] px-[12px] py-[12px] align-top">
                        <span className="block truncate text-[12px] text-[#8b8d98]">
                          {episode.story.recapText || '—'}
                        </span>
                      </td>
                      <td className="max-w-[220px] px-[12px] py-[12px] align-top">
                        <span className="block truncate text-[12px] text-[#8b8d98]">
                          {episode.story.cliffhangerText || '—'}
                        </span>
                      </td>
                      <td className="py-[12px] pr-[16px] pl-[12px] align-top whitespace-nowrap">
                        {episode.story.episodeNo !== null ? (
                          <button
                            type="button"
                            onClick={() => setReviewStory(episode.story)}
                            className="mb-[8px] block text-[13px] font-semibold text-[#edeef0] hover:text-white hover:underline"
                          >
                            Review EP{episode.story.episodeNo} continuity
                          </button>
                        ) : null}
                        <Link
                          href={episodeHref(projectId, episode.story.id)}
                          className="text-[13px] font-semibold text-[#edeef0] hover:text-white hover:underline"
                        >
                          Open editor
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
      {reviewStory ? (
        <DirectorEpisodeReview
          key={reviewStory.id}
          story={reviewStory}
          planned={plan?.episodes.find(
            (episode) => episode.index === reviewStory.episodeNo
          )}
          onSaved={updateEpisodeNotes}
          onClose={() => setReviewStory(null)}
        />
      ) : null}
    </div>
  );
}
