/** Node queries must queue on pg connections rather than pipeline through Supavisor. */
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pools: Array<{
  config: Record<string, unknown>;
  end: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
}> = [];
const statements: Array<{ text: string; name?: string }> = [];
const release = vi.fn();

vi.mock('pg', () => ({
  default: {
    Pool: class {
      config: Record<string, unknown>;
      end = vi.fn(async () => {});
      on = vi.fn();
      query = vi.fn(
        async (statement: string | { text: string; name?: string }) => {
          statements.push(
            typeof statement === 'string' ? { text: statement } : statement
          );
          return { rows: [[7]], rowCount: 1 };
        }
      );
      connect = vi.fn(async () => ({ query: this.query, release }));
      constructor(config: Record<string, unknown>) {
        this.config = config;
        pools.push(this);
      }
    },
  },
}));
vi.mock('postgres', () => ({
  default: vi.fn(() => {
    throw new Error('Node must not create a pipelining postgres.js client');
  }),
}));
vi.mock('@/shared/lib/env', () => ({ isCloudflareWorker: false }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => {
    throw new Error('not a Worker');
  },
}));
const envConfigs = {
  database_url: '',
  db_schema: 'public',
  db_singleton_enabled: 'false',
  db_max_connections: '4',
};
vi.mock('@/config', () => ({ envConfigs }));

describe('Node database — Supavisor-safe pg pool', () => {
  beforeEach(async () => {
    const { closePostgresDb } = await import('@/core/db/postgres');
    await closePostgresDb();
    pools.length = 0;
    statements.length = 0;
    release.mockClear();
    envConfigs.database_url = 'postgres://u:p@host:6543/db?sslmode=no-verify';
    envConfigs.db_schema = 'public';
    envConfigs.db_singleton_enabled = 'false';
  });

  it('uses unnamed parameterized Drizzle queries on node-postgres', async () => {
    const { getPostgresDb } = await import('@/core/db/postgres');
    const database = getPostgresDb();
    await database.execute(sql`select ${7}::int`);
    expect(pools).toHaveLength(1);
    expect(statements[0].text).toBe('select $1::int');
    expect(statements[0].name).toBeUndefined();
    expect(pools[0].config).toMatchObject({
      connectionString: envConfigs.database_url,
      max: 1,
      connectionTimeoutMillis: 10_000,
    });
    expect(pools[0].config).not.toHaveProperty('ssl');
  });

  it('preserves the existing DSN TLS policy in pg itself', async () => {
    const actual = await vi.importActual<typeof import('pg')>('pg');
    const existing = new actual.default.Client({
      connectionString: envConfigs.database_url,
    });
    expect(
      (existing as unknown as { connectionParameters: { ssl: unknown } })
        .connectionParameters.ssl
    ).toEqual({
      rejectUnauthorized: false,
    });
    const strict = new actual.default.Client({
      connectionString: 'postgres://u:p@host:6543/db?sslmode=verify-full',
    });
    expect(
      (strict as unknown as { connectionParameters: { ssl: unknown } })
        .connectionParameters.ssl
    ).not.toMatchObject({
      rejectUnauthorized: false,
    });
  });

  it('reuses the configured Node pool and closes it on shutdown', async () => {
    envConfigs.db_singleton_enabled = 'true';
    const { getPostgresDb, closePostgresDb } = await import(
      '@/core/db/postgres'
    );
    expect(getPostgresDb()).toBe(getPostgresDb());
    expect(pools).toHaveLength(1);
    expect(pools[0].config).toMatchObject({
      max: 4,
      idleTimeoutMillis: 30_000,
    });
    expect(pools[0].on).toHaveBeenCalledWith('error', expect.any(Function));
    await closePostgresDb();
    expect(pools[0].end).toHaveBeenCalledOnce();
  });

  it('keeps a transaction on its checked-out connection and releases it after rollback', async () => {
    const { getPostgresDb } = await import('@/core/db/postgres');
    const database = getPostgresDb();
    await expect(
      database.transaction(async (tx: any) => {
        await tx.execute(sql`select ${7}::int`);
        throw new Error('rollback regression');
      })
    ).rejects.toThrow('rollback regression');
    expect(pools[0].connect).toHaveBeenCalledOnce();
    expect(statements.map((x) => x.text)).toEqual([
      'begin',
      'select $1::int',
      'rollback',
    ]);
    expect(statements.every((x) => !x.name)).toBe(true);
    expect(release).toHaveBeenCalledOnce();
  });

  it('retains the non-public schema option without applying it to Worker connections', async () => {
    envConfigs.db_schema = 'qa_schema';
    const { getPostgresDb } = await import('@/core/db/postgres');
    getPostgresDb();
    expect(pools[0].config.options).toBe('-c search_path=qa_schema');
  });
});
