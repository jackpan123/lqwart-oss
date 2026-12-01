/**
 * 工作区积分池划拨(团队工作区第二期,spec §4.4 / §4.7):
 * ① 划入逐桶保留 expires_at —— 30 天见面礼划进工作区还是 30 天到期,永不过期
 *    的那桶到工作区仍永不过期;
 * ② 可用额按三口径 available 判:有 HELD 预留压着的钱划不走;
 * ③ 权限:member 不能划,admin 只能划入,owner 才能划出;
 * ④ 删工作区前退回:池里每桶原样退回 owner,原桶清零置 DELETED;有 HELD 时拒绝。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { getCreditSummary, organizationOwner, userOwner } =
  await import('@/shared/models/credit');
const {
  WorkspaceCreditsError,
  returnWorkspaceCreditsToOwner,
  transferWorkspaceCredits,
} = await import('@/shared/models/workspace-credits');

type Owner = { ownerType: 'user' | 'organization'; ownerId: string };

async function seedGrant(
  actorUserId: string,
  owner: Owner,
  credits: number,
  expiresAt: Date | null
) {
  const id = testId('grant');
  await testDb.insert(schema.credit).values({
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

async function seedOrg(ownerUserId: string, extra: { userId: string; role: string }[] = []) {
  const id = testId('org');
  await testDb.insert(schema.organization).values({ id, name: 'Team', slug: id });
  await testDb.insert(schema.member).values({
    id: testId('member'),
    organizationId: id,
    userId: ownerUserId,
    role: 'owner',
  });
  for (const m of extra) {
    await testDb.insert(schema.member).values({
      id: testId('member'),
      organizationId: id,
      userId: m.userId,
      role: m.role,
    });
  }
  return id;
}

async function grantBuckets(owner: Owner) {
  return await testDb
    .select({
      credits: schema.credit.credits,
      remainingCredits: schema.credit.remainingCredits,
      expiresAt: schema.credit.expiresAt,
      status: schema.credit.status,
      scene: schema.credit.transactionScene,
    })
    .from(schema.credit)
    .where(
      and(
        eq(schema.credit.ownerType, owner.ownerType),
        eq(schema.credit.ownerId, owner.ownerId),
        eq(schema.credit.transactionType, 'grant')
      )
    )
    .orderBy(schema.credit.createdAt);
}

describe('transferWorkspaceCredits', () => {
  let userId: string;
  let orgId: string;

  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
    userId = await seedUser(testDb);
    orgId = await seedOrg(userId);
  });

  it('划入逐桶保留 expires_at,个人账本少多少工作区多多少', async () => {
    const in30d = new Date(Date.now() + 30 * 24 * 3600_000);
    await seedGrant(userId, userOwner(userId), 40, in30d); // 见面礼
    await seedGrant(userId, userOwner(userId), 3_500, null); // 买的
    const result = await transferWorkspaceCredits({
      actor: { id: userId, email: 'o@example.com' },
      organizationId: orgId,
      credits: 100,
      direction: 'in',
    });
    expect(result).toEqual({ transferred: 100, buckets: 2 });

    const pool = await grantBuckets(organizationOwner(orgId));
    expect(pool.map((b) => [b.credits, b.expiresAt?.getTime() ?? null])).toEqual([
      [40, in30d.getTime()],
      [60, null],
    ]);
    expect((await getCreditSummary(userOwner(userId))).balanceCredits).toBe(3_440);
    expect((await getCreditSummary(organizationOwner(orgId))).balanceCredits).toBe(100);
  });

  it('HELD 预留压着的钱划不走(按 available 判)', async () => {
    await seedGrant(userId, userOwner(userId), 300, null);
    await testDb.insert(schema.job).values({
      id: testId('job'),
      ownerType: 'user',
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      requestHash: 'h',
      capability: 'image.t2i',
      mediaType: 'image',
      canonicalModelId: 'gemini-3.1-flash-image',
      priceVersion: 'pv-1',
      creditsCharged: 250,
      input: '{}',
      deadlineAt: new Date(Date.now() + 600_000),
    });
    const [job] = await testDb.select().from(schema.job);
    await testDb.insert(schema.creditReservation).values({
      id: testId('res'),
      ownerType: 'user',
      ownerId: userId,
      jobId: job.id,
      credits: 250,
      state: 'HELD',
      expiresAt: new Date(Date.now() + 600_000),
    });
    await expect(
      transferWorkspaceCredits({
        actor: { id: userId },
        organizationId: orgId,
        credits: 100,
        direction: 'in',
      })
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_CREDITS' });
    // 50 可用,划 50 可以
    const ok = await transferWorkspaceCredits({
      actor: { id: userId },
      organizationId: orgId,
      credits: 50,
      direction: 'in',
    });
    expect(ok.transferred).toBe(50);
  });

  it('权限:member 不能划;admin 能划入不能划出;owner 都能', async () => {
    const admin = await seedUser(testDb);
    const member = await seedUser(testDb);
    const org2 = await seedOrg(userId, [
      { userId: admin, role: 'admin' },
      { userId: member, role: 'member' },
    ]);
    await seedGrant(admin, userOwner(admin), 100, null);
    await seedGrant(member, userOwner(member), 100, null);

    await expect(
      transferWorkspaceCredits({ actor: { id: member }, organizationId: org2, credits: 10, direction: 'in' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await transferWorkspaceCredits({ actor: { id: admin }, organizationId: org2, credits: 10, direction: 'in' });
    await expect(
      transferWorkspaceCredits({ actor: { id: admin }, organizationId: org2, credits: 5, direction: 'out' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const out = await transferWorkspaceCredits({ actor: { id: userId }, organizationId: org2, credits: 5, direction: 'out' });
    expect(out.transferred).toBe(5);
    expect((await getCreditSummary(organizationOwner(org2))).balanceCredits).toBe(5);
    expect((await getCreditSummary(userOwner(userId))).balanceCredits).toBe(5);

    const outsider = await seedUser(testDb);
    await expect(
      transferWorkspaceCredits({ actor: { id: outsider }, organizationId: org2, credits: 1, direction: 'in' })
    ).rejects.toMatchObject({ code: 'NOT_A_MEMBER' });
    expect(new WorkspaceCreditsError('INVALID_AMOUNT').code).toBe('INVALID_AMOUNT');
  });
});

describe('returnWorkspaceCreditsToOwner', () => {
  let userId: string;
  let orgId: string;

  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
    userId = await seedUser(testDb);
    orgId = await seedOrg(userId);
  });

  it('池里每桶原样退回 owner,原桶清零置 DELETED', async () => {
    const soon = new Date(Date.now() + 7 * 24 * 3600_000);
    await seedGrant(userId, organizationOwner(orgId), 30, soon);
    await seedGrant(userId, organizationOwner(orgId), 70, null);
    const result = await returnWorkspaceCreditsToOwner({
      organizationId: orgId,
      owner: { id: userId, email: 'o@example.com' },
    });
    expect(result).toEqual({ returned: 100, buckets: 2 });
    const pool = await grantBuckets(organizationOwner(orgId));
    expect(pool.every((b) => b.remainingCredits === 0 && b.status === 'deleted')).toBe(true);
    const mine = await grantBuckets(userOwner(userId));
    expect(mine.map((b) => [b.credits, b.expiresAt?.getTime() ?? null, b.scene])).toEqual([
      [30, soon.getTime(), 'workspace_return'],
      [70, null, 'workspace_return'],
    ]);
    expect((await getCreditSummary(organizationOwner(orgId))).balanceCredits).toBe(0);
    expect((await getCreditSummary(userOwner(userId))).balanceCredits).toBe(100);
  });

  it('还有 HELD 预留时拒绝(任务在跑)', async () => {
    await seedGrant(userId, organizationOwner(orgId), 500, null);
    await testDb.insert(schema.job).values({
      id: testId('job'),
      ownerType: 'organization',
      ownerId: orgId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      requestHash: 'h',
      capability: 'image.t2i',
      mediaType: 'image',
      canonicalModelId: 'gemini-3.1-flash-image',
      priceVersion: 'pv-1',
      creditsCharged: 100,
      input: '{}',
      deadlineAt: new Date(Date.now() + 600_000),
    });
    const [job] = await testDb.select().from(schema.job);
    await testDb.insert(schema.creditReservation).values({
      id: testId('res'),
      ownerType: 'organization',
      ownerId: orgId,
      jobId: job.id,
      credits: 100,
      state: 'HELD',
      expiresAt: new Date(Date.now() + 600_000),
    });
    await expect(
      returnWorkspaceCreditsToOwner({ organizationId: orgId, owner: { id: userId } })
    ).rejects.toMatchObject({ code: 'HELD_RESERVATIONS' });
    expect((await getCreditSummary(organizationOwner(orgId))).balanceCredits).toBe(500);
  });
});
