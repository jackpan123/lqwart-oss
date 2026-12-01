/**
 * reconciler(W1-E):自 services/platform-worker/src/reconciler.ts 迁入,
 * 由 Cloud Scheduler 每 5 分钟经 OIDC 调 POST /reconcile 驱动(常驻 1-min
 * tick 随 worker 退役)。一次请求内完成三段工作后立即返回(E-29,无
 * sleep/无循环):
 *
 * 1. 派发账本补偿扫描(E-26 封闭三谓词,写动作仅限补建 Cloud Task 与
 *    推进明确超时的派发状态,不做业务结算):
 *    - 过期 DISPATCHING 租约 → 释放回 ENQUEUED(E-27);
 *    - 超派发 SLO 的 ENQUEUED → 先 taskExists 确认旧 task 已不存在,才
 *      generation+1 换名重驱(E-16/E-28;tombstone 窗口的原因);
 *    - 到期 PENDING → 按确定性名补建 Cloud Task(ALREADY_EXISTS 按已
 *      入队,E-18;失败退避记账,预算耗尽转 FAILED)。
 * 2. job 级收养(裁决树语义原样,ADR 0002 §2.2 S9):活性豁免从「进程内
 *    registry 命中」换成「该 job 存在未过期派发租约」—— 缩零世界里租约
 *    就是执行者的心跳;有账单未定论绝不盲重派。
 * 3. sentinel 指标 + webhook_inbox 保留期修剪;R2 孤儿对账按小时闸门。
 */
import type { KernelDb } from '@/platform/kernel/accept';
import {
  claimRedrive,
  duePendingAttempts,
  enqueuedOverSlo,
  expiredDispatchLeases,
  releaseExpiredLease,
} from '@/platform/kernel/dispatch';
import { dispatchTaskId } from '@/platform/kernel/ids';
import {
  ProviderError,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
} from '@/platform/kernel/provider';
import {
  findOverdueJobs,
  latestAttempt,
  pruneRetention,
  type OverdueJob,
} from '@/platform/kernel/reconcile';
import { settleFailure, settleSuccess } from '@/platform/kernel/settle';
import { transitionJob } from '@/platform/kernel/state';
import { and, eq, gt, gte, inArray, isNull, lt } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { getUuid } from '@/shared/lib/hash';

import { enqueueAttempt } from '../../shared/dispatch';
import { log } from '../../shared/logger';
import type { MediaStore } from '../../shared/r2';
import type { TaskBus } from '../../shared/taskbus';
import { markAttempt, parseVideoInput, persistAsyncOutput } from './engine';
import { sentinelPass } from './sentinel';

export interface ReconcilerDeps {
  db: KernelDb;
  media: MediaStore;
  asyncAdapters?: Record<string, AsyncProviderAdapter>;
  /** @deprecated Use asyncAdapters. */
  videoAdapters?: Record<string, AsyncProviderAdapter>;
  apiKeyFor(providerSlug: string): string | undefined;
  /** 部署产物型 provider 的基址(lanes.ts LaneDeps 同名成员)。 */
  providerBaseUrlFor?(providerSlug: string): string | undefined;
  /** 活性真相:true = 该 job 的执行仍被某个活租约持有,收养必须让路。 */
  registry: { has(jobId: string): boolean | Promise<boolean> };
}

export interface RunReconcileDeps {
  db: KernelDb;
  media: MediaStore;
  taskBus: TaskBus | null;
  asyncAdapters?: Record<string, AsyncProviderAdapter>;
  /** @deprecated Use asyncAdapters. */
  videoAdapters?: Record<string, AsyncProviderAdapter>;
  apiKeyFor(providerSlug: string): string | undefined;
  /** 部署产物型 provider 的基址(lanes.ts LaneDeps 同名成员)。 */
  providerBaseUrlFor?(providerSlug: string): string | undefined;
  executorBaseUrl?: string;
  alertWebhookUrl?: string;
  /** ENQUEUED 超此时长仍无进展才进入重驱确认(默认 10min)。 */
  enqueuedSloMs?: number;
  /**
   * 每轮三谓词各自的处理上限(env DISPATCH_SCAN_LIMIT,默认 300):
   * Push-R1 判线是 ≥200 PENDING ≤2 周期收敛,100 的旧默认零余量
   * (审查发现 C8)。
   */
  scanLimit?: number;
}

