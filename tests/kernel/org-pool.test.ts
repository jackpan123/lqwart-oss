import { acceptJob, type AcceptJobParams } from '@/platform/kernel/accept';
import { settleSuccess } from '@/platform/kernel/settle';
import { transitionJob } from '@/platform/kernel/state';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  expectRejects,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

/**
 * 团队工作区第二期(2026-09-14,spec §4.7):记账主体 = (owner_type, owner_id)。
 * 组织单只看组织池、只扣组织池;创建者的个人池在旁边再满也不算数、也不被碰。
 * 这是迁移 0096 重定义的资金触发器 + settleSuccess 按主体选桶的唯一自动化护栏。
 */
type Owner = { ownerType: 'user' | 'organization'; ownerId: string };

async function seedGrant(
  db: KernelTestDb,
  actorUserId: string,
  owner: Owner,
  credits: number,
  expiresAt: Date | null = null
) {
  const id = testId('grant');
  await db.insert(schema.credit).values({
    id,
    userId: actorUserId,
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    transactionNo: id,
    transactionType: 'grant',
    status: 'active',
    credits,
    remainingCredits: credits,
    expiresAt,
  });
  return id;
}

async function seedOrg(db: KernelTestDb, ownerUserId: string) {
  const id = testId('org');
  await db.insert(schema.organization).values({
    id,
    name: 'Probe Team',
    slug: id,
  });
  await db.insert(schema.member).values({
    id: testId('member'),
    organizationId: id,
    userId: ownerUserId,
    role: 'owner',
  });
  return id;
}

// gemini-3-pro-image = 195 分(0052 面额换算;与 accept/capture 测试同一哨兵)。
function params(
  userId: string,
  owner: Owner,
  overrides: Partial<AcceptJobParams> = {}
): AcceptJobParams {
  return {
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'image.t2i',
    canonicalModelId: 'gemini-3-pro-image',
    input: { prompt: 'a boring test prompt', n: 1 },
    ...overrides,
  };
}

async function remaining(db: KernelTestDb, owner: Owner) {
  const rows = await db
    .select({ remainingCredits: schema.credit.remainingCredits })
    .from(schema.credit)
    .where(
      and(
        eq(schema.credit.ownerType, owner.ownerType),
        eq(schema.credit.ownerId, owner.ownerId),
        eq(schema.credit.transactionType, 'grant')
      )
    );
  return rows.reduce((sum, r) => sum + r.remainingCredits, 0);
}

describe('organization credit pool (team workspaces phase 2)', () => {
  let db: KernelTestDb;
  let userId: string;
  let orgId: string;
  let personal: Owner;
  let pool: Owner;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    orgId = await seedOrg(db, userId);
    personal = { ownerType: 'user', ownerId: userId };
    pool = { ownerType: 'organization', ownerId: orgId };
  });

  it('credit 表:owner_type 只认 user / organization(ck_credit_owner_type)', async () => {
    await expectRejects(
      db.insert(schema.credit).values({
        id: testId('bad'),
        userId,
        ownerType: 'team' as unknown as 'user',
        ownerId: orgId,
        transactionNo: testId('txn'),
        transactionType: 'grant',
        status: 'active',
        credits: 1,
        remainingCredits: 1,
      }),
      /ck_credit_owner_type/
    );
  });

  it('组织池不足就 INSUFFICIENT_CREDITS —— 哪怕创建者个人池够', async () => {
    await seedGrant(db, userId, personal, 10_000);
    await seedGrant(db, userId, pool, 100); // < 195
    const result = await acceptJob(db, params(userId, pool));
    expect(result.outcome).toBe('insufficient_credits');
    expect((await db.select().from(schema.job)).length).toBe(0);
    expect((await db.select().from(schema.creditReservation)).length).toBe(0);
  });

  it('组织单受理:job / reservation 都记在组织主体上,createdByUserId 仍是本人', async () => {
    await seedGrant(db, userId, pool, 1_000);
    const result = await acceptJob(db, params(userId, pool));
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.ownerType).toBe('organization');
    expect(result.job.ownerId).toBe(orgId);
    expect(result.job.createdByUserId).toBe(userId);
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.jobId, result.job.id));
    expect(reservation.ownerType).toBe('organization');
    expect(reservation.ownerId).toBe(orgId);
    expect(reservation.state).toBe('HELD');
  });

  it('组织池的 HELD 不占个人池:同一人的个人单照常受理', async () => {
    await seedGrant(db, userId, pool, 200);
    await seedGrant(db, userId, personal, 200);
    const orgJob = await acceptJob(db, params(userId, pool));
    expect(orgJob.outcome).toBe('accepted');
    // 组织池 200 − HELD 195 = 5,再来一单组织单必拒
    const orgJob2 = await acceptJob(db, params(userId, pool));
    expect(orgJob2.outcome).toBe('insufficient_credits');
    // 个人池 200 未被组织单的 HELD 挤占
    const personalJob = await acceptJob(db, params(userId, personal));
    expect(personalJob.outcome).toBe('accepted');
  });

  it('组织单结算只扣组织池,创建者个人池分毫不动(FIFO 快过期先扣)', async () => {
    await seedGrant(db, userId, personal, 5_000);
    const soon = new Date(Date.now() + 24 * 3600_000);
    const soonId = await seedGrant(db, userId, pool, 100, soon);
    const laterId = await seedGrant(db, userId, pool, 1_000, null);
    const result = await acceptJob(db, params(userId, pool));
    if (result.outcome !== 'accepted') throw new Error(result.outcome);
    await transitionJob(db, result.job.id, 'ACCEPTED', 'QUEUED');
    await transitionJob(db, result.job.id, 'QUEUED', 'DISPATCHING');
    await transitionJob(db, result.job.id, 'DISPATCHING', 'RUNNING');

    const settled = await settleSuccess(db, {
      jobId: result.job.id,
      reservationId: result.job.reservationId!,
      ownerType: 'organization',
      ownerId: orgId,
      credits: result.job.creditsCharged,
    });
    expect(settled).toBe('captured');

    expect(await remaining(db, personal)).toBe(5_000);
    expect(await remaining(db, pool)).toBe(1_100 - 195);
    const [soonRow] = await db
      .select()
      .from(schema.credit)
      .where(eq(schema.credit.id, soonId));
    const [laterRow] = await db
      .select()
      .from(schema.credit)
      .where(eq(schema.credit.id, laterId));
    expect(soonRow.remainingCredits).toBe(0);
    expect(laterRow.remainingCredits).toBe(1_000 - 95);
  });

  it('幂等键按主体分:同一 key 个人单与组织单是两单', async () => {
    await seedGrant(db, userId, personal, 1_000);
    await seedGrant(db, userId, pool, 1_000);
    const key = testId('shared-idem');
    const a = await acceptJob(db, params(userId, personal, { idempotencyKey: key }));
    const b = await acceptJob(db, params(userId, pool, { idempotencyKey: key }));
    expect(a.outcome).toBe('accepted');
    expect(b.outcome).toBe('accepted');
    const c = await acceptJob(db, params(userId, pool, { idempotencyKey: key }));
    expect(c.outcome).toBe('duplicate');
  });
});
