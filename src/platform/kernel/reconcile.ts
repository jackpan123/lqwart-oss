/**
 * Reconciler + sentinel queries (ADR 0002 §2.2/§7, stage S9).
 *
 * The reconciler is the authority-side repair loop: D1 decides which jobs
 * are overdue, the platform worker cross-checks engine/provider truth and
 * settles or parks them. The sentinel turns kernel invariants into numbers
 * a cron can alert on — loss/duplication verdicts come exclusively from D1
 * (the ADR 0001 doctrine, unchanged).
 */
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import type { KernelDb } from './accept';

const NON_TERMINAL = [
  'ACCEPTED',
  'QUEUED',
  'DISPATCHING',
  'RUNNING',
  'RECONCILING',
  'QUARANTINED',
  'SUSPENDED',
] as const;

export interface OverdueJob {
  id: string;
  state: string;
  mediaType: string;
  currentInstanceId: string | null;
  reservationId: string | null;
  /** 记账主体类型(团队工作区第二期):结算按它选桶。 */
  ownerType: string;
  ownerId: string;
  creditsCharged: number;
  attemptCount: number;
  deadlineAt: Date;
}

/** Non-terminal jobs past deadline + grace, oldest first. */
export async function findOverdueJobs(
  db: KernelDb,
  opts: { graceMs?: number; limit?: number } = {}
): Promise<OverdueJob[]> {
  const cutoff = new Date(Date.now() - (opts.graceMs ?? 120_000));
  return db
    .select({
      id: schema.job.id,
      state: schema.job.state,
      mediaType: schema.job.mediaType,
      currentInstanceId: schema.job.currentInstanceId,
      reservationId: schema.job.reservationId,
      ownerType: schema.job.ownerType,
      ownerId: schema.job.ownerId,
      creditsCharged: schema.job.creditsCharged,
      attemptCount: schema.job.attemptCount,
      deadlineAt: schema.job.deadlineAt,
    })
    .from(schema.job)
    .where(
      and(
        inArray(schema.job.state, [...NON_TERMINAL]),
        lt(schema.job.deadlineAt, cutoff)
      )
    )
    .orderBy(schema.job.deadlineAt)
    .limit(opts.limit ?? 10);
}

export interface LatestAttempt {
  id: string;
  stepId: string;
  attemptNo: number;
  providerSlug: string;
  providerRoute: string;
  providerTaskId: string | null;
  state: string;
}

export async function latestAttempt(
  db: KernelDb,
  jobId: string
): Promise<LatestAttempt | null> {
  const [row] = await db
    .select({
      id: schema.jobAttempt.id,
      stepId: schema.jobAttempt.stepId,
      attemptNo: schema.jobAttempt.attemptNo,
      providerSlug: schema.jobAttempt.providerSlug,
      providerRoute: schema.jobAttempt.providerRoute,
      providerTaskId: schema.jobAttempt.providerTaskId,
      state: schema.jobAttempt.state,
    })
    .from(schema.jobAttempt)
    .where(eq(schema.jobAttempt.jobId, jobId))
    .orderBy(desc(schema.jobAttempt.attemptNo))
    .limit(1);
  return row ?? null;
}

export interface SentinelSnapshot {
  overdueNonTerminal: number;
  oldestNonTerminalAgeMs: number | null;
  /** Money invariant: reservations still HELD under a TERMINAL job. Must be 0. */
  heldReservationOrphans: number;
  unreplayedDlq: number;
  quarantinedWebhooks: number;
}

export async function sentinelSnapshot(
  db: KernelDb,
  opts: { graceMs?: number } = {}
): Promise<SentinelSnapshot> {
  const cutoff = Date.now() - (opts.graceMs ?? 120_000);

  const [overdue] = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(schema.job)
    .where(
      and(
        inArray(schema.job.state, [...NON_TERMINAL]),
        lt(schema.job.deadlineAt, new Date(cutoff))
      )
    );

  const [oldest] = await db
    .select({
      // PG dialect: extract epoch ms — MIN over timestamptz is no longer
      // the raw integer sqlite returned.
      t: sql<
        number | null
      >`CAST(EXTRACT(EPOCH FROM MIN(${schema.job.createdAt})) * 1000 AS DOUBLE PRECISION)`,
    })
    .from(schema.job)
    .where(inArray(schema.job.state, [...NON_TERMINAL]));

  const [orphans] = await db
    .select({ n: sql<number>`COUNT(*)` })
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

  const [dlq] = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(schema.dlqRecord)
    .where(isNull(schema.dlqRecord.replayedAt));

  const [quarantined] = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(schema.webhookInbox)
    .where(
      and(
        isNull(schema.webhookInbox.jobId),
        isNull(schema.webhookInbox.processedAt)
      )
    );

  return {
    overdueNonTerminal: Number(overdue?.n ?? 0),
    oldestNonTerminalAgeMs:
      oldest?.t === null || oldest?.t === undefined
        ? null
        : Date.now() - Number(oldest.t),
    heldReservationOrphans: Number(orphans?.n ?? 0),
    unreplayedDlq: Number(dlq?.n ?? 0),
    quarantinedWebhooks: Number(quarantined?.n ?? 0),
  };
}

/**
 * Retention pruning: processed webhook inbox rows kept 30 days.
 * (outbox 半边随 kernel_outbox 退役删除,W1-E/迁移 0007;attempt 行是
 * 业务账本,不修剪。)
 */
export async function pruneRetention(db: KernelDb): Promise<void> {
  const inboxCutoff = new Date(Date.now() - 30 * 24 * 3600_000);
  await db
    .delete(schema.webhookInbox)
    .where(
      and(
        sql`${schema.webhookInbox.processedAt} IS NOT NULL`,
        lt(schema.webhookInbox.createdAt, inboxCutoff)
      )
    );
}
