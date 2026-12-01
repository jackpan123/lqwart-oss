import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  expectRejects,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

/**
 * W1-A(ADR 0005 §3.2 owner amendment):job_attempt 内嵌派发账本的 schema
 * 契约。0006_attempt_dispatch_state 由 createKernelTestDb 的真实迁移链应用。
 * 关键契约:DDL 默认 'DISPATCHED' 只服务于不认识派发字段的写入方(旧
 * executor 路径、W1-F D1 导入)——补偿扫描的谓词永不选中它们;W1-E 的
 * accept 事务必须显式写 'PENDING'。
 */

describe('job_attempt dispatch ledger (ADR 0005 §3.2, migration 0006)', () => {
  let db: KernelTestDb;
  let client: Awaited<ReturnType<typeof createKernelTestDb>>['client'];
  let jobId: string;
  let stepId: string;
  let attemptNo = 0;

  const insertAttempt = (
    overrides: Partial<typeof schema.jobAttempt.$inferInsert> = {}
  ) =>
    db.insert(schema.jobAttempt).values({
      id: testId('attempt'),
      jobId,
      stepId,
      attemptNo: ++attemptNo,
      providerSlug: 'stub',
      providerRoute: 'stub:pixel',
      ...overrides,
    });

  beforeAll(async () => {
    ({ db, client } = await createKernelTestDb());
    const userId = await seedUser(db);
    const job = jobValues(userId);
    await db.insert(schema.job).values(job);
    jobId = job.id;
    stepId = testId('step');
    await db.insert(schema.jobStep).values({ id: stepId, jobId, stepNo: 0 });
  });

  it('defaults mark dispatch-unaware writers as already dispatched', async () => {
    const id = testId('attempt');
    await insertAttempt({ id });
    const [row] = await db
      .select()
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, id));
    expect(row.dispatchState).toBe('DISPATCHED');
    expect(row.dispatchGeneration).toBe(0);
    expect(row.dispatchAttempts).toBe(0);
    expect(row.taskName).toBeNull();
    expect(row.nextDispatchAt).toBeNull();
    expect(row.lastDispatchError).toBeNull();
    expect(row.enqueuedAt).toBeNull();
    expect(row.dispatchLeaseToken).toBeNull();
    expect(row.dispatchLeaseUntil).toBeNull();
  });

  it('accepts every declared dispatch state', async () => {
    for (const dispatchState of schema.ATTEMPT_DISPATCH_STATES) {
      await insertAttempt({ dispatchState });
    }
  });

  it('rejects undeclared dispatch states via the named CHECK', async () => {
    await expectRejects(
      insertAttempt({ dispatchState: 'TELEPORTING' }),
      /ck_job_attempt_dispatch_state|violates check/i
    );
  });

  it('creates the three partial indexes for the compensating scan', async () => {
    const { rows } = await client.query<{
      indexname: string;
      indexdef: string;
    }>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'job_attempt' AND indexname LIKE 'idx_job_attempt_dispatch_%' ORDER BY indexname"
    );
    const defs = Object.fromEntries(
      rows.map((r) => [r.indexname, r.indexdef])
    );
    expect(Object.keys(defs)).toEqual([
      'idx_job_attempt_dispatch_enqueued',
      'idx_job_attempt_dispatch_lease',
      'idx_job_attempt_dispatch_pending',
    ]);
    // docs/ops/supabase-setup.md §4: predicate + column per index.
    expect(defs.idx_job_attempt_dispatch_pending).toMatch(
      /\(next_dispatch_at\).*WHERE.*dispatch_state = 'PENDING'/
    );
    expect(defs.idx_job_attempt_dispatch_lease).toMatch(
      /\(dispatch_lease_until\).*WHERE.*dispatch_state = 'DISPATCHING'/
    );
    expect(defs.idx_job_attempt_dispatch_enqueued).toMatch(
      /\(enqueued_at\).*WHERE.*dispatch_state = 'ENQUEUED'/
    );
  });

  it('legacy executor-style inserts (no dispatch fields) keep working', async () => {
    const id = testId('attempt');
    await insertAttempt({
      id,
      state: 'DISPATCHING',
      requestSnapshot: '{"model":"stub/fixture"}',
    });
    const [row] = await db
      .select({ dispatchState: schema.jobAttempt.dispatchState })
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, id));
    expect(row.dispatchState).toBe('DISPATCHED');
  });
});
