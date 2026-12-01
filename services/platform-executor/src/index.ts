/**
 * platform-executor —— Cloud Run 服务进程(W1-E 接线,ADR 0005 §2.1)。
 *
 * 职责:接收 Cloud Tasks OIDC 推送、幂等执行 attempt、Cloud Scheduler
 * 驱动的补偿扫描/收养/哨兵(路由与车道见 app.ts/lanes.ts/reconciler.ts;
 * 本文件只做进程外壳 —— env 接线、DB pool 生命周期、SIGTERM 优雅停机,
 * platform-api/index.ts 同款模式)。
 *
 * min-instances=0 契约:实例按请求从 0 唤醒,请求结束即可被回收 ——
 * 进程内不得有轮询循环或"请求结束后继续跑"的后台任务(手册 §6 禁令);
 * 视频等待用带 scheduleTime 的续查 task 表达(E-25)。
 *
 * env(缺失一律降级不 crash —— Cloud Run 配置期进程要稳):
 * - DATABASE_URL(pooled,Supavisor 6543):缺 → task 端点 503;
 * - GCP_PROJECT_ID/CLOUD_TASKS_LOCATION/CLOUD_TASKS_QUEUE/TASK_INVOKER_SA:
 *   缺 → taskBus=null(视频车道打供应商前 503,扫描只做纯 DB 段);
 * - EXECUTOR_BASE_URL:本服务公网 URL(续查 task 推送目标);
 * - PLATFORM_PUBLIC_URL:api 公网基址(webhook callback_url);
 * - DISPATCH_LEASE_MS / DISPATCH_ENQUEUED_SLO_MS:租约/重驱 SLO 阈值;
 * - NEXT_PUBLIC_MEDIA_BASE_URL:按秒计价时长闸唯一允许抓取的媒体域。
 */
import { getFlag } from '@/platform/kernel/flags';
import { serve } from '@hono/node-server';

import { cacheFromEnv, type CachePort } from '@/shared/lib/cache/port';

import {
  createKernelDbHandle,
  executorDsnFromEnv,
  type KernelDbHandle,
} from '../../shared/db';
import { intFromEnv, portFromEnv, revision } from '../../shared/env';
import { log } from '../../shared/logger';
import { lazyMediaStore } from '../../shared/r2';
import { fsMediaStoreFromEnv } from '../../shared/r2-fs';
import { cloudTasksBusFromEnv, type TaskBus } from '../../shared/taskbus';
import { createLocalHttpTaskBus } from '../../shared/taskbus-local';
import {
  apiKeyFor,
  ASYNC_ADAPTERS,
  baseUrlFor,
  IMAGE_ADAPTERS,
} from './adapters';
import { createExecutorApp } from './app';
import { installUserSignalPublisher } from './user-signals';

const SERVICE = 'platform-executor';

const dsn = executorDsnFromEnv();
const handle: KernelDbHandle | null = dsn
  ? createKernelDbHandle(dsn, {
      onError: (err) =>
        log.error('pg pool error', { service: SERVICE, err: String(err) }),
    })
  : null;
if (!handle) {
  log.warn('DATABASE_URL not configured — task endpoints answer 503', {
    service: SERVICE,
  });
} else {
  // 受理 / 结算提交后推 `jobs` 信号给发起人(user-signals.ts)。
  installUserSignalPublisher(handle.db);
}

// TaskBus:四 env 齐备才构造;failCreate 接 kernel.dispatch_create_fail
// 验证 flag(Push-R1 注入,E-42)—— flag 读 DB,故仅在 DB 就位时接线。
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
    log.warn(
      'Cloud Tasks bus not configured — scan rebuild/poll chain parked',
      {
        service: SERVICE,
        error: String(error).slice(0, 200),
      }
    );
  }
}

// 进度通道(W2 轨B1):UPSTASH_REDIS_REST_URL/TOKEN 齐备才构造;缺 →
// null,快照发布静默跳过(fail-open,Push-R6 线)。failOps 接
// kernel.cache_ops_fail 验证 flag(taskbus failCreate 同款范式)。
const cache: CachePort | null = cacheFromEnv(process.env, {
  failOps: handle
    ? async () =>
        (await getFlag(handle.db, 'kernel.cache_ops_fail', 'off')) === 'on'
    : undefined,
});
if (!cache) {
  log.warn('Upstash cache not configured — progress snapshots disabled', {
    service: SERVICE,
  });
}

const app = createExecutorApp({
  db: handle?.db ?? null,
  // MEDIA_STORE_MODE=fs(W2 轨E,仅 e2e/本地设置)→ 磁盘版媒体存储。
  media:
    process.env.MEDIA_STORE_MODE === 'fs'
      ? fsMediaStoreFromEnv()
      : lazyMediaStore(),
  taskBus,
  cache,
  // Push-R3 crash 注入(kernel.die_now,W1-G):flag 读 DB,仅 DB 就位时
  // 接线;每次 dispatch 投递一次 config 单行查询,off 恒常通过。
  dieNow: handle
    ? async () => (await getFlag(handle.db, 'kernel.die_now', 'off')) === 'on'
    : undefined,
  imageAdapters: IMAGE_ADAPTERS,
  asyncAdapters: ASYNC_ADAPTERS,
  apiKeyFor: (slug) => apiKeyFor(slug),
  // Modal app 域名(MODAL_BASE_URL)等部署产物基址;缺失时该 provider 的
  // 尝试按 terminal invalid 结算退款,零供应商花费。
  providerBaseUrlFor: (slug) => baseUrlFor(slug),
  executorBaseUrl: process.env.EXECUTOR_BASE_URL,
  publicUrl: process.env.PLATFORM_PUBLIC_URL,
  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL,
  leaseMs: intFromEnv('DISPATCH_LEASE_MS', 1_200_000),
  enqueuedSloMs: intFromEnv('DISPATCH_ENQUEUED_SLO_MS', 600_000),
  scanLimit: intFromEnv('DISPATCH_SCAN_LIMIT', 300),
  // 按秒计价时长闸(LQW-143)只抓这个媒体域;缺省回落生产域(duration-guard.ts)。
  mediaBaseUrl: process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
});

const port = portFromEnv();

const server = serve(
  { fetch: app.fetch, port, hostname: '0.0.0.0' },
  (info) => {
    log.info('platform-executor listening', {
      service: SERVICE,
      port: info.port,
      revision: revision(),
      dbConfigured: handle !== null,
      taskBusConfigured: taskBus !== null,
      cacheConfigured: cache !== null,
      executorBaseUrl: process.env.EXECUTOR_BASE_URL ?? null,
    });
  }
);

/**
 * SIGTERM 优雅停机:Cloud Run 缩容/滚动发 SIGTERM 后给 10s 宽限。
 * server.close() 停止接受新连接,drain 完既有请求后回调 → 关 pg pool →
 * exit 0;closeIdleConnections() 断掉空闲 keep-alive 连接,避免 close 悬住。
 * 在飞请求被硬杀时:派发租约过期后由重投递接管(E-14),不丢任务。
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
      log.info('platform-executor stopped', { service: SERVICE });
      process.exit(0);
    })();
  });
  if ('closeIdleConnections' in server) server.closeIdleConnections();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
// 本地 tsx watch / ctrl-c 走同一条干净退出路径
process.on('SIGINT', () => shutdown('SIGINT'));
