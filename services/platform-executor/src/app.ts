/**
 * platform-executor 路由面(W1-E 真逻辑,ADR 0005 §2.1/§3.1-3.2)。
 *
 * Cloud Tasks OIDC 推送的短请求 HTTP 服务(min=0),取代 platform-worker
 * 的常驻轮询循环。路由名即契约:
 *   GET  /healthz /livez           进程级探针,不碰 DB
 *   POST /tasks/dispatch-attempt   派发投递目标(lanes.runDispatchAttempt)
 *   POST /tasks/poll-attempt       视频续查目标(lanes.runPollAttempt,E-25)
 *   POST /tasks/director-turn      Director agent 回合(director-turn.ts,2026-09-06)
 *   POST /reconcile                Cloud Scheduler 补偿扫描+收养+哨兵
 *
 * 鉴权边界:Cloud Run `--no-allow-unauthenticated` + task-invoker 服务账号
 * 的 Run Invoker 绑定在平台层完成 OIDC 校验(E-22),进程内不重复验 token
 * (docs/ops/gcp-cloud-run-setup.md §5/§6)。
 *
 * HTTP 纪律(手册 §7):2xx 仅「已安全接收或幂等吸收」;4xx 仅确定性坏
 * 载荷(重试必然无效);DB/依赖未配置或临时故障一律 5xx 让 Cloud Tasks
 * 重试,绝不 2xx 假完成吞任务。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import type {
  AsyncProviderAdapter,
  ImageProviderAdapter,
} from '@/platform/kernel/provider';
import { isTerminal, type JobState } from '@/platform/kernel/state';
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';

import * as schema from '@/config/db/schema.postgres';
import type { CachePort } from '@/shared/lib/cache/port';

import type {
  DispatchTaskPayload,
  PollTaskPayload,
} from '../../shared/dispatch';
import { migrationJournalHash, releaseSha, revision } from '../../shared/env';
import { log } from '../../shared/logger';
import { publishJobState } from '../../shared/progress';
import type { MediaStore } from '../../shared/r2';
import type { TaskBus } from '../../shared/taskbus';
import { createDirectorTurnRouter } from './director-turn';
import type { ExecutorTiming } from './engine';
import { runDispatchAttempt, runPollAttempt, type LaneDeps } from './lanes';
import {
  createProductionRouter,
  reconcileProductionService,
} from './production';
import { runReconcile, type RunReconcileDeps } from './reconciler';

export interface ExecutorDeps {
  /** null = DSN 未配置:task 端点 503(Cloud Tasks 重试等配置就位)。 */
  db: KernelDb | null;
  media?: MediaStore;
  taskBus?: TaskBus | null;
  imageAdapters?: Record<string, ImageProviderAdapter>;
  asyncAdapters?: Record<string, AsyncProviderAdapter>;
  /** @deprecated Use asyncAdapters. */
  videoAdapters?: Record<string, AsyncProviderAdapter>;
  apiKeyFor?(providerSlug: string): string | undefined;
  /** 部署产物型 provider 的基址(见 LaneDeps 同名注释)。 */
  providerBaseUrlFor?(providerSlug: string): string | undefined;
  executorBaseUrl?: string;
  publicUrl?: string;
  alertWebhookUrl?: string;
  timing?: Partial<ExecutorTiming>;
  leaseMs?: number;
  enqueuedSloMs?: number;
  scanLimit?: number;
  /** Push-R3 crash 注入钩子(kernel.die_now,W1-G)——见 LaneDeps 同名注释。 */
  dieNow?: () => boolean | Promise<boolean>;
  /** die_now 的终止原语;默认 process.exit,单测注入 throw 型 fake。 */
  exit?: (code: number) => never;
  /**
   * W2 轨B1:进度通道(Upstash Streams)。null/缺省 = env 未配置,快照
   * 发布静默跳过 —— Redis 任何形态的缺席/故障不改变车道语义(Push-R6 线)。
   */
  cache?: CachePort | null;
  /** 按秒计价时长闸(LQW-143)的媒体域与抓取实现 —— 见 LaneDeps 同名注释。 */
  mediaBaseUrl?: string;
  mediaFetch?: typeof fetch;
}

