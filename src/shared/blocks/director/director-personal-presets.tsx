'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { DirectorPersonalPreset } from '@/shared/contracts/director-personal-presets';

import { useDirectorStudioT } from './director-studio-i18n';

export function useDirectorPersonalPresets(open: boolean) {
  const [items, setItems] = useState<DirectorPersonalPreset[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setItems([]);
    void fetch('/api/director/presets', { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !body.success || !Array.isArray(body.data))
          throw new Error('failed');
        if (!cancelled) setItems(body.data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, revision]);
  return { items, loading, failed, reload };
}

export function DirectorPersonalPresetEditor({
  kind,
  initial,
  onClose,
  onSaved,
}: {
  kind: 'skill' | 'template';
  initial?: DirectorPersonalPreset;
  onClose: () => void;
  onSaved: (item: DirectorPersonalPreset) => void;
}) {
  const t = useDirectorStudioT();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    setSaving(true);
    setFailed(false);
    try {
      const response = await fetch('/api/director/presets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: initial?.id,
          kind,
          title,
          description,
          content,
        }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error('failed');
      onSaved(body.data);
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto border-white/15 bg-[#171717] text-white">
        <DialogTitle>{t(`composer.personal.${kind}`)}</DialogTitle>
        <DialogDescription>
          {t(`composer.personal.${kind}Hint`)}
        </DialogDescription>
        <label className="grid gap-2 text-sm">
          {t('composer.personal.name')}
          <input
            maxLength={80}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="rounded-lg bg-white/5 p-3 outline-none"
          />
        </label>
        <label className="grid gap-2 text-sm">
          {t('composer.personal.description')}
          <input
            maxLength={300}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="rounded-lg bg-white/5 p-3 outline-none"
          />
        </label>
        <label className="grid gap-2 text-sm">
          {kind === 'skill' ? 'SKILL.md' : t('shotEditor.promptTab')}
          <textarea
            maxLength={kind === 'skill' ? 20000 : 4000}
            rows={12}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            className="rounded-lg bg-white/5 p-3 text-sm leading-6 outline-none"
          />
        </label>
        {kind === 'skill' ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-white/60">
            <Upload size={15} />
            {t('composer.personal.importMarkdown')}
            <input
              type="file"
              accept=".md,.txt,text/plain,text/markdown"
              className="sr-only"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (file.size > 80000) {
                  setFailed(true);
                  return;
                }
                const text = await file.text();
                if (text.length > 20000) {
                  setFailed(true);
                  return;
                }
                setContent(text);
                setFailed(false);
              }}
            />
          </label>
        ) : null}
        {failed ? (
          <p role="alert" className="text-sm text-rose-300">
            {t('composer.personal.failed')}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-full bg-white/10 px-4 py-2 text-sm"
          >
            {t('composer.personal.cancel')}
          </button>
          <button
            type="button"
            disabled={saving || !title.trim() || !content.trim()}
            onClick={() => void save()}
            className="flex items-center gap-2 rounded-full bg-[#fb23c2] px-4 py-2 text-sm disabled:opacity-40"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            {t('composer.personal.save')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
