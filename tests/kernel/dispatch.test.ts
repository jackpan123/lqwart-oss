/**
 * 派发台账原语单测(W1-E,ADR 0005 §3.2)—— src/platform/kernel/dispatch.ts
 * 的 CAS/租约/扫描契约,全部跑在 PGlite 真迁移链上:
 * - 进入 DISPATCHING 的唯一途径是带租约的 claimDispatch(E-11),重复认领
 *   /旧代/终态一律输 CAS(E-13/E-17);
 * - DISPATCHING 之后的回写必须 token 匹配,旧 token 恒 0 行(E-15);
 * - 过期租约可被接管与释放(E-14/E-27);
 * - 重驱前置 generation CAS,并发只有一个赢家(E-16/E-31);
 * - createTask 失败记账:退避递增、预算耗尽转 FAILED(E-10/E-19);
 * - 三个扫描谓词各扫各的时间列(局部索引口径)。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { acceptJob } from '@/platform/kernel/accept';
import {
  claimDispatch,
  claimRedrive,
  completeDispatch,
  countDispatchAttempt,
  dispatchBackoffMs,
  duePendingAttempts,
  enqueuedOverSlo,
  expiredDispatchLeases,
  markEnqueued,
  MAX_DISPATCH_ATTEMPTS,
  oldestPendingDispatchAgeMs,
  recordDispatchFailure,
  releaseDispatchToEnqueued,
  releaseExpiredLease,
} from '@/platform/kernel/dispatch';
import { dispatchTaskId } from '@/platform/kernel/ids';

import { createKernelTestDb, seedUser, testId, type KernelTestDb } from './helpers';

describe('dispatch ledger primitives (W1-E)', () => {
  let db: KernelTestDb;
  let attemptId: string;
  let jobId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    const userId = await seedUser(db);
    await db.insert(schema.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 100,
      remainingCredits: 100,
    });
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'stub-pixel',
      input: { prompt: 'dispatch primitives' },
    });
    if (result.outcome !== 'accepted') throw new Error('accept failed');
    attemptId = result.attempt.id;
    jobId = result.job.id;
  });

  const readAttempt = async () => {
    const [row] = await db
      .select()
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, attemptId));
    return row;
  };

  it('accept seeds the ledger: explicit PENDING + generation 0 + deterministic task name', async () => {
    const row = await readAttempt();
    expect(row.dispatchState).toBe('PENDING');
    expect(row.dispatchGeneration).toBe(0);
    expect(row.taskName).toBe(dispatchTaskId(attemptId, 0));
    expect(row.nextDispatchAt).not.toBeNull();
    expect(row.jobId).toBe(jobId);
  });

  it('markEnqueued: PENDING → ENQUEUED once; never drags a claimed attempt back', async () => {
    const taskName = dispatchTaskId(attemptId, 0);
    // 尝试计数独立于回写(E-19/审查 C9):创建前无条件 +1,回写不再计数
    // —— executor 抢先认领吞掉回写时计数不丢。
    await countDispatchAttempt(db, attemptId);
    expect(await markEnqueued(db, { attemptId, taskName })).toBe(true);
    let row = await readAttempt();
    expect(row.dispatchState).toBe('ENQUEUED');
    expect(row.enqueuedAt).not.toBeNull();
    expect(row.dispatchAttempts).toBe(1);

    // executor 抢先推进后,迟到的回写必须是 no-op(条件写)。
    const claimed = await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-1',
      leaseMs: 60_000,
    });
    expect(claimed).not.toBeNull();
    expect(await markEnqueued(db, { attemptId, taskName })).toBe(false);
    row = await readAttempt();
    expect(row.dispatchState).toBe('DISPATCHING');
  });

  it('claimDispatch is the only door: duplicate delivery loses the CAS while the lease holds (E-13)', async () => {
    const first = await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-a',
      leaseMs: 60_000,
    });
    expect(first?.dispatchGeneration).toBe(0);
    // 同载荷重复投递:租约未过期,输 CAS → 调用方吸收,零副作用。
    const dup = await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-b',
      leaseMs: 60_000,
    });
    expect(dup).toBeNull();
    expect((await readAttempt()).dispatchLeaseToken).toBe('tok-a');
  });

  it('stale generation never claims (E-17: one submission per generation)', async () => {
    await markEnqueued(db, { attemptId, taskName: dispatchTaskId(attemptId, 0) });
    // 模拟已重驱到 generation 1 的行:旧代 task 的投递必须被拒。
    await db
      .update(schema.jobAttempt)
      .set({ dispatchGeneration: 1, taskName: dispatchTaskId(attemptId, 1) })
      .where(eq(schema.jobAttempt.id, attemptId));
    expect(
      await claimDispatch(db, {
        attemptId,
        generation: 0,
        leaseToken: 'tok-old',
        leaseMs: 60_000,
      })
    ).toBeNull();
    expect(
      await claimDispatch(db, {
        attemptId,
        generation: 1,
        leaseToken: 'tok-new',
        leaseMs: 60_000,
      })
    ).not.toBeNull();
  });

  it('expired lease is takeover-able by a new claim, and the old token can no longer write (E-14/E-15)', async () => {
    await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-dead',
      leaseMs: 60_000,
    });
    // 直接把租约写成过去(测试库无 fake timers,时间戳后置是仓内惯例)。
    await db
      .update(schema.jobAttempt)
      .set({ dispatchLeaseUntil: new Date(Date.now() - 1_000) })
      .where(eq(schema.jobAttempt.id, attemptId));

    const takeover = await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-live',
      leaseMs: 60_000,
    });
    expect(takeover).not.toBeNull();

    // 旧执行者的一切回写恒 0 行(E-15)。
    expect(
      await completeDispatch(db, { attemptId, leaseToken: 'tok-dead' })
    ).toBe(false);
    expect(
      await releaseDispatchToEnqueued(db, {
        attemptId,
        leaseToken: 'tok-dead',
        error: 'stale writer',
      })
    ).toBe(false);
    expect((await readAttempt()).dispatchState).toBe('DISPATCHING');

    // 现任 token 正常收口。
    expect(
      await completeDispatch(db, { attemptId, leaseToken: 'tok-live' })
    ).toBe(true);
    const row = await readAttempt();
    expect(row.dispatchState).toBe('DISPATCHED');
    expect(row.dispatchLeaseUntil).toBeNull();
  });

  it('releaseDispatchToEnqueued: known-transient rollback resets the SLO clock (E-10)', async () => {
    await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-r',
      leaseMs: 60_000,
    });
    expect(
      await releaseDispatchToEnqueued(db, {
        attemptId,
        leaseToken: 'tok-r',
        error: 'db hiccup before provider call',
      })
    ).toBe(true);
    const row = await readAttempt();
    expect(row.dispatchState).toBe('ENQUEUED');
    expect(row.dispatchLeaseToken).toBeNull();
    expect(row.lastDispatchError).toContain('db hiccup');
    expect(row.enqueuedAt).not.toBeNull();
  });

  it('recordDispatchFailure: backoff bookkeeping, FAILED only after the budget is spent (E-10/E-19)', async () => {
    // 与 enqueueAttempt 同序:先计数、后失败记账。
    await countDispatchAttempt(db, attemptId);
    await recordDispatchFailure(db, { attemptId, error: 'createTask down' });
    let row = await readAttempt();
    expect(row.dispatchState).toBe('PENDING');
    expect(row.dispatchAttempts).toBe(1);
    expect(row.lastDispatchError).toContain('createTask down');
    expect(row.nextDispatchAt!.getTime()).toBeGreaterThan(Date.now());

    // 预算打满:计数达 MAX 后的失败记账把行推进 FAILED,不再被扫描补建。
    await db
      .update(schema.jobAttempt)
      .set({ dispatchAttempts: MAX_DISPATCH_ATTEMPTS })
      .where(eq(schema.jobAttempt.id, attemptId));
    await recordDispatchFailure(db, { attemptId, error: 'still down' });
    row = await readAttempt();
    expect(row.dispatchState).toBe('FAILED');
    expect(row.dispatchAttempts).toBe(MAX_DISPATCH_ATTEMPTS);
  });

  it('claimRedrive: generation CAS lets exactly one concurrent scan win (E-16/E-31)', async () => {
    await markEnqueued(db, { attemptId, taskName: dispatchTaskId(attemptId, 0) });
    const first = await claimRedrive(db, {
      attemptId,
      fromGeneration: 0,
      newTaskName: dispatchTaskId(attemptId, 1),
    });
    const second = await claimRedrive(db, {
      attemptId,
      fromGeneration: 0,
      newTaskName: dispatchTaskId(attemptId, 1),
    });
    expect(first).toBe(true);
    expect(second).toBe(false); // 重叠调用输 generation CAS,零双递增
    const row = await readAttempt();
    expect(row.dispatchState).toBe('PENDING');
    expect(row.dispatchGeneration).toBe(1);
    expect(row.taskName).toBe(dispatchTaskId(attemptId, 1));
    expect(row.enqueuedAt).toBeNull();
    // 重驱后的 PENDING 立即可补建(next_dispatch_at=now)。
    const due = await duePendingAttempts(db, { limit: 10 });
    expect(due.map((r) => r.id)).toContain(attemptId);
  });

  it('scan rebuild/redrive only serves jobs still inside their deadline budget (审查 C3)', async () => {
    // 过期 job 的 PENDING 不再补建(归收养树 EXPIRED,不给死单烧任务)。
    await db
      .update(schema.jobAttempt)
      .set({ nextDispatchAt: new Date(Date.now() - 1_000) })
      .where(eq(schema.jobAttempt.id, attemptId));
    expect(
      (await duePendingAttempts(db, { limit: 10 })).map((r) => r.id)
    ).toContain(attemptId);
    await db
      .update(schema.job)
      .set({ deadlineAt: new Date(Date.now() - 1_000) })
      .where(eq(schema.job.id, jobId));
    expect(
      (await duePendingAttempts(db, { limit: 10 })).map((r) => r.id)
    ).not.toContain(attemptId);

    // ENQUEUED 超 SLO 同理。
    await markEnqueued(db, { attemptId, taskName: dispatchTaskId(attemptId, 0) });
    await db
      .update(schema.jobAttempt)
      .set({ enqueuedAt: new Date(Date.now() - 700_000) })
      .where(eq(schema.jobAttempt.id, attemptId));
    expect(
      (await enqueuedOverSlo(db, { sloMs: 600_000, limit: 10 })).map((r) => r.id)
    ).not.toContain(attemptId);
  });

  it('scan predicates each watch their own clock column', async () => {
    // PENDING:next_dispatch_at 未到 → 不选中;拨到过去 → 选中(E-19 门控)。
    expect(
      (await duePendingAttempts(db, { limit: 10 })).map((r) => r.id)
    ).not.toContain(attemptId);
    await db
      .update(schema.jobAttempt)
      .set({ nextDispatchAt: new Date(Date.now() - 1_000) })
      .where(eq(schema.jobAttempt.id, attemptId));
    expect(
      (await duePendingAttempts(db, { limit: 10 })).map((r) => r.id)
    ).toContain(attemptId);

    // ENQUEUED:enqueued_at 超 SLO 才成为重驱候选。
    await markEnqueued(db, { attemptId, taskName: dispatchTaskId(attemptId, 0) });
    expect(
      (await enqueuedOverSlo(db, { sloMs: 600_000, limit: 10 })).map((r) => r.id)
    ).not.toContain(attemptId);
    await db
      .update(schema.jobAttempt)
      .set({ enqueuedAt: new Date(Date.now() - 700_000) })
      .where(eq(schema.jobAttempt.id, attemptId));
    expect(
      (await enqueuedOverSlo(db, { sloMs: 600_000, limit: 10 })).map((r) => r.id)
    ).toContain(attemptId);

    // DISPATCHING:lease 过期才被扫到;releaseExpiredLease 释放回 ENQUEUED。
    await claimDispatch(db, {
      attemptId,
      generation: 0,
      leaseToken: 'tok-s',
      leaseMs: 60_000,
    });
    expect(await expiredDispatchLeases(db, { limit: 10 })).toHaveLength(0);
    expect(await releaseExpiredLease(db, { attemptId })).toBe(false); // 未过期不释放
    await db
      .update(schema.jobAttempt)
      .set({ dispatchLeaseUntil: new Date(Date.now() - 1_000) })
      .where(eq(schema.jobAttempt.id, attemptId));
    expect(
      (await expiredDispatchLeases(db, { limit: 10 })).map((r) => r.id)
    ).toContain(attemptId);
    expect(await releaseExpiredLease(db, { attemptId })).toBe(true);
    const row = await readAttempt();
    expect(row.dispatchState).toBe('ENQUEUED');
    expect(row.dispatchLeaseToken).toBeNull();
  });

  it('oldestPendingDispatchAgeMs answers the backlog question (health/deep successor)', async () => {
    expect(await oldestPendingDispatchAgeMs(db)).not.toBeNull();
    await markEnqueued(db, { attemptId, taskName: dispatchTaskId(attemptId, 0) });
    expect(await oldestPendingDispatchAgeMs(db)).toBeNull();
  });

  it('dispatchBackoffMs grows and caps', () => {
    expect(dispatchBackoffMs(0)).toBe(30_000);
    expect(dispatchBackoffMs(1)).toBe(60_000);
    expect(dispatchBackoffMs(4)).toBe(300_000);
    expect(dispatchBackoffMs(9)).toBe(300_000);
  });
});
