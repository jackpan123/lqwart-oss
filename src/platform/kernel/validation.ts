/**
 * Re-validation suite plumbing (ADR 0002 §5, stage S11).
 *
 * Probe bookkeeping + the DB-only verdict queries every scenario freezes
 * into docs/adr/0002-results/. The ADR 0001 doctrine carries over: pass/
 * fail is computed exclusively from the authoritative DB — logs and client
 * measurements are annotation, never evidence.
 */
import { and, count, eq, gte, lt, sql } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import type { KernelDb } from './accept';

/**
 * One UPDATE carries both probe semantics: `deliveries` counts every
 * delivery (duplicate evidence), `fired_at` latches only the first
 * (write-once CAS via COALESCE). Returns true when this call was the
 * first delivery to fire the probe.
 */
export async function recordProbeFire(
  db: KernelDb,
  probeId: string,
  atMs = Date.now()
): Promise<boolean> {
  const rows = await db
    .update(schema.validationProbe)
    .set({
      deliveries: sql`${schema.validationProbe.deliveries} + 1`,
      firedAt: sql`COALESCE(${schema.validationProbe.firedAt}, ${atMs})`,
    })
    .where(eq(schema.validationProbe.id, probeId))
    .returning({ firedAt: schema.validationProbe.firedAt });
  return rows.length === 1 && Number(rows[0].firedAt) === atMs;
}

export interface ProbeSpec {
  id: string;
  mechanism: string;
  targetFireAt: number;
  note?: string;
}

export async function insertProbes(
  db: KernelDb,
  specs: ProbeSpec[]
): Promise<void> {
  if (specs.length === 0) return;
  const now = Date.now();
  // D1 caps bound parameters at 100/query — chunk far below it.
  for (let i = 0; i < specs.length; i += 12) {
    await db.insert(schema.validationProbe).values(
      specs.slice(i, i + 12).map((spec) => ({
        id: spec.id,
        mechanism: spec.mechanism,
        scheduledAt: now,
        targetFireAt: spec.targetFireAt,
        note: spec.note,
      }))
    );
  }
}

export interface ProbeReport {
  mechanism: string;
  count: number;
  fired: number;
  unfired: number;
  earlyCount: number;
  duplicateDeliveries: number;
  p50AbsDeviationMs: number | null;
  p95AbsDeviationMs: number | null;
  maxAbsDeviationMs: number | null;
  minDeviationMs: number | null;
}

/** Deviation = fired_at - target_fire_at; early = fired > 100ms before target (ADR 0001 convention). */
export async function probeReport(
  db: KernelDb,
  mechanism: string,
  sinceMs: number
): Promise<ProbeReport> {
  const scope = and(
    eq(schema.validationProbe.mechanism, mechanism),
    gte(schema.validationProbe.scheduledAt, sinceMs)
  );
  const [totals] = await db
    .select({
      count: count(),
      fired: sql<number>`SUM(CASE WHEN ${schema.validationProbe.firedAt} IS NOT NULL THEN 1 ELSE 0 END)`,
      early: sql<number>`SUM(CASE WHEN ${schema.validationProbe.firedAt} IS NOT NULL AND ${schema.validationProbe.firedAt} < ${schema.validationProbe.targetFireAt} - 100 THEN 1 ELSE 0 END)`,
      dups: sql<number>`SUM(CASE WHEN ${schema.validationProbe.deliveries} > 1 THEN 1 ELSE 0 END)`,
      maxAbs: sql<number | null>`MAX(ABS(${schema.validationProbe.firedAt} - ${schema.validationProbe.targetFireAt}))`,
      minDev: sql<number | null>`MIN(${schema.validationProbe.firedAt} - ${schema.validationProbe.targetFireAt})`,
    })
    .from(schema.validationProbe)
    .where(scope);

  const fired = Number(totals?.fired ?? 0);
  const percentileAbs = async (p: number): Promise<number | null> => {
    if (fired === 0) return null;
    const offset = Math.max(0, Math.ceil((p / 100) * fired) - 1);
    const [row] = await db
      .select({
        v: sql<number>`ABS(${schema.validationProbe.firedAt} - ${schema.validationProbe.targetFireAt})`,
      })
      .from(schema.validationProbe)
      .where(and(scope, sql`${schema.validationProbe.firedAt} IS NOT NULL`))
      .orderBy(
        sql`ABS(${schema.validationProbe.firedAt} - ${schema.validationProbe.targetFireAt})`
      )
      .limit(1)
      .offset(offset);
    return row ? Number(row.v) : null;
  };

  return {
    mechanism,
    count: Number(totals?.count ?? 0),
    fired,
    unfired: Number(totals?.count ?? 0) - fired,
    earlyCount: Number(totals?.early ?? 0),
    duplicateDeliveries: Number(totals?.dups ?? 0),
    p50AbsDeviationMs: await percentileAbs(50),
    p95AbsDeviationMs: await percentileAbs(95),
    maxAbsDeviationMs:
      totals?.maxAbs === null || totals?.maxAbs === undefined
        ? null
        : Number(totals.maxAbs),
    minDeviationMs:
      totals?.minDev === null || totals?.minDev === undefined
        ? null
        : Number(totals.minDev),
  };
}

