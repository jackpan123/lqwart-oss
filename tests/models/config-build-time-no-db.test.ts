/**
 * 构建期(非 Worker、无 DATABASE_URL)必须零连库:与 config-worker-reads-db 成对,
 * 钉住放开 Worker 读库之后「next build 不碰数据库」这条底线没被一起放开。
 */
import { describe, expect, it, vi } from 'vitest';

const dbSpy = vi.fn(() => {
  throw new Error('db() must not be called at build time');
});
vi.mock('@/core/db', () => ({ db: dbSpy }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => undefined,
}));
vi.mock('@/shared/lib/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/lib/env')>()),
  isCloudflareWorker: false,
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

const { getAllConfigs, getConfigs, hasConfigDatabase } = await import(
  '@/shared/models/config'
);

describe('构建期(非 Worker、无 DSN)', () => {
  it('hasConfigDatabase 为假,getConfigs / getAllConfigs 不碰 db()', async () => {
    expect(hasConfigDatabase()).toBe(false);
    expect(await getConfigs()).toEqual({});
    const all = await getAllConfigs();
    expect(all.initial_credits_enabled).toBeUndefined();
    expect(dbSpy).not.toHaveBeenCalled();
  });
});