export interface DispatchScanSummary {
  leasesReleased: number;
  redriveChecked: number;
  redriven: number;
  redriveSkippedTaskAlive: number;
  pendingSeen: number;
  enqueued: number;
  enqueueFailed: number;
  skippedNoTaskBus: boolean;
}

/** 段 1:派发账本补偿扫描。 */
export async function dispatchScan(
  deps: RunReconcileDeps
): Promise<DispatchScanSummary> {
  const db = deps.db;
  const limit = deps.scanLimit ?? 300;
  const summary: DispatchScanSummary = {
    leasesReleased: 0,
    redriveChecked: 0,
    redriven: 0,
    redriveSkippedTaskAlive: 0,
    pendingSeen: 0,
    enqueued: 0,
    enqueueFailed: 0,
    skippedNoTaskBus: false,
  };

  // ① 过期租约 → ENQUEUED(E-27)。释放本身再验一次过期条件(CAS)。
  for (const row of await expiredDispatchLeases(db, { limit })) {
    if (await releaseExpiredLease(db, { attemptId: row.id })) {
      summary.leasesReleased++;
    }
  }

  const canCreateTasks = Boolean(deps.taskBus && deps.executorBaseUrl);
  if (!canCreateTasks) {
    // 无 TaskBus 时只做纯 DB 段(租约释放);重驱与补建原样留给下一轮。
    summary.skippedNoTaskBus = true;
    return summary;
  }
  const taskBus = deps.taskBus!;
  const executorBaseUrl = deps.executorBaseUrl!;

  // ② 超 SLO 的 ENQUEUED:taskExists=false 才 generation+1 换名重驱
  //    (E-16/E-28);重驱落成 PENDING(next=now),由本轮 ③ 立即补建。
  for (const row of await enqueuedOverSlo(db, {
    sloMs: deps.enqueuedSloMs ?? 600_000,
    limit,
  })) {
    summary.redriveChecked++;
    const oldName =
      row.taskName ?? dispatchTaskId(row.id, row.dispatchGeneration);
    let exists: boolean;
    try {
      exists = await taskBus.taskExists(oldName);
    } catch (error) {
      log.warn('taskExists failed; leaving attempt for the next scan', {
        attemptId: row.id,
        error: String(error).slice(0, 200),
      });
      continue; // 未确认死亡绝不递增(E-16)
    }
    if (exists) {
      summary.redriveSkippedTaskAlive++;
      continue;
    }
    const redriven = await claimRedrive(db, {
      attemptId: row.id,
      fromGeneration: row.dispatchGeneration,
      newTaskName: dispatchTaskId(row.id, row.dispatchGeneration + 1),
    });
    if (redriven) summary.redriven++;
  }

  // ③ 到期 PENDING → 补建(受理内联入队失败/重驱后的统一恢复路径)。
  for (const row of await duePendingAttempts(db, { limit })) {
    summary.pendingSeen++;
    const result = await enqueueAttempt(
      { db, taskBus, executorBaseUrl },
      {
        jobId: row.jobId,
        attemptId: row.id,
        // 重驱后的行 generation 已递增,读行内值而非猜测。
        generation: row.dispatchGeneration,
      }
    );
    if (result.enqueued) summary.enqueued++;
    else summary.enqueueFailed++;
  }

  return summary;
}

/**
 * 活性真相:该 job 此刻是否存在未过期的 DISPATCHING 租约(缩零世界里
 * 租约=执行者心跳)。**实时逐 job 查询**,不是快照 —— 旧 worker 的
 * registry 是逐 job 裁决时实时查的进程内 Map;快照会在「同一轮扫描刚
 * 补建的 task 已被认领」时把在飞执行判死并退款(审查发现 C3)。收养批
 * ≤100,每 job 一次 idx_job_attempt_job 命中的点查,成本有界。
 */
