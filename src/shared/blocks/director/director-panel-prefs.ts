'use client';

/**
 * partialize 键表含 `activeAssetTab` / `assetsPanelTopHeight` / `assetLibraryWidth`
 * / `assetsPanelWidth` 等)。
 *
 * 这里落地的是激活的 tab、右栏上卡高度、Shot / Scene 的 aside 宽。
 * `assetLibraryWidth`(Timeline 右栏宽)自 #477 起由 use-editor-layout.ts 写在
 * **同一把键**里,所以下面的 `write` 是合并写、不覆盖。
 *
 * 首帧一律用默认值、挂载后再读盘:SSR 拿不到 localStorage,直接读会水合
 * 不一致(仓内既有教训,见 director-composer-store 头注)。
 */
import { useCallback, useEffect, useState } from 'react';

const KEY = 'director-video-editor';

export const ASSET_TAB_KEYS = ['shots', 'music', 'vo', 'subtitle'] as const;
export type AssetTabKey = (typeof ASSET_TAB_KEYS)[number];

export interface DirectorPanelPrefs {
  activeAssetTab: AssetTabKey;
  assetsPanelTopHeight: number;
  /**
   * `assetsPanelWidth: 256`、`setAssetsPanelWidth: t => Math.max(256, Math.min(400, t))`;
   * 拖动时先 `Math.min(n, row.clientWidth - 400 - 20)`(主面板最窄 400,20 =
   * 把手 8 + aside 的 mr-3 12)再交给 setter。2026-09-08 落地。
   */
  assetsPanelWidth: number;
}

const DEFAULTS: DirectorPanelPrefs = {
  activeAssetTab: 'shots',
  assetsPanelTopHeight: 360,
  assetsPanelWidth: 256,
};

export function clampTopHeight(value: number): number {
  return Math.max(160, Math.min(800, Math.round(value)));
}

export function clampAssetsPanelWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULTS.assetsPanelWidth;
  return Math.max(256, Math.min(400, Math.round(value)));
}

export const ASSETS_MAIN_MIN_WIDTH = 400;
export const ASSETS_COLUMN_GUTTER = 20;

function read(): DirectorPanelPrefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<DirectorPanelPrefs>;
    return {
      activeAssetTab: (ASSET_TAB_KEYS as readonly string[]).includes(
        parsed.activeAssetTab ?? ''
      )
        ? (parsed.activeAssetTab as AssetTabKey)
        : DEFAULTS.activeAssetTab,
      assetsPanelTopHeight:
        typeof parsed.assetsPanelTopHeight === 'number'
          ? clampTopHeight(parsed.assetsPanelTopHeight)
          : DEFAULTS.assetsPanelTopHeight,
      assetsPanelWidth:
        typeof parsed.assetsPanelWidth === 'number'
          ? clampAssetsPanelWidth(parsed.assetsPanelWidth)
          : DEFAULTS.assetsPanelWidth,
    };
  } catch {
    // 隐私模式 / 禁站点数据下 localStorage 会直接抛,回默认值即可。
    return DEFAULTS;
  }
}

/**
 * `assetLibraryWidth`(Timeline 右栏宽,use-editor-layout.ts)等别的字段也住在
 * 这里。此前整对象覆盖,用户拖过右栏宽再切一次 tab,宽度就被抹回默认 —— 两个
 * 写入方共用一把键,谁都只能动自己的字段。
 */
function write(next: DirectorPanelPrefs): void {
  try {
    let current: Record<string, unknown> = {};
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>;
      }
    }
    window.localStorage.setItem(KEY, JSON.stringify({ ...current, ...next }));
  } catch {
    /* 写不进去不影响本次会话,静默即可。 */
  }
}

export function useDirectorPanelPrefs(): [
  DirectorPanelPrefs,
  (patch: Partial<DirectorPanelPrefs>) => void,
] {
  const [prefs, setPrefs] = useState<DirectorPanelPrefs>(DEFAULTS);

  useEffect(() => {
    setPrefs(read());
  }, []);

  const patch = useCallback((next: Partial<DirectorPanelPrefs>) => {
    setPrefs((prev) => {
      const merged = { ...prev, ...next };
      write(merged);
      return merged;
    });
  }, []);

  return [prefs, patch];
}
