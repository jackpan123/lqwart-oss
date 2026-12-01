/**
 * 「库里那批迁移是哪一版」的读面 + 同步判据。
 *
 * 迁移与代码是**两条独立的部署线**(cloudbuild.yaml:先 migrate,再 deploy 两个
 * 镜像;CF 前端还是第三条)。它们错位的时候不会有任何报错 —— 新代码读一张还没
 * 建的表,表现是某条路由偶发 500;所以 migrate 那一步会把「这批迁移的指纹」写进
 * config,而运维面把「我这个进程期望的指纹」跟它对上。
 *
 * 两条这里必须钉死的语义:
 *
 * ① **没有标记 = 没同步**,不是「先当它同步」。空库、老库、或者 record 脚本那
 *   一步没跑成,读到的都是 null;这时候报 `migrationInSync: true` 等于把「查不
 *   到」说成「没问题」,而这个字段存在的唯一理由就是回答这个问题。
 * ② **`unknown` 不等于 `unknown`**。进程没拿到注入值时 `expected` 是字面量
 *   `'unknown'`;要是拿它跟库里的值做普通相等比较,两边都 unknown 的那种最糟
 *   的情况(谁都不知道自己是哪一版)反而会报「同步」。
 */
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import {
  migrationInSync,
  readReleaseMarkers,
  MIGRATION_JOURNAL_HASH_CONFIG_NAME,
  MIGRATION_RELEASE_SHA_CONFIG_NAME,
} from '@/platform/runtime/release-status';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

describe('readReleaseMarkers', () => {
  let db: KernelTestDb;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
  });

  const seed = async (rows: { name: string; value: string | null }[]) => {
    for (const row of rows) await db.insert(schema.config).values(row);
  };

  it('一行都没有 → 两个都是 null(「查不到」不许被说成「没问题」)', async () => {
    expect(await readReleaseMarkers(db)).toEqual({
      releaseSha: null,
      migrationJournalHash: null,
    });
  });

  it('两行都在 → 原样读出来', async () => {
    await seed([
      { name: MIGRATION_RELEASE_SHA_CONFIG_NAME, value: 'abc123' },
      { name: MIGRATION_JOURNAL_HASH_CONFIG_NAME, value: 'journal-sha256' },
    ]);

    expect(await readReleaseMarkers(db)).toEqual({
      releaseSha: 'abc123',
      migrationJournalHash: 'journal-sha256',
    });
  });

  it('只有一行 → 另一个是 null(半态照实说)', async () => {
    await seed([
      { name: MIGRATION_JOURNAL_HASH_CONFIG_NAME, value: 'journal-sha256' },
    ]);

    expect(await readReleaseMarkers(db)).toEqual({
      releaseSha: null,
      migrationJournalHash: 'journal-sha256',
    });
  });

  it('行在但值是空/NULL → 当作 null(空标记不是标记)', async () => {
    await seed([
      { name: MIGRATION_RELEASE_SHA_CONFIG_NAME, value: null },
      { name: MIGRATION_JOURNAL_HASH_CONFIG_NAME, value: '   ' },
    ]);

    expect(await readReleaseMarkers(db)).toEqual({
      releaseSha: null,
      migrationJournalHash: null,
    });
  });

  it('不缓存:同一个进程里改一次库,下一次读就是新值', async () => {
    await seed([
      { name: MIGRATION_JOURNAL_HASH_CONFIG_NAME, value: 'first' },
    ]);
    expect((await readReleaseMarkers(db)).migrationJournalHash).toBe('first');

    // 走 record 脚本同款的 upsert 写路径。
    await db
      .insert(schema.config)
      .values({ name: MIGRATION_JOURNAL_HASH_CONFIG_NAME, value: 'second' })
      .onConflictDoUpdate({
        target: schema.config.name,
        set: { value: 'second' },
      });

    expect((await readReleaseMarkers(db)).migrationJournalHash).toBe('second');
  });

  it('不认识的 config 行不会串味', async () => {
    await seed([
      { name: 'kernel.accept_new_jobs', value: 'on' },
      { name: MIGRATION_RELEASE_SHA_CONFIG_NAME, value: 'abc123' },
    ]);

    expect(await readReleaseMarkers(db)).toEqual({
      releaseSha: 'abc123',
      migrationJournalHash: null,
    });
  });
});

describe('migrationInSync', () => {
  it.each([
    ['两边同值 → true', 'hash-a', 'hash-a', true],
    ['值不同 → false', 'hash-a', 'hash-b', false],
    ['库里没有标记 → false', 'hash-a', null, false],
    ['进程不知道自己是哪一版 → false', 'unknown', 'hash-a', false],
    ['两边都 unknown 也是 false(最糟的那种情况不许报同步)', 'unknown', 'unknown', false],
    ['进程 unknown + 库里没标记 → false', 'unknown', null, false],
  ])('%s', (_label, expected, applied, result) => {
    expect(migrationInSync(expected as string, applied as string | null)).toBe(
      result
    );
  });
});
