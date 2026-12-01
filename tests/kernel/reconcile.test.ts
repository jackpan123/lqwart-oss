import { acceptJob } from '@/platform/kernel/accept';
import {
  findOverdueJobs,
  latestAttempt,
  pruneRetention,
  sentinelSnapshot,
} from '@/platform/kernel/reconcile';
import { settleFailure } from '@/platform/kernel/settle';
import { transitionJob } from '@/platform/kernel/state';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('reconciler queries + sentinel (ADR 0002 S9)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await db.insert(schema.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 1768,
      remainingCredits: 1768,
    });
  });

  async function acceptWithDeadline(deadlineMs: number) {
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'gemini-3-pro-image',
      input: { prompt: 'x' },
      deadlineMs,
    });
    if (result.outcome !== 'accepted') throw new Error(result.outcome);
    return result.job;
  }

  it('findOverdueJobs returns only non-terminal jobs past deadline + grace', async () => {
    const overdueJob = await acceptWithDeadline(-10 * 60_000); // deadline in the past
    await acceptWithDeadline(10 * 60_000); // healthy future deadline
    const doneJob = await acceptWithDeadline(-10 * 60_000);
    await transitionJob(db, doneJob.id, 'ACCEPTED', 'CANCELED'); // terminal

    const overdue = await findOverdueJobs(db, { graceMs: 60_000 });
    expect(overdue.map((j) => j.id)).toEqual([overdueJob.id]);
    expect(overdue[0].state).toBe('ACCEPTED');
  });

  it('settles a never-started overdue job as EXPIRED with the hold released', async () => {
    const job = await acceptWithDeadline(-10 * 60_000);
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: 'ACCEPTED',
      to: 'EXPIRED',
      errorCode: 'EXPIRED_BEFORE_START',
    });
    const [row] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(row.state).toBe('EXPIRED');
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('RELEASED');
  });

  it('expires SUSPENDED jobs past their window (§9.3 state-aware release)', async () => {
    const job = await acceptWithDeadline(-10 * 60_000);
    await transitionJob(db, job.id, 'ACCEPTED', 'QUEUED');
    await transitionJob(db, job.id, 'QUEUED', 'DISPATCHING');
    await transitionJob(db, job.id, 'DISPATCHING', 'RUNNING');
    await transitionJob(db, job.id, 'RUNNING', 'SUSPENDED');
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: 'SUSPENDED',
      to: 'EXPIRED',
      errorCode: 'RESUME_TTL_EXPIRED',
    });
    const [row] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(row.state).toBe('EXPIRED');
  });

  it('latestAttempt returns the highest attempt number', async () => {
    const job = await acceptWithDeadline(60_000);
    const [stepRow] = await db
      .select({ id: schema.jobStep.id })
      .from(schema.jobStep)
      .where(eq(schema.jobStep.jobId, job.id));
    // W1-E 起受理事务已自带 attempt #1,这里只手工补 #2/#3。
    for (const n of [2, 3]) {
      await db.insert(schema.jobAttempt).values({
        id: testId('att'),
        jobId: job.id,
        stepId: stepRow.id,
        attemptNo: n,
        providerSlug: 'fal',
        providerRoute: 'r',
        providerTaskId: `task-${n}`,
      });
    }
    const attempt = await latestAttempt(db, job.id);
    expect(attempt?.attemptNo).toBe(3);
    expect(attempt?.providerTaskId).toBe('task-3');
  });

  it('sentinel flags HELD reservations under terminal jobs (money invariant)', async () => {
    const healthy = await acceptWithDeadline(60_000);
    expect((await sentinelSnapshot(db)).heldReservationOrphans).toBe(0);
    // Manufacture the breach: terminal job whose hold was never settled.
    await transitionJob(db, healthy.id, 'ACCEPTED', 'CANCELED');
    const snapshot = await sentinelSnapshot(db);
    expect(snapshot.heldReservationOrphans).toBe(1);
  });

  it('sentinel counts unreplayed DLQ records and quarantined webhooks', async () => {
    await db.insert(schema.dlqRecord).values({
      id: testId('dlq'),
      source: 'r2-notification',
      reason: 'orphan',
    });
    await db.insert(schema.webhookInbox).values({
      id: testId('hook'),
      provider: 'openrouter',
      providerEventId: testId('evt'),
      jobId: null, // quarantine row
    });
    const snapshot = await sentinelSnapshot(db);
    expect(snapshot.unreplayedDlq).toBe(1);
    expect(snapshot.quarantinedWebhooks).toBe(1);
  });

  it('pruneRetention removes old processed webhook_inbox rows but keeps the rest', async () => {
    // outbox 半边随 W1-E 退役(迁移 0007 DROP kernel_outbox),保留清理只剩
    // webhook_inbox 半边:已处理且超 30 天的行才可删。
    const old = new Date(Date.now() - 31 * 24 * 3600_000);
    await db.insert(schema.webhookInbox).values([
      {
        id: testId('hook'),
        provider: 'openrouter',
        providerEventId: testId('evt'),
        jobId: null,
        processedAt: old,
        createdAt: old, // 已处理且超 30 天 —— 必须被删
      },
      {
        id: testId('hook'),
        provider: 'openrouter',
        providerEventId: testId('evt'),
        jobId: null,
        createdAt: old, // 超 30 天但未处理 —— 必须保留
      },
      {
        id: testId('hook'),
        provider: 'openrouter',
        providerEventId: testId('evt'),
        jobId: null,
        processedAt: new Date(), // 已处理但新鲜 —— 必须保留
      },
    ]);
    await pruneRetention(db);
    const rows = await db.select().from(schema.webhookInbox);
    // 老的未处理 + 新鲜的已处理各 1 行;老的已处理被删。
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.processedAt === null || r.createdAt > old)).toBe(
      true
    );
  });
});