export interface JobsCensus {
  window: { fromMs: number; toMs: number };
  total: number;
  byState: Record<string, number>;
  byErrorCode: Record<string, number>;
  retriedJobs: number;
  e2e: {
    succeeded: number;
    p50Ms: number | null;
    p95Ms: number | null;
    maxMs: number | null;
  };
  acceptToQueuedP95Ms: number | null;
  ledger: {
    reservations: Record<string, number>;
    reserveEntries: number;
    captureEntries: number;
    releaseEntries: number;
    heldUnderTerminal: number;
  };
}

/**
 * The census rule (ADR 0001 V7 → CF-R7): every job accepted in the window
 * accounted for by state; SUCCEEDED e2e latency percentiles from D1
 * timestamps; the money ledger cross-counted from the reservation tables.
 */
export async function jobsCensus(
  db: KernelDb,
  fromMs: number,
  toMs: number
): Promise<JobsCensus> {
  const from = new Date(fromMs);
  const to = new Date(toMs);
  const inWindow = and(
    gte(schema.job.createdAt, from),
    lt(schema.job.createdAt, to)
  );

  const stateRows = await db
    .select({ state: schema.job.state, n: count() })
    .from(schema.job)
    .where(inWindow)
    .groupBy(schema.job.state);
  const byState = Object.fromEntries(
    stateRows.map((row) => [row.state, Number(row.n)])
  );
  const total = stateRows.reduce((sum, row) => sum + Number(row.n), 0);

  const errorRows = await db
    .select({ code: schema.job.errorCode, n: count() })
    .from(schema.job)
    .where(and(inWindow, sql`${schema.job.errorCode} IS NOT NULL`))
    .groupBy(schema.job.errorCode);

  const [retried] = await db
    .select({ n: count() })
    .from(schema.job)
    .where(and(inWindow, sql`${schema.job.attemptCount} > 1`));

  // PG dialect: timestamptz difference is an INTERVAL — extract epoch ms to
  // keep the numeric latency the sqlite integer subtraction produced.
  const latencyExpr = sql`(EXTRACT(EPOCH FROM (${schema.job.updatedAt} - ${schema.job.createdAt})) * 1000)`;
  const succeededScope = and(inWindow, eq(schema.job.state, 'SUCCEEDED'));
  const [succeededRow] = await db
    .select({
      n: count(),
      maxMs: sql<number | null>`MAX(${latencyExpr})`,
    })
    .from(schema.job)
    .where(succeededScope);
  const succeeded = Number(succeededRow?.n ?? 0);
  const e2ePercentile = async (p: number): Promise<number | null> => {
    if (succeeded === 0) return null;
    const offset = Math.max(0, Math.ceil((p / 100) * succeeded) - 1);
    const [row] = await db
      .select({ v: sql<number>`${latencyExpr}` })
      .from(schema.job)
      .where(succeededScope)
      .orderBy(latencyExpr)
      .limit(1)
      .offset(offset);
    return row ? Number(row.v) : null;
  };

  // PG dialect: bind Date params — job.created_at is timestamptz now, not
  // an epoch-ms integer.
  const reservationScope = sql`${schema.creditReservation.jobId} IN (
    SELECT id FROM job WHERE created_at >= ${from} AND created_at < ${to}
  )`;
  // PG dialect: the per-state census REQUIRES the groupBy PG enforces —
  // sqlite tolerated the bare column next to count() (returning one
  // arbitrary row), which only worked because callers so far saw a single
  // state; groupBy(state) is the intended semantics (mirrors stateRows).
  const reservationRows = await db
    .select({ state: schema.creditReservation.state, n: count() })
    .from(schema.creditReservation)
    .where(reservationScope)
    .groupBy(schema.creditReservation.state);
  const entryCounts = async (entryType: string): Promise<number> => {
    const [row] = await db
      .select({ n: count() })
      .from(schema.creditReservationEntry)
      .where(
        and(
          eq(schema.creditReservationEntry.entryType, entryType),
          sql`${schema.creditReservationEntry.reservationId} IN (
            SELECT reservation_id FROM job
            WHERE created_at >= ${from} AND created_at < ${to}
              AND reservation_id IS NOT NULL
          )`
        )
      );
    return Number(row?.n ?? 0);
  };

  const [orphans] = await db
    .select({ n: count() })
    .from(schema.creditReservation)
    .where(
      and(
        eq(schema.creditReservation.state, 'HELD'),
        sql`EXISTS (
          SELECT 1 FROM job
          WHERE job.id = ${schema.creditReservation.jobId}
            AND job.state IN ('SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED')
        )`
      )
    );

  const reservations: Record<string, number> = {};
  for (const row of reservationRows) {
    reservations[row.state] =
      (reservations[row.state] ?? 0) + Number(row.n);
  }

  return {
    window: { fromMs, toMs },
    total,
    byState,
    byErrorCode: Object.fromEntries(
      errorRows.map((row) => [row.code ?? 'null', Number(row.n)])
    ),
    retriedJobs: Number(retried?.n ?? 0),
    e2e: {
      succeeded,
      p50Ms: await e2ePercentile(50),
      p95Ms: await e2ePercentile(95),
      maxMs:
        succeededRow?.maxMs === null || succeededRow?.maxMs === undefined
          ? null
          : Number(succeededRow.maxMs),
    },
    acceptToQueuedP95Ms: null, // filled by callers that track it client-side
    ledger: {
      reservations,
      reserveEntries: await entryCounts('reserve'),
      captureEntries: await entryCounts('capture'),
      releaseEntries: await entryCounts('release'),
      heldUnderTerminal: Number(orphans?.n ?? 0),
    },
  };
}

