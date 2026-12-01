import { acceptJob } from '@/platform/kernel/accept';
import { settleFailure, settleSuccess } from '@/platform/kernel/settle';
import { transitionJob } from '@/platform/kernel/state';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

async function seedGrant(
  db: KernelTestDb,
  userId: string,
  credits: number,
  expiresAt: Date | null = null
) {
  const id = testId('grant');
  await db.insert(schema.credit).values({
    id,
    userId,
    ownerType: 'user' as const,
    ownerId: userId,
    transactionNo: id,
    transactionType: 'grant',
    status: 'active',
    credits,
    remainingCredits: credits,
    expiresAt,
  });
  return id;
}

describe('settleSuccess / settleFailure (ADR 0002 S6)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
  });

  // ×17.68)—— every capture test charges 195.
  async function acceptRunning() {
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'gemini-3-pro-image',
      input: { prompt: 'x' },
    });
    if (result.outcome !== 'accepted') throw new Error(result.outcome);
    await transitionJob(db, result.job.id, 'ACCEPTED', 'QUEUED');
    await transitionJob(db, result.job.id, 'QUEUED', 'DISPATCHING');
    await transitionJob(db, result.job.id, 'DISPATCHING', 'RUNNING');
    return result.job;
  }

  const grantRemaining = async (grantId: string) =>
    (
      await db
        .select({ r: schema.credit.remainingCredits })
        .from(schema.credit)
        .where(eq(schema.credit.id, grantId))
    )[0].r;

  it('captures with FIFO drains across grants (soonest-expiring first)', async () => {
    const expiring = await seedGrant(
      db,
      userId,
      53,
      new Date(Date.now() + 3600_000)
    );
    const evergreen = await seedGrant(db, userId, 354, null);
    const job = await acceptRunning();

    const outcome = await settleSuccess(db, {
      jobId: job.id,
      reservationId: job.reservationId!,
      ownerId: userId,
      credits: job.creditsCharged,
    });
    expect(outcome).toBe('captured');
    expect(await grantRemaining(expiring)).toBe(0); // 53 drained first
    expect(await grantRemaining(evergreen)).toBe(212); // then 142 (195 total)
    const [jobRow] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(jobRow.state).toBe('SUCCEEDED');
    const entries = await db
      .select()
      .from(schema.creditReservationEntry)
      .where(
        eq(schema.creditReservationEntry.reservationId, job.reservationId!)
      );
    expect(entries.map((e) => e.entryType).sort()).toEqual([
      'capture',
      'reserve',
    ]);
  });

  it('is exactly-once under replay: a second settleSuccess drains nothing', async () => {
    const grant = await seedGrant(db, userId, 354);
    const job = await acceptRunning();
    const args = {
      jobId: job.id,
      reservationId: job.reservationId!,
      ownerId: userId,
      credits: job.creditsCharged,
    };
    expect(await settleSuccess(db, args)).toBe('captured');
    expect(await settleSuccess(db, args)).toBe('already-settled');
    expect(await grantRemaining(grant)).toBe(159); // drained exactly once (354 - 195)
  });

  it('captures nothing when the job lost its RUNNING state (canceled)', async () => {
    const grant = await seedGrant(db, userId, 354);
    const job = await acceptRunning();
    await transitionJob(db, job.id, 'RUNNING', 'CANCELED');
    const outcome = await settleSuccess(db, {
      jobId: job.id,
      reservationId: job.reservationId!,
      ownerId: userId,
      credits: 195,
    });
    expect(outcome).toBe('job-not-running');
    expect(await grantRemaining(grant)).toBe(354);
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('HELD'); // cancel settlement owns release
  });

  it('records a shortfall when grants expired mid-flight (platform loss, not user debt)', async () => {
    const grantId = await seedGrant(
      db,
      userId,
      354,
      new Date(Date.now() + 3600_000)
    );
    const job = await acceptRunning();
    // The only grant expires before settlement. 直接把 expires_at 改到过去,
    // 不靠毫秒时间窗 —— 满载时受理本身就可能超过 50ms(LQW-140)。
    await db
      .update(schema.credit)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.credit.id, grantId));
    const outcome = await settleSuccess(db, {
      jobId: job.id,
      reservationId: job.reservationId!,
      ownerId: userId,
      credits: 195,
    });
    expect(outcome).toBe('captured');
    const [entry] = (
      await db
        .select()
        .from(schema.creditReservationEntry)
        .where(
          eq(schema.creditReservationEntry.reservationId, job.reservationId!)
        )
    ).filter((e) => e.entryType === 'capture');
    expect(JSON.parse(entry.detail!)).toMatchObject({ shortfall: 195 });
  });

  it('settleFailure moves the job to FAILED and releases the hold in one batch', async () => {
    const grant = await seedGrant(db, userId, 354);
    const job = await acceptRunning();
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId!,
      from: 'RUNNING',
      errorCode: 'PROVIDER_REFUSED',
    });
    const [jobRow] = await db
      .select()
      .from(schema.job)
      .where(eq(schema.job.id, job.id));
    expect(jobRow.state).toBe('FAILED');
    expect(jobRow.errorCode).toBe('PROVIDER_REFUSED');
    const [reservation] = await db
      .select()
      .from(schema.creditReservation)
      .where(eq(schema.creditReservation.id, job.reservationId!));
    expect(reservation.state).toBe('RELEASED');
    expect(await grantRemaining(grant)).toBe(354); // nothing drained
  });
});
