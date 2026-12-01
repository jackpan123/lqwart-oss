import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';
import { getUuid } from '@/shared/lib/hash';

import { createKernelTestDb, type KernelTestDb } from '../../kernel/helpers';

/**
 * W1 F-track (ADR 0003 §2.1 data-authority row): better-auth's drizzle
 * adapter must work against the REAL postgres schema + migration chain —
 * the exact combination the W0 e2e surprise proved broken when the runtime
 * still imported sqlite table definitions (better-auth 422
 * FAILED_TO_CREATE_USER against pg DDL).
 *
 * The database here is PGlite migrated with src/config/db/migrations_postgres
 * (same factory as tests/kernel/helpers.ts), and the adapter is configured
 * exactly like production will be on PG: provider 'pg' (what
 * getDatabaseProvider('postgresql') returns in src/core/auth/config.ts),
 * the schema module the '@/config/db/schema' alias resolves to under
 * DATABASE_PROVIDER=postgresql, and the same additionalFields/generateId
 * surface as src/core/auth/config.ts.
 */

function makeAuth(db: KernelTestDb) {
  return betterAuth({
    baseURL: 'http://localhost:3000',
    secret: 'pg-test-secret-0123456789abcdef0123456789abcdef',
    emailAndPassword: { enabled: true },
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    user: {
      // Mirrors src/core/auth/config.ts so the custom user columns
      // (utm_source / ip / locale, all NOT NULL DEFAULT '') are exercised.
      additionalFields: {
        utmSource: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        ip: { type: 'string', input: false, required: false, defaultValue: '' },
        locale: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
      },
    },
    advanced: { database: { generateId: () => getUuid() } },
    logger: { disabled: true },
  });
}

describe('better-auth drizzle adapter on postgres schema (L1)', () => {
  let db: KernelTestDb;
  let auth: ReturnType<typeof makeAuth>;

  beforeAll(async () => {
    ({ db } = await createKernelTestDb());
    auth = makeAuth(db);
  });

  const email = 'pg-auth@example.com';
  const password = 'Pg-auth-pass-1234';
  let sessionCookie = '';

  it('signUpEmail creates user + credential account (+ auto session)', async () => {
    const result = await auth.api.signUpEmail({
      body: { name: 'PG Auth User', email, password },
    });
    expect(result.user.email).toBe(email);

    const users = await db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, email));
    expect(users).toHaveLength(1);
    expect(users[0].name).toBe('PG Auth User');
    expect(users[0].emailVerified).toBe(false); // pg boolean, not 0/1
    expect(users[0].createdAt).toBeInstanceOf(Date);
    expect(users[0].utmSource).toBe('');

    const accounts = await db
      .select()
      .from(schema.account)
      .where(eq(schema.account.userId, users[0].id));
    expect(accounts).toHaveLength(1);
    expect(accounts[0].providerId).toBe('credential');
    expect(accounts[0].password).toBeTruthy();

    // autoSignIn defaults to true → a session row exists for the user.
    const sessions = await db
      .select()
      .from(schema.session)
      .where(eq(schema.session.userId, users[0].id));
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    expect(sessions[0].expiresAt).toBeInstanceOf(Date);
  });

  it('signInEmail issues a session readable via getSession (adapter read path)', async () => {
    const response = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    expect(response.status).toBe(200);

    const setCookie = response.headers.get('set-cookie') ?? '';
    sessionCookie = setCookie.split(';')[0];
    expect(sessionCookie).toContain('better-auth.session_token=');

    const session = await auth.api.getSession({
      headers: new Headers({ cookie: sessionCookie }),
    });
    expect(session?.user.email).toBe(email);
    expect(session?.session.token).toBeTruthy();
  });

  it('updateUser persists through the adapter (update path)', async () => {
    await auth.api.updateUser({
      body: { name: 'PG Auth Renamed' },
      headers: new Headers({ cookie: sessionCookie }),
    });

    const users = await db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, email));
    expect(users[0].name).toBe('PG Auth Renamed');
    expect(users[0].updatedAt).toBeInstanceOf(Date);
  });

  it('signOut deletes the session row (delete path)', async () => {
    const before = await db.select().from(schema.session);
    expect(before.length).toBeGreaterThanOrEqual(1);

    await auth.api.signOut({
      headers: new Headers({ cookie: sessionCookie }),
    });

    const session = await auth.api.getSession({
      headers: new Headers({ cookie: sessionCookie }),
    });
    expect(session).toBeNull();
  });
});
