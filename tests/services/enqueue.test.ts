/**
 * enqueueAttempt 编排单测(W1-G harness PR)—— services/shared/dispatch.ts
 * 的入队语义与 Push-R2 子注入钩子,跑在 PGlite 真迁移链 + fakeTaskBus 上:
 * - 正常路:createTask 成功 → markEnqueued(PENDING → ENQUEUED);
 * - failEnqueuedWriteback 注入(kernel.dispatch_enqueued_writeback_fail 的
 *   钩子形态):task 已创建但 ENQUEUED 回写被丢弃 —— 账本停 PENDING、
 *   零失败记账(E-18 的「回写丢失」形态,不是「回写抛错」形态);
 * - 注入解除后的补建:同一确定性 task name 撞 ALREADY_EXISTS,按已入队
 *   处理补写 ENQUEUED,任务不重复创建(E-18 收敛路径)。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { dispatchTaskId } from '@/platform/kernel/ids';

import { enqueueAttempt } from '../../services/shared/dispatch';
import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';
import {
  acceptStubJob,
  fakeTaskBus,
  seedGrant,
  type FakeTaskBusHarness,
} from './helpers';

const EXECUTOR_URL = 'https://platform-executor.test';

describe('enqueueAttempt (shared dispatch orchestration)', () => {
  let db: KernelTestDb;
  let bus: FakeTaskBusHarness;
  let jobId: string;
  let attemptId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    const userId = await seedUser(db);
    await seedGrant(db, userId);
    bus = fakeTaskBus();
    const job = await acceptStubJob(db, userId, {});
    jobId = job.id;
    // 受理事务已内建 PENDING attempt(E 契约),查出引用。
    const [attempt] = await db
      .select({ id: schema.jobAttempt.id })
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.jobId, jobId));
    attemptId = attempt.id;
  });

  const readAttempt = async () => {
    const [row] = await db
      .select({
        dispatchState: schema.jobAttempt.dispatchState,
        dispatchAttempts: schema.jobAttempt.dispatchAttempts,
        lastDispatchError: schema.jobAttempt.lastDispatchError,
      })
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, attemptId));
    return row;
  };

  it('happy path: createTask then ENQUEUED writeback', async () => {
    const result = await enqueueAttempt(
      { db, taskBus: bus.bus, executorBaseUrl: EXECUTOR_URL },
      { jobId, attemptId, generation: 0 }
    );
    expect(result).toMatchObject({ enqueued: true, outcome: 'created' });
    expect(bus.tasks.has(dispatchTaskId(attemptId, 0))).toBe(true);
    expect((await readAttempt()).dispatchState).toBe('ENQUEUED');
  });

  it('failEnqueuedWriteback=on: task created, ledger stays PENDING with no failure bookkeeping (Push-R2 sub-injection)', async () => {
    const result = await enqueueAttempt(
      {
        db,
        taskBus: bus.bus,
        executorBaseUrl: EXECUTOR_URL,
        failEnqueuedWriteback: () => true,
      },
      { jobId, attemptId, generation: 0 }
    );
    // task 确实进了队列 —— 丢的只是回写。
    expect(bus.tasks.has(dispatchTaskId(attemptId, 0))).toBe(true);
    const row = await readAttempt();
    expect(row.dispatchState).toBe('PENDING');
    // 「写丢失」形态:除尝试计数外零记账 —— lastDispatchError 不得沾染,
    // nextDispatchAt 维持受理初值(不进退避),扫描按原节拍接手。
    expect(row.lastDispatchError).toBeNull();
    expect(result.enqueued).toBe(false);
    expect(result.error).toContain('enqueued_writeback');
  });

  it('rebuild after injection lifts: deterministic name hits ALREADY_EXISTS and completes the writeback', async () => {
    await enqueueAttempt(
      {
        db,
        taskBus: bus.bus,
        executorBaseUrl: EXECUTOR_URL,
        failEnqueuedWriteback: () => true,
      },
      { jobId, attemptId, generation: 0 }
    );
    expect((await readAttempt()).dispatchState).toBe('PENDING');

    // 注入解除(钩子回 false)后的补建 —— 补偿扫描的同一条 enqueueAttempt。
    const rebuild = await enqueueAttempt(
      {
        db,
        taskBus: bus.bus,
        executorBaseUrl: EXECUTOR_URL,
        failEnqueuedWriteback: () => false,
      },
      { jobId, attemptId, generation: 0 }
    );
    expect(rebuild).toMatchObject({ enqueued: true, outcome: 'already_exists' });
    expect((await readAttempt()).dispatchState).toBe('ENQUEUED');
    // 队列里仍只有一个 task(确定性 name 的幂等吸收)。
    expect(bus.tasks.size).toBe(1);
  });
});