// (outboxDrainStats 随 kernel_outbox 退役删除,W1-E/E-39;派发吞吐与积压
// 的判定接口由下面的 dispatchCensus 承接。)

export interface DispatchCensus {
  window: { fromMs: number; toMs: number };
  totalAttempts: number;
  /** E-34:byDispatchState 的 PENDING/ENQUEUED 残留=0 是零丢失判定线。 */
  byDispatchState: Record<string, number>;
  /** E-35:dispatch_generation 分布(重驱证据)。 */
  generationDistribution: Record<string, number>;
  /** E-35:dispatch_attempts 分布留档(Push-R1 pass line)。 */
  attemptsDistribution: Record<string, number>;
  /** E-36:过期租约残留(DISPATCHING 且 lease_until < now,全局不限窗)。 */
  expiredLeases: number;
  /** 最老 PENDING 行龄(/health/deep 同源指标)。 */
  oldestPendingAgeMs: number | null;
  /**
   * E-37 恰一次三元组对账:窗口内 SUCCEEDED job 逐个清点终态 attempt /
   * capture entry / media_asset。判定基于 W1 单步单输出形态(n=1):
   * terminalAttempts===1 且 captureEntries===1 且 assets>=1,违规者列出。
   */
  exactlyOnce: {
    succeededJobs: number;
    violations: Array<{
      jobId: string;
      terminalAttempts: number;
      captureEntries: number;
      assets: number;
    }>;
  };
}

