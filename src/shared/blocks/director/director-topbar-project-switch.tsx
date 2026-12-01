'use client';

import { useEffect, useRef, useState } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Loader2, MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import type {
  DirectorEpisodeList,
  DirectorProject,
} from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import { directorProjectMetaText } from './director-project-meta';
import { useDirectorStudioT } from './director-studio-i18n';
import { IconArrowDownExtra, IconArrowUpExtra } from './director-topbar-icons';
import { DIRECTOR_UNTITLED } from './director-topbar-tokens';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

export function DirectorTopbarProjectSwitch({
  title,
  storyId,
  projectId,
  locked,
  onRenamed,
}: {
  title: string;
  storyId: string;
  /** 当前 story 所属项目(board.story.projectId);未知时下拉仍可用。 */
  projectId: string | null;
  locked?: boolean;
  onRenamed?: (name: string) => void;
}) {
  const router = useRouter();
  const t = useDirectorStudioT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<DirectorProject[] | null>(null);
  /** 当前 project 的分集(只在当前 story 是剧集时展示;null = 未拉)。 */
  const [episodes, setEpisodes] = useState<DirectorEpisodeList['items'] | null>(
    null
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<DirectorProject | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** 就地改名的本地值:提交前先显示,失败再回滚。 */
  const [draft, setDraft] = useState(title || DIRECTOR_UNTITLED);
  const committedRef = useRef(title || DIRECTOR_UNTITLED);
  const [editing, setEditing] = useState(false);
  const escapedRef = useRef(false);

  useEffect(() => {
    const next = title || DIRECTOR_UNTITLED;
    committedRef.current = next;
    setDraft((prev) => (prev === '' || !editing ? next : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title]);

  /* 打开时取一次(切换器不是常驻列表,没必要挂载即拉)。 */
  useEffect(() => {
    if (!open || projects !== null) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/director/projects');
        const payload = (await res.json()) as Envelope<{
          projects: DirectorProject[];
        }>;
        if (cancelled) return;
        setProjects(
          payload.success && payload.data ? payload.data.projects : []
        );
      } catch {
        if (!cancelled) setProjects([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, projects]);

  /* 换 project 就作废旧分集列表(板未落地时 projectId 会从 null 追上来)。 */
  useEffect(() => {
    setEpisodes(null);
  }, [projectId]);

  /* 分集列表与 projects 同纪律:打开才拉、一次而已。 */
  useEffect(() => {
    if (!open || !projectId || episodes !== null) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/director/projects/${projectId}/episodes`);
        const payload = (await res.json()) as Envelope<DirectorEpisodeList>;
        if (cancelled) return;
        setEpisodes(payload.success && payload.data ? payload.data.items : []);
      } catch {
        if (!cancelled) setEpisodes([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, projectId, episodes]);

  /*
   * 「本剧分集」段只在**当前这条 story 是某部剧的一集**时出(单体片所在
   * 项目也可能有未编号 story,那些不进段)。数据源与剧集页同一份 GET。
   */
  const numberedEpisodes = (episodes ?? []).filter(
    (episode) => episode.story.episodeNo !== null
  );
  const currentIsEpisode = numberedEpisodes.some(
    (episode) => episode.story.id === storyId
  );

  /** 就地改名提交(blur/Enter 都走这里;Escape 先把 escapedRef 立起来)。 */
  const commitTitle = async () => {
    setEditing(false);
    if (escapedRef.current) {
      escapedRef.current = false;
      setDraft(committedRef.current);
      return;
    }
    const name = draft.trim();
    if (!name || name === committedRef.current) {
      setDraft(committedRef.current);
      return;
    }
    const previous = committedRef.current;
    committedRef.current = name;
    try {
      /* 写的是 **story.title** —— 顶栏显示的就是它。此前这里写 project.name,
         而 `onRenamed` 触发的板重拉又把 story.title 读回来,用户改完名字一
         眨眼就**弹回旧名**,看起来像改名根本没生效。models 的
         `renameDirectorStory` 会把 project.name 一并写上(我们的模型是
         「一条 brief = 一个 project + 一条 story」),主页的项目卡也跟着变。 */
      const res = await fetch(`/api/director/stories/${storyId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: name }),
      });
      const payload = (await res.json()) as Envelope<unknown>;
      if (!payload.success) throw new Error('rename failed');
      if (projectId) {
        setProjects(
          (prev) =>
            prev?.map((p) => (p.id === projectId ? { ...p, name } : p)) ?? prev
        );
      }
      onRenamed?.(name);
    } catch {
      committedRef.current = previous;
      setDraft(previous);
      toast.error('Could not rename this story.');
    }
  };

  const renameRow = async (id: string) => {
    if (renamingId !== id) return;
    const name = renameDraft.trim();
    setRenamingId(null);
    if (!name) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/director/projects/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const payload = (await res.json()) as Envelope<DirectorProject>;
      if (!payload.success) {
        toast.error('Could not rename the project.');
        return;
      }
      setProjects(
        (prev) => prev?.map((p) => (p.id === id ? { ...p, name } : p)) ?? prev
      );
      if (id === projectId) {
        committedRef.current = name;
        setDraft(name);
        onRenamed?.(name);
      }
    } catch {
      toast.error('Could not rename the project.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (project: DirectorProject) => {
    setConfirmDelete(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/director/projects/${project.id}`, {
        method: 'DELETE',
      });
      const payload = (await res.json()) as Envelope<{ removed: boolean }>;
      if (!payload.success) {
        toast.error('Could not delete the project.');
        return;
      }
      setProjects((prev) => prev?.filter((p) => p.id !== project.id) ?? prev);
      toast.success('Project deleted.');
      /* 删的正是当前项目 ⇒ 这个编辑器已经没有归属,回入口页。 */
      if (
        project.id === projectId ||
        (projectId === null && project.latestStoryId === storyId)
      ) {
        router.push('/suite/director');
      }
    } catch {
      toast.error('Could not delete the project.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="group relative flex min-w-0 flex-1 items-center">
      {/* 命中区一:名字本身 = 就地改名。隐形 sizer 撑宽,input 绝对定位盖上。 */}
      <div className="relative flex min-w-0 items-center">
        <span
          aria-hidden="true"
          data-notranslate="true"
          className="invisible block max-w-full truncate pr-0 pl-[8px] text-[14px] leading-5 font-semibold tracking-[-0.03px] group-hover:pr-[8px]"
        >
          {draft || DIRECTOR_UNTITLED}
        </span>
        <input
          ref={inputRef}
          aria-label={t('editor.storyTitle')}
          value={draft}
          readOnly={locked}
          maxLength={200}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => {
            if (locked) return;
            setEditing(true);
            e.currentTarget.select();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              escapedRef.current = true;
              e.currentTarget.blur();
            }
          }}
          onBlur={() => void commitTitle()}
          className={cn(
            'absolute inset-0 min-w-[1ch] truncate border-b border-transparent bg-transparent text-left transition-none outline-none',
            'text-[14px] leading-5 font-semibold tracking-[-0.03px] text-white',
            'selection:bg-[#fb23c2]/30 selection:text-white',
            'pr-0 pl-[8px] group-hover:pr-[8px]',
            editing
              ? 'rounded-[8px] ring-1 ring-[#fb23c2] ring-inset'
              : 'rounded-l-[8px] group-hover:bg-[#d9edfe26] group-hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]',
            locked && 'cursor-default'
          )}
        />
      </div>

      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('editor.switchProject')}
            className={cn(
              'flex size-[32px] shrink-0 cursor-pointer items-center rounded-r-[8px] text-white transition-none outline-none',
              'justify-start group-hover:justify-center group-hover:bg-[#d9edfe26] group-hover:shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]',
              editing && 'hidden'
            )}
          >
            {open ? (
              <IconArrowUpExtra className="size-[14px] shrink-0" />
            ) : (
              <IconArrowDownExtra className="size-[14px] shrink-0" />
            )}
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          alignOffset={-44}
          sideOffset={8}
          collisionPadding={8}
          className={cn(
            'z-50 flex w-[344px] flex-col overflow-hidden rounded-[16px] p-0',
            'max-h-[min(560px,calc(100vh-96px))]',
            'border border-[#d6e1ff1f] bg-[#1b1d1f]',
            'shadow-[0px_9px_32px_0px_rgba(0,0,0,0.45)]'
          )}
        >
          <div className="flex min-h-0 flex-col gap-[2px] overflow-y-auto p-[8px]">
            {currentIsEpisode ? (
              <>
                <p className="px-[8px] pt-[4px] pb-[6px] text-[11px] font-semibold tracking-[0.08px] text-[#8b8d98] uppercase">
                  {t('editor.thisSeries')}
                </p>
                {numberedEpisodes.map((episode) => {
                  const active = episode.story.id === storyId;
                  return (
                    <button
                      key={episode.story.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        if (!active && projectId) {
                          router.push(
                            `/suite/director/${episode.story.id}?projectId=${projectId}`
                          );
                        }
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-[10px] rounded-[12px] px-[8px] py-[6px] text-left transition-colors',
                        active
                          ? 'bg-[#d9edfe26] shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]'
                          : 'hover:bg-[#ddeaf814]'
                      )}
                    >
                      <span className="flex h-[20px] shrink-0 items-center rounded-[6px] bg-[#ddeaf814] px-[6px] text-[11px] font-bold text-[#edeef0]">
                        {t('editor.episodeNumber', {
                          number: episode.story.episodeNo ?? '',
                        })}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-white">
                        {episode.story.title || DIRECTOR_UNTITLED}
                      </span>
                    </button>
                  );
                })}
                <div
                  aria-hidden
                  className="mx-[4px] mt-[6px] mb-[2px] border-t border-[#d6e1ff1f]"
                />
              </>
            ) : null}
            {projects === null ? (
              <p className="flex items-center gap-2 px-2.5 py-3 text-[12px] text-[#8b8d98]">
                <Loader2 size={12} className="animate-spin" />
                {t('editor.loading')}
              </p>
            ) : projects.length === 0 ? (
              <p className="px-2.5 py-3 text-[12px] text-[#8b8d98]">
                {t('editor.noProjects')}
              </p>
            ) : (
              projects.map((project) => {
                const current = project.id === projectId;
                if (renamingId === project.id) {
                  return (
                    <input
                      key={project.id}
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        // IME 选字回车不是提交(中文输入法实锤)。
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          void renameRow(project.id);
                        }
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      onBlur={() => void renameRow(project.id)}
                      maxLength={100}
                      className="w-full rounded-[12px] border border-white/20 bg-black/40 px-3 py-2 text-[14px] text-white outline-none"
                    />
                  );
                }
                return (
                  <div
                    key={project.id}
                    className={cn(
                      'group/row relative flex w-full items-center gap-[16px] rounded-[12px] py-[4px] pr-[12px] pl-[4px] transition-colors',
                      current
                        ? 'bg-[#d9edfe26] shadow-[inset_0_1px_0_0_rgba(217,237,254,0.15)]'
                        : 'hover:bg-[#ddeaf814]'
                    )}
                  >
                    <button
                      type="button"
                      disabled={busy || !project.latestStoryId}
                      onClick={() => {
                        setOpen(false);
                        if (project.latestStoryId) {
                          router.push(
                            `/suite/director/${project.latestStoryId}${
                              project.id ? `?projectId=${project.id}` : ''
                            }`
                          );
                        }
                      }}
                      className={cn(
                        'flex min-w-0 flex-1 items-center gap-[16px] text-left',
                        project.latestStoryId
                          ? 'cursor-pointer'
                          : 'cursor-default opacity-60'
                      )}
                    >
                      <span className="relative size-[56px] shrink-0 overflow-hidden rounded-[8px] bg-[#141517]">
                        {project.coverUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={project.coverUrl}
                            alt=""
                            className="absolute inset-0 size-full object-cover"
                          />
                        ) : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-white">
                          {project.name || DIRECTOR_UNTITLED}
                        </span>
                        <span className="block truncate text-[12px] text-[#8b8d98]">
                          {directorProjectMetaText(project.updatedAt, locale)}
                        </span>
                      </span>
                    </button>

                    <Menu.Sub>
                      <Menu.SubTrigger
                        aria-label={t('editor.projectOptions', {
                          name: project.name || DIRECTOR_UNTITLED,
                        })}
                        className={cn(
                          'flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full p-0',
                          'bg-[#edeef0] text-[#0c0d0e] data-[state=open]:bg-[#edeef0]',
                          current ? 'flex' : 'hidden group-hover/row:flex'
                        )}
                      >
                        <MoreVertical className="size-[16px]" />
                      </Menu.SubTrigger>
                      <Menu.Portal>
                        <Menu.SubContent
                          className={cn(
                            'z-[65] w-[224px] rounded-[12px] p-[8px]',
                            'border border-[#d6e1ff1f] bg-[#1b1d1f]',
                            'shadow-[0px_9px_32px_0px_rgba(0,0,0,0.45)]'
                          )}
                        >
                          <Menu.Item
                            onSelect={(event) => {
                              event.preventDefault();
                              setRenameDraft(project.name);
                              setRenamingId(project.id);
                            }}
                            className="flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[8px] text-[13px] text-[#edeef0] outline-none data-[highlighted]:bg-[#ddeaf814]"
                          >
                            <Pencil className="size-[16px]" />
                            {t('editor.rename')}
                          </Menu.Item>
                          <Menu.Item
                            onSelect={(event) => {
                              event.preventDefault();
                              setConfirmDelete(project);
                            }}
                            className="flex w-full cursor-pointer items-center gap-[10px] rounded-[8px] p-[8px] text-[13px] text-[#ff7a8a] outline-none data-[highlighted]:bg-[#ff4d6d]/10"
                          >
                            <Trash2 className="size-[16px]" />
                            {t('editor.delete')}
                          </Menu.Item>
                        </Menu.SubContent>
                      </Menu.Portal>
                    </Menu.Sub>
                  </div>
                );
              })
            )}
          </div>

          <div className="shrink-0 p-[8px] pt-0">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                router.push('/suite/director');
              }}
              className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-white text-[13px] font-semibold text-black transition-opacity hover:opacity-90"
            >
              <Plus size={14} />
              {t('editor.newProject')}
            </button>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {/*
       * 删除二次确认:DELETE 会**连同该项目下全部 story 一起软删**,而 ⋮ 里
       * Delete 就贴在 Rename 下面 —— 一次误点没有任何回头路。
       */}
      {confirmDelete ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4">
          <div className="w-[360px] max-w-full rounded-[16px] border border-white/10 bg-[#1b1d1f] p-5">
            <p className="text-[15px] font-semibold text-white">
              {t('editor.deleteProject', {
                name: confirmDelete.name || DIRECTOR_UNTITLED,
              })}
            </p>
            <p className="mt-2 text-[13px] text-[#8b8d98]">
              {t('editor.deleteProjectWarning')}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 cursor-pointer rounded-[8px] px-3 text-[13px] font-medium text-[#b0b4ba] hover:bg-white/[0.06] hover:text-white"
              >
                {t('editor.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove(confirmDelete)}
                className="h-9 cursor-pointer rounded-[8px] bg-[#ff4d6d] px-3 text-[13px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {t('editor.delete')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
