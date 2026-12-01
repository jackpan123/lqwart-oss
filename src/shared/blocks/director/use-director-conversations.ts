'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { DirectorAgentSession } from '@/shared/contracts/director';
import { directorEditorSessionId } from '@/shared/contracts/director-editor-session';

type Action =
  | { action: 'create'; title: string }
  | { action: 'rename'; id: string; title: string }
  | { action: 'archive'; id: string };

export function useDirectorConversations(
  storyId: string,
  enabled: boolean,
  scope: 'project' | 'editor' = 'project'
) {
  const [sessions, setSessions] = useState<DirectorAgentSession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadedStory, setLoadedStory] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pendingCreate = useRef<string | null>(null);
  const changing = useRef(false);
  const generation = useRef(0);
  const storageKey = `lqwart:director:conversation:${storyId}${scope === 'editor' ? ':editor' : ''}`;
  const endpoint = `/api/director/stories/${storyId}/agent/sessions`;

  const read = useCallback(async () => {
    if (scope === 'editor') {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'editor' }),
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.data?.id)
        throw new Error('editor unavailable');
      return [result.data] as DirectorAgentSession[];
    }
    const response = await fetch(endpoint);
    const result = await response.json();
    if (!response.ok || !result.success || !Array.isArray(result.data))
      throw new Error('conversations unavailable');
    return (result.data as DirectorAgentSession[]).filter(
      (s) => s.id !== directorEditorSessionId(storyId)
    );
  }, [endpoint, scope, storyId]);
  const select = useCallback(
    (id: string) => {
      setSelectedId(id);
      try {
        window.localStorage.setItem(storageKey, id);
      } catch {
        /* Session still works without storage. */
      }
    },
    [storageKey]
  );
  const reload = useCallback(async () => {
    const epoch = generation.current;
    setFailed(false);
    try {
      const rows = await read();
      if (epoch !== generation.current) return;
      setSessions(rows);
      let saved: string | null = null;
      try {
        saved = window.localStorage.getItem(storageKey);
      } catch {
        /* use primary */
      }
      setSelectedId(
        (current) =>
          rows.find((s) => s.id === current)?.id ??
          rows.find((s) => s.id === saved)?.id ??
          rows.find((s) => s.isPrimary)?.id ??
          rows[0]?.id ??
          null
      );
      setLoadedStory(storyId);
    } catch {
      if (epoch === generation.current) setFailed(true);
    }
  }, [read, storageKey, storyId]);
  useEffect(() => {
    generation.current += 1;
    pendingCreate.current = null;
    changing.current = false;
    setBusy(false);
    setSessions([]);
    setSelectedId(null);
    setLoadedStory(null);
    if (enabled) void reload();
    return () => {
      generation.current += 1;
    };
  }, [enabled, reload]);

  const mutate = useCallback(
    async (action: Action) => {
      if (changing.current) return false;
      changing.current = true;
      setBusy(true);
      setFailed(false);
      const epoch = generation.current;
      const input =
        action.action === 'create'
          ? {
              ...action,
              id:
                pendingCreate.current ??
                (pendingCreate.current = `das_${crypto.randomUUID()}`),
            }
          : action;
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        });
        const result = await response.json();
        if (!response.ok || !result.success)
          throw new Error('conversation change failed');
        const rows = await read();
        if (epoch !== generation.current) return false;
        setSessions(rows);
        if (input.action === 'create') {
          pendingCreate.current = null;
          select(input.id);
        } else if (input.action === 'archive' && selectedId === input.id)
          select(rows.find((s) => s.isPrimary)?.id ?? rows[0].id);
        return true;
      } catch {
        if (epoch === generation.current) setFailed(true);
        return false;
      } finally {
        if (epoch === generation.current) {
          changing.current = false;
          setBusy(false);
        }
      }
    },
    [endpoint, read, select, selectedId]
  );

  return {
    sessions,
    selectedId,
    select,
    mutate,
    reload,
    busy,
    failed,
    ready: enabled && loadedStory === storyId && selectedId !== null,
  };
}
