'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export const productionInputClass =
  'w-full rounded-lg border border-white/15 bg-[#17181b] px-3 py-2 text-sm text-[#edeef0] outline-none focus:border-[#fb23c2] disabled:opacity-50';
export const productionButtonClass =
  'rounded-lg border border-white/15 px-3 py-2 text-sm text-[#edeef0] hover:bg-white/10 disabled:cursor-default disabled:opacity-40';

type Revision<S> = { id: string; revision: number; spec: S; createdAt: number };

/** A remote refresh or historical selection must never silently replace edits. */
export function useProductionDraft<S, R extends Revision<S>>({
  url,
  initialSpec,
  method,
  decodeList,
  decodeRevision,
  validate,
  onSaved,
}: {
  url: string;
  initialSpec: S;
  method: 'POST' | 'PATCH';
  decodeList: (data: unknown) => { current: R | null; versions: R[] };
  decodeRevision: (data: unknown) => R;
  validate: (spec: S) => string | null;
  onSaved?: (revision: R) => void;
}) {
  const [draft, setDraft] = useState(initialSpec);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initialSpec));
  const [current, setCurrent] = useState<R | null>(null);
  const [versions, setVersions] = useState<R[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingDiscard, setPendingDiscard] = useState(false);
  const pendingAction = useRef<(() => void) | null>(null);
  const savingRef = useRef(false);
  const request = useRef(0);
  const initialRef = useRef(initialSpec);
  initialRef.current = initialSpec;
  const dirty = JSON.stringify(draft) !== baseline;

  const load = useCallback(async () => {
    const sequence = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(url);
      const payload = await response.json();
      if (!response.ok || !payload.success)
        throw new Error(
          payload.error?.message || 'Could not load versions. Try again.'
        );
      const next = decodeList(payload.data);
      if (request.current !== sequence) return;
      const spec = next.current?.spec ?? initialRef.current;
      setCurrent(next.current);
      setVersions(next.versions);
      setDraft(spec);
      setBaseline(JSON.stringify(spec));
      setLoaded(true);
      setConflict(false);
      setNotice(null);
    } catch (cause) {
      if (request.current === sequence)
        setError(
          cause instanceof Error ? cause.message : 'Could not load versions.'
        );
    } finally {
      if (request.current === sequence) setLoading(false);
    }
  }, [url, decodeList]);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function requestChange(action: () => void) {
    if (savingRef.current) return;
    if (!dirty) return action();
    pendingAction.current = action;
    setPendingDiscard(true);
  }

  async function save() {
    if (!loaded || loading || savingRef.current || conflict) return;
    const invalid = validate(draft);
    if (invalid) {
      setError(invalid);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseRevisionId: current?.id ?? null,
          spec: draft,
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.success) {
        if (response.status === 409 || payload.error?.code === 'conflict') {
          setConflict(true);
          throw new Error(
            'Another edit was saved. Your draft is still here. Reload the latest version before saving again.'
          );
        }
        throw new Error(
          payload.error?.message || 'Could not save. Your draft is still here.'
        );
      }
      const revision = decodeRevision(payload.data);
      setCurrent(revision);
      setDraft(revision.spec);
      setBaseline(JSON.stringify(revision.spec));
      setVersions((previous) =>
        [revision, ...previous.filter((item) => item.id !== revision.id)].sort(
          (a, b) => b.revision - a.revision
        )
      );
      setNotice(`Version ${revision.revision} saved.`);
      onSaved?.(revision);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not save. Your draft is still here.'
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return {
    draft,
    setDraft,
    current,
    versions,
    loading,
    loaded,
    saving,
    dirty,
    conflict,
    error,
    notice,
    pendingDiscard,
    requestChange,
    reload: () =>
      requestChange(() => {
        void load();
      }),
    loadVersion: (id: string) => {
      const version = versions.find((item) => item.id === id);
      if (version)
        requestChange(() => {
          setDraft(version.spec);
          setError(null);
          setNotice(
            `Version ${version.revision} loaded as a draft. Save to use it for future shots.`
          );
        });
    },
    confirmDiscard: () => {
      const action = pendingAction.current;
      pendingAction.current = null;
      setPendingDiscard(false);
      action?.();
    },
    cancelDiscard: () => {
      pendingAction.current = null;
      setPendingDiscard(false);
    },
    save,
  };
}

export function ProductionDraftFeedback({
  error,
  notice,
  pendingDiscard,
  confirmDiscard,
  cancelDiscard,
}: {
  error: string | null;
  notice: string | null;
  pendingDiscard: boolean;
  confirmDiscard: () => void;
  cancelDiscard: () => void;
}) {
  return (
    <>
      {error ? (
        <p role="alert" className="text-sm text-[#ff9aab]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-emerald-300">
          {notice}
        </p>
      ) : null}
      {pendingDiscard ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-amber-400/40 p-3 text-sm text-amber-100"
        >
          <p>Discard your unsaved changes?</p>
          <div className="flex gap-2">
            <button
              type="button"
              className={productionButtonClass}
              onClick={cancelDiscard}
            >
              Keep editing
            </button>
            <button
              type="button"
              className={productionButtonClass}
              onClick={confirmDiscard}
            >
              Discard changes
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
