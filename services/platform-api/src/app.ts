/**
 * platform-api 路由面(W1-D 接线;进程外壳见 index.ts,B 轨骨架)。
 *
 * 移植蓝本:workers/platform/src/index.ts 的 fetch 分发
 * (handleOpenRouterHook / handleSmoke)。路由名即契约(B 轨纪律):
 * /healthz、/hooks/:provider、/rpc/jobs.accept、/rpc/jobs.get 路径不动。
 *
 * 鉴权(PR #34 auto-review 硬要求):/rpc/* 与 /dev/* 全部要求
 * `x-platform-secret` header 匹配 env PLATFORM_RPC_SECRET;该 env 未配置
 * 时一律 404(fail-closed,现网 SMOKE_SECRET 同款模式)。/hooks/:provider
 * 公网 —— 供应商签名校验承担鉴权。
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  acceptJob,
  type AcceptJobHooks,
  type AcceptJobResult,
  type KernelDb,
} from '@/platform/kernel/accept';
import { oldestPendingDispatchAgeMs } from '@/platform/kernel/dispatch';
import type { ProviderManifest } from '@/platform/kernel/provider-manifest';
import { latestAttempt } from '@/platform/kernel/reconcile';
import {
  parseOpenRouterEvent,
  verifyOpenRouterSignature,
} from '@/platform/kernel/webhook';
import {
  migrationInSync,
  readReleaseMarkers,
  type ReleaseMarkers,
} from '@/platform/runtime/release-status';
import { and, desc, eq } from 'drizzle-orm';
import { Hono, type Context, type Next } from 'hono';

import * as schema from '@/config/db/schema.postgres';
import {
  ASYNC_ADAPTERS,
  IMAGE_ADAPTERS,
  PROVIDER_MANIFESTS,
  providerRegistryDrift,
} from '@/extensions/ai/registry';
import type { CachePort } from '@/shared/lib/cache/port';
import { getUuid } from '@/shared/lib/hash';

import { enqueueAttempt } from '../../shared/dispatch';
import { migrationJournalHash, releaseSha, revision } from '../../shared/env';
import { log } from '../../shared/logger';
import { publishJobState } from '../../shared/progress';
import type { MediaStore } from '../../shared/r2';
import type { TaskBus } from '../../shared/taskbus';
import { createValidationRouter } from './validation';

export interface ApiEnv {
  /** rpc/dev 路由门;未配置 → 这些路由 404(fail-closed)。 */
  PLATFORM_RPC_SECRET?: string;
  /** Workspace webhook signing secret (whsec_…); ingress 503s when unset. */
  OPENROUTER_WEBHOOK_SECRET?: string;
  /** '1' enables the prompt moderation gate at accept(W1 seam 未接引擎)。 */
  MODERATION_ENABLED?: string;
  /**
   * 供应商凭据等其余进程 env(index.ts 全量 spread):凭据探针只读布尔,
   * 键名来自 ProviderManifest 声明,值不出进程。
   */
  [name: string]: string | undefined;
}

export interface ApiDeps {
  /** null = DSN 未配置:DB 依赖路由返回 503(进程照常起,healthz 不受影响)。 */
  db: KernelDb | null;
  env: ApiEnv;
  /**
   * W1-E:受理事务提交后经 TaskBus 入队(ADR 0005 §3.1 步骤 3)。
   * null = 未配置:受理照常 2xx,attempt 停留 PENDING 等补偿扫描 ——
   * 入队能力从来不是受理成功的前提(E-04,受理与派发解耦)。
   */
  taskBus?: TaskBus | null;
  /** executor 服务基址(env EXECUTOR_BASE_URL);缺失同 taskBus=null。 */
  executorBaseUrl?: string;
  /** render 服务基址(env RENDER_BASE_URL,P6 导出);缺失 → 派发 503。 */
  renderBaseUrl?: string;
  /**
   * Push-R2 子注入钩子(kernel.dispatch_enqueued_writeback_fail,W1-G):
   * 仅受理侧入队接线 —— executor 的扫描补建不接,注入解除后恒能收敛。
   * 见 services/shared/dispatch.ts 的 EnqueueDeps 同名注释。
   */
  failEnqueuedWriteback?: () => boolean | Promise<boolean>;
  /**
   * W2 轨B1:进度通道(Upstash Streams)。null/缺省 = env 未配置,发布
   * 静默跳过 —— Redis 从不是受理成功的前提(Push-R6 线,fail-open)。
   */
  cache?: CachePort | null;
  /**
   * 产物读面:media_asset.r2Key → 预签名 GET URL。与 executor 写入用的是
   * **同一套 R2 env**,因此不存在"读写指向不同 bucket"的可能。
   * null/缺省 = R2 未配置 → assets.signed 返回 503(不伪造 URL)。
   */
  media?: MediaStore | null;
}

const SERVICE = 'platform-api';

/** 产物签名 URL 有效期:够渲染与下载,短到外泄也很快失效。 */
const ASSET_URL_TTL_SECONDS = 600;

