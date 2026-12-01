/**
 * 派发台账原语(ADR 0005 §3.2,W1-E)—— job_attempt 的 dispatch_* 列就是
 * 账本,不建通用 outbox。本文件只有 DB 原语(CAS/扫描查询),不碰
 * TaskBus:createTask/taskExists 的编排在 services 层(分层纪律:kernel
 * 零依赖 services/*)。
 *
 * 状态机(E-09,五态 CHECK 在库):
 *   PENDING ──markEnqueued──▶ ENQUEUED ──claimDispatch──▶ DISPATCHING
 *   PENDING ──claimDispatch─────────────────────────────▶ DISPATCHING
 *     (ENQUEUED 回写丢失后 task 照样投递:PENDING 也可直接被认领)
 *   DISPATCHING ──completeDispatch(token)──▶ DISPATCHED(终)
 *   DISPATCHING ──releaseDispatchToEnqueued(token)──▶ ENQUEUED(临时错误,E-10)
 *   DISPATCHING(租约过期)──releaseExpiredLease──▶ ENQUEUED(E-27)
 *   ENQUEUED(超 SLO 且 taskExists=false)──claimRedrive──▶ PENDING(gen+1,E-16)
 *   PENDING(补建预算耗尽)──recordDispatchFailure(exhausted)──▶ FAILED(E-10)
 *
 * 铁律:
 * - 进入 DISPATCHING 的唯一途径是 claimDispatch 那一条带租约的 CAS
 *   UPDATE(E-11);供应商副作用只允许发生在它影响行数=1 之后(E-12)。
 * - DISPATCHING 之后的一切回写必须带 WHERE dispatch_lease_token = 本次
 *   token(E-15):旧执行者的回写恒 0 行。
 * - generation 递增只在调用方确认旧 task 已不存在后(claimRedrive 的
 *   fromGeneration CAS 保证并发扫描不会双递增,E-16/E-31)。
 * - drizzle 的 $onUpdate 不会对这里的显式 .set 之外生效 —— 每条 UPDATE
 *   显式带 updatedAt。
 */
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import type { KernelDb } from './accept';

export type AttemptDispatchState =
  (typeof schema.ATTEMPT_DISPATCH_STATES)[number];

/** last_dispatch_error 是可观测摘要:截断,绝不含 secret(§3.2 表)。 */
export const trimDispatchError = (error: unknown): string =>
  String(error).slice(0, 300);

/** 补建 Cloud Task 的退避:30s·2^n,封顶 300s(与队列 max-backoff 同量级)。 */
export const dispatchBackoffMs = (attempts: number): number =>
  Math.min(300_000, 30_000 * 2 ** Math.max(0, Math.min(attempts, 4)));

/** 补建预算(E-10:FAILED 仅在重试预算耗尽后写入)。 */
export const MAX_DISPATCH_ATTEMPTS = 10;

// ---------------------------------------------------------------------------
// 入队回写(受理后内联入队与补偿扫描补建共用)
// ---------------------------------------------------------------------------

/**
 * 创建/补建尝试计数(E-19 的字面义务:每次尝试 +1)。独立无条件自增,
 * 在 createTask 之前调用 —— 若计数内嵌在 ENQUEUED 回写的条件写里,
 * executor 抢先认领(投递快于回写)会静默吞掉一次真实发生的创建尝试
 * (审查发现 C9)。
 */