export function liveLeaseRegistry(db: KernelDb): {
  has(jobId: string): Promise<boolean>;
} {
  return {
    async has(jobId) {
      const [row] = await db
        .select({ id: schema.jobAttempt.id })
        .from(schema.jobAttempt)
        .where(
          and(
            eq(schema.jobAttempt.jobId, jobId),
            eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
            gt(schema.jobAttempt.dispatchLeaseUntil, new Date())
          )
        )
        .limit(1);
      return Boolean(row);
    },
  };
}

export async function reconcilePass(deps: ReconcilerDeps): Promise<{
  processed: number;
  repaired: number;
  alerts: string[];
  /** 本轮被收养推进(结算/过期)的 job —— 进度快照发布点用(W2 轨B1)。 */
  repairedJobIds: string[];
}> {
  const alerts: string[] = [];
  let repaired = 0;
  const repairedJobIds: string[] = [];
  // Sized by the CF-R5 live drill(数值与出处保留):serial repair ran ~24
  // jobs/min (each repair is a ~2.5s I/O chain), and overlapping cron passes
  // added nothing — they raced the same oldest rows and lost every CAS.
  // 15-wide over a 100-row batch sustained ~100 repairs/min inside the (CF)
  // 1000-subrequest budget. Correctness needs no locks: every settle/adopt
  // step is CAS-guarded and R2 keys are deterministic.
  const overdue = await findOverdueJobs(deps.db, { limit: 100 });
  const CONCURRENCY = 15;
  for (let i = 0; i < overdue.length; i += CONCURRENCY) {
    const outcomes = await Promise.all(
      overdue.slice(i, i + CONCURRENCY).map(async (job) => {
        try {
          return { job, outcome: await reconcileJob(deps, job) };
        } catch (error) {
          return { job, outcome: 'error' as const, error };
        }
      })
    );
    for (const item of outcomes) {
      if (item.outcome === 'repaired') {
        repaired++;
        repairedJobIds.push(item.job.id);
      }
      if (item.outcome === 'operator') {
        alerts.push(
          `job ${item.job.id} needs an operator (state ${item.job.state})`
        );
      }
      if (item.outcome === 'error') {
        alerts.push(
          `reconcile ${item.job.id} failed: ${String(
            (item as { error?: unknown }).error
          ).slice(0, 150)}`
        );
      }
    }
  }
  return { processed: overdue.length, repaired, alerts, repairedJobIds };
}

type ReconcileOutcome = 'repaired' | 'left' | 'operator';

