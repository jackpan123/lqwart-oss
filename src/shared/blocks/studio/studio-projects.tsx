'use client';

import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clapperboard,
  FolderOpen,
  Gem,
  Home,
  Images,
  MoreHorizontal,
  Plus,
  Search,
  Workflow,
  X,
  Zap,
} from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { DEFAULT_AVATAR } from '@/shared/lib/avatar';
import { useDirectorProjects } from '@/shared/blocks/director/director-project-actions';
import { directorProjectHref } from '@/shared/blocks/director/director-project-card';
import { DirectorScriptAgentPanel } from '@/shared/blocks/director/director-script-agent-panel';
import { AccountMenu } from '@/shared/blocks/home/account-menu';
import { CreditsHistoryModal } from '@/shared/blocks/home/credits-history-modal';
import { useAppContext } from '@/shared/contexts/app';

const projectCardFontFamily =
  '-apple-system, system-ui, "PingFang SC", Inter, "Noto Sans SC", "Microsoft YaHei", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol"';

/** Project identity and actions stay in the original Director data model. */
export function StudioProjects() {
  const { user, credits, isCheckSign, openSignModal } = useAppContext();
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const list = useDirectorProjects({ pageSize: 24 });
  const [query, setQuery] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [name, setName] = useState('');
  useEffect(() => {
    const covered = Array.from(
      document.querySelectorAll<HTMLElement>('[data-console-covered]')
    );
    covered.forEach((element) => {
      element.inert = true;
    });
    return () =>
      covered.forEach((element) => {
        element.inert = false;
      });
  }, []);
  const projects = list.projects.filter((project) =>
    project.name.toLowerCase().includes(query.toLowerCase())
  );
  return (
    <div
      className="fixed inset-0 z-50 flex overflow-hidden bg-[#131313] text-white"
      data-testid="studio-projects"
    >
      <aside className="hidden w-[240px] shrink-0 flex-col border-r border-white/10 bg-[#161616] px-3 pt-6 pb-4 md:flex">
        <Link
          href="/home"
          className="mb-5 flex h-5 items-center gap-2 px-[10px] text-lg font-semibold tracking-tight"
        >
          <BrandMark size={20} />
          LQW Art
        </Link>
        <nav aria-label="Studio navigation" className="space-y-0.5">
          <Link
            href="/home"
            className="flex h-8 items-center gap-3 rounded-lg px-[10px] text-sm text-white/70 hover:bg-white/5"
          >
            <Home size={16} />
            Home
          </Link>
          <Link
            href="/suite/director/projects"
            aria-current="page"
            className="flex h-8 items-center gap-3 rounded-lg bg-white/5 px-[10px] text-sm"
          >
            <FolderOpen size={16} />
            Projects
          </Link>
          <Link
            href="/suite/media"
            className="flex h-8 items-center gap-3 rounded-lg px-[10px] text-sm text-white/70 hover:bg-white/5"
          >
            <Images size={16} />
            Assets
          </Link>
        </nav>
        <p className="mt-7 mb-2 px-[10px] text-xs text-white/35">Create</p>
        <nav aria-label="Creation tools" className="space-y-0.5">
          <Link
            href="/suite/director/new"
            prefetch={false}
            className="flex h-8 items-center gap-3 rounded-lg px-[10px] text-sm text-white/70 hover:bg-white/5"
          >
            <Workflow size={16} />
            Studio canvas
          </Link>
          <Link
            href="/suite/director?quickStartList=1"
            className="flex h-8 items-center gap-3 rounded-lg px-[10px] text-sm text-white/70 hover:bg-white/5"
          >
            <Clapperboard size={16} />
            Story starters
          </Link>
        </nav>
        <div className="flex-1" />
        <Link
          href="/suite/ai-tools"
          className="px-[10px] py-3 text-xs text-white/50"
        >
          All creation tools
        </Link>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          aria-label="Workspace account"
          className="flex h-16 shrink-0 items-center justify-end gap-2 px-6 md:px-10"
        >
          <Link
            href="/pricing"
            className="flex h-8 items-center gap-2 rounded-lg border border-white/10 px-2.5 text-xs text-white/80 hover:bg-white/5"
          >
            <Gem size={14} className="text-sky-300" />
            Get credits
          </Link>
          {user ? (
            <>
              <button
                type="button"
                aria-label="Credits"
                onClick={() => setLedgerOpen(true)}
                className="flex h-8 items-center gap-2 rounded-lg border border-white/10 px-2.5 text-xs hover:bg-white/5"
              >
                <Zap size={14} />
                {credits ? (
                  <span className="tabular-nums">
                    {credits.availableCredits.toLocaleString()}
                    {credits.heldCredits > 0 ? (
                      <span className="ml-1 text-white/40">
                        ({credits.heldCredits.toLocaleString()} held)
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <span
                    aria-label="Loading credits"
                    className="h-3 w-7 animate-pulse rounded bg-white/10"
                  />
                )}
              </button>
              <div className="[&_button>img]:size-8">
                <AccountMenu
                  avatarSrc={user.image || DEFAULT_AVATAR}
                  onOpenLedger={() => setLedgerOpen(true)}
                />
              </div>
            </>
          ) : isCheckSign ? (
            <span
              aria-label="Checking account"
              className="h-8 w-16 animate-pulse rounded-lg bg-white/5"
            />
          ) : (
            <button
              type="button"
              onClick={() => openSignModal('sign-in')}
              className="h-8 rounded-lg bg-white/10 px-3 text-xs"
            >
              Sign in
            </button>
          )}
        </div>
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 pt-2 pb-10 md:px-10">
          <DirectorScriptAgentPanel />
          <header className="mb-8 flex min-h-8 flex-wrap items-center gap-3">
            <Link
              href="/suite/director?quickStartList=1"
              className="flex h-8 items-center gap-2 text-xs text-white/60 hover:text-white"
              aria-label="Back to Director"
            >
              <ArrowLeft size={15} />
              Back
            </Link>
            <span className="h-4 w-px bg-white/15" />
            <h1 className="text-base font-medium">My projects</h1>
            <div className="flex-1" />
            <label className="order-last flex h-8 w-full items-center gap-2 rounded-lg border border-white/15 bg-white/[0.02] px-3 text-white/40 sm:order-none sm:w-[200px]">
              <Search size={15} />
              <input
                aria-label="Search projects"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search projects"
                className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none"
              />
            </label>
            <button
              onClick={list.reload}
              className="h-8 rounded-lg bg-white/5 px-3 text-xs text-white/50 hover:bg-white/10"
            >
              Refresh
            </button>
            <Link
              href="/suite/director/new"
              prefetch={false}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-white/5 px-3 text-xs text-white/70 hover:bg-white/10"
            >
              <Plus size={14} />
              New project
            </Link>
          </header>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-5">
            <Link
              href="/suite/director/new"
              prefetch={false}
              className="group flex flex-col"
            >
              <div className="flex aspect-video flex-col items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#232323] transition-colors group-hover:bg-[#2d2d2d]">
                <Plus size={24} strokeWidth={1.3} className="text-white/40" />
                <span className="text-sm font-medium">Start creating</span>
              </div>
              <span className="mt-2 truncate text-sm text-white/50">
                Create a new video project
              </span>
            </Link>
            {!list.loaded
              ? Array.from({ length: 4 }, (_, index) => (
                  <div
                    key={index}
                    className="aspect-video animate-pulse rounded-xl bg-white/5"
                  />
                ))
              : projects.map((project) => (
                  <article key={project.id} className="group relative min-w-0">
                    <Link
                      href={
                        directorProjectHref(project) ??
                        `/suite/director/projects/${project.id}`
                      }
                      className="block"
                    >
                      <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-[#232323]">
                        {project.coverUrl ? (
                          <img
                            src={project.coverUrl}
                            alt={project.name}
                            className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
                          />
                        ) : (
                          <Clapperboard
                            size={28}
                            strokeWidth={1.1}
                            className="text-white/20"
                          />
                        )}
                      </div>
                      <div
                        className="p-2"
                        style={{ fontFamily: projectCardFontFamily }}
                      >
                        <div className="mb-1.5 h-5">
                          <h2
                            className="truncate pr-6 text-sm leading-[21.7px] font-medium"
                            style={{ fontFamily: 'inherit' }}
                          >
                            {project.name || 'Untitled project'}
                          </h2>
                        </div>
                        <p className="truncate text-xs leading-4 font-normal text-[#919191]">
                          {(project.episodeCount ?? 0) > 1
                            ? `${project.episodeCount} episodes · `
                            : ''}
                          <time
                            dateTime={new Date(project.updatedAt).toISOString()}
                          >
                            {new Intl.DateTimeFormat('en-CA', {
                              year: 'numeric',
                              month: '2-digit',
                              day: '2-digit',
                            }).format(new Date(project.updatedAt))}
                          </time>
                        </p>
                      </div>
                    </Link>
                    <button
                      className="absolute right-0 bottom-5 rounded p-1 text-white/40 hover:bg-white/10"
                      aria-label={`Manage ${project.name}`}
                      onClick={() =>
                        setMenuId(menuId === project.id ? null : project.id)
                      }
                    >
                      <MoreHorizontal size={16} />
                    </button>
                    {menuId === project.id ? (
                      <div className="absolute right-0 bottom-12 z-10 w-32 rounded-lg border border-white/10 bg-[#292929] p-1 text-xs shadow-xl">
                        <button
                          className="w-full rounded px-3 py-2 text-left hover:bg-white/10"
                          onClick={() => {
                            setName(project.name);
                            list.onMenuAction(project, 'rename');
                            setMenuId(null);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          className="w-full rounded px-3 py-2 text-left text-red-300 hover:bg-white/10"
                          onClick={() => {
                            list.onMenuAction(project, 'delete');
                            setMenuId(null);
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    ) : null}
                  </article>
                ))}
          </div>
          {list.loaded && query && !projects.length ? (
            <p className="mt-8 text-sm text-white/40">
              No projects match this search.
            </p>
          ) : null}
          {list.hasMore ? (
            <button
              className="mx-auto mt-8 block rounded-lg bg-white/10 px-5 py-2 text-sm"
              disabled={list.loadingMore}
              onClick={list.loadMore}
            >
              {list.loadingMore ? 'Loading…' : 'Load more'}
            </button>
          ) : null}
        </main>
      </div>
      <CreditsHistoryModal
        open={Boolean(user) && ledgerOpen}
        onOpenChange={setLedgerOpen}
      />
      {list.renamingId || list.deleteTarget ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-5"
          role="dialog"
          aria-modal="true"
          aria-label={list.deleteTarget ? 'Delete project' : 'Rename project'}
        >
          <div className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-[#232323] p-5">
            <header className="flex justify-between text-sm font-medium">
              {list.deleteTarget ? 'Delete project?' : 'Rename project'}
              <button
                aria-label="Close"
                onClick={() => {
                  list.cancelRename();
                  list.cancelDelete();
                }}
              >
                <X size={16} />
              </button>
            </header>
            {list.deleteTarget ? (
              <>
                <p className="text-sm text-white/50">
                  Delete “{list.deleteTarget.name}” and its stories?
                </p>
                <button
                  disabled={list.deleting}
                  onClick={list.confirmDelete}
                  className="rounded-lg bg-red-500 px-4 py-2 text-sm"
                >
                  {list.deleting ? 'Deleting…' : 'Delete project'}
                </button>
              </>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const project = list.projects.find(
                    (item) => item.id === list.renamingId
                  );
                  if (project) list.submitRename(project, name);
                }}
              >
                <input
                  autoFocus
                  aria-label="Project name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="mb-3 w-full rounded-lg bg-white/5 p-2 text-sm"
                />
                <button
                  disabled={Boolean(list.renameSubmittingId) || !name.trim()}
                  className="rounded-lg bg-white px-4 py-2 text-sm text-black"
                >
                  Save
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
