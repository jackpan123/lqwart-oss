/**
 * Worker 上必须读 config 表(2026-09-11 线上实锤):生产 Worker 走 HYPERDRIVE
 * binding、不带 DATABASE_URL env,原守卫「无 DSN 且非 d1 → 不读库」让
 * getConfigs() 在 Worker 上永远回空 —— 后台填的 Google 凭据、见面礼四行全都
 * 到不了运行时。这里模拟 Worker 环境(isCloudflareWorker=true、DSN 为空、
 * provider=postgresql),断言表里的行真被读到,并一路流到公开配置的派生键。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createKernelTestDb, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => undefined,
}));
vi.mock('@/shared/lib/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/lib/env')>()),
  isCloudflareWorker: true,
}));
vi.mock('@/config', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/config')>();
  return {
    ...mod,
    envConfigs: {
      ...mod.envConfigs,
      database_url: '',
      database_provider: 'postgresql',
    },
  };
});

const schema = await import('@/config/db/schema.postgres');
const { getAllConfigs, getConfigs, getPublicConfigs, hasConfigDatabase } =
  await import('@/shared/models/config');

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
});

describe('Worker 环境(HYPERDRIVE,无 DATABASE_URL env)', () => {
  it('hasConfigDatabase 为真', () => {
    expect(hasConfigDatabase()).toBe(true);
  });

  it('getConfigs / getAllConfigs 读到表里的行(含迁移 0093 / 0094 的见面礼行)', async () => {
    await testDb.insert(schema.config).values([
      { name: 'google_auth_enabled', value: 'true' },
      { name: 'google_client_id', value: 'gid' },
      { name: 'google_client_secret', value: 'gsecret' },
    ]);

    const configs = await getConfigs();
    expect(configs.google_auth_enabled).toBe('true');
    expect(configs.initial_credits_enabled).toBe('true');
    expect(configs.initial_credits_amount).toBe('40');

    const all = await getAllConfigs();
    expect(all.google_client_id).toBe('gid');
    expect(all.initial_credits_amount).toBe('40');
  });

  it('后台配齐的 Google 一路流到公开配置:social_providers=google,且 secret 不外泄', async () => {
    await testDb.insert(schema.config).values([
      { name: 'google_auth_enabled', value: 'true' },
      { name: 'google_client_id', value: 'gid' },
      { name: 'google_client_secret', value: 'gsecret' },
    ]);

    const pub = await getPublicConfigs();
    expect(pub.social_providers).toBe('google');
    expect(pub.google_client_id).toBe('gid');
    expect(pub.google_auth_enabled).toBe('true');
    expect(pub.password_reset_available).toBe('false');
    expect(JSON.stringify(pub)).not.toContain('gsecret');
  });
});
