/**
 * 上传历史(asset_upload)的 SQL 半边(PGlite,跑真实 migrations_postgres
 * 迁移链 —— 0016 建表是否真的能建、ON CONFLICT 是否真的按 (user_id, r2_key)
 * 生效,只有真跑一遍才知道)。
 *
 * 加载期纪律与 media-asset-query.test.ts 相同:模型层用模块级 `db()` 单例 +
 * `@/config/db/schema` 的表对象,两者都按 postgres 构建的 alias 语义 mock。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { decodeCursor, encodeCursor } from '@/shared/lib/cursor';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { listUploadHistory, recordUploads } = await import(
  '@/shared/models/asset-upload'
);

let userId: string;
let otherUserId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
});

function upload(n: number) {
  return {
    r2Key: `digest-${n}.png`,
    url: `https://media.test/digest-${n}.png`,
    contentType: 'image/png',
  };
}

describe('recordUploads + listUploadHistory', () => {
  it('round-trips a batch, newest first', async () => {
    await recordUploads(userId, [upload(1)]);
    // 拉开毫秒,理由同下一条用例:同毫秒时排序由随机 uuid 决胜,会偶发。
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recordUploads(userId, [upload(2)]);

    const { items, hasMore } = await listUploadHistory(userId);
    expect(hasMore).toBe(false);
    expect(items.map((item) => item.url)).toEqual([
      'https://media.test/digest-2.png',
      'https://media.test/digest-1.png',
    ]);
    expect(items[0]).toMatchObject({
      contentType: 'image/png',
    });
    expect(items[0].id).toMatch(/^upl_/);
    expect(typeof items[0].createdAt).toBe('number');
  });

  it('re-uploading the same key keeps one row and bumps it to the front', async () => {
    // 每步之间拉开毫秒:排序键是 (created_at, id),三次写入若落在同一毫秒,
    // 排序退化到随机 uuid 决胜 —— CI 机器上实红过一次(2026-08-11)。
    await recordUploads(userId, [upload(1)]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recordUploads(userId, [upload(2)]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    // 同 key 重传:url 也换新,断言「以最近一次为准」。
    await recordUploads(userId, [
      { ...upload(1), url: 'https://media.test/renamed-1.png' },
    ]);

    const { items } = await listUploadHistory(userId);
    expect(items).toHaveLength(2);
    expect(items[0].url).toBe('https://media.test/renamed-1.png');
    expect(items[1].url).toBe('https://media.test/digest-2.png');
  });

  it('tolerates duplicate keys within one batch', async () => {
    // PG 对「一条 INSERT 影响同一行两次」直接报错,模型层必须先在批内去重。
    await recordUploads(userId, [upload(1), upload(1)]);

    const { items } = await listUploadHistory(userId);
    expect(items).toHaveLength(1);
  });

  it('is scoped per user', async () => {
    await recordUploads(userId, [upload(1)]);
    await recordUploads(otherUserId, [upload(2)]);

    const { items } = await listUploadHistory(userId);
    expect(items.map((item) => item.url)).toEqual([
      'https://media.test/digest-1.png',
    ]);
  });

  it('pages with the (createdAt, id) keyset cursor', async () => {
    // 拉开毫秒,保证排序完全由 createdAt 决定。
    await recordUploads(userId, [upload(1)]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recordUploads(userId, [upload(2)]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await recordUploads(userId, [upload(3)]);

    const first = await listUploadHistory(userId, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.hasMore).toBe(true);

    const last = first.items.at(-1)!;
    const token = encodeCursor({ createdAt: last.createdAt, id: last.id });
    const second = await listUploadHistory(userId, {
      cursor: decodeCursor(token)!,
      limit: 2,
    });
    expect(second.hasMore).toBe(false);
    expect(second.items.map((item) => item.url)).toEqual([
      'https://media.test/digest-1.png',
    ]);
  });
});
