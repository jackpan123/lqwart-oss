import {
  isLegalTransition,
  isTerminal,
  transitionJob,
} from '@/platform/kernel/state';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from './helpers';

describe('CAS job state machine (ADR 0002 S5)', () => {
  let db: KernelTestDb;
  let userId: string;
  let jobId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    const jv = jobValues(userId);
    jobId = jv.id;
    await db.insert(schema.job).values(jv);
  });

  const readState = async () =>
    (await db.select().from(schema.job).where(eq(schema.job.id, jobId)))[0]
      .state;

  it('applies a legal transition exactly once (CAS)', async () => {
    expect(await transitionJob(db, jobId, 'ACCEPTED', 'QUEUED')).toBe(true);
    expect(await readState()).toBe('QUEUED');
    // The race loser observes rowsAffected 0, never a double transition.
    expect(await transitionJob(db, jobId, 'ACCEPTED', 'QUEUED')).toBe(false);
  });

  it('throws on an illegal edge before touching the database', async () => {
    await expect(
      transitionJob(db, jobId, 'ACCEPTED', 'RUNNING')
    ).rejects.toThrow(/illegal job transition/);
    expect(await readState()).toBe('ACCEPTED');
  });

  it('stamps terminal_at on terminal transitions', async () => {
    await transitionJob(db, jobId, 'ACCEPTED', 'QUEUED');
    await transitionJob(db, jobId, 'QUEUED', 'DISPATCHING');
    await transitionJob(db, jobId, 'DISPATCHING', 'FAILED', {
      errorCode: 'TEST',
    });
    const [row] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, jobId));
    expect(row.state).toBe('FAILED');
    expect(row.terminalAt).not.toBeNull();
    expect(row.errorCode).toBe('TEST');
  });

  it('terminal states absorb: no legal outgoing edges', () => {
    for (const from of [
      'SUCCEEDED',
      'FAILED',
      'CANCELED',
      'EXPIRED',
    ] as const) {
      expect(isTerminal(from)).toBe(true);
      for (const to of schema.JOB_STATES) {
        expect(isLegalTransition(from, to)).toBe(false);
      }
    }
  });

  it('covers the §9.2 recovery edges', () => {
    expect(isLegalTransition('RECONCILING', 'SUCCEEDED')).toBe(true);
    expect(isLegalTransition('RECONCILING', 'FAILED')).toBe(true);
    expect(isLegalTransition('RECONCILING', 'DISPATCHING')).toBe(true); // re-drive
    expect(isLegalTransition('QUARANTINED', 'SUCCEEDED')).toBe(true);
    expect(isLegalTransition('QUARANTINED', 'FAILED')).toBe(true);
    expect(isLegalTransition('RUNNING', 'SUSPENDED')).toBe(true);
    expect(isLegalTransition('SUSPENDED', 'QUEUED')).toBe(true);
    expect(isLegalTransition('SUSPENDED', 'EXPIRED')).toBe(true);
    // And a few that must stay illegal.
    expect(isLegalTransition('ACCEPTED', 'SUCCEEDED')).toBe(false);
    expect(isLegalTransition('QUEUED', 'SUCCEEDED')).toBe(false);
    expect(isLegalTransition('SUSPENDED', 'RUNNING')).toBe(false);
  });
});
