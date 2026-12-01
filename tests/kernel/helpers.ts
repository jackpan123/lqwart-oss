import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { KernelDb } from '@/platform/kernel/accept';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { onTestFinished } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

export type KernelTestDb = KernelDb;

/**
 * Fresh in-memory Postgres (PGlite) with the real product migrations
 * applied — the same DDL + PL/pgSQL money triggers Cloud Run/Neon get
 * (ADR 0003 §2.2: kernel unit tests move to PGlite). FK enforcement is
 * always on in Postgres. Booted instances are cloned from a migrated
 * template datadir so per-test isolation stays cheap.
 *
 * 用例一结束就把这个实例关掉(2026-08-21,Cloud Build e15ff2e8/74888e4c 的
 * 教训):此前谁都不关,一个 35 用例的文件在本地峰值 RSS 5.2 GB(每个用例
 * 一份 PGlite WASM 堆,文件跑完才随 fork 一起释放)。Mac 上无感,8 GB 的构建机
 * 上 vitest 的 fork 被 cgroup 悄悄打死,症状只有 tinypool 的「Channel closed」
 * 和一份没有汇总的测试输出 —— 迁移/部署整条停摆。
 *
 * `onTestFinished` 只在 test / beforeEach 的上下文里能登记;少数套件在
 * beforeAll 里建库复用整文件,那时它会抛,此处吞掉 —— 那些套件的生命周期
 * 仍归调用方,行为与从前一样。
 */
export async function createKernelTestDb(): Promise<{
  db: KernelTestDb;
  client: PGlite;
}> {
  const client = await createMigratedPglite();
  const db = drizzle(client, { schema });
  try {
    onTestFinished(async () => {
      await client.close().catch(() => undefined);
      // WASM 线性内存要等 Module 对象被回收才真正还给进程;一个文件几十个
      // 用例连着跑,V8 未必来得及。vitest.config 给 fork 开了 --expose-gc,
      // 这里顺手催一次;没开时是空操作。
      (globalThis as { gc?: () => void }).gc?.();
    });
  } catch {
    // 不在用例上下文(beforeAll 等):调用方自己管生命周期。
  }
  return { db, client };
}

// Migrate once per worker process, then clone the datadir for every test —
// identical schema/trigger/seed state, ~10x faster than re-running the
// migration chain per test.
let templateDataDir: Promise<Blob> | null = null;

// 建模板的时限(LQW-152)。缺省 55 秒,低于 vitest.config 的 hookTimeout 60 秒,
// 让这里点名的报错先于 vitest 的 hook 超时出现;复现用 KERNEL_TEST_TEMPLATE_TIMEOUT_MS=500。
const DEFAULT_TEMPLATE_TIMEOUT_MS = 55_000;

function templateTimeoutMs(): number {
  const raw = Number(process.env.KERNEL_TEST_TEMPLATE_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TEMPLATE_TIMEOUT_MS;
}

// 建模板在 Worker 里跑(build-template.worker.mjs):主线程的计时器才能按时触发,
// 超时就 terminate,WASM 错误循环卡不住 fork。datadir 以 ArrayBuffer 传回,clone
// 仍在主线程做。
function buildTemplateDataDir(): Promise<Blob> {
  const timeoutMs = templateTimeoutMs();
  const worker = new Worker(
    new URL('./build-template.worker.mjs', import.meta.url),
    {
      workerData: {
        migrationsFolder: path.resolve('src/config/db/migrations_postgres'),
      },
      // fork 的 --expose-gc 等参数不带进 Worker。
      execArgv: [],
    }
  );
  return new Promise<Blob>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
      void worker.terminate().catch(() => undefined);
    };
    const timer = setTimeout(() => {
      finish(() =>
        reject(
          new Error(
            `kernel test template build (PGlite migrate) timed out after ${timeoutMs}ms ` +
              '(KERNEL_TEST_TEMPLATE_TIMEOUT_MS); worker terminated'
          )
        )
      );
    }, timeoutMs);
    worker.once(
      'message',
      (
        msg: { ok: true; buffer: ArrayBuffer } | { ok: false; message: string }
      ) => {
        finish(() =>
          msg.ok
            ? resolve(new Blob([msg.buffer]))
            : reject(
                new Error(`kernel test template build failed: ${msg.message}`)
              )
        );
      }
    );
    worker.once('error', (error) => {
      finish(() => reject(error));
    });
    worker.once('exit', (code) => {
      finish(() =>
        reject(
          new Error(`kernel test template worker exited early (code ${code})`)
        )
      );
    });
  });
}

async function createMigratedPglite(): Promise<PGlite> {
  if (!templateDataDir) {
    templateDataDir = buildTemplateDataDir().catch((error: unknown) => {
      // 失败不留在缓存里:下一次调用重新建,而不是一直拿到同一个 rejected。
      templateDataDir = null;
      throw error;
    });
  }
  return new PGlite({ loadDataDir: await templateDataDir });
}

let seq = 0;
export const testId = (prefix: string) => `${prefix}-${++seq}`;

/**
 * drizzle wraps driver errors (DrizzleQueryError): the Postgres message —
 * trigger RAISE token, constraint name — lives in error.cause, not the
 * top-level message. Assert across the whole chain.
 */
export async function expectRejects(
  promise: Promise<unknown>,
  pattern: RegExp
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const chain: string[] = [];
    let current: unknown = error;
    while (current instanceof Error) {
      chain.push(current.message);
      current = current.cause;
    }
    const full = chain.join(' | ');
    if (!pattern.test(full)) {
      throw new Error(
        `rejected, but error chain did not match ${pattern}: ${full}`
      );
    }
    return;
  }
  throw new Error(`expected rejection matching ${pattern}, but it resolved`);
}

/** Minimal user row satisfying job.created_by_user_id's FK. */
export async function seedUser(db: KernelTestDb, id = testId('user')) {
  await db.insert(schema.user).values({
    id,
    name: 'Test User',
    email: `${id}@example.com`,
  });
  return id;
}

/** Valid job insert values; override per test. */
export function jobValues(
  userId: string,
  overrides: Partial<typeof schema.job.$inferInsert> = {}
): typeof schema.job.$inferInsert {
  return {
    id: testId('job'),
    ownerType: 'user',
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    requestHash: 'hash-1',
    capability: 'image.t2i',
    mediaType: 'image',
    canonicalModelId: 'gemini-3.1-flash-image',
    priceVersion: 'pv-1',
    creditsCharged: 4,
    input: '{"prompt":"a boring test prompt"}',
    deadlineAt: new Date(Date.now() + 10 * 60_000),
    ...overrides,
  };
}
