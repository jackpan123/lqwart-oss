/**
 * dispatchCensus 三元组对账回归(W1-E 后续,E-37)。
 *
 * 起源:云上首个 SUCCEEDED 冒烟单被 census 误报违规——drizzle 在 select
 * 字段的 sql 模板里把 ${schema.job.id} 渲染成不带表名的 "id",关联子查询
 * 作用域就近解析成内表自列,恒自比较(terminalAttempts 恒 0、
 * captureEntries 数全表)。修复=字面限定名 "job"."id";本文件钉死两个方向:
 * 干净的成功单零违规、真缺资产的成功单被点名。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import { dispatchCensus } from '@/platform/kernel/validation';

import { createKernelTestDb, seedUser, testId, type KernelTestDb } from './helpers';

async function seedSucceededJob(
  db: KernelTestDb,
  userId: string,
  opts: { withAsset: boolean }
) {
  const jobId = testId('job');
  const stepId = testId('step');
  const resId = testId('res');
  await db.insert(schema.job).values({
    id: jobId,
    ownerType: 'user',
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    requestHash: 'h',
    capability: 'image.t2i',
    mediaType: 'image',
    canonicalModelId: 'stub-pixel',
    priceVersion: 'pv',
    creditsCharged: 1,
    reservationId: resId,
    input: '{}',
    state: 'SUCCEEDED',
    deadlineAt: new Date(Date.now() + 600_000),
  });
  await db.insert(schema.jobStep).values({
    id: stepId,
    jobId,
    stepNo: 1,
    stage: 'main',
    state: 'ACCEPTED',
    reservationId: resId,
  });
  await db.insert(schema.jobAttempt).values({
    id: testId('att'),
    jobId,
    stepId,
    attemptNo: 1,
    providerSlug: 'stub',
    providerRoute: 'pixel',
    state: 'SUCCEEDED',
    dispatchState: 'DISPATCHED',
  });
  // 钱面走真实形态:HELD 入桩(触发器验资)再推 CAPTURED + capture entry。
  await db.insert(schema.creditReservation).values({
    id: resId,
    ownerType: 'user',
    ownerId: userId,
    jobId,
    stepId,
    credits: 1,
    state: 'HELD',
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  await db
    .update(schema.creditReservation)
    .set({ state: 'CAPTURED' })
    .where(eq(schema.creditReservation.id, resId));
  await db.insert(schema.creditReservationEntry).values({
    id: testId('reserve'),
    reservationId: resId,
    entryType: 'reserve',
    credits: 1,
  });
  await db.insert(schema.creditReservationEntry).values({
    id: testId('capture'),
    reservationId: resId,
    entryType: 'capture',
    credits: 1,
  });
  if (opts.withAsset) {
    await db.insert(schema.mediaAsset).values({
      id: testId('asset'),
      jobId,
      ownerType: 'user',
      ownerId: userId,
      r2Key: `gen/${jobId}/a1/o0.png`,
      contentType: 'image/png',
      bytes: 70,
      state: 'STORED',
    });
  }
  return jobId;
}

describe('dispatchCensus exactly-once triplet (E-37)', () => {
  let db: KernelTestDb;
  let userId: string;

  /*
   * 建库放在 beforeEach(LQW-140):每个 worker 第一次建库要跑完整迁移链
   * 建模板,这笔开销该落在 60s 的 hookTimeout 下。此前写在 it 里,并行全跑
   * 时本文件若是该 worker 的第一个文件,就吃 5s 的用例超时 —— 单跑 3.4s
   * 能过,满载并行必超。
   */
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
      credits: 10,
      remainingCredits: 10,
    });
  });

  it('a clean SUCCEEDED job (1 attempt / 1 capture / 1 asset) reports zero violations', async () => {
    await seedSucceededJob(db, userId, { withAsset: true });

    const census = await dispatchCensus(db, Date.now() - 3_600_000, Date.now() + 1_000);
    expect(census.exactlyOnce.succeededJobs).toBe(1);
    expect(census.exactlyOnce.violations).toEqual([]);
    expect(census.byDispatchState).toEqual({ DISPATCHED: 1 });
  });

  it('a SUCCEEDED job with no asset row is called out by name (audit is not a tautology)', async () => {
    const goodJob = await seedSucceededJob(db, userId, { withAsset: true });
    const badJob = await seedSucceededJob(db, userId, { withAsset: false });

    const census = await dispatchCensus(db, Date.now() - 3_600_000, Date.now() + 1_000);
    expect(census.exactlyOnce.succeededJobs).toBe(2);
    expect(census.exactlyOnce.violations).toHaveLength(1);
    expect(census.exactlyOnce.violations[0]).toMatchObject({
      jobId: badJob,
      terminalAttempts: 1,
      captureEntries: 1,
      assets: 0,
    });
    expect(census.exactlyOnce.violations.map((v) => v.jobId)).not.toContain(goodJob);
  });
});
