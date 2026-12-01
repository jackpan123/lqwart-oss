// @vitest-environment happy-dom
/**
 * `director-panel-prefs.ts` 与 `use-editor-layout.ts` 共用 localStorage 键
 * 任一方写盘都**只动自己的字段**,不把对方的抹掉 —— #477 之后用户拖过 Timeline
 * 右栏宽再切一次 Shot 视图的 tab,宽度不能回到 320。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDirectorPanelPrefs } from '@/shared/blocks/director/director-panel-prefs';
import {
  EDITOR_LAYOUT_STORAGE_KEY,
  readStoredAssetLibraryWidth,
  writeStoredAssetLibraryWidth,
} from '@/shared/blocks/director/use-editor-layout';

let host: HTMLDivElement;
let root: Root;
let patchRef: ((p: Record<string, unknown>) => void) | null = null;

function Probe() {
  const [, patch] = useDirectorPanelPrefs();
  patchRef = patch as (p: Record<string, unknown>) => void;
  return null;
}

/* 本仓的 happy-dom 没有 localStorage(只有 sessionStorage),给一只内存版。 */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'localStorage', {
    value: memoryStorage(),
    configurable: true,
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  patchRef = null;
});

const stored = () =>
  JSON.parse(window.localStorage.getItem(EDITOR_LAYOUT_STORAGE_KEY) ?? '{}');

describe('director-video-editor 这把键的两个写入方互不抹', () => {
  it('prefs 写盘保留 assetLibraryWidth;layout 写盘保留 activeAssetTab / topHeight', () => {
    writeStoredAssetLibraryWidth(window.localStorage, 372);
    act(() => {
      root.render(<Probe />);
    });
    act(() => {
      patchRef?.({ activeAssetTab: 'music', assetsPanelTopHeight: 420 });
    });
    expect(stored()).toEqual({
      assetLibraryWidth: 372,
      activeAssetTab: 'music',
      assetsPanelTopHeight: 420,
      assetsPanelWidth: 256,
    });

    writeStoredAssetLibraryWidth(window.localStorage, 300);
    expect(stored()).toEqual({
      assetLibraryWidth: 300,
      activeAssetTab: 'music',
      assetsPanelTopHeight: 420,
      assetsPanelWidth: 256,
    });
    expect(readStoredAssetLibraryWidth(window.localStorage)).toBe(300);
  });
});

describe('assetsPanelWidth(Shot / Scene 右栏宽)', () => {
  it('默认 256,读回来过 256–400 的钳,坏值回默认', async () => {
    const { clampAssetsPanelWidth } = await import(
      '@/shared/blocks/director/director-panel-prefs'
    );
    expect(clampAssetsPanelWidth(256)).toBe(256);
    expect(clampAssetsPanelWidth(100)).toBe(256);
    expect(clampAssetsPanelWidth(999)).toBe(400);
    expect(clampAssetsPanelWidth(333.4)).toBe(333);
    expect(clampAssetsPanelWidth(Number.NaN)).toBe(256);
  });
});
