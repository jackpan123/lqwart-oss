import { acceptJob } from '@/platform/kernel/accept';
import { releaseReservation } from '@/platform/kernel/settle';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('releaseReservation (ADR 0002 S5 — §9.4 rule 1)', () => {
  let db: KernelTestDb;
  let userId: string;
  let reservationId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await db.insert(schema.credit).values({
      id: testId('grant'),
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: testId('txn'),
      transactionType: 'grant',
      status: 'active',
      credits: 442,
      remainingCredits: 442,
    });
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'gemini-3-pro-image', // 0052 现行价:195 credits
      input: { prompt: 'x' },
    });
    if (result.outcome !== 'accepted') throw new Error(result.outcome);
    reservationId = result.job.reservationId!;
  });

  const readReservation = async () =>
    (
      await db
        .select()
        .from(schema.creditReservation)
        .where(eq(schema.creditReservation.id, reservationId))
    )[0];

  const releaseEntries = async () =>
    (
      await db
        .select()
        .from(schema.creditReservationEntry)
        .where(eq(schema.creditReservationEntry.reservationId, reservationId))
    ).filter((e) => e.entryType === 'release');

  it('releases a HELD reservation with exactly one release entry', async () => {
    // The freed hold makes the credits available again: a 267-credit accept
    // (grok-imagine-video @ 480p, 0098 分档价 89 credits/s × 3s) on a
    // 442-credit grant only fits once the 195-credit hold is RELEASED — with
    // the hold still open only 247 are available and it must fail.
    // 必须带 resolution:不带档按最贵档(720p 107/s)fail-closed 计价
    // (accept.ts resolveModel 头注第 3 条)。
    // (veo-3.1-lite used to sit here; 0046 deprecated it.)
    const order = {
      ownerId: userId,
      createdByUserId: userId,
      capability: 'video.t2v',
      canonicalModelId: 'grok-imagine-video',
      input: { prompt: 'y', duration: 3, resolution: '480p' },
    } as const;

    const before = await acceptJob(db, {
      ...order,
      idempotencyKey: testId('idem'),
    });
    expect(before.outcome).toBe('insufficient_credits');

    await releaseReservation(db, reservationId);
    expect((await readReservation()).state).toBe('RELEASED');
    const entries = await releaseEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].credits).toBe(195);

    const again = await acceptJob(db, {
      ...order,
      idempotencyKey: testId('idem'),
    });
    expect(again.outcome).toBe('accepted');
  });

  it('is idempotent: a replayed release changes nothing', async () => {
    await releaseReservation(db, reservationId);
    await releaseReservation(db, reservationId);
    expect((await readReservation()).state).toBe('RELEASED');
    expect(await releaseEntries()).toHaveLength(1);
  });

  it('never releases a CAPTURED reservation (§9.3 state-aware rule)', async () => {
    await db
      .update(schema.creditReservation)
      .set({ state: 'CAPTURED' })
      .where(eq(schema.creditReservation.id, reservationId));
    await releaseReservation(db, reservationId);
    expect((await readReservation()).state).toBe('CAPTURED');
    expect(await releaseEntries()).toHaveLength(0);
  });
});
