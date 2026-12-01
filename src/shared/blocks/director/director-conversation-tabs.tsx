'use client';

import { useState } from 'react';
import { MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import type { DirectorAgentSession } from '@/shared/contracts/director';

import { useDirectorStudioT } from './director-studio-i18n';
import type { useDirectorConversations } from './use-director-conversations';

export function DirectorConversationTabs({
  conversations: c,
  disabled,
}: {
  conversations: ReturnType<typeof useDirectorConversations>;
  disabled: boolean;
}) {
  const t = useDirectorStudioT();
  const [menuOpen, setMenuOpen] = useState(false);
  const [edit, setEdit] = useState<{
    session: DirectorAgentSession;
    action: 'rename' | 'archive';
  } | null>(null);
  const [title, setTitle] = useState('');
  const locked = disabled || c.busy;
  const label = (session: DirectorAgentSession) =>
    session.title || t(session.isPrimary ? 'chat.agent' : 'conversations.new');
  const primary = c.sessions.find((s) => s.isPrimary);
  const secondary =
    c.sessions.find((s) => !s.isPrimary && s.id === c.selectedId) ??
    c.sessions.find((s) => !s.isPrimary);
  const tabs = [primary, secondary].filter(
    (s): s is DirectorAgentSession => !!s
  );
  const create = async () => {
    if (await c.mutate({ action: 'create', title: t('conversations.new') }))
      setMenuOpen(false);
  };

  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-1"
      data-testid="director-conversations"
    >
      <div
        role="tablist"
        aria-label={t('conversations.list')}
        className="flex min-w-0 flex-1 items-center gap-1"
      >
        {tabs.map((session) => (
          <button
            key={session.id}
            type="button"
            role="tab"
            aria-selected={session.id === c.selectedId}
            title={label(session)}
            disabled={locked}
            onClick={() => c.select(session.id)}
            className={`max-w-[128px] min-w-0 truncate rounded-full px-2.5 py-1.5 text-xs disabled:opacity-40 ${session.id === c.selectedId ? 'bg-white/15 text-white' : 'text-white/60 hover:text-white'}`}
          >
            {label(session)}
          </button>
        ))}
        {!secondary && (
          <button
            type="button"
            disabled={locked || !c.ready}
            onClick={() => void create()}
            className="shrink-0 rounded-full px-2 py-1 text-xs text-white/60 hover:text-white disabled:opacity-40"
          >
            {t('conversations.new')}
          </button>
        )}
      </div>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('conversations.list')}
            className="shrink-0 text-white/60 hover:text-white"
          >
            <MoreHorizontal size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-[280px] rounded-xl border-white/10 bg-[#191919] p-2 text-white"
        >
          <div className="flex items-center justify-between px-2 py-1.5 text-xs text-white/60">
            <span>{t('conversations.tasks')}</span>
            <button
              aria-label={t('conversations.create')}
              title={t('conversations.create')}
              disabled={locked || !c.ready || c.sessions.length >= 20}
              onClick={() => void create()}
            >
              <Plus size={16} />
            </button>
          </div>
          <div className="max-h-[320px] overflow-y-auto">
            {c.sessions.map((session) => (
              <div
                key={session.id}
                className={`flex items-center gap-2 rounded-lg px-2 py-2 ${session.id === c.selectedId ? 'bg-white/10' : 'hover:bg-white/5'}`}
              >
                <button
                  disabled={locked}
                  onClick={() => {
                    c.select(session.id);
                    setMenuOpen(false);
                  }}
                  className="min-w-0 flex-1 truncate text-left text-sm"
                >
                  {label(session)}
                </button>
                <button
                  aria-label={t('conversations.renameName', {
                    name: label(session),
                  })}
                  disabled={locked}
                  onClick={() => {
                    setTitle(label(session));
                    setEdit({ session, action: 'rename' });
                    setMenuOpen(false);
                  }}
                  className="text-white/50 hover:text-white"
                >
                  <Pencil size={13} />
                </button>
                {!session.isPrimary && (
                  <button
                    aria-label={t('conversations.deleteName', {
                      name: label(session),
                    })}
                    disabled={locked || session.turnRunning}
                    onClick={() => {
                      setEdit({ session, action: 'archive' });
                      setMenuOpen(false);
                    }}
                    className="text-white/50 hover:text-white"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {c.sessions.length >= 20 && (
            <p className="px-2 text-xs text-white/50">
              {t('conversations.limit')}
            </p>
          )}
          {c.failed && (
            <button
              onClick={() => void c.reload()}
              className="px-2 py-1 text-xs text-red-300"
            >
              {t('conversations.failed')}
            </button>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {c.failed && !menuOpen && (
        <button
          title={t('conversations.failed')}
          aria-label={t('conversations.failed')}
          onClick={() => void c.reload()}
          className="text-red-300"
        >
          !
        </button>
      )}
      <Dialog
        open={!!edit}
        onOpenChange={(open) => {
          if (!open && !c.busy) setEdit(null);
        }}
      >
        <DialogContent className="border-white/10 bg-[#191919] text-white sm:max-w-[400px]">
          <DialogTitle>
            {t(
              edit?.action === 'archive'
                ? 'conversations.delete'
                : 'conversations.rename'
            )}
          </DialogTitle>
          <DialogDescription className="text-white/60">
            {t(
              edit?.action === 'archive'
                ? 'conversations.deleteHint'
                : 'conversations.renameHint'
            )}
          </DialogDescription>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!edit || locked) return;
              if (
                await c.mutate(
                  edit.action === 'archive'
                    ? { action: 'archive', id: edit.session.id }
                    : {
                        action: 'rename',
                        id: edit.session.id,
                        title: title.trim(),
                      }
                )
              )
                setEdit(null);
            }}
          >
            {edit?.action === 'rename' && (
              <input
                autoFocus
                aria-label={t('conversations.name')}
                maxLength={80}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="mb-4 w-full rounded-lg border border-white/20 bg-black/20 px-3 py-2 outline-none focus:border-white/50"
              />
            )}
            {c.failed && (
              <p role="alert" className="mb-3 text-sm text-red-300">
                {t('conversations.changeFailed')}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={c.busy}
                onClick={() => setEdit(null)}
                className="px-3 py-2 text-sm text-white/70"
              >
                {t('conversations.cancel')}
              </button>
              <button
                type="submit"
                disabled={
                  locked || (edit?.action === 'rename' && !title.trim())
                }
                className="rounded-full bg-[#f523b8] px-5 py-2 text-sm disabled:opacity-40"
              >
                {t(
                  edit?.action === 'archive'
                    ? 'conversations.delete'
                    : 'conversations.save'
                )}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
