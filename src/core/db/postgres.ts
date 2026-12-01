import { getCloudflareContext } from '@opennextjs/cloudflare';
import { drizzle as nodeDrizzle } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import pg from 'pg';
import postgres from 'postgres';

import { envConfigs } from '@/config';
import { isCloudflareWorker } from '@/shared/lib/env';

// Global database connection instance (singleton pattern)
let dbInstance: ReturnType<typeof nodeDrizzle> | null = null;
let client: pg.Pool | null = null;

// Runtime/driver matrix (ADR 0005 / W1-F driver ruling, 2026-07-30):
//   - workerd (OpenNext CF app worker): postgres.js over the HYPERDRIVE
//     binding's connectionString. Direct Supavisor from workerd is
//     impossible — Supavisor presents a self-signed CA and workerd's TLS
//     layer has no custom-CA channel and throws on rejectUnauthorized:false
//     (workerd internal_tls_wrap.ts; verified 2026-07-30 adversarial
//     review). Hyperdrive terminates origin TLS inside Cloudflare (upgrade
//     path: upload the Supabase CA + verify-full) and pools connections so
//     a per-request client costs one round trip, not seven. This reverses
//     ADR 0003 §3's Hyperdrive rejection: that verdict assumed a resident
//     Cloud Run worker holding its own pool; under ADR 0005 the edge
//     Worker IS the long-term runtime and cannot hold cross-request pools.
//     The old @neondatabase/serverless WebSocket branch died with Neon.
//   - Node (Cloud Run / next dev / CI): node-postgres over TCP to Supavisor
//     transaction mode (6543), matching the kernel driver. postgres.js
//     pipelines concurrent queries even with prepare:false; Supavisor can
//     lose their replies (Director cold catalogue reads reproduced this on
//     2026-10-13). pg queues one query per connection and retains interactive
//     transactions. https://supabase.com/docs/guides/database/postgres-js
//
// Consistency note: this file only picks the DRIVER. The matching runtime
// SCHEMA dialect is resolved by the '@/config/db/schema' alias in
// next.config.mjs, and drizzle-kit DDL paths come from DB_SCHEMA_FILE /
// DB_MIGRATIONS_OUT (src/core/db/config.ts) — see next.config.mjs for the
// three-way consistency map.

// workerd:**每个请求一个**客户端(WeakMap 键 = 该请求的 ExecutionContext)。
// 此前是「每次 db() 调用一个」且从不 end():postgres.js 客户端被自己打开的
// TCP 套接字从运行时侧钉住,GC 收不走 —— 一个重 agent 回合几百次 db()、
// 事件轮询每秒一次,各泄一个客户端,isolate 直奔 128MB 天花板。2026-09-01
// 生产三连 `Worker exceeded memory limit` 的真根因就是它(Director 长回合
// 只是最先撞上的人)。同请求内复用既止住泄漏,也把 Hyperdrive 预编译语句
// 的缓存真正用起来;idle_timeout 让空闲连接自断,请求结束后客户端失去全部
// 套接字根,随 ctx 一起可回收。
const workerDbByCtx = new WeakMap<object, ReturnType<typeof drizzle>>();

/* OOM 排查计量(2026-09-01,#411 后仍复发):新建/命中计数打进日志,
   wrangler tail 直读。确认无泄漏后可撤。 */
let workerDbCreated = 0;
let workerDbHits = 0;