async function reconcileJob(
  deps: ReconcilerDeps,
  job: OverdueJob
): Promise<ReconcileOutcome> {
  const db = deps.db;
  // SUSPENDED past its window: expire + state-aware release (§9.3).
  if (job.state === 'SUSPENDED') {
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: 'SUSPENDED',
      to: 'EXPIRED',
      errorCode: 'RESUME_TTL_EXPIRED',
    });
    return 'repaired';
  }
  if (job.state === 'QUARANTINED') return 'operator';

  // 活性豁免:未过期派发租约 = 执行者心跳,所有权保留(收养让路)。
  // 实时查询(非快照):同一轮扫描刚补建/刚被认领的执行也会被看见。
  const instanceDead = !(await deps.registry.has(job.id));
  if (!instanceDead) {
    log.info('reconciler lease alive', { jobId: job.id });
    return 'left';
  }

  // Never started: nothing billable can exist — expire and release.
  if (job.state === 'ACCEPTED' || job.state === 'QUEUED') {
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: job.state,
      to: 'EXPIRED',
      errorCode: 'EXPIRED_BEFORE_START',
    });
    return 'repaired';
  }

  const attempt = await latestAttempt(db, job.id);

  // persist-repair(E-41,审查发现 C2):attempt=SUCCEEDED 意味着 persist
  // 事务(资产行+attempt 终态)已原子提交,前任死在结算之前 —— 补结算,
  // 绝不退款(§9.4:权威成功之后 no refund)。图像车道没有 providerTaskId,
  // 若先看下面那个分支就会被 EXPIRED_NO_ATTEMPT 错误退款:用户白拿资产。
  if (attempt?.state === 'SUCCEEDED') {
    if (job.state !== 'RECONCILING') {
      await transitionJob(
        db,
        job.id,
        job.state as 'DISPATCHING' | 'RUNNING',
        'RECONCILING',
        { errorCode: 'RECONCILER_ADOPTED' }
      );
    }
    const settled = await settleSuccess(db, {
      jobId: job.id,
      reservationId: job.reservationId!,
      ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
      ownerId: job.ownerId,
      credits: job.creditsCharged,
      from: 'RECONCILING',
    });
    log.info('reconciler repaired persisted-but-unsettled attempt', {
      jobId: job.id,
      settled,
    });
    return 'repaired';
  }

  // No provider task recorded: no billable work — safe to fail + release.
  if (!attempt?.providerTaskId) {
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: job.state as 'DISPATCHING' | 'RUNNING' | 'RECONCILING',
      errorCode: 'EXPIRED_NO_ATTEMPT',
    });
    return 'repaired';
  }

  // Billable work exists. Park in RECONCILING, then ask the provider for
  // the authoritative outcome (§9.4: no refund before it).
  if (job.state !== 'RECONCILING') {
    await transitionJob(
      db,
      job.id,
      job.state as 'DISPATCHING' | 'RUNNING',
      'RECONCILING',
      { errorCode: 'RECONCILER_ADOPTED' }
    );
  }

  // providerTaskId 非空 ⇔ 异步线出身(上方 :325 守卫;同步图像车道从不
  // 写此列)—— adapter 选择形状驱动,不再看 mediaType:异步图像 job 的
  // 收养同样能向供应商问权威结局(usesAsyncLane 改造的收养面)。
  const adapter =
    (deps.asyncAdapters ?? deps.videoAdapters)?.[attempt.providerSlug] ?? null;
  const apiKey = deps.apiKeyFor(attempt.providerSlug);
  const baseUrl = deps.providerBaseUrlFor?.(attempt.providerSlug);
  if (!adapter || !apiKey) return 'operator'; // sync-image repair / missing key: operator lane for now(现状保留)

  let snapshot: AsyncJobSnapshot;
  try {
    snapshot = await adapter.get(attempt.providerTaskId, { apiKey, baseUrl });
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'transient') {
      return 'left'; // provider wobble — next pass retries
    }
    log.warn('reconciler provider query failed', {
      jobId: job.id,
      error: String(error).slice(0, 200),
    });
    return 'operator';
  }

  if (snapshot.status === 'completed') {
    // OverdueJob 不带 input:按需补读一次,计量秒数与续查车道同一口径(LQW-172)。
    const [inputRow] = await db
      .select({ input: schema.job.input })
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    await persistAsyncOutput(deps.media, db, {
      jobId: job.id,
      attempt: attempt.attemptNo,
      stepId: attempt.stepId,
      ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
      ownerId: job.ownerId,
      snapshot,
      adapter,
      apiKey,
      baseUrl,
      durationSeconds: inputRow
        ? parseVideoInput(inputRow.input).durationSeconds
        : undefined,
      ...(job.mediaType === 'video'
        ? {}
        : { costUnit: 'image', costQuantity: 1 }),
    });
    await settleSuccess(db, {
      jobId: job.id,
      reservationId: job.reservationId!,
      ownerType: job.ownerType === 'organization' ? 'organization' : 'user',
      ownerId: job.ownerId,
      credits: job.creditsCharged,
      from: 'RECONCILING',
    });
    log.info('reconciler repaired success', { jobId: job.id });
    return 'repaired';
  }
  if (['failed', 'cancelled', 'expired'].includes(snapshot.status)) {
    await markAttempt(db, attempt.stepId, attempt.attemptNo, {
      state: snapshot.status === 'expired' ? 'EXPIRED' : 'FAILED',
      errorCode: `PROVIDER_${snapshot.status.toUpperCase()}`,
      errorMessage: snapshot.errorMessage ?? undefined,
    });
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: 'RECONCILING',
      errorCode: `PROVIDER_${snapshot.status.toUpperCase()}`,
      errorMessage: snapshot.errorMessage ?? undefined,
    });
    return 'repaired';
  }
  return 'left'; // provider still working — stay RECONCILING
}

