/**
 * 「库里那批迁移是哪一版」—— 部署对版的读面。
 *
 * 迁移与代码是**两条独立的部署线**(cloudbuild.yaml:先 migrate,再 build/deploy
 * 两个镜像;CF 前端还是第三条)。它们错位的时候不报错 —— 新代码读一张还没建的
 * 列,表现是某条路由偶发 500;旧镜像遇上新迁移,表现是某个字段永远是空的。
 *
 * 所以 migrate 那一步跑完会把「这批迁移的指纹 + 这次发布的 SHA」写进 `config`
 * (scripts/release/record-migration-release.ts),而进程侧把「我期望的指纹」
 * (env `MIGRATION_JOURNAL_HASH`,构建期由同一个 fingerprint.mjs 算出)跟它对
 * 上,给运维一句布尔。
 *
 * 两条语义在这里钉死:
 *
 * ① **不缓存**。这两行的用途就是「现在这一刻库是什么样」;缓存一个用来查错位
 *   的字段,只会在真出事的那次给出上一次的答案。读面每次一条 select,而它只在
 *   鉴权门后的 /health/deep 上被调用 —— 不是热路径。
 * ② **查不到 = 没同步**。空库、老库、或者 record 那一步没跑成,读到的都是 null;
 *   这时候报「同步」等于把「不知道」说成「没问题」,而这个字段存在的唯一理由
 *   就是回答这个问题。
 */
import { inArray } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import type { KernelDb } from '@/platform/kernel/accept';

/** 迁移那一步写下的两行 config —— 名字是契约,改名等于把对版功能静默关掉。 */
export const MIGRATION_RELEASE_SHA_CONFIG_NAME = 'ops.migration_release_sha';
export const MIGRATION_JOURNAL_HASH_CONFIG_NAME = 'ops.migration_journal_hash';

export interface ReleaseMarkers {
  /** 跑那次迁移的代码版本;没写过就是 null。 */
  releaseSha: string | null;
  /** 那次迁移之后已登记迁移链的指纹;没写过就是 null。 */
  migrationJournalHash: string | null;
}

/** 空串/空白当没有:一行空标记不是标记,当成值会让下面的比较假绿。 */
function marker(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  return text.length > 0 ? text : null;
}

/** 读那两行 config。**每次都真读库**(见头注 ①)。 */
export async function readReleaseMarkers(
  db: KernelDb
): Promise<ReleaseMarkers> {
  const rows = await db
    .select({ name: schema.config.name, value: schema.config.value })
    .from(schema.config)
    .where(
      inArray(schema.config.name, [
        MIGRATION_RELEASE_SHA_CONFIG_NAME,
        MIGRATION_JOURNAL_HASH_CONFIG_NAME,
      ])
    );

  const byName = new Map(rows.map((row) => [row.name, row.value]));
  return {
    releaseSha: marker(byName.get(MIGRATION_RELEASE_SHA_CONFIG_NAME)),
    migrationJournalHash: marker(
      byName.get(MIGRATION_JOURNAL_HASH_CONFIG_NAME)
    ),
  };
}

/**
 * 这个进程期望的那批迁移,是不是库里已经跑过的那批。
 *
 * `expected` 是进程侧的 env(没注入时是字面量 `'unknown'`)。**`unknown` 不与
 * 任何东西相等**,包括另一个 `unknown` —— 两边都不知道自己是哪一版,是最糟的
 * 那种情况,用普通相等比较反而会把它报成「同步」。
 */
export function migrationInSync(
  expected: string,
  applied: string | null
): boolean {
  return expected !== 'unknown' && applied !== null && applied === expected;
}