const SERVICE = 'platform-executor';

const isRef = (
  body: Record<string, unknown>
): body is Record<string, unknown> & {
  jobId: string;
  attemptId: string;
  generation: number;
} =>
  typeof body.jobId === 'string' &&
  body.jobId.length > 0 &&
  typeof body.attemptId === 'string' &&
  body.attemptId.length > 0 &&
  typeof body.generation === 'number' &&
  Number.isInteger(body.generation) &&
  body.generation >= 0;

export function createExecutorApp(deps: ExecutorDeps): Hono {
  const app = new Hono();

  // 进程级,不碰 DB(Cloud Run liveness/startup 探针用,api 同款)。
  // /healthz 被 *.run.app 公网前端保留拦截(见 platform-api/src/app.ts
  // 同处注释);公网探活用 /livez,/healthz 留给平台探针。
  // 两个发布标识随探针一起报:executor 是三条部署面里唯一没有人肉入口的
  // 那条,「它到底更新了没有」只能靠这里问出来(api 同款)。
  const health = (c: Context) =>
    c.json({
      ok: true,
      service: SERVICE,
      revision: revision(),
      releaseSha: releaseSha(),
      migrationJournalHash: migrationJournalHash(),
    });
  app.get('/healthz', health);
  app.get('/livez', health);

  /* Director agent 回合(2026-09-06 从 Worker 搬来):见 director-turn.ts 头注。 */
  app.route('/', createDirectorTurnRouter({ dbConfigured: deps.db !== null }));
  app.route('/', createProductionRouter(deps));

  const laneDeps = (): LaneDeps | null => {
    const asyncAdapters = deps.asyncAdapters ?? deps.videoAdapters;
    if (!deps.db || !deps.media || !deps.imageAdapters || !asyncAdapters) {
      return null;
    }
    return {
      db: deps.db,
      media: deps.media,
      taskBus: deps.taskBus ?? null,
      imageAdapters: deps.imageAdapters,
      asyncAdapters,
      apiKeyFor: deps.apiKeyFor ?? (() => undefined),
      providerBaseUrlFor: deps.providerBaseUrlFor,
      executorBaseUrl: deps.executorBaseUrl,
      publicUrl: deps.publicUrl,
      timing: deps.timing,
      leaseMs: deps.leaseMs,
      dieNow: deps.dieNow,
      exit: deps.exit,
      mediaBaseUrl: deps.mediaBaseUrl,
      mediaFetch: deps.mediaFetch,
    };
  };

  /** 依赖未配置 → 503(临时故障语义:配置就位后重投递自然推进)。 */
  const notConfigured = (c: Context) =>
    c.json({ error: 'executor_not_configured', service: SERVICE }, 503);

  /**
   * 进度快照发布(W2 轨B1,单点接线):task 端点 / reconcile 收尾时读
   * job 现态推一帧 state 事件,终态附 assetRefs(media_asset r2Key)。
   * 刻意不深入 engine/lanes 的 CAS 内部 —— 一次请求内的中间态折叠进
   * 收尾快照,漏发/丢帧由 SSE 读端的 PG 回退兜底(Redis 永不为权威)。
   * **自吞全部错误**(含 DB 读失败):进度是装饰,不改变端点语义;
   * await 而非 fire-and-forget —— min=0 契约禁止响应后的后台尾巴。
   */
  const publishSnapshot = async (jobId: string): Promise<void> => {
    if (!deps.cache || !deps.db) return;
    try {
      const [job] = await deps.db
        .select({ state: schema.job.state })
        .from(schema.job)
        .where(eq(schema.job.id, jobId));
      if (!job) return;
      const terminal = isTerminal(job.state as JobState);
      const assetRefs = terminal
        ? (
            await deps.db
              .select({ r2Key: schema.mediaAsset.r2Key })
              .from(schema.mediaAsset)
              .where(eq(schema.mediaAsset.jobId, jobId))
          ).map((row) => row.r2Key)
        : undefined;
      await publishJobState(
        deps.cache,
        jobId,
        job.state,
        assetRefs === undefined ? {} : { assetRefs }
      );
    } catch (error) {
      log.warn('progress snapshot publish swallowed', {
        service: SERVICE,
        jobId,
        error: String(error).slice(0, 200),
      });
    }
  };

  const taskEndpoint =
    (
      run: (
        lane: LaneDeps,
        ref: DispatchTaskPayload & { poll?: number }
      ) => ReturnType<typeof runDispatchAttempt>
    ) =>
    async (c: Context) => {
      const lane = laneDeps();
      if (!lane) return notConfigured(c);
      const body = (await c.req.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      // 载荷解析失败/缺引用键 = 确定性坏请求(E-21):重试必然无效。
      if (!body || !isRef(body)) {
        return c.json({ error: 'bad_task_payload' }, 400);
      }
      try {
        const result = await run(lane, {
          jobId: body.jobId as string,
          attemptId: body.attemptId as string,
          generation: body.generation as number,
          poll:
            typeof body.poll === 'number' ? (body.poll as number) : undefined,
        });
        // 车道收尾快照(W2 轨B1):wrapper 是唯一能同时拿到 jobId 与
        // 「车道已写完 DB」时序的切面;发布自吞错,不影响 result 语义。
        await publishSnapshot(body.jobId as string);
        return c.json(result.body, result.status);
      } catch (error) {
        // 车道之外的意外(DB 连接层等):临时故障,5xx 交 Cloud Tasks 重试。
        log.error('task endpoint failed', {
          service: SERVICE,
          path: c.req.path,
          error: String(error).slice(0, 300),
        });
        return c.json({ error: 'internal', retryable: true }, 503);
      }
    };

  app.post(
    '/tasks/dispatch-attempt',
    taskEndpoint((lane, ref) =>
      runDispatchAttempt(lane, {
        jobId: ref.jobId,
        attemptId: ref.attemptId,
        generation: ref.generation,
      })
    )
  );

  app.post(
    '/tasks/poll-attempt',
    taskEndpoint((lane, ref) => {
      const poll =
        typeof ref.poll === 'number' &&
        Number.isInteger(ref.poll) &&
        ref.poll >= 1
          ? ref.poll
          : 1;
      const payload: PollTaskPayload = {
        jobId: ref.jobId,
        attemptId: ref.attemptId,
        generation: ref.generation,
        poll,
      };
      return runPollAttempt(lane, payload);
    })
  );

  app.post('/reconcile', async (c) => {
    const asyncAdapters = deps.asyncAdapters ?? deps.videoAdapters;
    if (!deps.db || !deps.media || !asyncAdapters) return notConfigured(c);
    const reconcileDeps: RunReconcileDeps = {
      db: deps.db,
      media: deps.media,
      taskBus: deps.taskBus ?? null,
      asyncAdapters,
      apiKeyFor: deps.apiKeyFor ?? (() => undefined),
      providerBaseUrlFor: deps.providerBaseUrlFor,
      executorBaseUrl: deps.executorBaseUrl,
      alertWebhookUrl: deps.alertWebhookUrl,
      enqueuedSloMs: deps.enqueuedSloMs,
      scanLimit: deps.scanLimit,
    };
    try {
      const summary = await runReconcile(reconcileDeps);
      const production = await reconcileProductionService(deps);
      // 收养推进过的 job 各补一帧现态快照(W2 轨B1;发布自吞错)。
      for (const jobId of summary.adoption.repairedJobIds) {
        await publishSnapshot(jobId);
      }
      return c.json({ ok: true, ...summary, production });
    } catch (error) {
      log.error('reconcile failed', {
        service: SERVICE,
        error: String(error).slice(0, 300),
      });
      return c.json({ error: 'reconcile_failed', retryable: true }, 503);
    }
  });

  return app;
}