/**
 * 影子计价观测的去处:结构化日志一行(Cloud Logging 按 JSON 解析,自动补
 * ts/severity)。观测**在内核那一侧就已经脱敏**(只有已声明的计价维度与哈希,
 * 没有 prompt、没有签名 URL),这里原样摊平即可 —— 这条链上不要另外记
 * params/input,那正是脱敏想挡住的东西。两个受理调用点共用这一个常量,免得
 * 哪天只有其中一条路由的观测进了日志。
 */
const acceptHooks: AcceptJobHooks = {
  observePricingShadow: (observation) =>
    log.info('pricing shadow v2', { service: SERVICE, ...observation }),
};

export function createApp(deps: ApiDeps): Hono {
  const app = new Hono();

  /**
   * fail-closed 门:secret 未配置或不匹配 → 404(不泄露路由存在性)。
   * sha256 摘要后 timingSafeEqual:等长比较无异常,且非常量时间的
   */
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const platformSecretGate = async (c: Context, next: Next) => {
    const secret = deps.env.PLATFORM_RPC_SECRET;
    const presented = c.req.header('x-platform-secret');
    if (
      !secret ||
      !presented ||
      !timingSafeEqual(digest(presented), digest(secret))
    ) {
      return c.json({ error: 'not found' }, 404);
    }
    await next();
  };

  /** DB 依赖路由的 503 短路(门后执行:未过鉴权的先 404)。 */
  const requireDb = (): KernelDb | null => deps.db;
  const dbUnavailable = (c: Context) =>
    c.json({ error: 'db_not_configured' }, 503);

  /**
   * 受理提交后的入队(ADR 0005 §3.1 步骤 3;E-03:恒在事务提交之后,
   * E-04:任何失败被 enqueueAttempt 吞掉,受理响应照常)。放在 acceptMs
   * 计时之外 —— acceptMs 的 CF-R7 历史基线只量受理事务。
   * false = 未入队(未配置或注入失败),attempt 停留 PENDING 等补偿扫描。
   */
  /**
   * 受理面进度发布(W2 轨B1):受理成功 202 / 重复命中 200 返回前推一帧
   * state 快照到进度通道。**await 但吞错**(publishJobState 全程吞错,
   * 永不 reject):min=0 契约禁止「响应返回后继续跑」的后台尾巴 ——
   * fire-and-forget 的悬空 promise 在 Cloud Run 请求外 CPU 节流下可能
   * 永不完成;await 的代价只是响应尾部几次 Upstash REST 往返,且在
   * acceptMs 计时之外(CF-R7 基线只量受理事务)。
   */
  const publishAccept = (jobId: string, state: string): Promise<void> =>
    publishJobState(deps.cache ?? null, jobId, state);

  const enqueueAccepted = async (
    db: KernelDb,
    result: Extract<AcceptJobResult, { outcome: 'accepted' }>
  ): Promise<boolean> => {
    if (!deps.taskBus || !deps.executorBaseUrl) return false;
    const enqueue = await enqueueAttempt(
      {
        db,
        taskBus: deps.taskBus,
        executorBaseUrl: deps.executorBaseUrl,
        failEnqueuedWriteback: deps.failEnqueuedWriteback,
      },
      {
        jobId: result.job.id,
        attemptId: result.attempt.id,
        generation: result.attempt.dispatchGeneration,
      }
    );
    return enqueue.enqueued;
  };

  // ---- 健康探针 ----------------------------------------------------------

  // 进程级,不碰 DB(B 轨形态保留:Cloud Run liveness 用)。
  // ⚠️ 字面路径 /healthz 被 Cloud Run 的 *.run.app 公网前端保留拦截
  // (恒 Google HTML 404,请求不达容器、无请求日志——2026-07-29 W1-B 部署
  // 验收实证,GCLB/GKE Ingress 同款已知行为)。平台探针(startup/liveness,
  // 平台侧直打容器)不受影响,故 /healthz 保留;公网人肉/脚本探活一律用
  // /livez。
  //
  // 两个发布标识随探针一起报(公网可见,但它们只是版本号:一个 commit SHA
  // 与一批迁移的哈希,不讲这套系统的任何内情)。**库里那批迁移跑到哪了**是
  // 另一回事 —— 那在鉴权门后的 /health/deep 上。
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

  // 深度健康(现网 /health 的 PG 版):DB ping + 派发积压年龄(最老
  // PENDING attempt 行龄;outboxBacklogAgeMs 的继任,W1-E outbox 退役)。
  // PLATFORM_RPC_SECRET 门(运维面,不对公网)。
  //
  // 这里还回答**部署对版**:进程期望的迁移指纹 vs 库里 migrate 那一步写下的
  // 标记(src/platform/runtime/release-status.ts)。四条部署面错位时不报错,
  // 只表现为某条路由偶发 500 / 某个字段永远是空的 —— `migrationInSync` 就是
  // 把那个只能靠猜的问题变成一句布尔。查不到标记一律 false(见该模块头注 ②)。
  app.get('/health/deep', platformSecretGate, async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    let dbOk = false;
    let backlogAgeMs: number | null = null;
    let markers: ReleaseMarkers = {
      releaseSha: null,
      migrationJournalHash: null,
    };
    try {
      backlogAgeMs = await oldestPendingDispatchAgeMs(db);
      markers = await readReleaseMarkers(db);
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const expectedJournalHash = migrationJournalHash();
    return c.json(
      {
        service: SERVICE,
        dbOk,
        dispatchBacklogAgeMs: backlogAgeMs,
        releaseSha: releaseSha(),
        expectedMigrationJournalHash: expectedJournalHash,
        appliedMigrationJournalHash: markers.migrationJournalHash,
        appliedReleaseSha: markers.releaseSha,
        migrationInSync: migrationInSync(
          expectedJournalHash,
          markers.migrationJournalHash
        ),
        at: new Date().toISOString(),
      },
      dbOk ? 200 : 503
    );
  });

  // ---- 供应商状态探针(ADR 0006 §2.2) -----------------------------------

  /**
   * 管理端「供应商配好了没有」的真相面。**只回布尔,永不回值**:凭据 env
   * 的有无在本进程内判断(密钥由 cloudbuild 同时挂到 api 与 executor 两个
   * 服务,见 cloudbuild.yaml 头注),值永远不出进程。数据库全程不参与 ——
   * 密钥不进库是本 ADR 的硬不变量,管理员看到「缺 GEMINI_API_KEY」后去
   * Secret Manager 补,再回来刷新即变绿。
   */
  const runtimeEnv = deps.env as unknown as Record<string, string | undefined>;
  const credentialEnvConfigured = (
    manifest: ProviderManifest,
    envName: string
  ): boolean => {
    const spec = manifest.credentials.find((c) => c.env === envName);
    if (!spec) return false;
    const candidates = [spec.env, ...(spec.aliases ?? [])];
    return candidates.some(
      (name) => (runtimeEnv[name] ?? '').trim().length > 0
    );
  };

  app.get('/rpc/providers.status', platformSecretGate, (c) => {
    const driftBySlug = new Map<string, string[]>();
    for (const item of providerRegistryDrift()) {
      const list = driftBySlug.get(item.slug) ?? [];
      list.push(`${item.kind}: ${item.detail}`);
      driftBySlug.set(item.slug, list);
    }

    const providers = Object.values(PROVIDER_MANIFESTS).map((manifest) => ({
      slug: manifest.slug,
      label: manifest.label,
      homepage: manifest.homepage,
      docsUrl: manifest.docsUrl,
      mediaTypes: manifest.mediaTypes,
      lanes: manifest.lanes,
      credentials: manifest.credentials.map((cred) => ({
        env: cred.env,
        label: cred.label,
        required: cred.required,
        configured: credentialEnvConfigured(manifest, cred.env),
        aliases: [...(cred.aliases ?? [])],
      })),
      baseUrlEnv: manifest.baseUrlEnv,
      baseUrlConfigured: manifest.baseUrlEnv
        ? (runtimeEnv[manifest.baseUrlEnv] ?? '').trim().length > 0
        : null,
      adapterRegistered:
        manifest.slug in IMAGE_ADAPTERS || manifest.slug in ASYNC_ADAPTERS,
      drift: driftBySlug.get(manifest.slug) ?? [],
    }));

    return c.json({ providers, at: new Date().toISOString() });
  });

  // ---- webhook ingress(公网;签名校验承担鉴权) --------------------------

  /**
   * Webhook ingress (ADR 0002 §2.2 S7): signature verify -> INSERT ... ON
   * CONFLICT DO NOTHING into webhook_inbox (duplicate deliveries become
   * audit rows that cannot mutate settled state). Unknown-job events land
   * as quarantine rows (job_id NULL), never 500. Bad signatures write
   * NOTHING an attacker could amplify.
   *
   * 与现网的机制差异(任务卡批准,报告登记):sendEvent 推送删除 ——
   * executor 的 webhook_inbox 短轮询自然消费,processedAt 由消费方写。
   */
  app.post('/hooks/openrouter', async (c) => {
    const secret = deps.env.OPENROUTER_WEBHOOK_SECRET;
    if (!secret) {
      return c.json({ error: 'webhook secret not configured' }, 503);
    }
    const db = requireDb();
    if (!db) return dbUnavailable(c);

    const rawBody = await c.req.text();
    const verified = await verifyOpenRouterSignature({
      header: c.req.header('X-OpenRouter-Signature') ?? null,
      rawBody,
      secret,
    });
    if (!verified) return c.json({ error: 'invalid signature' }, 401);

    const event = parseOpenRouterEvent(
      rawBody,
      c.req.header('X-OpenRouter-Idempotency-Key') ?? null
    );
    if (!event) return c.json({ ok: true, ignored: 'unparseable-event' });

    const [attemptRow] = await db
      .select({ jobId: schema.jobAttempt.jobId })
      .from(schema.jobAttempt)
      .where(
        and(
          eq(schema.jobAttempt.providerSlug, 'openrouter'),
          eq(schema.jobAttempt.providerTaskId, event.providerTaskId)
        )
      )
      .limit(1);

    const inserted = await db
      .insert(schema.webhookInbox)
      .values({
        id: getUuid(),
        provider: 'openrouter',
        providerEventId: event.dedupKey,
        jobId: attemptRow?.jobId ?? null,
        eventType: event.eventType,
        payload: rawBody.slice(0, 60_000),
      })
      .onConflictDoNothing()
      .returning({ id: schema.webhookInbox.id });

    return c.json({
      ok: true,
      deduped: inserted.length === 0,
      known: Boolean(attemptRow?.jobId),
    });
  });

  // fal 是 poll-only(webhookCapable=false),executor 从不给 fal 发
  // callback_url —— 无鉴权的公网审计端点是纯写放大面,按现网姿态保持
  // 未知 provider 404(PR #36 review,YAGNI)。W3 视频域接 fal webhook
  // 时按其 ed25519 签名校验实现。
  app.post('/hooks/:provider', (c) =>
    c.json({ error: 'unknown hook provider' }, 404)
  );

  // ---- jobs RPC(PLATFORM_RPC_SECRET 门) --------------------------------

  app.post('/rpc/production-review.dispatch', platformSecretGate, async (c) => {
    if (!deps.taskBus || !deps.renderBaseUrl)
      return c.json({ error: 'review_dispatch_not_configured' }, 503);
    const body = await c.req.json().catch(() => null);
    if (
      typeof body?.stepId !== 'string' ||
      !/^ps_[0-9a-f-]{8,64}$/.test(body.stepId) ||
      !['primary', 'secondary', 'arbitration'].includes(body?.phase) ||
      !Number.isSafeInteger(body?.dispatchEpoch ?? 0) ||
      (body?.dispatchEpoch ?? 0) < 0
    )
      return c.json({ error: 'invalid_review_reference' }, 400);
    try {
      const outcome = await deps.taskBus.createTask({
        // v2 recovers tasks acknowledged during a pause by older renderers.
        // A resume gets a fresh transport identity even if the old task expired;
        // step + phase remains the atomic model-cost identity in the renderer.
        taskId: `production-review-v2-${body.stepId}-${body.phase}-e${body.dispatchEpoch ?? 0}`,
        url: `${deps.renderBaseUrl.replace(/\/+$/, '')}/tasks/production-review`,
        payload: { stepId: body.stepId, phase: body.phase },
        dispatchDeadlineSeconds: 900,
      });
      return c.json({ enqueued: true, outcome });
    } catch {
      return c.json({ error: 'enqueue_failed' }, 503);
    }
  });

  app.post('/rpc/director-lipsync.dispatch', platformSecretGate, async (c) => {
    if (!deps.taskBus || !deps.renderBaseUrl)
      return c.json({ error: 'render_dispatch_not_configured' }, 503);
    const body = await c.req.json().catch(() => null);
    const versionId = body?.versionId;
    if (
      typeof versionId !== 'string' ||
      !/^(dsv_|pv_)[0-9a-f-]{8,64}$/.test(versionId)
    )
      return c.json({ error: 'versionId required' }, 400);
    const audioRequestKey = body?.audioRequestKey;
    if (
      audioRequestKey !== undefined &&
      (typeof audioRequestKey !== 'string' ||
        !/^[a-f0-9]{32}$/.test(audioRequestKey))
    )
      return c.json({ error: 'invalid audioRequestKey' }, 400);
    try {
      const outcome = await deps.taskBus.createTask({
        taskId: `lipsync-input-${versionId}-${getUuid()}`,
        url: `${deps.renderBaseUrl.replace(/\/+$/, '')}/tasks/prepare-lipsync`,
        payload: { versionId, ...(audioRequestKey ? { audioRequestKey } : {}) },
        dispatchDeadlineSeconds: 300,
      });
      return c.json({ enqueued: true, outcome });
    } catch {
      return c.json({ error: 'enqueue_failed' }, 503);
    }
  });

  /**
   * P6 Director 导出派发:BFF 建单后经此入队(Cloud Tasks →
   * platform-render /tasks/render-export)。导出不走 kernel(免费),
   * 本路由只做「引用入队」;载荷仅 exportId(手册 §7 纪律)。
   * task id = export-{exportId}:同单重发幂等(already_exists 也算成功)。
   */
  app.post('/rpc/exports.dispatch', platformSecretGate, async (c) => {
    if (!deps.taskBus || !deps.renderBaseUrl) {
      return c.json({ error: 'render_dispatch_not_configured' }, 503);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      exportId?: string;
    };
    const exportId = body.exportId;
    if (
      !isNonEmptyString(exportId) ||
      !/^dex_[0-9a-f-]{8,64}$/.test(exportId)
    ) {
      return c.json({ error: 'exportId required' }, 400);
    }
    try {
      const outcome = await deps.taskBus.createTask({
        taskId: `export-${exportId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
        url: `${deps.renderBaseUrl.replace(/\/+$/, '')}/tasks/render-export`,
        payload: { exportId },
        // 渲染在 12min ffmpeg 硬超时内收尾;投递等待给到上限附近。
        dispatchDeadlineSeconds: 900,
      });
      return c.json({ enqueued: true, outcome });
    } catch (err) {
      log.error('export dispatch enqueue failed', {
        service: SERVICE,
        exportId,
        error: String(err).slice(0, 300),
      });
      return c.json({ error: 'enqueue_failed' }, 503);
    }
  });

  /**
   * Director agent 回合派发(2026-09-06):Worker 收消息、落 user_message、
   * 抢锁之后把整个回合交给执行器跑(Cloud Tasks → platform-executor
   * `/tasks/director-turn`)。动机与形态见 director-agent-turn.ts 头注
   * (Worker isolate 128MB 被单个回合撑爆的生产实锤)。
   *
   * 就绪判据:本进程有 OPENROUTER_API_KEY(与执行器同一份 cloudbuild
   * secrets 清单,这边有 = 那边也有)+ taskBus + executorBaseUrl;缺任一 →
   * 503,Worker 据此回退到内联跑(老路径),不会把回合丢进一个跑不动的队列。
   * 载荷只做形状校验;属主/余额/锁全在 Worker 侧做过了,这里是内网 RPC。
   * task id = dturn-{sessionId}-{turnStartedAt}:同一棒重发幂等。
   */
  app.post('/rpc/director-turn.dispatch', platformSecretGate, async (c) => {
    if (!deps.taskBus || !deps.executorBaseUrl) {
      return c.json({ error: 'director_turn_dispatch_not_configured' }, 503);
    }
    if (!isNonEmptyString(deps.env?.OPENROUTER_API_KEY)) {
      return c.json({ error: 'director_turn_runtime_not_configured' }, 503);
    }
    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const preAppended = body?.preAppended as { lastSeq?: unknown } | undefined;
    if (
      !body ||
      !isNonEmptyString(body.userId) ||
      !isNonEmptyString(body.storyId) ||
      !isNonEmptyString(body.sessionId) ||
      !isNonEmptyString(body.text) ||
      typeof body.sessionLastSeq !== 'number' ||
      typeof body.turnStartedAt !== 'number' ||
      !(body.turnStartedAt > 0) ||
      typeof preAppended?.lastSeq !== 'number'
    ) {
      return c.json({ error: 'invalid director turn payload' }, 400);
    }
    const sessionKey = String(body.sessionId).replace(/[^a-zA-Z0-9_-]/g, '');
    try {
      const outcome = await deps.taskBus.createTask({
        taskId: `dturn-${sessionKey}-${Math.floor(body.turnStartedAt)}`,
        url: `${deps.executorBaseUrl.replace(/\/+$/, '')}/tasks/director-turn`,
        payload: body,
        // 回合硬超时 18 分钟(执行器档位),投递等待贴着执行器 --timeout=1200。
        dispatchDeadlineSeconds: 1200,
      });
      return c.json({ enqueued: true, outcome });
    } catch (err) {
      log.error('director turn dispatch enqueue failed', {
        service: SERVICE,
        sessionId: sessionKey,
        error: String(err).slice(0, 300),
      });
      return c.json({ error: 'enqueue_failed' }, 503);
    }
  });

  app.post(
    '/rpc/episode-preparation.dispatch',
    platformSecretGate,
    async (c) => {
      if (!deps.db || !deps.taskBus || !deps.executorBaseUrl)
        return c.json({ error: 'preparation dispatch unavailable' }, 503);
      const body = await c.req.json().catch(() => null);
      if (typeof body?.id !== 'string' || !/^dep_[a-f0-9-]+$/.test(body.id))
        return c.json({ error: 'invalid preparation reference' }, 400);
      const [row] = await deps.db
        .select()
        .from(schema.directorEpisodePreparation)
        .where(eq(schema.directorEpisodePreparation.id, body.id));
      if (!row || row.state !== 'preparing') return c.json({ absorbed: true });
      await deps.taskBus.createTask({
        taskId: `episode-prepare-${row.id}-${Math.floor(Date.now() / 60000)}`,
        url: `${deps.executorBaseUrl.replace(/\/+$/, '')}/tasks/episode-preparation`,
        payload: { id: row.id },
        dispatchDeadlineSeconds: 900,
      });
      return c.json({ enqueued: true });
    }
  );

  app.post('/rpc/production.wake', platformSecretGate, async (c) => {
    if (!deps.db || !deps.taskBus || !deps.executorBaseUrl)
      return c.json({ error: 'production dispatch unavailable' }, 503);
    const body = await c.req.json().catch(() => null);
    if (typeof body?.runId !== 'string' || !Number.isInteger(body?.generation))
      return c.json({ error: 'invalid production reference' }, 400);
    const [run] = await deps.db
      .select()
      .from(schema.directorProductionRun)
      .where(eq(schema.directorProductionRun.id, body.runId))
      .limit(1);
    if (!run || run.status !== 'running' || run.generation !== body.generation)
      return c.json({ absorbed: true });
    await deps.taskBus.createTask({
      taskId: `production-${run.id}-${run.generation}`,
      url: `${deps.executorBaseUrl.replace(/\/+$/, '')}/tasks/production-run`,
      payload: { runId: run.id, generation: run.generation },
      scheduleAtMs: run.nextWakeAt?.getTime() ?? Date.now(),
      dispatchDeadlineSeconds: 180,
    });
    return c.json({ enqueued: true });
  });

  app.post('/rpc/jobs.accept', platformSecretGate, async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    const body = (await c.req.json().catch(() => ({}))) as {
      ownerId?: string;
      createdByUserId?: string;
      idempotencyKey?: string;
      capability?: string;
      canonicalModelId?: string;
      input?: unknown;
      deadlineMs?: number;
      /** ADR 0006:tool 级供应商覆盖的 tool slug,可选。 */
      /** 记账主体类型(团队工作区第二期),缺省 user。 */
      ownerType?: 'user' | 'organization';
      tool?: string;
    };
    if (
      !isNonEmptyString(body.ownerId) ||
      !isNonEmptyString(body.idempotencyKey) ||
      !isNonEmptyString(body.capability) ||
      !isNonEmptyString(body.canonicalModelId) ||
      body.input === undefined
    ) {
      return c.json(
        {
          error:
            'ownerId, idempotencyKey, capability, canonicalModelId, input required',
        },
        400
      );
    }
    const acceptStartedAt = Date.now();
    const result = await acceptJob(
      db,
      {
        ownerType: body.ownerType === 'organization' ? 'organization' : 'user',
        ownerId: body.ownerId,
        createdByUserId: body.createdByUserId ?? body.ownerId,
        idempotencyKey: body.idempotencyKey,
        capability: body.capability,
        canonicalModelId: body.canonicalModelId,
        input: body.input,
        deadlineMs:
          typeof body.deadlineMs === 'number' ? body.deadlineMs : undefined,
        ...(typeof body.tool === 'string' && body.tool
          ? { tool: body.tool }
          : {}),
      },
      acceptHooks
    );
    const acceptMs = Date.now() - acceptStartedAt;
    switch (result.outcome) {
      case 'accepted': {
        // W1-E:提交后内联入队(请求生命周期内完成,无 waitUntil 尾巴,
        // min=0 契约);失败不改变 202(受理与派发解耦,Push-R1 判定线)。
        const enqueued = await enqueueAccepted(db, result);
        await publishAccept(result.job.id, result.job.state);
        return c.json(
          { jobId: result.job.id, state: result.job.state, acceptMs, enqueued },
          202
        );
      }
      case 'duplicate':
        await publishAccept(result.job.id, result.job.state);
        return c.json(
          {
            jobId: result.job.id,
            state: result.job.state,
            duplicate: true,
            acceptMs,
          },
          200
        );
      case 'accepts_disabled':
        return c.json({ result: { outcome: result.outcome }, acceptMs }, 503);
      case 'insufficient_credits':
        return c.json({ result: { outcome: result.outcome }, acceptMs }, 402);
      case 'conflict':
        return c.json({ result: { outcome: result.outcome }, acceptMs }, 409);
      case 'model_unavailable':
        return c.json(
          {
            result: { outcome: result.outcome, reason: result.reason },
            acceptMs,
          },
          422
        );
    }
  });

  app.get('/rpc/jobs.get', platformSecretGate, async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    const id = c.req.query('id');
    if (!id) return c.json({ error: 'id required' }, 400);
    const bundle = await readJobBundle(db, id);
    if (!bundle) return c.json({ error: 'job not found' }, 404);
    return c.json(bundle);
  });

  /**
   * 产物读面:job 的 media_asset 逐条签成短时 GET URL。
   *
   * **不做属主校验** —— 与 /rpc/jobs.get 同为内网 RPC(platformSecretGate),
   * 属主判定归 BFF(它持 session)。此处再判一次会需要把 ownerId 传进来,
   * 反而多一处可漂移的授权点。
   *
   * ttl 取 10 分钟:够前端渲染与用户下载,短到链接外泄也很快失效。
   */
  app.get('/rpc/assets.signed', platformSecretGate, async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    const jobId = c.req.query('jobId');
    if (!jobId) return c.json({ error: 'jobId required' }, 400);
    const media = deps.media;
    if (!media) {
      return c.json(
        { error: 'unavailable', reason: 'R2 media store not configured' },
        503
      );
    }
    const rows = await db
      .select({
        r2Key: schema.mediaAsset.r2Key,
        contentType: schema.mediaAsset.contentType,
        bytes: schema.mediaAsset.bytes,
      })
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.jobId, jobId));

    const ttlSeconds = ASSET_URL_TTL_SECONDS;
    // 逐条签名可能因 R2 凭据失效整批失败 —— 让它抛到 onError 转 500,
    // 而不是返回半份清单(半份清单会让前端只渲染出部分产物且无从察觉)。
    const assets = await Promise.all(
      rows.map(async (row) => ({
        r2Key: row.r2Key,
        contentType: row.contentType,
        bytes: row.bytes,
        url: await media.signedUrl(row.r2Key, ttlSeconds),
      }))
    );
    return c.json({ assets, expiresInSeconds: ttlSeconds });
  });

  // ---- /dev/* 运维面(PLATFORM_RPC_SECRET 门,fail-closed) --------------

  app.use('/dev/*', platformSecretGate);

  // S11 re-validation operator surface(G 轨 harness 操作面)。
  app.route('/dev/validation', createValidationRouter(deps));

  // S2 workflow-smoke:证明的是 CF Workflows 引擎回路 —— 引擎随 CF 计算面
  // 退役(ADR 0003 §2.2:CF-R2 类别 retire),对应端点 410 Gone。
  app.all('/dev/workflow-smoke', (c) =>
    c.json(
      { error: 'gone', reason: 'CF Workflows engine retired (ADR 0003 §2.2)' },
      410
    )
  );
  app.all('/dev/workflow-smoke/:id', (c) =>
    c.json(
      { error: 'gone', reason: 'CF Workflows engine retired (ADR 0003 §2.2)' },
      410
    )
  );

  // S5: full accept -> poller -> executor -> settle round-trip against the
  // REAL kernel tables, using a clearly-marked smoke user + grant.
  app.post('/dev/kernel-smoke', async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    // 原 db.batch(两条 onConflictDoNothing 种子)→ PG transaction。
    await db.transaction(async (tx) => {
      await tx
        .insert(schema.user)
        .values({
          id: 'smoke-user',
          name: 'Kernel Smoke',
          email: 'smoke@example.invalid',
        })
        .onConflictDoNothing();
      await tx
        .insert(schema.credit)
        .values({
          id: 'smoke-grant',
          userId: 'smoke-user',
          ownerType: 'user',
          ownerId: 'smoke-user',
          transactionNo: 'smoke-grant',
          transactionType: 'grant',
          status: 'active',
          credits: 1000,
          remainingCredits: 1000,
        })
        .onConflictDoNothing();
    });
    const body = (await c.req.json().catch(() => ({}))) as {
      model?: string;
      prompt?: string;
      mediaType?: 'image' | 'video';
      duration?: number;
      /** S11 load runs supply their own key so dedup layers can be probed. */
      idempotencyKey?: string;
      /** S11 drills shrink the deadline so the reconciler adopts fast. */
      deadlineMs?: number;
      /** S11 load runs bypass the moderation seam(CF-R7 量测内核 accept)。 */
      skipModeration?: boolean;
    };
    const isVideo = body.mediaType === 'video';
    // Prompt moderation seam (S9): reject BEFORE reserve — nothing to
    // release. W1:llama-guard 随 CF 计算面退役,omni-moderation 是 W3
    // 前置 —— seam 保留、引擎未接,fail-open + 告警日志(S9 既有姿态;
    // W3 在此接 omni-moderation 并翻 fail-closed)。
    if (deps.env.MODERATION_ENABLED === '1' && body.skipModeration !== true) {
      log.warn('moderation seam not wired (W1) — fail-open', {
        service: SERVICE,
      });
    }
    // Pricing, media type and the provider route come from the registry
    // (S8) — the smoke only picks a canonical model + input.
    const acceptStartedAt = Date.now();
    const result = await acceptJob(
      db,
      {
        ownerId: 'smoke-user',
        createdByUserId: 'smoke-user',
        idempotencyKey: body.idempotencyKey ?? `smoke-${crypto.randomUUID()}`,
        capability: isVideo ? 'video.t2v' : 'image.t2i',
        canonicalModelId:
          body.model ??
          (isVideo ? 'veo-3.1-lite' : 'gemini-3.1-flash-lite-image'),
        deadlineMs: body.deadlineMs ?? (isVideo ? 15 * 60_000 : undefined),
        input: isVideo
          ? {
              prompt: body.prompt ?? 'a tiny lighthouse at dawn, gentle waves',
              duration: body.duration ?? 4,
              resolution: '720p',
              generate_audio: false,
            }
          : {
              prompt: body.prompt ?? 'a tiny lighthouse at dawn, minimal',
            },
      },
      acceptHooks
    );
    const acceptMs = Date.now() - acceptStartedAt;
    if (result.outcome === 'accepts_disabled') {
      return c.json({ result: { outcome: result.outcome }, acceptMs }, 503);
    }
    if (result.outcome === 'duplicate') {
      await publishAccept(result.job.id, result.job.state);
      return c.json(
        {
          jobId: result.job.id,
          state: result.job.state,
          duplicate: true,
          acceptMs,
        },
        200
      );
    }
    if (result.outcome !== 'accepted') {
      // 与现网一致:非 accepted 一律 500,body 带完整 result(含
      // model_unavailable 的 reason)供 load.mjs 记录。
      return c.json(
        {
          result:
            result.outcome === 'model_unavailable'
              ? { outcome: result.outcome, reason: result.reason }
              : { outcome: result.outcome },
          acceptMs,
        },
        500
      );
    }
    // W1-E:提交后内联入队(jobs.accept 同款;失败不改变 202)。
    const enqueued = await enqueueAccepted(db, result);
    await publishAccept(result.job.id, result.job.state);
    return c.json(
      { jobId: result.job.id, state: result.job.state, acceptMs, enqueued },
      202
    );
  });

  // Operator-replay tooling seed (S9): fix a recorded provider task id so
  // the reconciler can complete its authoritative provider query — used
  // for jobs stranded by adapter bugs (e.g. the 405 URL incident).
  app.post('/dev/kernel-smoke/patch-attempt', async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    const body = (await c.req.json().catch(() => ({}))) as {
      jobId?: string;
      providerTaskId?: string;
    };
    if (!body.jobId || !body.providerTaskId) {
      return c.json({ error: 'jobId and providerTaskId required' }, 400);
    }
    const attempt = await latestAttempt(db, body.jobId);
    if (!attempt) return c.json({ error: 'no attempt for job' }, 404);
    await db
      .update(schema.jobAttempt)
      .set({ providerTaskId: body.providerTaskId, updatedAt: new Date() })
      .where(eq(schema.jobAttempt.id, attempt.id));
    return c.json({ ok: true, attemptId: attempt.id });
  });

  app.get('/dev/kernel-smoke/:id', async (c) => {
    const db = requireDb();
    if (!db) return dbUnavailable(c);
    const bundle = await readJobBundle(db, c.req.param('id'));
    if (!bundle) return c.json({ error: 'job not found' }, 404);
    return c.json(bundle);
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  return app;
}

/** /dev/kernel-smoke/:id 与 /rpc/jobs.get 共用的读面(现网读法同构)。 */
async function readJobBundle(db: KernelDb, jobId: string) {
  const [jobRow] = await db
    .select()
    .from(schema.job)
    .where(eq(schema.job.id, jobId));
  if (!jobRow) return null;
  const [reservation] = jobRow.reservationId
    ? await db
        .select()
        .from(schema.creditReservation)
        .where(eq(schema.creditReservation.id, jobRow.reservationId))
    : [];
  // W1-E:outboxPublished 随 kernel_outbox 退役,读面换派发账本视图
  // (最新 attempt 的 dispatch_* 列;null = 尚无 attempt,旧数据形态)。
  const [dispatchRow] = await db
    .select({
      dispatchState: schema.jobAttempt.dispatchState,
      dispatchGeneration: schema.jobAttempt.dispatchGeneration,
      dispatchAttempts: schema.jobAttempt.dispatchAttempts,
      taskName: schema.jobAttempt.taskName,
      enqueuedAt: schema.jobAttempt.enqueuedAt,
      lastDispatchError: schema.jobAttempt.lastDispatchError,
      /*
       * 供应商说的那句话。`lastDispatchError` 是**派发**失败(我们没能把活
       * 递出去),`errorMessage` 才是**供应商**失败(活递到了,对面拒了)——
       * 两者语义不同,读面此前只带前者,于是后者写进了库却没有任何出口。
       *
       * 代价是实测过的:2026-08-18 查 Audio 三个 ElevenLabs 面为什么全 FAILED,
       * 手上只有一个 `PROVIDER_INVALID` 码,fal 的原话就在这一列里躺着 ——
       * 为了拿到它绕了十几步(拉 OpenAPI 对账 payload、不带 key 探端点路径、
       * 拿 Google 系与 ElevenLabs 系做对照实验),而库里一直存着答案。
       */
      errorMessage: schema.jobAttempt.errorMessage,
    })
    .from(schema.jobAttempt)
    .where(eq(schema.jobAttempt.jobId, jobRow.id))
    .orderBy(desc(schema.jobAttempt.attemptNo))
    .limit(1);
  const assets = await db
    .select({
      r2Key: schema.mediaAsset.r2Key,
      contentType: schema.mediaAsset.contentType,
      bytes: schema.mediaAsset.bytes,
    })
    .from(schema.mediaAsset)
    .where(eq(schema.mediaAsset.jobId, jobRow.id));
  return {
    job: {
      id: jobRow.id,
      // W2 契约冻结补列:BFF owner 校验（不符→404 不泄露存在性）的依据。
      // 团队工作区第二期:主体类型一起带,BFF 按「个人本人 / 组织成员」放行。
      ownerType: jobRow.ownerType,
      ownerId: jobRow.ownerId,
      state: jobRow.state,
      errorCode: jobRow.errorCode,
      /*
       * 供应商原话(最新一次 attempt)。errorCode 只说「哪一类失败」,这一句
       * 才说「到底哪里不对」—— 没有它,每条 PROVIDER_* 都只能靠重读 OpenAPI 猜。
       * 取自 attempt 而非 job:失败是某一次尝试的属性,job 上没有这一列。
       */
      providerMessage: dispatchRow?.errorMessage ?? null,
      attemptCount: jobRow.attemptCount,
      currentInstanceId: jobRow.currentInstanceId,
    },
    reservation: reservation
      ? // W2 契约冻结补列:credits 供积分 UI 与 e2e 断言（JobBundle 契约）。
        {
          id: reservation.id,
          state: reservation.state,
          credits: reservation.credits,
        }
      : null,
    dispatch: dispatchRow
      ? {
          state: dispatchRow.dispatchState,
          generation: dispatchRow.dispatchGeneration,
          attempts: dispatchRow.dispatchAttempts,
          taskName: dispatchRow.taskName,
          enqueuedAt: dispatchRow.enqueuedAt,
          lastError: dispatchRow.lastDispatchError,
        }
      : null,
    assets,
  };
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;
