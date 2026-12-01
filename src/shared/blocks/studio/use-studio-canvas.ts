'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  CanvasSnapshot,
  type CanvasCommand,
  type CanvasDocument,
  type CanvasExecuteResult,
} from '@/shared/contracts/director-canvas';

import { clearStudioRequestKey, studioRequestKey } from './studio-request-key';

export class CanvasRequestError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export async function canvasRequest<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json();
  if (!response.ok || !payload.success) {
    throw new CanvasRequestError(
      payload.error?.message || 'The workspace could not be updated.',
      response.status
    );
  }
  return payload.data as T;
}

/** Layout drafts survive read failures and CAS conflicts; a poll never overwrites edits. */
export function useStudioCanvas(storyId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<CanvasSnapshot | null>(null);
  const [document, setDocument] = useState<CanvasDocument | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const state = useRef({ snapshot, document, dirty, conflict });
  state.current = { snapshot, document, dirty, conflict };
  const editHistory = useRef<{
    past: CanvasDocument[];
    future: CanvasDocument[];
  }>({ past: [], future: [] });
  const saving = useRef<Promise<CanvasSnapshot> | null>(null);
  const requestKeys = useRef(new Map<string, string>());
  const commandBodies = useRef(new Map<string, CanvasCommand>());
  const url = `/api/director/stories/${storyId}/canvas`;

  const reload = useCallback(
    async (discard = false) => {
      try {
        const next = CanvasSnapshot.parse(await canvasRequest(url));
        setReadError(null);
        if (
          state.current.snapshot &&
          next.revision < state.current.snapshot.revision
        ) {
          return state.current.snapshot;
        }
        // Only update execution history while a local document is dirty.
        if (state.current.dirty && !discard) {
          setSnapshot((previous) =>
            previous ? { ...previous, executions: next.executions } : next
          );
        } else {
          state.current = {
            snapshot: next,
            document: next.document,
            dirty: false,
            conflict: discard ? false : state.current.conflict,
          };
          setSnapshot(next);
          setDocument(next.document);
          setDirty(false);
          if (discard) {
            setConflict(false);
            setError(null);
          }
        }
        return next;
      } catch (failure) {
        setReadError(
          failure instanceof Error
            ? failure.message
            : 'Could not load workspace.'
        );
        return null;
      }
    },
    [url]
  );

  useEffect(() => {
    editHistory.current = { past: [], future: [] };
    setSnapshot(null);
    setDocument(null);
    setDirty(false);
    setConflict(false);
    if (enabled) void reload(true);
  }, [enabled, reload]);

  const update = useCallback(
    (change: (value: CanvasDocument) => CanvasDocument) => {
      const current = state.current.document;
      if (!current) return;
      const next = change(current);
      if (JSON.stringify(next) === JSON.stringify(current)) return;
      editHistory.current = {
        past: [...editHistory.current.past, current].slice(-50),
        future: [],
      };
      state.current = { ...state.current, document: next, dirty: true };
      setDocument(next);
      setDirty(true);
      setError(null);
    },
    []
  );

  const travel = useCallback((direction: 'undo' | 'redo') => {
    if (state.current.conflict || !state.current.document) return;
    const history = editHistory.current;
    const list = direction === 'undo' ? history.past : history.future;
    const next = list.at(-1);
    if (!next) return;
    editHistory.current =
      direction === 'undo'
        ? {
            past: history.past.slice(0, -1),
            future: [...history.future, state.current.document],
          }
        : {
            past: [...history.past, state.current.document],
            future: history.future.slice(0, -1),
          };
    state.current = { ...state.current, document: next, dirty: true };
    setDocument(next);
    setDirty(true);
    setError(null);
  }, []);

  const save = useCallback(async (): Promise<CanvasSnapshot> => {
    while (saving.current) await saving.current;
    const current = state.current;
    if (!current.snapshot || !current.document)
      throw new Error('Workspace is still loading.');
    if (current.conflict)
      throw new Error(
        'Reload the server version before saving. Your local draft is preserved.'
      );
    if (!current.dirty) return current.snapshot;
    const submitted = current.document;
    setBusy(true);
    setError(null);
    const task = canvasRequest<CanvasSnapshot>(url, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        expectedRevision: current.snapshot.revision,
        document: submitted,
      }),
    });
    saving.current = task;
    try {
      const next = CanvasSnapshot.parse(await task);
      const changedDuringSave = state.current.document !== submitted;
      state.current = {
        ...state.current,
        snapshot: next,
        document: changedDuringSave ? state.current.document : next.document,
        dirty: changedDuringSave,
      };
      setSnapshot(next);
      if (!changedDuringSave) {
        setDocument(next.document);
        setDirty(false);
      }
      return next;
    } catch (failure) {
      if (failure instanceof CanvasRequestError && failure.status === 409) {
        state.current.conflict = true;
        setConflict(true);
      }
      setError(
        failure instanceof Error ? failure.message : 'Could not save workspace.'
      );
      throw failure;
    } finally {
      saving.current = null;
      setBusy(false);
    }
  }, [url]);

  useEffect(() => {
    if (!dirty || conflict || busy || error) return;
    const timer = setTimeout(() => {
      void save().catch(() => undefined);
    }, 900);
    return () => clearTimeout(timer);
  }, [document, dirty, conflict, busy, error, save]);

  const execute = useCallback(
    async (
      nodeId: string,
      form: { formId: string; values: Record<string, unknown> }
    ) => {
      update((doc) => ({
        ...doc,
        nodes: doc.nodes.map((node) =>
          node.id === nodeId && node.type === 'asset'
            ? { ...node, data: { ...node.data, form } }
            : node
        ),
      }));
      try {
        const saved = await save();
        const node = saved.document.nodes.find((item) => item.id === nodeId);
        if (!node) throw new Error('This node no longer exists.');
        const slot = `${nodeId}:${node.inputRevision}`;
        const unresolved = saved.executions.find(
          (item) =>
            item.nodeId === nodeId &&
            item.inputRevision === node.inputRevision &&
            !item.jobId &&
            !['NOT_ACCEPTED', 'FAILED'].includes(item.state)
        );
        const requestKey =
          requestKeys.current.get(slot) ??
          studioRequestKey(storyId, `execute:${slot}`, unresolved?.requestKey);
        requestKeys.current.set(slot, requestKey);
        setBusy(true);
        setError(null);
        const result = await canvasRequest<CanvasExecuteResult>(
          `${url}/execute`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              nodeId,
              expectedInputRevision: node.inputRevision,
              requestKey,
            }),
          }
        );
        requestKeys.current.delete(slot);
        clearStudioRequestKey(storyId, `execute:${slot}`);
        await reload();
        window.dispatchEvent(new Event('director:resources-invalidated'));
        return result;
      } catch (failure) {
        setError(
          failure instanceof Error
            ? failure.message
            : 'Generation did not start.'
        );
        return null;
      } finally {
        setBusy(false);
      }
    },
    [reload, save, storyId, update, url]
  );

  const command = useCallback(
    async (input: CanvasCommand) => {
      try {
        const saved = await save();
        setBusy(true);
        setError(null);
        let body =
          'expectedRevision' in input
            ? { ...input, expectedRevision: saved.revision }
            : input;
        // A successful command can advance the document before its response is
        // lost. Retry the entire original command, including its old revision.
        let commandStorageKey: string | null = null;
        if (input.action === 'add-to-timeline') {
          commandStorageKey = `lqwart:studio:${storyId}:command:${input.requestKey}`;
          let prior = commandBodies.current.get(input.requestKey);
          if (!prior) {
            try {
              const stored = sessionStorage.getItem(commandStorageKey);
              if (stored) prior = JSON.parse(stored) as CanvasCommand;
            } catch {
              /* In-memory retry still works without browser storage. */
            }
          }
          if (prior) body = prior;
          else {
            commandBodies.current.set(input.requestKey, body);
            try {
              sessionStorage.setItem(commandStorageKey, JSON.stringify(body));
            } catch {
              /* Optional persistent recovery. */
            }
          }
        }
        const next = CanvasSnapshot.parse(
          await canvasRequest(`${url}/commands`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
        );
        if (input.action === 'add-to-timeline') {
          commandBodies.current.delete(input.requestKey);
          try {
            if (commandStorageKey) sessionStorage.removeItem(commandStorageKey);
          } catch {
            /* Optional persistent recovery. */
          }
        }
        state.current = {
          snapshot: next,
          document: next.document,
          dirty: false,
          conflict: false,
        };
        setSnapshot(next);
        setDocument(next.document);
        setDirty(false);
        window.dispatchEvent(new Event('director:board-invalidated'));
        return true;
      } catch (failure) {
        // This specific CAS response is emitted before the timeline mutation or
        // receipt is written. Unknown failures and other conflicts must retain
        // their original payload because the action may already have succeeded.
        if (
          input.action === 'add-to-timeline' &&
          failure instanceof CanvasRequestError &&
          failure.status === 409 &&
          failure.message ===
            'The canvas selection changed. Reload before adding the clip.'
        ) {
          commandBodies.current.delete(input.requestKey);
          clearStudioRequestKey(
            storyId,
            `timeline:${input.sourceNodeId}:${input.track}`
          );
          try {
            sessionStorage.removeItem(
              `lqwart:studio:${storyId}:command:${input.requestKey}`
            );
          } catch {
            /* Optional persistent recovery. */
          }
          state.current.conflict = true;
          setConflict(true);
        }
        setError(
          failure instanceof Error
            ? failure.message
            : 'The change could not be applied.'
        );
        return false;
      } finally {
        setBusy(false);
      }
    },
    [save, storyId, url]
  );

  const pending = snapshot?.executions.some(
    (item) =>
      !['SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED', 'NOT_ACCEPTED'].includes(
        item.state.toUpperCase()
      )
  );
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void reload();
    window.addEventListener('director:resources-invalidated', refresh);
    const timer = pending ? setInterval(refresh, 4000) : null;
    return () => {
      window.removeEventListener('director:resources-invalidated', refresh);
      if (timer) clearInterval(timer);
    };
  }, [enabled, pending, reload]);

  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty]);

  return {
    snapshot,
    document,
    update,
    travel,
    save,
    reload,
    execute,
    command,
    busy,
    dirty,
    conflict,
    error: error ?? readError,
  };
}

export type StudioCanvasApi = ReturnType<typeof useStudioCanvas>;
