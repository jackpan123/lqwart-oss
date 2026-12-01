import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const state = vi.hoisted(() => ({
  assetRows: [] as { id: string; contentType: string }[],
  inserted: [] as unknown[],
}));

vi.mock('@/core/db', () => {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = self;
  chain.from = self;
  chain.where = self;
  chain.orderBy = self;
  chain.limit = () => Promise.resolve([{ id: 'kit_1' }]);
  chain.insert = self;
  chain.values = (v: unknown) => {
    state.inserted.push(v);
    return chain;
  };
  chain.onConflictDoNothing = () => ({
    returning: () => Promise.resolve([]),
    then: (r: (v: unknown) => unknown) => Promise.resolve(undefined).then(r),
  });
  // 资产可见性查询:select().from().where() 直接 await(批量)或 .limit(1)(单条)
  chain.then = (r: (v: unknown) => unknown) =>
    Promise.resolve(state.assetRows).then(r);
  return { db: () => chain };
});
vi.mock('@/shared/models/media-asset', () => ({
  visibleAssetWhere: () => undefined,
}));

import {
  addBrandKitItems,
  saveAssetToBrandKit,
} from '@/shared/models/brand-kit';

describe('Brand Kit 只收图片', () => {
  beforeEach(() => {
    state.inserted.length = 0;
    state.assetRows = [];
  });

  it('saveAssetToBrandKit:视频 assetId 被拒,不入库', async () => {
    state.assetRows = [{ id: 'v1', contentType: 'video/mp4' }];
    const chainLimit = await import('@/core/db');
    const c = chainLimit.db() as unknown as { limit: unknown };
    c.limit = () => Promise.resolve(state.assetRows);
    await expect(saveAssetToBrandKit('u1', 'v1')).resolves.toBe('not_image');
    expect(state.inserted).toHaveLength(0);
  });

  it('saveAssetToBrandKit:图片照旧入库', async () => {
    state.assetRows = [{ id: 'i1', contentType: 'image/png' }];
    const c = (await import('@/core/db')).db() as unknown as { limit: unknown };
    c.limit = () => Promise.resolve(state.assetRows);
    const res = await saveAssetToBrandKit('u1', 'i1');
    expect(res).not.toBeNull();
    expect(res).not.toBe('not_image');
    expect(state.inserted).toHaveLength(1);
  });

  it('addBrandKitItems:非图片资产被跳过,图片保留', async () => {
    state.assetRows = [
      { id: 'v1', contentType: 'video/mp4' },
      { id: 'i1', contentType: 'image/webp' },
    ];
    await addBrandKitItems('u1', [
      { slot: 'image', assetId: 'v1' },
      { slot: 'image', assetId: 'i1' },
    ] as never);
    const values = state.inserted.at(-1) as { assetId: string }[];
    expect(values.map((v) => v.assetId)).toEqual(['i1']);
  });
});
