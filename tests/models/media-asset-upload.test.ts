/**
 * 上传写面(PGlite 级)。`createKernelTestDb` 跑真实迁移链
 * (migrations_postgres 全量),所以这里每条断言同时在验 0018:
 * source='upload' 过 CHECK、scope=upload/all/unsorted 的谓词分流、
 * dedup + 复活软删行。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

// 必须在 import 被测模块之前:assetUrl 的 BASE 在模块加载期读取。
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const { recordUploadedAsset } = await import(
  '@/shared/models/media-asset-upload'
);
const { LIBRARY_OWNER_ID, listLibraryAssets, getLibraryAsset } = await import(
  '@/shared/models/media-asset'
);

let userId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .delete(schema.mediaAsset)
    .where(eq(schema.mediaAsset.ownerId, LIBRARY_OWNER_ID));
});

function uploadInput(key: string) {
  return {
    userId,
    r2Key: `uploads/library/${userId}/${key}.png`,
    contentType: 'image/png',
    bytes: 1234,
    width: 800,
    height: 600,
    durationMs: null,
    title: 'photo.png',
  };
}

describe('recordUploadedAsset', () => {
  it('插入 media_asset + meta(source=upload 过 0018 CHECK),jobId 恒 NULL', async () => {
    const { assetId, deduped } = await recordUploadedAsset(uploadInput('a'));
    expect(deduped).toBe(false);

    const [row] = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, assetId));
    expect(row.jobId).toBeNull();
    expect(row.state).toBe('STORED');
    expect(row.ownerId).toBe(userId);

    const [meta] = await testDb
      .select()
      .from(schema.mediaAssetMeta)
      .where(eq(schema.mediaAssetMeta.assetId, assetId));
    expect(meta.source).toBe('upload');
    expect(meta.title).toBe('photo.png');
  });

  it('客户端探到的时长落 duration_ms;没探到就是 NULL(与从前同形)', async () => {
    const { assetId } = await recordUploadedAsset({
      ...uploadInput('dur'),
      r2Key: `uploads/library/${userId}/dur.wav`,
      contentType: 'audio/wav',
      width: null,
      height: null,
      durationMs: 6_000,
      title: 'tone.wav',
    });
    const [row] = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, assetId));
    expect(row.durationMs).toBe(6_000);
    expect(row.width).toBeNull();

    const plain = await recordUploadedAsset(uploadInput('nodur'));
    const [row2] = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, plain.assetId));
    expect(row2.durationMs).toBeNull();
  });

  it('重传同字节(dedup)只回填空着的 duration_ms,已有的不覆盖', async () => {
    const base = {
      ...uploadInput('dedup'),
      r2Key: `uploads/library/${userId}/dedup.mp3`,
      contentType: 'audio/mpeg',
      width: null,
      height: null,
      title: 'song.mp3',
    };
    const first = await recordUploadedAsset({ ...base, durationMs: null });
    const readBack = async () =>
      (
        await testDb
          .select()
          .from(schema.mediaAsset)
          .where(eq(schema.mediaAsset.id, first.assetId))
      )[0].durationMs;
    expect(await readBack()).toBeNull();

    const second = await recordUploadedAsset({ ...base, durationMs: 31_000 });
    expect(second).toEqual({ assetId: first.assetId, deduped: true });
    expect(await readBack()).toBe(31_000);

    await recordUploadedAsset({ ...base, durationMs: 5 });
    expect(await readBack()).toBe(31_000);
  });

  it('scope=upload 命中;all 与 unsorted 都排除上传件', async () => {
    const { assetId } = await recordUploadedAsset(uploadInput('b'));

    const upload = await listLibraryAssets({ userId, scope: 'upload' });
    expect(upload.items.map((item) => item.id)).toEqual([assetId]);
    expect(upload.items[0].source).toBe('upload');

    const all = await listLibraryAssets({ userId, scope: 'all' });
    expect(all.items).toEqual([]);
    const unsorted = await listLibraryAssets({ userId, scope: 'unsorted' });
    expect(unsorted.items).toEqual([]);
  });

  it('meta 缺行的 kernel 老数据不被 all/unsorted 的排除谓词误伤', async () => {
    // 手插一行没有 meta 的资产(0013 之前的老形态):source 为 NULL,
    // IS DISTINCT FROM 'upload' 必须放行,`!=` 写法会把它整批漏掉。
    await testDb.insert(schema.mediaAsset).values({
      id: 'legacy-1',
      ownerType: 'user',
      ownerId: userId,
      r2Key: 'gen/legacy-1/o0.png',
      contentType: 'image/png',
      width: 1024,
      height: 1024,
      state: 'STORED',
    });

    const all = await listLibraryAssets({ userId, scope: 'all' });
    expect(all.items.map((item) => item.id)).toEqual(['legacy-1']);
  });

  it('归入文件夹后,folder scope 看得见上传件', async () => {
    const { assetId } = await recordUploadedAsset(uploadInput('c'));
    await testDb.insert(schema.assetFolder).values({
      id: 'fld-up',
      userId,
      name: 'Box',
      nameKey: 'box',
    });
    await testDb
      .insert(schema.assetFolderItem)
      .values({ userId, assetId, folderId: 'fld-up' });

    const folder = await listLibraryAssets({
      userId,
      scope: 'folder',
      folderId: 'fld-up',
    });
    expect(folder.items.map((item) => item.id)).toEqual([assetId]);
  });

  it('同 key 重传 = dedup 复用,且复活软删行', async () => {
    const first = await recordUploadedAsset(uploadInput('d'));
    await testDb
      .insert(schema.mediaAssetHidden)
      .values({ userId, assetId: first.assetId });
    // 软删后 upload 范围看不见它。
    expect(
      (await listLibraryAssets({ userId, scope: 'upload' })).items
    ).toEqual([]);

    const second = await recordUploadedAsset(uploadInput('d'));
    expect(second.deduped).toBe(true);
    expect(second.assetId).toBe(first.assetId);

    // 行没有翻倍,软删行被清掉,资产重新可见。
    const rows = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.id, first.assetId));
    expect(rows).toHaveLength(1);
    const item = await getLibraryAsset(userId, first.assetId);
    expect(item?.source).toBe('upload');
    expect(
      (await listLibraryAssets({ userId, scope: 'upload' })).items
    ).toHaveLength(1);
  });
});
