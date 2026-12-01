/**
 * platform-api —— Cloud Run 服务进程(W1 B 轨骨架 + W1-D 接线,
 * ADR 0003 §2.1/§2.6)。
 *
 * 职责:webhook ingress + jobs RPC + /dev 运维面(min-instances=1)。
 * 路由面在 app.ts(createApp,可测);本文件只做进程外壳 —— env 接线、
 * DB pool 生命周期、健康探针、SIGTERM 优雅停机。
 *
 * DATABASE_URL(pooled,ADR 0003 §2.3)未配置时:进程照常起,healthz
 * 200,DB 依赖路由 503 —— Cloud Run DSN 未配阶段要稳。
 */
import { getFlag } from '@/platform/kernel/flags';
import { cacheFromEnv, type CachePort } from '@/shared/lib/cache/port';
import { serve } from '@hono/node-server';

import {
  apiDsnFromEnv,
  createKernelDbHandle,
  type KernelDbHandle,
} from '../../shared/db';
import { portFromEnv, revision } from '../../shared/env';
import { log } from '../../shared/logger';
import { lazyMediaStore } from '../../shared/r2';
import { fsMediaStoreFromEnv } from '../../shared/r2-fs';
import { cloudTasksBusFromEnv, type TaskBus } from '../../shared/taskbus';
import { createLocalHttpTaskBus } from '../../shared/taskbus-local';
import { createApp } from './app';

const SERVICE = 'platform-api';

const dsn = apiDsnFromEnv();
const handle: KernelDbHandle | null = dsn
  ? createKernelDbHandle(dsn, {
      onError: (err) =>
        log.error('pg pool error', { service: SERVICE, err: String(err) }),
    })
  : null;
if (!handle) {
  log.warn('DATABASE_URL not configured — DB-backed routes will 503', {
    service: SERVICE,
  });
}

// TaskBus(W1-E):四 env 齐备才构造;缺失 → null,受理照常 2xx、attempt
// 停 PENDING 等补偿扫描(「未配置进程要稳」的既定姿态,与 DSN 同款)。
// failCreate 接 kernel.dispatch_create_fail 验证 flag(Push-R1,E-42)。
// TASKBUS_MODE=local-http(W2 轨E,仅 e2e/本地设置)→ 进程内 HTTP 直投。
let taskBus: TaskBus | null = null;
if (process.env.TASKBUS_MODE === 'local-http') {
  taskBus = createLocalHttpTaskBus();
  log.info('taskbus: local-http mode (e2e harness)', { service: SERVICE });
} else {
  try {
    taskBus = cloudTasksBusFromEnv(process.env, {
      failCreate: handle
        ? async () =>
            (await getFlag(handle.db, 'kernel.dispatch_create_fail', 'off')) ===
            'on'
        : undefined,
    });
  } catch (error) {
    log.warn('Cloud Tasks bus not configured — accepts stay PENDING for scan', {
      service: SERVICE,
      error: String(error).slice(0, 200),
    });
  }
}

// 进度通道(W2 轨B1):UPSTASH_REDIS_REST_URL/TOKEN 齐备才构造;缺 →
// null,发布静默跳过(fail-open 即设计,Push-R6 线)。failOps 接
// kernel.cache_ops_fail 验证 flag(taskbus failCreate 同款范式)。
const cache: CachePort | null = cacheFromEnv(process.env, {
  failOps: handle
    ? async () =>
        (await getFlag(handle.db, 'kernel.cache_ops_fail', 'off')) === 'on'
    : undefined,
});
if (!cache) {
  log.warn('Upstash cache not configured — progress channel disabled', {
    service: SERVICE,
  });
}

/**
 * 产物读面(assets.signed)用的 R2。**与 executor 写入面必须是同一组凭据**
 * —— 同一个 bucket,两个服务各配一份 env。
 *
 * 这里显式验 env 而不是直接 lazyMediaStore():惰性构造要等第一次签名才
 * 抛错,那时故障已经跑到用户面前(点完生成→「产物读取失败」),而日志里
 * 只有一条 500。启动即判、缺则 null,让 assets.signed 回明确的 503 +
 * 原因,并在启动日志留下一行 —— 配置缺失该在部署时看见,不是在用户点击时。
 */
const R2_ENV_KEYS = [
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
] as const;
const missingR2 = R2_ENV_KEYS.filter((key) => !process.env[key]);
// MEDIA_STORE_MODE=fs 与 executor 的 index.ts 同款分支(同一个 MEDIA_FS_ROOT
// 缺省)——e2e 下两个服务读写同一份磁盘目录,产物读面因此可端到端验证。
const media =
  process.env.MEDIA_STORE_MODE === 'fs'
    ? fsMediaStoreFromEnv()
    : missingR2.length === 0
      ? lazyMediaStore()
      : null;
if (!media) {
  log.warn('R2 not configured — asset signing disabled (产物将无法预览)', {
    service: SERVICE,
    missing: missingR2.join(','),
  });
}

const app = createApp({
  db: handle?.db ?? null,
  // 全量透传:凭据探针(/rpc/providers.status,ADR 0006 §2.2)要读供应商
  // 凭据 env(FAL_API_KEY/GEMINI_API_KEY/…),显式列单会随供应商增删漂移、
  // 漏列即整家误报「缺失」;spread 让新供应商 env 自动可见。值只在进程内
  // 参与布尔判断,永不出进程。
  env: { ...process.env },
  taskBus,
  executorBaseUrl: process.env.EXECUTOR_BASE_URL,
  renderBaseUrl: process.env.RENDER_BASE_URL,
  // Push-R2 子注入(kernel.dispatch_enqueued_writeback_fail,W1-G):仅
  // 受理侧入队接线,flag 读 DB —— off 恒常通过,executor 补建路径不接。
  failEnqueuedWriteback: handle
    ? async () =>
        (await getFlag(
          handle.db,
          'kernel.dispatch_enqueued_writeback_fail',
          'off'
        )) === 'on'
    : undefined,
  cache,
  media,
});

const port = portFromEnv();

const server = serve(
  { fetch: app.fetch, port, hostname: '0.0.0.0' },
  (info) => {
    log.info('platform-api listening', {
      service: SERVICE,
      port: info.port,
      revision: revision(),
      dbConfigured: handle !== null,
      taskBusConfigured: taskBus !== null,
      cacheConfigured: cache !== null,
      rpcGateConfigured: Boolean(process.env.PLATFORM_RPC_SECRET),
    });
  }
);

/**
 * SIGTERM 优雅停机:Cloud Run 缩容/滚动发 SIGTERM 后给 10s 宽限。
 * server.close() 停止接受新连接,drain 完既有请求后回调 → 关 pg pool →
 * exit 0;closeIdleConnections() 断掉空闲 keep-alive 连接,避免 close 悬住。
 */
function shutdown(signal: string): void {
  log.info('shutdown initiated', { service: SERVICE, signal });
  server.close((err) => {
    void (async () => {
      await handle?.close().catch(() => undefined);
      if (err) {
        log.error('shutdown error', { service: SERVICE, err: String(err) });
        process.exit(1);
      }
      log.info('platform-api stopped', { service: SERVICE });
      process.exit(0);
    })();
  });
  if ('closeIdleConnections' in server) server.closeIdleConnections();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
// 本地 tsx watch / ctrl-c 走同一条干净退出路径
process.on('SIGINT', () => shutdown('SIGINT'));
