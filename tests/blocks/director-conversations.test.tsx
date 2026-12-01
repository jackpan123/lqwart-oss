// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DirectorConversationTabs } from '@/shared/blocks/director/director-conversation-tabs';
import { useDirectorConversations } from '@/shared/blocks/director/use-director-conversations';

import { renderDirector } from '../helpers/director-intl';

const primary = {
  id: 'primary',
  title: null,
  isPrimary: true,
  status: 'active',
  storyId: 'story',
  lastSeq: 0,
} as any;

// Node 26 exposes an unconfigured localStorage; use a browser-like store here.
beforeEach(() => {
  const values = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear(),
    },
  });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});
it('restores selection and retries a lost create response with the same id, never calling generation', async () => {
  let rows = [primary];
  const posts: any[] = [];
  let lost = true;
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('/api/director/stories/story/agent/sessions');
    if (init?.method === 'POST') {
      const input = JSON.parse(String(init.body));
      posts.push(input);
      if (!rows.some((s) => s.id === input.id))
        rows.push({
          ...primary,
          id: input.id,
          title: input.title,
          isPrimary: false,
        });
      if (lost) {
        lost = false;
        throw new Error('response lost');
      }
      return Response.json({ success: true, data: rows[1] });
    }
    return Response.json({ success: true, data: rows });
  });
  vi.stubGlobal('fetch', fetcher);
  const { result, unmount } = renderHook(() =>
    useDirectorConversations('story', true)
  );
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => {
    expect(
      await result.current.mutate({ action: 'create', title: 'New Agent' })
    ).toBe(false);
  });
  await act(async () => {
    expect(
      await result.current.mutate({ action: 'create', title: 'New Agent' })
    ).toBe(true);
  });
  expect(posts[0].id).toBe(posts[1].id);
  expect(rows).toHaveLength(2);
  expect(result.current.selectedId).toBe(rows[1].id);
  unmount();
  const restored = renderHook(() => useDirectorConversations('story', true));
  await waitFor(() =>
    expect(restored.result.current.selectedId).toBe(rows[1].id)
  );
});
it('switches tabs without sending a message and prevents a busy switch', () => {
  const select = vi.fn();
  const c = {
    sessions: [
      primary,
      { ...primary, id: 'second', title: 'New Agent', isPrimary: false },
    ],
    selectedId: 'primary',
    select,
    mutate: vi.fn(),
    reload: vi.fn(),
    busy: false,
    failed: false,
    ready: true,
  };
  const { rerender } = renderDirector(
    <DirectorConversationTabs conversations={c} disabled={false} />
  );
  fireEvent.click(screen.getByRole('tab', { name: 'New Agent' }));
  expect(select).toHaveBeenCalledWith('second');
  expect(c.mutate).not.toHaveBeenCalled();
  select.mockClear();
  rerender(<DirectorConversationTabs conversations={c} disabled />);
  fireEvent.click(screen.getByRole('tab', { name: 'New Agent' }));
  expect(select).not.toHaveBeenCalled();
});

it('opens an independent editor without changing the project selection or posting a message', async () => {
  const editor = {
    ...primary,
    id: 'das_editor_story',
    title: 'LQW Editor',
    isPrimary: false,
  };
  const second = { ...primary, id: 'second', isPrimary: false };
  window.localStorage.setItem('lqwart:director:conversation:story', second.id);
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('/api/director/stories/story/agent/sessions');
    if (init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ action: 'editor' });
      return Response.json({ success: true, data: editor });
    }
    return Response.json({ success: true, data: [primary, second, editor] });
  });
  vi.stubGlobal('fetch', fetcher);
  const project = renderHook(() => useDirectorConversations('story', true));
  const editing = renderHook(() =>
    useDirectorConversations('story', true, 'editor')
  );
  await waitFor(() =>
    expect(editing.result.current.selectedId).toBe(editor.id)
  );
  await waitFor(() =>
    expect(project.result.current.selectedId).toBe(second.id)
  );
  expect(project.result.current.sessions.map((s) => s.id)).toEqual([
    'primary',
    'second',
  ]);
  expect(
    window.localStorage.getItem('lqwart:director:conversation:story')
  ).toBe(second.id);
  editing.unmount();
  const restored = renderHook(() =>
    useDirectorConversations('story', true, 'editor')
  );
  await waitFor(() =>
    expect(restored.result.current.selectedId).toBe(editor.id)
  );
  expect(
    fetcher.mock.calls.every(([url]) => url.endsWith('/agent/sessions'))
  ).toBe(true);
});
