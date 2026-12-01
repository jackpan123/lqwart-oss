'use client';

/**
 * Director 编辑器 Timeline 视图的可拖布局 —— 目前只有右栏宽度
 * (`editor-rightpanel-21`,2026-09-08 落地)。
 *
 *   assetLibraryWidth: 320
 *   setAssetLibraryWidth: t => Math.max(256, Math.min(480, t))
 *   拖动时再按容器宽上钳:n = Math.min(n, r.clientWidth - 400 - 4)
 *     —— 中央舞台最窄 400(`min-w-[400px]`),4 是把手宽(`w-1`)。
 *   把手 `w-1 shrink-0 cursor-col-resize`,pointerdown 起拖。
 *
 * 我们照它:同一个 localStorage 键、同一个字段名、同一组钳值。没有 zustand,
 * 就一只 hook:挂载后读一次 localStorage,写在拖动结束(pointerup)时落一次,
 * 不逐帧写。
 *
 * 首屏一律用默认 320,挂载后再读 localStorage 换成用户的值 —— 不然 SSR 出的
 * 320 与客户端首帧的 400 会 hydration 不一致(这一页是 client component,但
 * 它挂在 RSC 壳里,仍有一次 SSR)。这一帧的跳动只在用户拖过之后才有。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const EDITOR_LAYOUT_STORAGE_KEY = 'director-video-editor';
export const ASSET_LIBRARY_WIDTH_DEFAULT = 388;
export const ASSET_LIBRARY_WIDTH_MIN = 256;
export const ASSET_LIBRARY_WIDTH_MAX = 480;
export const STAGE_MIN_WIDTH = 400;
export const COLUMN_HANDLE_WIDTH = 4;

interface StoredLayout {
  assetLibraryWidth?: unknown;
}

export function clampAssetLibraryWidth(width: number): number {
  if (!Number.isFinite(width)) return ASSET_LIBRARY_WIDTH_DEFAULT;
  return Math.max(
    ASSET_LIBRARY_WIDTH_MIN,
    Math.min(ASSET_LIBRARY_WIDTH_MAX, Math.round(width))
  );
}

/**
 * 拖动时的上钳:容器宽 − 舞台最窄 − 把手,然后照常走 256–480 的钳。
 * `setAssetLibraryWidth` 的 `Math.max(256, Math.min(480, t))` —— 所以容器比
 * 256 + 4 + 400 还窄时右栏仍停在 256、舞台被挤到 `min-w-[400px]` 溢出,
 */
export function capAssetLibraryWidth(
  width: number,
  containerWidth: number
): number {
  const cap = containerWidth - STAGE_MIN_WIDTH - COLUMN_HANDLE_WIDTH;
  return clampAssetLibraryWidth(Math.min(width, cap));
}

export function readStoredAssetLibraryWidth(
  storage: Pick<Storage, 'getItem'> | null | undefined
): number {
  try {
    const raw = storage?.getItem(EDITOR_LAYOUT_STORAGE_KEY);
    if (!raw) return ASSET_LIBRARY_WIDTH_DEFAULT;
    const parsed = JSON.parse(raw) as StoredLayout | null;
    const value = parsed?.assetLibraryWidth;
    return typeof value === 'number'
      ? clampAssetLibraryWidth(value)
      : ASSET_LIBRARY_WIDTH_DEFAULT;
  } catch {
    return ASSET_LIBRARY_WIDTH_DEFAULT;
  }
}

export function writeStoredAssetLibraryWidth(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  width: number
): void {
  if (!storage) return;
  try {
    let current: Record<string, unknown> = {};
    const raw = storage.getItem(EDITOR_LAYOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>;
      }
    }
    storage.setItem(
      EDITOR_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...current, assetLibraryWidth: width })
    );
  } catch {
    /* 隐私模式 / 配额满:布局不持久就不持久,别让编辑器为它报错。 */
  }
}

export interface AssetLibraryColumn {
  /** 右栏当前宽度(px)。 */
  width: number;
  /** 挂在放舞台 + 把手 + 右栏那一行上,拖动时按它的宽度上钳。 */
  rowRef: React.RefObject<HTMLDivElement | null>;
  /** 挂在竖把手上的三只指针事件。 */
  handleProps: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void;
  };
}

export function useAssetLibraryColumn(): AssetLibraryColumn {
  const [width, setWidth] = useState(ASSET_LIBRARY_WIDTH_DEFAULT);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  useEffect(() => {
    const stored = readStoredAssetLibraryWidth(
      typeof window === 'undefined' ? null : window.localStorage
    );
    if (stored !== ASSET_LIBRARY_WIDTH_DEFAULT) setWidth(stored);
  }, []);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      dragRef.current = { startX: event.clientX, startWidth: widthRef.current };
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        /* 合成事件 / 已失效的 pointerId 会抛 InvalidPointerId;拖动本身不靠它。 */
      }
      event.preventDefault();
    },
    []
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      /* 把手在右栏左边:往左拖 = 右栏变宽。 */
      const proposed = drag.startWidth - (event.clientX - drag.startX);
      const containerWidth = rowRef.current?.clientWidth;
      setWidth(
        containerWidth
          ? capAssetLibraryWidth(proposed, containerWidth)
          : clampAssetLibraryWidth(proposed)
      );
    },
    []
  );

  const finish = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      /* 同上;抛了也不能拦住下面这次落盘。 */
    }
    writeStoredAssetLibraryWidth(
      typeof window === 'undefined' ? null : window.localStorage,
      widthRef.current
    );
  }, []);

  return {
    width,
    rowRef,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finish,
      onPointerCancel: finish,
    },
  };
}
