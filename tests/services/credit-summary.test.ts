/**
 * 轨D 积分三口径读面单测：
 * getCreditSummary / getHeldCredits / getRecentReservations 跑在真实
 * migrations_postgres 迁移链（PGlite）上，走真实 acceptJob（money trigger
 * 冻结）与 settleSuccess（HELD→CAPTURED、FIFO 实扣 grant），断言
 * available = balance − held 不变量在受理前/冻结中/结算后三个时点成立。
 */
import { settleSuccess } from '@/platform/kernel/settle';
import { transitionJob } from '@/platform/kernel/state';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getCreditSummary,
  getHeldCredits,
  getRecentReservations,
  getRemainingCredits,
} from '@/shared/models/credit';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';
import { acceptStubJob, seedGrant } from './helpers';

let testDb: KernelTestDb;

// 模型层对齐 postgres 构建的 next.config.mjs alias 语义：
// db() → 本测试的 PGlite；'@/config/db/schema' → schema.postgres
// （否则模型会拿 sqlite 表对象打 PG，expires_at 的 epoch-ms/timestamp
// 方言差会炸——正是 W0 e2e 422 那类 bug）。
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

describe('getCreditSummary — 三口径 balance/held/available', () => {
  let userId: string;

  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
    userId = await seedUser(testDb);
    await seedGrant(testDb, userId, 17_680);
  });

  it('无 reservation 时 held=0、available=balance（H-day 前 D1 空表语义）', async () => {
    expect(await getHeldCredits(userId)).toBe(0);
    expect(await getCreditSummary(userId)).toEqual({
      balanceCredits: 17_680,
      heldCredits: 0,
      availableCredits: 17_680,
    });
    expect(await getRecentReservations(userId)).toEqual([]);
  });

  it('受理冻结计入 held，settle 成功后 CAPTURED 不再计入', async () => {
    // 受理 stub 任务（stub-pixel 单价 18 credits，0052 面额换算后）→ 冻结 18
    const job = await acceptStubJob(testDb, userId);
    expect(job.creditsCharged).toBe(18);

    expect(await getHeldCredits(userId)).toBe(18);
    expect(await getCreditSummary(userId)).toEqual({
      balanceCredits: 17_680, // grant 尚未实扣
      heldCredits: 18,
      availableCredits: 17_662,
    });

    const reservations = await getRecentReservations(userId);
    expect(reservations).toHaveLength(1);
    expect(reservations[0]).toMatchObject({
      id: job.reservationId,
      jobId: job.id,
      credits: 18,
      state: 'HELD',
    });
    expect(reservations[0].createdAt).toBeInstanceOf(Date);

    // 成功结算前置态：kernel 状态机推进到 RUNNING
    await transitionJob(testDb, job.id, 'ACCEPTED', 'QUEUED');
    await transitionJob(testDb, job.id, 'QUEUED', 'DISPATCHING');
    await transitionJob(testDb, job.id, 'DISPATCHING', 'RUNNING');
    expect(
      await settleSuccess(testDb, {
        jobId: job.id,
        reservationId: job.reservationId!,
        ownerId: userId,
        credits: job.creditsCharged,
      })
    ).toBe('captured');

    // CAPTURED 不再计入 held；capture 按 FIFO 实扣 grant（17,680 → 17,662），
    // balance 口径与现有 getRemainingCredits 语义一致。
    const settled = await getCreditSummary(userId);
    expect(settled.heldCredits).toBe(0);
    expect(settled.balanceCredits).toBe(17_662);
    expect(settled.balanceCredits).toBe(await getRemainingCredits(userId));
    expect(settled.availableCredits).toBe(17_662);

    const [captured] = await getRecentReservations(userId);
    expect(captured.state).toBe('CAPTURED');
  });
});