/**
 * R2 孤儿对账(原 worker hourly pass;/reconcile 的小时闸门调用)。
 * media_asset state=STORED 但 R2 head 404 → dlq_record(「有账无物」——
 * persist-before-settle 破口的直接证据)。扫描窗:近 24h 且 ≥10min 前的
 * STORED 行,批 200;同 key 未 replay 的 dlq 行去重。
 *
 * 只扫 owner_type='user' 的行。这一层查的是 persist step 的一致性 ——
 * 「executor 记了账,R2 上有没有物」。owner_type='organization' 的行不由
 * 流水线的 --verify 保证,不在本 pass 的职责内。不排掉的话,种子导入后的
 * 头 24 小时里每一行都会被逐条判成孤儿刷进 dlq_record。
 */
export async function r2OrphanPass(
  db: KernelDb,
  media: MediaStore
): Promise<{ scanned: number; orphans: number }> {
  const now = Date.now();
  const rows = await db
    .select({ id: schema.mediaAsset.id, r2Key: schema.mediaAsset.r2Key })
    .from(schema.mediaAsset)
    .where(
      and(
        eq(schema.mediaAsset.state, 'STORED'),
        // 没有 job_id 但也不在 10min–24h 窗口内(2026-08 落库),不会被误扫。
        inArray(schema.mediaAsset.ownerType, ['user', 'organization']),
        gte(schema.mediaAsset.createdAt, new Date(now - 24 * 3600_000)),
        lt(schema.mediaAsset.createdAt, new Date(now - 10 * 60_000))
      )
    )
    .limit(200);
  let orphans = 0;
  for (const row of rows) {
    let exists: boolean;
    try {
      exists = await media.head(row.r2Key);
    } catch (error) {
      // R2 不可达/未配置:跳过本 pass(不误报),下轮再查。
      log.warn('r2 orphan pass head failed', {
        r2Key: row.r2Key,
        error: String(error).slice(0, 200),
      });
      return { scanned: rows.length, orphans };
    }
    if (exists) continue;
    const [existing] = await db
      .select({ id: schema.dlqRecord.id })
      .from(schema.dlqRecord)
      .where(
        and(
          eq(schema.dlqRecord.payload, row.r2Key),
          eq(schema.dlqRecord.source, 'r2-audit'),
          isNull(schema.dlqRecord.replayedAt)
        )
      )
      .limit(1);
    if (existing) continue;
    orphans++;
    log.error('asset orphan detected', { r2Key: row.r2Key });
    await db.insert(schema.dlqRecord).values({
      id: getUuid(),
      source: 'r2-audit',
      reason: 'media_asset STORED but R2 object missing',
      payload: row.r2Key,
    });
  }
  return { scanned: rows.length, orphans };
}

/**
 * POST /reconcile 的完整一轮(幂等可重入,E-31:所有写动作都是 CAS/
 * 确定性命名,重叠调用只会输竞态不会双做)。
 */
export async function runReconcile(deps: RunReconcileDeps): Promise<{
  dispatch: DispatchScanSummary;
  adoption: {
    processed: number;
    repaired: number;
    alerts: string[];
    repairedJobIds: string[];
  };
  sentinel: { breaches: string[] };
  hourly: { pruned: boolean; r2Orphans: number | null };
}> {
  const dispatch = await dispatchScan(deps);

  const registry = liveLeaseRegistry(deps.db);
  const asyncAdapters = deps.asyncAdapters ?? deps.videoAdapters ?? {};
  const adoption = await reconcilePass({
    db: deps.db,
    media: deps.media,
    asyncAdapters,
    apiKeyFor: deps.apiKeyFor,
    providerBaseUrlFor: deps.providerBaseUrlFor,
    registry,
  });

  const sentinel = await sentinelPass(
    { db: deps.db, alertWebhookUrl: deps.alertWebhookUrl },
    adoption
  );

  // 小时闸门(Scheduler 5min 节拍 × 首个 5 分钟窗口 = 每小时一次):
  // retention 修剪 + R2 孤儿对账,重活不占常规节拍。
  const hourly: { pruned: boolean; r2Orphans: number | null } = {
    pruned: false,
    r2Orphans: null,
  };
  if (new Date().getUTCMinutes() < 5) {
    await pruneRetention(deps.db);
    hourly.pruned = true;
    const orphanResult = await r2OrphanPass(deps.db, deps.media);
    hourly.r2Orphans = orphanResult.orphans;
  }

  return { dispatch, adoption, sentinel, hourly };
}
