// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';

const state = vi.hoisted(() => ({
  filters: [] as Record<string, unknown>[],
  items: [] as any[],
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  Link: (p: any) => <a {...p} />,
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: { id: 'owner' } }),
}));
vi.mock('@/shared/hooks/use-asset-collections', () => ({
  useAssetCollections: () => ({
    labels: { items: [], refresh: state.refresh },
    folders: { items: [], refresh: state.refresh },
    facets: {},
  }),
}));
vi.mock('@/shared/hooks/use-asset-library', () => ({
  useAssetLibrary: (filter: Record<string, unknown>) => {
    state.filters.push(filter);
    return {
      items: state.items,
      skeleton: false,
      refreshing: false,
      error: null,
      unauthenticated: false,
      hasMore: false,
      canLoadMore: false,
      filterKey: JSON.stringify(filter),
      refresh: state.refresh,
      mutations: {},
      loadMore: state.refresh,
      loadUntil: state.refresh,
    };
  },
}));
vi.mock('@/shared/blocks/image-suite/asset-detail-dialog', () => ({
  AssetDetailDialog: ({ assetId }: any) =>
    assetId ? <div>Detail {assetId}</div> : null,
}));
vi.mock('@/shared/blocks/image-suite/asset-collection-dialog', () => ({
  AssetCollectionDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-ip-safety-dialog', () => ({
  AssetIpSafetyDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-grid', () => ({
  AssetGridSkeleton: () => <div>Loading</div>,
  AssetGrid: ({ items, onOpenDetail }: any) => (
    <div>
      {items.map((item: any) => (
        <button key={item.id} onClick={() => onOpenDetail(item.id)}>
          Asset {item.id}
        </button>
      ))}
    </div>
  ),
}));
afterEach(() => {
  cleanup();
  state.filters = [];
  state.items = [];
  state.push.mockClear();
  state.replace.mockClear();
  localStorage.clear();
});

it('uses the real all/chat query contract and opens the existing asset detail', () => {
  state.items = [
    { id: 'generated', source: 'kernel', labelIds: [], folderId: null },
  ];
  render(
    <AssetLibrary
      variant="creations"
      chatSessionId="session-1"
      requestedView="templates"
    />
  );
  expect(state.filters.at(-1)?.scope).toBe('all');
  fireEvent.click(screen.getByRole('button', { name: 'Asset generated' }));
  expect(screen.getByText('Detail generated')).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Current chat' }), {
    button: 0,
    ctrlKey: false,
  });
  expect(state.filters.at(-1)).toMatchObject({
    scope: 'chat',
    sessionId: 'session-1',
  });
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'All creations' }), {
    button: 0,
    ctrlKey: false,
  });
  expect(state.filters.at(-1)).toMatchObject({
    scope: 'all',
    sessionId: undefined,
  });
});

it('does not leak all-library assets into Current chat when no chat is open', () => {
  state.items = [
    { id: 'other-chat', source: 'kernel', labelIds: [], folderId: null },
  ];
  render(<AssetLibrary variant="creations" />);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Current chat' }), {
    button: 0,
    ctrlKey: false,
  });
  expect(screen.queryByRole('button', { name: 'Asset other-chat' })).toBeNull();
  expect(screen.getByText('No chat open')).toBeTruthy();
  expect(state.filters.at(-1)).toMatchObject({
    scope: 'unsorted',
    sessionId: undefined,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Start a new chat' }));
  expect(state.replace).toHaveBeenCalledWith('/suite/chat');
  expect(state.push).not.toHaveBeenCalled();
});

it('shows the observed compact empty state without inventing creations', () => {
  render(<AssetLibrary variant="creations" />);
  expect(screen.getByText('No creations yet')).toBeTruthy();
  expect(
    screen
      .getByRole('tab', { name: 'All creations' })
      .getAttribute('aria-selected')
  ).toBe('true');
});

it('reopens at All creations without remounting the live asset library', () => {
  const { rerender } = render(
    <AssetLibrary
      variant="creations"
      requestedScope={{ value: 'all', nonce: 0 }}
    />
  );
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Current chat' }), {
    button: 0,
    ctrlKey: false,
  });
  expect(
    screen
      .getByRole('tab', { name: 'Current chat' })
      .getAttribute('aria-selected')
  ).toBe('true');
  rerender(
    <AssetLibrary
      variant="creations"
      requestedScope={{ value: 'all', nonce: 1 }}
    />
  );
  expect(
    screen
      .getByRole('tab', { name: 'All creations' })
      .getAttribute('aria-selected')
  ).toBe('true');
  expect(state.filters.at(-1)?.scope).toBe('all');
});

it('changes scope and its real query with arrow keys without displaying another chat', async () => {
  render(<AssetLibrary variant="creations" chatSessionId="session-keys" />);
  const all = screen.getByRole('tab', { name: 'All creations' });
  const chat = screen.getByRole('tab', { name: 'Current chat' });
  act(() => all.focus());
  fireEvent.keyDown(all, { key: 'ArrowRight' });
  await waitFor(() => expect(document.activeElement).toBe(chat));
  expect(chat.getAttribute('aria-selected')).toBe('true');
  expect(state.filters.at(-1)).toMatchObject({
    scope: 'chat',
    sessionId: 'session-keys',
  });
  fireEvent.keyDown(chat, { key: 'ArrowLeft' });
  await waitFor(() => expect(document.activeElement).toBe(all));
  expect(all.getAttribute('aria-selected')).toBe('true');
  expect(state.filters.at(-1)).toMatchObject({
    scope: 'all',
    sessionId: undefined,
  });
});

it('uses the host new-chat callback instead of replacing its navigation context', () => {
  const start = vi.fn();
  render(<AssetLibrary variant="creations" onStartNewChat={start} />);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Current chat' }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Start a new chat' }));
  expect(start).toHaveBeenCalledTimes(1);
  expect(state.replace).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
});
