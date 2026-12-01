/**
 * pg Pool → drizzle KernelDb 工厂(W1-D,ADR 0003 §2.2/§2.3)。
 *
 * 两条 DSN,职责分离(ADR 0003 §2.3):
 * - platform-worker 用 DATABASE_URL_SESSION —— Neon **session-mode 直连**。
 *   SKIP LOCKED 批量认领与长事务不过 PgBouncer transaction pooling
 *   (pooled 连接对 SKIP LOCKED 长 claim 有已知劣化,§2.3 Review Trigger)。
 * - platform-api 用 DATABASE_URL(pooled)—— 短请求事务,走池化即可。
 *
 * ADR 0005 修订:数据库供应商换 Supabase,pooled DSN = Supavisor
 * transaction mode(6543)。新增的 platform-executor 是 Cloud Tasks 推送的
 * 短请求形态,与 api 同走 pooled DSN;session 直连(worker 的 SKIP LOCKED
 * 前提)随 worker 一起退役,不再是新代码的依赖。
 *
 * env 未配置时不 throw:worker 保持 idle 循环打节流告警(Cloud Run DSN
 * 未配阶段进程要稳),api/executor 的 DB 依赖路由返回 503。由调用方处理 null。
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import * as schema from '@/config/db/schema.postgres';
import type { KernelDb } from '@/platform/kernel/accept';

export interface KernelDbHandle {
  db: KernelDb;
  pool: pg.Pool;
  close(): Promise<void>;
}

export function createKernelDbHandle(
  connectionString: string,
  opts: { max?: number; onError?: (err: Error) => void } = {}
): KernelDbHandle {
  const pool = new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    // Cloud Run 缩容/网络抖动会掉空闲连接;错误必须被吃掉而不是打爆进程
    // (pg Pool 的 idle-client error 默认是 unhandled 'error' event → crash)。
    idleTimeoutMillis: 30_000,
  });
  pool.on('error', (err) => opts.onError?.(err));
  // 'error' on the pool only covers idle clients; a checked-out client whose
  // socket drops emits on the client itself and would otherwise crash.
  pool.on('connect', (client) => {
    client.on('error', (err) => opts.onError?.(err));
  });
  // NodePgDatabase 结构上就是 PgDatabase<NodePgQueryResultHKT, schema> ——
  // 与 PGlite 测试工厂同一个 KernelDb 结构缝(accept.ts 的方言中立类型)。
  const db: KernelDb = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

/** worker 侧 DSN(session 直连);未配置返回 null,由调用方决定 idle。 */
export function workerDsnFromEnv(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  return env.DATABASE_URL_SESSION ?? null;
}

/** api 侧 DSN(pooled);未配置返回 null,DB 依赖路由 503。 */
export function apiDsnFromEnv(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  return env.DATABASE_URL ?? null;
}

/**
 * executor 侧 DSN(ADR 0005:短请求形态,与 api 同走 pooled/Supavisor
 * transaction mode);未配置返回 null,占位端点不受影响。
 */
export function executorDsnFromEnv(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  return env.DATABASE_URL ?? null;
}
