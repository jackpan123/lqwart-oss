// @vitest-environment happy-dom
import { act, createRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AssetGrid } from '@/shared/blocks/image-suite/asset-grid';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

const cardSpy = vi.hoisted(() => ({ renders: 0 }));

vi.mock('@/shared/blocks/image-suite/asset-card', () => ({
  AssetCard: () => {
    cardSpy.renders += 1;
    return <div data-testid="asset-card" />;
  },
}));

class StubResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

const ITEM: AssetLibraryItem = {
  id: 'asset-1',
  createdAt: 1_754_000_000_000,
  groupKey: '2026-08',
  kind: 'image',
  contentType: 'image/png',
  url: 'https://media.example.com/asset-1.png',
  thumbUrl: null,
  width: 1024,
  height: 1024,
  durationMs: null,
  resolutionLabel: '1K',
  prompt: null,
  title: null,
  modelSlug: null,
  toolSlug: null,
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'kernel',
};

const ITEMS = [ITEM];
const SELECTED = new Set<string>();
const NO_LEADING_CELLS: React.ReactNode[] = [];
const SCROLL_REF = createRef<HTMLDivElement>();
const NOOP = () => undefined;
const NOOP_MANY = () => undefined;
const NOOP_FAVORITE = () => undefined;

function Harness() {
  const [mode, setMode] = useState('create');
  return (
    <>
      <button type="button" onClick={() => setMode('variations')}>
        {mode}
      </button>
      <AssetGrid
        items={ITEMS}
        leadingCells={NO_LEADING_CELLS}
        selected={SELECTED}
        scrollRef={SCROLL_REF}
        onToggleSelect={NOOP}
        onToggleSelectMany={NOOP_MANY}
        onToggleFavorite={NOOP_FAVORITE}
        onOpenDetail={NOOP}
      />
    </>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  cardSpy.renders = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
  vi.spyOn(window.HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
    800
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('AssetGrid render isolation', () => {
  it('does not re-render asset cards when only the workbench mode changes', () => {
    act(() => root.render(<Harness />));
    const rendersAfterMount = cardSpy.renders;
    expect(rendersAfterMount).toBeGreaterThan(0);

    const button = container.querySelector('button');
    if (!button) throw new Error('Harness button was not rendered');
    act(() => button.click());

    expect(cardSpy.renders).toBe(rendersAfterMount);
  });
});