export function getPostgresDb() {
  // In Cloudflare Workers (workerd): one postgres.js client per request
  // over the Hyperdrive binding. workerd forbids sharing TCP sockets
  // ACROSS requests — the WeakMap key is the request's ExecutionContext,
  // so reuse never crosses that line (waitUntil work keeps the same ctx).
  // prepare:true on purpose: Hyperdrive supports driver-level prepared
  // statements and caches them — the exact opposite of the Supavisor 6543
  // rule on the Node paths below. This branch runs before any DATABASE_URL
  // check: the binding is the sole DSN authority on workerd, and the env
  // var is not part of the worker deployment (adversarial review 2026-07-30).
  if (isCloudflareWorker) {
    const cf = getCloudflareContext();
    const hyperdrive = (
      cf.env as { HYPERDRIVE?: { connectionString: string } }
    ).HYPERDRIVE;
    if (!hyperdrive?.connectionString) {
      throw new Error(
        'postgresql on workerd requires the HYPERDRIVE binding (W1-F ruling: workerd cannot trust the Supavisor self-signed CA, so no direct DSN path exists)'
      );
    }
    /* ctx 在 OpenNext 里经 AsyncLocalStorage 按请求存放,同请求内恒同一个
       对象;万一某个执行面拿不到 ctx,退化为不缓存(与旧行为等价,但
       idle_timeout 仍保证客户端最终可回收)。 */
    const key = (cf.ctx as object | undefined) ?? null;
    const cached = key ? workerDbByCtx.get(key) : undefined;
    if (cached) {
      workerDbHits += 1;
      return cached;
    }
    workerDbCreated += 1;
    /* 每个新建都打一行:isolate 生命周期内 created 单调涨,若一次请求内
       打出多行 = ctx 键没生效(每 db() 都新建),那泄漏理论就实锤了。 */
    console.log(
      `[db] worker client #${workerDbCreated} (cache hits so far: ${workerDbHits}, ctx-key: ${key ? 'yes' : 'MISSING'})`
    );

    const workerClient = postgres(hyperdrive.connectionString, {
      max: 5, // per-request cap; the durable pool lives in Hyperdrive
      prepare: true,
      fetch_types: false, // skip the startup type query — one less round trip
      idle_timeout: 5, // 空闲连接 5s 自断 —— 没有它,客户端被套接字钉死,永不回收
      // search_path via startup options is unreliable through Hyperdrive's
      // pooling (connection reuse resets session state); production uses
      // the public schema, so DB_SCHEMA stays a Node-path affordance.
    });

    const instance = drizzle({ client: workerClient });
    if (key) workerDbByCtx.set(key, instance);
    return instance;
  }

  const databaseUrl = envConfigs.database_url;

  const schemaName = (envConfigs.db_schema || 'public').trim();
  const searchPathOptions =
    schemaName && schemaName !== 'public'
      ? `-c search_path=${schemaName}`
      : undefined;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set');
  }

  if (envConfigs.db_singleton_enabled === 'true' && dbInstance) {
    return dbInstance;
  }

  // pg parses the existing sslmode DSN itself (including no-verify), as in
  // services/shared/db.ts. Do not replace its TLS policy or name statements:
  // Drizzle's ordinary queries are unnamed and transaction-pool compatible.
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max:
      envConfigs.db_singleton_enabled === 'true'
        ? Number(envConfigs.db_max_connections) || 1
        : 1,
    idleTimeoutMillis:
      envConfigs.db_singleton_enabled === 'true' ? 30_000 : 20_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    ...(searchPathOptions ? { options: searchPathOptions } : {}),
  });
  // Idle socket failures must not crash a warm Cloud Run process. Only log
  // the error code; connection errors can otherwise include DSN details.
  pool.on('error', (error: Error & { code?: string }) => {
    console.error(
      '[db] Node pool idle connection error',
      error.code ?? error.name
    );
  });
  // pool 'error' only covers idle clients. A checked-out client whose socket
  // drops between queries emits 'error' on the client itself, and an
  // unhandled one kills the process (executor crash 2026-10-22 15:31 UTC,
  // mid director turn). The in-flight query still rejects for its caller.
  pool.on('connect', (pooled: pg.PoolClient) => {
    pooled.on('error', (error: Error & { code?: string }) => {
      console.error(
        '[db] Node pool active connection error',
        error.code ?? error.name
      );
    });
  });
  const instance = nodeDrizzle(pool);
  if (envConfigs.db_singleton_enabled === 'true') {
    client = pool;
    dbInstance = instance;
  }
  return instance;
}

// Optional: Function to close database connection (useful for testing or graceful shutdown)
// Note: Only works in singleton mode
export async function closePostgresDb() {
  if (client) {
    await client.end();
    client = null;
    dbInstance = null;
  }
}
