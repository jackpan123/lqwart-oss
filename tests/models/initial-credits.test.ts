/**
 * 新用户见面礼(2026-09-11,账户上线就绪度审计第 2 条「新注册 0 积分」):
 * ① 迁移 0093 真把 initial_credits_* 四行写进 config 表(此前 0052 的 UPDATE
 *    命中 0 行,生产新注册一律 0 分);0094 按 owner 拍板收紧到 40 分 / 30 天
 * ② grantCreditsForNewUser 按表里的值真发 40,且按用户幂等 —— 钩子重入 /
 *    脚本重跑不会发第二份;
 * ③ 开关关掉就不发。
 *
 * config 读侧走真表(mock 掉 unstable_cache 那层),所以 ② 同时证明了 ①
 * 的行能被发放函数读到。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

import { createKernelTestDb, seedUser, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('@/shared/models/config', () => ({
  getAllConfigs: async () => {
    const rows = await testDb.select().from(schema.config);
    return Object.fromEntries(rows.map((row) => [row.name, row.value ?? '']));
  },
}));

const schema = await import('@/config/db/schema.postgres');
const { getRemainingCredits, grantCreditsForNewUser, welcomeGrantTransactionNo } =
  await import('@/shared/models/credit');

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
});

async function configValue(name: string) {
  const [row] = await testDb
    .select()
    .from(schema.config)
    .where(eq(schema.config.name, name));
  return row?.value ?? null;
}

describe('迁移 0093:见面礼配置落库', () => {
  it('四行都在,开关开、额度 40、30 天有效', async () => {
    expect(await configValue('initial_credits_enabled')).toBe('true');
    expect(await configValue('initial_credits_amount')).toBe('40');
    expect(await configValue('initial_credits_valid_days')).toBe('30');
    expect(await configValue('initial_credits_description')).toBe(
      'Welcome credits'
    );
  });
});

describe('grantCreditsForNewUser', () => {
  it('按 config 表真发 40,余额可用', async () => {
    const userId = await seedUser(testDb);
    const user = { id: userId, email: `${userId}@example.com` } as never;

    const granted = await grantCreditsForNewUser(user);

    expect(granted?.credits).toBe(40);
    expect(granted?.transactionNo).toBe(welcomeGrantTransactionNo(userId));
    expect(granted?.expiresAt).toBeInstanceOf(Date);
    expect(await getRemainingCredits(userId)).toBe(40);
  });

  it('同一用户第二次调用不发第二份(幂等)', async () => {
    const userId = await seedUser(testDb);
    const user = { id: userId, email: `${userId}@example.com` } as never;

    await grantCreditsForNewUser(user);
    const again = await grantCreditsForNewUser(user);

    expect(again?.transactionNo).toBe(welcomeGrantTransactionNo(userId));
    const rows = await testDb
      .select()
      .from(schema.credit)
      .where(eq(schema.credit.userId, userId));
    expect(rows).toHaveLength(1);
    expect(await getRemainingCredits(userId)).toBe(40);
  });

  it('开关关掉就不发', async () => {
    await testDb
      .update(schema.config)
      .set({ value: 'false' })
      .where(eq(schema.config.name, 'initial_credits_enabled'));
    const userId = await seedUser(testDb);

    const granted = await grantCreditsForNewUser(
      { id: userId, email: `${userId}@example.com` } as never
    );

    expect(granted).toBeUndefined();
    expect(await getRemainingCredits(userId)).toBe(0);
  });
});
