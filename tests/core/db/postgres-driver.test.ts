/**
 * getPostgresDb 的 workerd 分支接线单测(W1-F 驱动裁决,2026-07-30)。
 *
 * 覆盖对象是「参数拼装与驱动选型」这层纯逻辑:isCloudflareWorker=true 时
 * 走 HYPERDRIVE binding 的 connectionString + postgres.js(prepare:true /
 * max:5 / fetch_types:false,Cloudflare 官方 Hyperdrive 参数),缺 binding
 * 直接抛错——workerd 无法信任 Supavisor 自签 CA,不存在直连 DSN 退路。
 * Hyperdrive 在真实 workerd 里的行为(池化、事务、TLS)不是 mock 能证明
 * 的——那一层的验证点在 H 日 runbook(scripts/migration/README.md,切换
 * 后 preview 部署冒烟)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const postgresCtorArgs: Array<{ url: string; opts: Record<string, unknown> }> =
  [];
const drizzlePgArgs: unknown[] = [];

vi.mock('postgres', () => ({
  default: (url: string, opts: Record<string, unknown>) => {
    postgresCtorArgs.push({ url, opts });
    return { __brand: 'postgres-js-client' };
  },
}));

vi.mock('drizzle-orm/postgres-js', () => ({
  drizzle: (config: unknown) => {
    drizzlePgArgs.push(config);
    return { __brand: 'postgres-js-db' };
  },
}));

vi.mock('@/shared/lib/env', () => ({ isCloudflareWorker: true }));

const cloudflareEnv: { HYPERDRIVE?: { connectionString: string } } = {};
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ env: cloudflareEnv }),
}));

const envConfigs = {
  // 刻意留空:H 日 workerd 部署没有 DATABASE_URL env,分支必须只靠
  // HYPERDRIVE binding 工作(对抗审查 2026-07-30:presence-gate 前置会误抛)。
  database_url: '',
  db_schema: 'public',
  db_singleton_enabled: 'false',
  db_max_connections: '1',
};
vi.mock('@/config', () => ({ envConfigs }));

describe('getPostgresDb — workerd (isCloudflareWorker) branch wiring', () => {
  beforeEach(() => {
    postgresCtorArgs.length = 0;
    drizzlePgArgs.length = 0;
    delete cloudflareEnv.HYPERDRIVE;
  });

  it('routes through the HYPERDRIVE binding with the official postgres.js params, without needing DATABASE_URL', async () => {
    cloudflareEnv.HYPERDRIVE = {
      connectionString: 'postgres://hd-user:hd-pw@hyperdrive.local/db',
    };
    const { getPostgresDb } = await import('@/core/db/postgres');
    const db = getPostgresDb();

    expect(postgresCtorArgs).toHaveLength(1);
    expect(postgresCtorArgs[0].url).toBe(
      'postgres://hd-user:hd-pw@hyperdrive.local/db'
    );
    // Hyperdrive 参数与 Supavisor 6543 相反:prepare 必须为 true。
    expect(postgresCtorArgs[0].opts).toMatchObject({
      max: 5,
      prepare: true,
      fetch_types: false,
    });
    // Node 路径的两个注入(no-verify ssl 翻译、DB_SCHEMA search_path)都
    // 不得污染 Hyperdrive client:TLS 与池由 Hyperdrive 终结,连接级会话
    // 状态在其池化下不可靠。
    expect(postgresCtorArgs[0].opts).not.toHaveProperty('ssl');
    expect(postgresCtorArgs[0].opts).not.toHaveProperty('connection');

    expect(drizzlePgArgs).toHaveLength(1);
    expect(db).toMatchObject({ __brand: 'postgres-js-db' });
  });

  it('throws loudly when the HYPERDRIVE binding is missing (no direct-DSN fallback exists)', async () => {
    const { getPostgresDb } = await import('@/core/db/postgres');
    expect(() => getPostgresDb()).toThrow(/HYPERDRIVE binding/);
    expect(postgresCtorArgs).toHaveLength(0);
  });
});