export async function countDispatchAttempt(
  db: KernelDb,
  attemptId: string
): Promise<void> {
  await db
    .update(schema.jobAttempt)
    .set({
      dispatchAttempts: sql`${schema.jobAttempt.dispatchAttempts} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(schema.jobAttempt.id, attemptId));
}

/**
 * createTask 成功(含 ALREADY_EXISTS 按已入队,E-18)后的回写:
 * PENDING → ENQUEUED。条件写(仅 PENDING):回写晚到时绝不把 executor
 * 已推进的 DISPATCHING/DISPATCHED 拉回去。false = 状态已被推进,无害。
 * (尝试计数由 countDispatchAttempt 在创建前独立完成。)
 */
export async function markEnqueued(
  db: KernelDb,
  opts: { attemptId: string; taskName: string }
): Promise<boolean> {
  const rows = await db
    .update(schema.jobAttempt)
    .set({
      dispatchState: 'ENQUEUED',
      taskName: opts.taskName,
      enqueuedAt: new Date(),
      lastDispatchError: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchState, 'PENDING')
      )
    )
    .returning({ id: schema.jobAttempt.id });
  return rows.length === 1;
}

/**
 * createTask 失败的记账:退避后的 next_dispatch_at、错误摘要;预算耗尽
 * (dispatch_attempts 已由 countDispatchAttempt 先行 +1)时一并推进
 * FAILED(E-10)。单条 UPDATE 原子完成,attempt 停留 PENDING 等补偿扫描
 * (E-04)。
 */
export async function recordDispatchFailure(
  db: KernelDb,
  opts: { attemptId: string; error: unknown }
): Promise<void> {
  const attempts = schema.jobAttempt.dispatchAttempts;
  await db
    .update(schema.jobAttempt)
    .set({
      // 退避与 dispatchBackoffMs 同式:30s·2^LEAST(n-1,4) 封顶 300s
      // (attempts 已含本次尝试,指数用 n-1)。
      nextDispatchAt: sql`now() + make_interval(secs => LEAST(300, 30 * power(2, LEAST(GREATEST(${attempts} - 1, 0), 4))))`,
      lastDispatchError: trimDispatchError(opts.error),
      dispatchState: sql`CASE WHEN ${attempts} >= ${MAX_DISPATCH_ATTEMPTS} THEN 'FAILED' ELSE 'PENDING' END`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchState, 'PENDING')
      )
    );
}

// ---------------------------------------------------------------------------
// executor 认领与回写(E-11/E-12/E-15)
// ---------------------------------------------------------------------------

export interface ClaimedAttempt {
  id: string;
  jobId: string;
  stepId: string;
  attemptNo: number;
  providerSlug: string;
  providerRoute: string;
  providerTaskId: string | null;
  state: string;
  dispatchGeneration: number;
}

/**
 * 认领 CAS(进入 DISPATCHING 的唯一途径,E-11):同一条 UPDATE 写入新
 * 租约。可认领态 = PENDING / ENQUEUED / 租约已过期的 DISPATCHING
 * (E-14 接管)。generation 匹配挡掉旧代 task 的迟到投递(E-17)。
 * null = 输掉 CAS(已被处理/在飞/已终) —— 调用方按幂等吸收,零供应商
 * 调用(E-12/E-13)。
 */
export async function claimDispatch(
  db: KernelDb,
  opts: {
    attemptId: string;
    generation: number;
    leaseToken: string;
    leaseMs: number;
  }
): Promise<ClaimedAttempt | null> {
  const now = new Date();
  const rows = await db
    .update(schema.jobAttempt)
    .set({
      dispatchState: 'DISPATCHING',
      dispatchLeaseToken: opts.leaseToken,
      dispatchLeaseUntil: new Date(now.getTime() + opts.leaseMs),
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchGeneration, opts.generation),
        or(
          inArray(schema.jobAttempt.dispatchState, ['PENDING', 'ENQUEUED']),
          and(
            eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
            lt(schema.jobAttempt.dispatchLeaseUntil, now)
          )
        )
      )
    )
    .returning({
      id: schema.jobAttempt.id,
      jobId: schema.jobAttempt.jobId,
      stepId: schema.jobAttempt.stepId,
      attemptNo: schema.jobAttempt.attemptNo,
      providerSlug: schema.jobAttempt.providerSlug,
      providerRoute: schema.jobAttempt.providerRoute,
      providerTaskId: schema.jobAttempt.providerTaskId,
      state: schema.jobAttempt.state,
      dispatchGeneration: schema.jobAttempt.dispatchGeneration,
    });
  return rows.length === 1 ? rows[0] : null;
}

/**
 * 派发完成:DISPATCHING → DISPATCHED(终)。token 匹配(E-15);租约清零,
 * token 保留作取证。false = 旧执行者迟到回写,被拒。
 */
export async function completeDispatch(
  db: KernelDb,
  opts: { attemptId: string; leaseToken: string }
): Promise<boolean> {
  const rows = await db
    .update(schema.jobAttempt)
    .set({
      dispatchState: 'DISPATCHED',
      dispatchLeaseUntil: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
        eq(schema.jobAttempt.dispatchLeaseToken, opts.leaseToken)
      )
    )
    .returning({ id: schema.jobAttempt.id });
  return rows.length === 1;
}

/**
 * 已知临时错误的回退(E-10:先回 ENQUEUED 再返回 5xx,让 Cloud Tasks
 * 重投递)。token 匹配;enqueued_at 重置(SLO 从现在起算);租约释放。
 */
export async function releaseDispatchToEnqueued(
  db: KernelDb,
  opts: { attemptId: string; leaseToken: string; error?: unknown }
): Promise<boolean> {
  const rows = await db
    .update(schema.jobAttempt)
    .set({
      dispatchState: 'ENQUEUED',
      enqueuedAt: new Date(),
      dispatchLeaseToken: null,
      dispatchLeaseUntil: null,
      ...(opts.error !== undefined
        ? { lastDispatchError: trimDispatchError(opts.error) }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
        eq(schema.jobAttempt.dispatchLeaseToken, opts.leaseToken)
      )
    )
    .returning({ id: schema.jobAttempt.id });
  return rows.length === 1;
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------

export interface ScanAttemptRow {
  id: string;
  jobId: string;
  dispatchGeneration: number;
  taskName: string | null;
  dispatchAttempts: number;
}

const scanColumns = {
  id: schema.jobAttempt.id,
  jobId: schema.jobAttempt.jobId,
  dispatchGeneration: schema.jobAttempt.dispatchGeneration,
  taskName: schema.jobAttempt.taskName,
  dispatchAttempts: schema.jobAttempt.dispatchAttempts,
};

/**
 * 扫描的补建/重驱只服务 deadline 未过的 job(审查发现 C3 的一环):
 * 过期 job 归收养树结清(EXPIRED_BEFORE_START 等),给它们重建 task 是
 * 白烧钱,还制造「同一轮里刚建的 task 抢到租约、收养却按死实例退款」
 * 的竞态。谓词仍由局部索引驱动,EXISTS 只对命中行逐个探 job PK。
 */
const jobStillInBudget = sql`EXISTS (
  SELECT 1 FROM job
  WHERE job.id = ${schema.jobAttempt.jobId}
    AND job.deadline_at > now()
)`;

/** 谓词① 到期的 PENDING(next_dispatch_at 门控,E-19)。 */
export async function duePendingAttempts(
  db: KernelDb,
  opts: { limit: number }
): Promise<ScanAttemptRow[]> {
  return db
    .select(scanColumns)
    .from(schema.jobAttempt)
    .where(
      and(
        eq(schema.jobAttempt.dispatchState, 'PENDING'),
        or(
          isNull(schema.jobAttempt.nextDispatchAt),
          lte(schema.jobAttempt.nextDispatchAt, new Date())
        ),
        jobStillInBudget
      )
    )
    .orderBy(asc(schema.jobAttempt.nextDispatchAt))
    .limit(opts.limit);
}

/** 谓词② 过期的 DISPATCHING 租约(E-27 释放对象)。 */
export async function expiredDispatchLeases(
  db: KernelDb,
  opts: { limit: number }
): Promise<ScanAttemptRow[]> {
  return db
    .select(scanColumns)
    .from(schema.jobAttempt)
    .where(
      and(
        eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
        lt(schema.jobAttempt.dispatchLeaseUntil, new Date())
      )
    )
    .orderBy(asc(schema.jobAttempt.dispatchLeaseUntil))
    .limit(opts.limit);
}

/**
 * 谓词② 的写动作:过期租约 → ENQUEUED(E-27)。再验一次过期条件
 * (扫描 SELECT 与本 UPDATE 之间持有者可能刚续上/完成);token 清零后
 * 旧执行者的一切回写失去匹配对象(E-15 的另一半)。
 */
export async function releaseExpiredLease(
  db: KernelDb,
  opts: { attemptId: string }
): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(schema.jobAttempt)
    .set({
      dispatchState: 'ENQUEUED',
      enqueuedAt: now,
      dispatchLeaseToken: null,
      dispatchLeaseUntil: null,
      lastDispatchError: 'dispatch lease expired; released by reconcile scan',
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
        lt(schema.jobAttempt.dispatchLeaseUntil, now)
      )
    )
    .returning({ id: schema.jobAttempt.id });
  return rows.length === 1;
}

/** 谓词③ 超派发 SLO 的 ENQUEUED(重驱候选,须先 taskExists 确认)。 */
export async function enqueuedOverSlo(
  db: KernelDb,
  opts: { sloMs: number; limit: number }
): Promise<ScanAttemptRow[]> {
  return db
    .select(scanColumns)
    .from(schema.jobAttempt)
    .where(
      and(
        eq(schema.jobAttempt.dispatchState, 'ENQUEUED'),
        lt(schema.jobAttempt.enqueuedAt, new Date(Date.now() - opts.sloMs)),
        jobStillInBudget
      )
    )
    .orderBy(asc(schema.jobAttempt.enqueuedAt))
    .limit(opts.limit);
}

/**
 * 重驱认领(E-16/E-17):调用方已确认旧 task 不存在(taskExists=false)。
 * ENQUEUED → PENDING,generation+1、写入新代 task name、next_dispatch_at=
 * now(同一轮扫描的 PENDING 阶段立即补建)。fromGeneration CAS 保证并发
 * 扫描/重叠调用只会有一个赢家递增(E-31:双 generation 递增=0)。
 */
export async function claimRedrive(
  db: KernelDb,
  opts: { attemptId: string; fromGeneration: number; newTaskName: string }
): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(schema.jobAttempt)
    .set({
      dispatchState: 'PENDING',
      dispatchGeneration: opts.fromGeneration + 1,
      taskName: opts.newTaskName,
      nextDispatchAt: now,
      enqueuedAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.jobAttempt.id, opts.attemptId),
        eq(schema.jobAttempt.dispatchState, 'ENQUEUED'),
        eq(schema.jobAttempt.dispatchGeneration, opts.fromGeneration)
      )
    )
    .returning({ id: schema.jobAttempt.id });
  return rows.length === 1;
}

/**
 * 最老 PENDING attempt 行龄(/health/deep 背压指标,unpublishedBacklogAgeMs
 * 的继任;null = 无积压)。谓词吃 PENDING 局部索引。
 */
export async function oldestPendingDispatchAgeMs(
  db: KernelDb
): Promise<number | null> {
  const [row] = await db
    .select({
      oldest: sql<
        number | null
      >`CAST(EXTRACT(EPOCH FROM MIN(${schema.jobAttempt.createdAt})) * 1000 AS DOUBLE PRECISION)`,
    })
    .from(schema.jobAttempt)
    .where(eq(schema.jobAttempt.dispatchState, 'PENDING'));
  if (!row || row.oldest === null) return null;
  return Date.now() - Number(row.oldest);
}