/** 派发视图 census(E-34..E-38):窗口口径与 jobsCensus 一致(job.created_at)。 */
export async function dispatchCensus(
  db: KernelDb,
  fromMs: number,
  toMs: number
): Promise<DispatchCensus> {
  const from = new Date(fromMs);
  const to = new Date(toMs);
  const attemptInWindow = sql`${schema.jobAttempt.jobId} IN (
    SELECT id FROM job WHERE created_at >= ${from} AND created_at < ${to}
  )`;

  const stateRows = await db
    .select({ state: schema.jobAttempt.dispatchState, n: count() })
    .from(schema.jobAttempt)
    .where(attemptInWindow)
    .groupBy(schema.jobAttempt.dispatchState);

  const generationRows = await db
    .select({ generation: schema.jobAttempt.dispatchGeneration, n: count() })
    .from(schema.jobAttempt)
    .where(attemptInWindow)
    .groupBy(schema.jobAttempt.dispatchGeneration);

  const attemptsRows = await db
    .select({ attempts: schema.jobAttempt.dispatchAttempts, n: count() })
    .from(schema.jobAttempt)
    .where(attemptInWindow)
    .groupBy(schema.jobAttempt.dispatchAttempts);

  // 谓词吃 idx_job_attempt_dispatch_lease 局部索引(E-29 同款纪律)。
  const [expired] = await db
    .select({ n: count() })
    .from(schema.jobAttempt)
    .where(
      and(
        eq(schema.jobAttempt.dispatchState, 'DISPATCHING'),
        sql`${schema.jobAttempt.dispatchLeaseUntil} < now()`
      )
    );

  const [oldestPending] = await db
    .select({
      t: sql<
        number | null
      >`CAST(EXTRACT(EPOCH FROM MIN(${schema.jobAttempt.createdAt})) * 1000 AS DOUBLE PRECISION)`,
    })
    .from(schema.jobAttempt)
    .where(eq(schema.jobAttempt.dispatchState, 'PENDING'));

  // 关联子查询里的外层列必须写字面限定名 "job"."id":drizzle 在 select
  // 字段上下文把 ${schema.job.id} 渲染成不带表名的 "id",在子查询作用域
  // 被就近解析成内表自己的列,三元组对账退化为自比较(W1-E 云上冒烟
  // 实测暴露:terminalAttempts 恒 0、captureEntries 数全表)。
  const tripletRows = await db
    .select({
      jobId: schema.job.id,
      terminalAttempts: sql<number>`(
        SELECT COUNT(*) FROM job_attempt
        WHERE job_attempt.job_id = "job"."id"
          AND job_attempt.state = 'SUCCEEDED'
      )`,
      captureEntries: sql<number>`(
        SELECT COUNT(*) FROM credit_reservation_entry
        WHERE credit_reservation_entry.reservation_id = "job"."reservation_id"
          AND credit_reservation_entry.entry_type = 'capture'
      )`,
      assets: sql<number>`(
        SELECT COUNT(*) FROM media_asset
        WHERE media_asset.job_id = "job"."id"
      )`,
    })
    .from(schema.job)
    .where(
      and(
        gte(schema.job.createdAt, from),
        lt(schema.job.createdAt, to),
        eq(schema.job.state, 'SUCCEEDED')
      )
    )
    .limit(5000);

  const violations = tripletRows
    .map((row) => ({
      jobId: row.jobId,
      terminalAttempts: Number(row.terminalAttempts),
      captureEntries: Number(row.captureEntries),
      assets: Number(row.assets),
    }))
    .filter(
      (row) =>
        row.terminalAttempts !== 1 ||
        row.captureEntries !== 1 ||
        row.assets < 1
    );

  const byDispatchState = Object.fromEntries(
    stateRows.map((row) => [row.state, Number(row.n)])
  );

  return {
    window: { fromMs, toMs },
    totalAttempts: stateRows.reduce((sum, row) => sum + Number(row.n), 0),
    byDispatchState,
    generationDistribution: Object.fromEntries(
      generationRows.map((row) => [String(row.generation), Number(row.n)])
    ),
    attemptsDistribution: Object.fromEntries(
      attemptsRows.map((row) => [String(row.attempts), Number(row.n)])
    ),
    expiredLeases: Number(expired?.n ?? 0),
    oldestPendingAgeMs:
      oldestPending?.t === null || oldestPending?.t === undefined
        ? null
        : Date.now() - Number(oldestPending.t),
    exactlyOnce: { succeededJobs: tripletRows.length, violations },
  };
}
