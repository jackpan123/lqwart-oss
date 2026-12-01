/**
 * 删除账号(2026-09-11,账户就绪度审计「security 页空壳」):匿名化 + 断掉
 * 所有登录途径,**账本不动** —— 物理删 user 行会被 job 的 RESTRICT 外键拦下,
 * 或把 credit / reservation 一起级联掉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

import { createKernelTestDb, seedUser, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { deleteAccount, deletedAccountEmail, isDeletedAccountEmail } =
  await import('@/shared/services/account-deletion');
const { hasCredentialAccount } = await import('@/shared/models/account');
const { grantCreditsForUser, getRemainingCredits } =
  await import('@/shared/models/credit');

let userId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb.insert(schema.session).values({
    id: `${userId}-session`,
    token: `${userId}-token`,
    userId,
    expiresAt: new Date(Date.now() + 86_400_000),
    updatedAt: new Date(),
  });
  await testDb.insert(schema.account).values([
    {
      id: `${userId}-credential`,
      accountId: userId,
      providerId: 'credential',
      userId,
      password: 'hashed',
      updatedAt: new Date(),
    },
    {
      id: `${userId}-google`,
      accountId: 'google-sub',
      providerId: 'google',
      userId,
      updatedAt: new Date(),
    },
  ]);
  await testDb.insert(schema.mediaAsset).values({
    id: `${userId}-asset`,
    ownerType: 'user',
    ownerId: userId,
    mediaType: 'image',
    r2Key: 'x/y.png',
    contentType: 'image/png',
    bytes: 1,
  } as never);
  await grantCreditsForUser({
    user: { id: userId, email: `${userId}@example.com` } as never,
    credits: 500,
    description: 'test grant',
  });
});

describe('deleteAccount', () => {
  it('会话 / 登录方式 / API key 清空,资产隐藏,user 匿名化,账本原样保留', async () => {
    expect(await hasCredentialAccount(userId)).toBe(true);

    await deleteAccount(userId);

    expect(
      await testDb.select().from(schema.session).where(eq(schema.session.userId, userId))
    ).toHaveLength(0);
    expect(
      await testDb.select().from(schema.account).where(eq(schema.account.userId, userId))
    ).toHaveLength(0);
    expect(await hasCredentialAccount(userId)).toBe(false);

    const [asset] = await testDb
      .select()
      .from(schema.mediaAsset)
      .where(eq(schema.mediaAsset.ownerId, userId));
    expect(asset.state).toBe('DELETED');

    const [row] = await testDb.select().from(schema.user).where(eq(schema.user.id, userId));
    expect(row.email).toBe(deletedAccountEmail(userId));
    expect(isDeletedAccountEmail(row.email)).toBe(true);
    expect(row.name).toBe('Deleted account');
    expect(row.image).toBeNull();
    expect(row.emailVerified).toBe(false);

    // 账本不动:授予行还在,余额照旧(没人能再登录去花它)。
    expect(await getRemainingCredits(userId)).toBe(500);
  });

  it('原邮箱被释放:同一邮箱可以重新注册成新账号', async () => {
    await deleteAccount(userId);
    await expect(
      testDb.insert(schema.user).values({
        id: `${userId}-again`,
        name: 'Again',
        email: `${userId}@example.com`,
      })
    ).resolves.not.toThrow();
  });
});
