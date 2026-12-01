/**
 * Director 编辑器右栏宽度(`use-editor-layout.ts`,editor-rightpanel-21)。
 *
 * zustand persist 同名同形,别的字段原样保留)。坏值一律回默认 320、不抛。
 */
import { describe, expect, it } from 'vitest';

import {
  ASSET_LIBRARY_WIDTH_DEFAULT,
  capAssetLibraryWidth,
  clampAssetLibraryWidth,
  EDITOR_LAYOUT_STORAGE_KEY,
  readStoredAssetLibraryWidth,
  writeStoredAssetLibraryWidth,
} from '@/shared/blocks/director/use-editor-layout';

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map),
  };
}

describe('clampAssetLibraryWidth', () => {
  it('256–480 之间原样(取整),两头钳住,非数回默认 320', () => {
    expect(clampAssetLibraryWidth(320)).toBe(320);
    expect(clampAssetLibraryWidth(300.6)).toBe(301);
    expect(clampAssetLibraryWidth(100)).toBe(256);
    expect(clampAssetLibraryWidth(9999)).toBe(480);
    expect(clampAssetLibraryWidth(Number.NaN)).toBe(
      ASSET_LIBRARY_WIDTH_DEFAULT
    );
    expect(clampAssetLibraryWidth(Number.POSITIVE_INFINITY)).toBe(
      ASSET_LIBRARY_WIDTH_DEFAULT
    );
  });
});

describe('capAssetLibraryWidth', () => {
  it('容器够宽时与 clamp 同(1096 宽:上钳 692,480 封顶)', () => {
    expect(capAssetLibraryWidth(500, 1096)).toBe(480);
    expect(capAssetLibraryWidth(200, 1096)).toBe(256);
    expect(capAssetLibraryWidth(333, 1096)).toBe(333);
  });

  it('上钳先于 256–480 的钳(设计稿顺序):容器 900 → 最多 496 → 封顶 480;700 → 296', () => {
    expect(capAssetLibraryWidth(600, 900)).toBe(480);
    expect(capAssetLibraryWidth(480, 700)).toBe(296);
    expect(capAssetLibraryWidth(280, 700)).toBe(280);
  });

  it('容器窄到放不下 256 + 4 + 400 时右栏仍停在 256(设计稿就是这样,舞台自己溢出)', () => {
    expect(capAssetLibraryWidth(320, 600)).toBe(256);
    expect(capAssetLibraryWidth(100, 600)).toBe(256);
    expect(capAssetLibraryWidth(320, 300)).toBe(256);
  });
});

describe('localStorage 读写', () => {
  it('没存过 / 坏 JSON / 不是数字 → 默认 388,不抛', () => {
    expect(readStoredAssetLibraryWidth(memoryStorage())).toBe(
      ASSET_LIBRARY_WIDTH_DEFAULT
    );
    expect(
      readStoredAssetLibraryWidth(
        memoryStorage({ [EDITOR_LAYOUT_STORAGE_KEY]: '{oops' })
      )
    ).toBe(ASSET_LIBRARY_WIDTH_DEFAULT);
    expect(
      readStoredAssetLibraryWidth(
        memoryStorage({
          [EDITOR_LAYOUT_STORAGE_KEY]: JSON.stringify({
            assetLibraryWidth: '400',
          }),
        })
      )
    ).toBe(ASSET_LIBRARY_WIDTH_DEFAULT);
    expect(readStoredAssetLibraryWidth(null)).toBe(ASSET_LIBRARY_WIDTH_DEFAULT);
  });

  it('存过的值读回来仍过一遍钳;写入只动 assetLibraryWidth,别的字段原样保留', () => {
    const storage = memoryStorage({
      [EDITOR_LAYOUT_STORAGE_KEY]: JSON.stringify({
        assetLibraryWidth: 9999,
        activeAssetTab: 'music',
      }),
    });
    expect(readStoredAssetLibraryWidth(storage)).toBe(480);

    writeStoredAssetLibraryWidth(storage, 372);
    expect(JSON.parse(storage.dump()[EDITOR_LAYOUT_STORAGE_KEY])).toEqual({
      assetLibraryWidth: 372,
      activeAssetTab: 'music',
    });
    expect(readStoredAssetLibraryWidth(storage)).toBe(372);
  });

  it('存的东西不是对象(数组 / 字符串)就整个换成只有 assetLibraryWidth 的对象', () => {
    const storage = memoryStorage({ [EDITOR_LAYOUT_STORAGE_KEY]: '[1,2]' });
    writeStoredAssetLibraryWidth(storage, 300);
    expect(JSON.parse(storage.dump()[EDITOR_LAYOUT_STORAGE_KEY])).toEqual({
      assetLibraryWidth: 300,
    });
  });
});
