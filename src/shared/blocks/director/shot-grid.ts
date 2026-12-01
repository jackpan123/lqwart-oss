'use client';

/**
 * - 横屏故事(16:9 / 4:3):列数按容器宽度算,格子给 `width: calc(...)`,
 *   高度由 aspect 比例撑出来;
 *   **固定行高**,宽度由 aspect 比例反推 —— 否则一行四张 9:16 会高到出屏。
 *
 * 画幅真相源是 `story.aspectRatio`(0064 的画幅锁),不是从首个视频的真实
 * 宽高反推 —— 板上一张画面都没有时反推无据可依,而 agent 在拍第一条片之前
 * 就已经把画幅定下来了。
 */
import { useEffect, useState, type CSSProperties, type RefObject } from 'react';

import type { DirectorBoard } from '@/shared/contracts/director';

const ASPECT_CLASS: Record<string, string> = {
  '16:9': 'aspect-video',
  '9:16': 'aspect-[9/16]',
  '1:1': 'aspect-square',
  '4:3': 'aspect-[4/3]',
  '3:4': 'aspect-[3/4]',
};

const PORTRAIT_HEIGHT: Record<number, number> = {
  1: 560,
  2: 480,
  3: 380,
  4: 300,
  5: 240,
  6: 200,
};

const SQUARE_HEIGHT: Record<number, number> = {
  1: 400,
  2: 340,
  3: 270,
  4: 220,
  5: 180,
  6: 150,
};

export const SHOT_CARD_COLUMNS = 4;
export const SHOT_GRID_GAP = 2;

export interface StoryAspect {
  aspectRatio: string;
  aspectClass: string;
  isPortrait: boolean;
  isSquare: boolean;
  /** 竖屏/方屏走固定行高排布,横屏走列宽百分比。 */
  useFixedHeight: boolean;
}

export function storyAspect(aspectRatio: string | null | undefined): StoryAspect {
  const ratio = aspectRatio ?? '16:9';
  const isPortrait = ratio === '9:16' || ratio === '3:4';
  const isSquare = ratio === '1:1';
  return {
    aspectRatio: ratio,
    aspectClass: ASPECT_CLASS[ratio] ?? 'aspect-video',
    isPortrait,
    isSquare,
    useFixedHeight: isPortrait || isSquare,
  };
}

/** 从故事板读画幅(缺省 16:9)。 */
export function useStoryAspect(board: DirectorBoard | null): StoryAspect {
  return storyAspect(board?.story.aspectRatio ?? null);
}

/**
 * 一列最窄 200px,上限是设定的列数。宽度还没量到(0)时先按上限画。
 */
export function landscapeColumnCount(
  width: number,
  max: number = SHOT_CARD_COLUMNS,
  gap: number = SHOT_GRID_GAP
): number {
  if (width === 0) return max;
  return Math.min(max, Math.max(1, Math.floor((width + gap) / (200 + gap))));
}

/** 格子的内联尺寸:横屏给列宽百分比,竖屏/方屏给固定行高。 */
export function shotGridItemStyle(
  columns: number,
  aspect: StoryAspect,
  gap: number = SHOT_GRID_GAP
): CSSProperties {
  if (aspect.useFixedHeight) {
    const table = aspect.isSquare ? SQUARE_HEIGHT : PORTRAIT_HEIGHT;
    const height = table[columns] ?? table[4];
    return { height };
  }
  return { width: `calc(${100 / columns}% - ${((columns - 1) * gap) / columns}px)` };
}

export function useContainerWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
