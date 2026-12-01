/**
 * 内核提交后通知(commit-listener.ts):受理 / 结算提交之后各通知一次,
 * 监听器的错误永远到不了资金路径;没有监听器时零副作用。
 */
import { acceptJob } from '@/platform/kernel/accept';
import {
  notifyKernelCommit,
  setKernelCommitListener,
  type KernelCommitEvent,
} from '@/platform/kernel/commit-listener';
import { settleFailure, settleSuccess } from '@/platform/kernel/settle';
import { transitionJob } from '@/platform/kernel/state';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('kernel commit listener', () => {
  let db: KernelTestDb;
  let userId: string;
  let events: KernelCommitEvent[];

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    const id = testId('grant');
    await db.insert(schema.credit).values({
      id,
      userId,
      ownerType: 'user' as const,
      ownerId: userId,
      transactionNo: id,
      transactionType: 'grant',
      status: 'active',
      credits: 1000,
      remainingCredits: 1000,
      expiresAt: null,
    });
    events = [];
    setKernelCommitListener((event) => {
      events.push(event);
    });
  });

  afterEach(() => setKernelCommitListener(null));

  async function accept() {
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'gemini-3-pro-image',
      input: { prompt: 'x' },
    });
    if (result.outcome !== 'accepted') throw new Error(result.outcome);
    return result.job;
  }

  async function toRunning(jobId: string) {
    await transitionJob(db, jobId, 'ACCEPTED', 'QUEUED');
    await transitionJob(db, jobId, 'QUEUED', 'DISPATCHING');
    await transitionJob(db, jobId, 'DISPATCHING', 'RUNNING');
  }

  it('acceptJob → job.accepted with the creator id', async () => {
    const job = await accept();
    expect(events).toEqual([
      { type: 'job.accepted', jobId: job.id, userId },
    ]);
  });

  it('settleSuccess captured → job.settled once; a replay that is already settled stays quiet', async () => {
    const job = await accept();
    await toRunning(job.id);
    events = [];
    const settle = () =>
      settleSuccess(db, {
        jobId: job.id,
        reservationId: job.reservationId!,
        ownerId: userId,
        credits: job.creditsCharged,
      });
    expect(await settle()).toBe('captured');
    expect(await settle()).toBe('already-settled');
    expect(events).toEqual([{ type: 'job.settled', jobId: job.id }]);
  });

  it('settleFailure → job.settled', async () => {
    const job = await accept();
    await toRunning(job.id);
    events = [];
    await settleFailure(db, {
      jobId: job.id,
      reservationId: job.reservationId,
      from: 'RUNNING',
      errorCode: 'provider_error',
    });
    expect(events).toEqual([{ type: 'job.settled', jobId: job.id }]);
  });

  it('a throwing or rejecting listener never reaches the money path', async () => {
    setKernelCommitListener(() => {
      throw new Error('boom');
    });
    const job = await accept();
    setKernelCommitListener(async () => {
      throw new Error('async boom');
    });
    await toRunning(job.id);
    expect(
      await settleSuccess(db, {
        jobId: job.id,
        reservationId: job.reservationId!,
        ownerId: userId,
        credits: job.creditsCharged,
      })
    ).toBe('captured');
  });

  it('no listener → notify is a no-op', () => {
    setKernelCommitListener(null);
    expect(() =>
      notifyKernelCommit({ type: 'job.settled', jobId: 'job_x' })
    ).not.toThrow();
  });
});
