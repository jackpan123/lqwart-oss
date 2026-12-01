import { closePostgresDb, getPostgresDb } from '@/core/db/postgres';

// 2026-08-11 双方言退役:生产自 H-day(2026-08-05)起就是 Supabase Postgres
// 单一权威,sqlite/D1/mysql 驱动与 compat shim 随本轮清理一并移除。
// 返回 any 的历史原因保留:大量调用点写成 db().insert(...),收窄类型要
// 整仓改签名,不值得。

export function db(): any {
  return getPostgresDb() as any;
}

export function dbPostgres(): ReturnType<typeof getPostgresDb> {
  return getPostgresDb();
}

export async function closeDb() {
  await closePostgresDb();
}
