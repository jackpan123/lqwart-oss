// 内核测试的 PGlite 模板在这个 Worker 里建(LQW-152)。
//
// 迁移链全程是 PGlite WASM 调用,只在微任务间让出:在主线程里建时,计时器到点
// 也排不上队,时限形同虚设;WASM 一旦陷入错误循环,整个 fork 就 100% CPU 挂死、
// 没有任何输出。挪进 Worker 后主线程只在等消息,计时器照常触发,到点直接
// worker.terminate()。纯 .mjs,Node 22 直接跑,不依赖 vitest 的 TS 转译。
import { parentPort, workerData } from 'node:worker_threads';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

const template = new PGlite();
try {
  await migrate(drizzle(template), {
    migrationsFolder: workerData.migrationsFolder,
  });
  const dump = await template.dumpDataDir('none');
  const buffer = await dump.arrayBuffer();
  parentPort.postMessage({ ok: true, buffer }, [buffer]);
} catch (error) {
  parentPort.postMessage({
    ok: false,
    message:
      error instanceof Error ? (error.stack ?? error.message) : String(error),
  });
} finally {
  await template.close().catch(() => undefined);
}
