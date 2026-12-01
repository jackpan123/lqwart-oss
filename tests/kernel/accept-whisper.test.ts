/**
 * whisper-1 受理链(迁移 0109 的三行 registry 数据,真迁移链 PGlite)。
 *
 * 钉三件事:
 * 1. `audio.transcribe` 能力能解到 fal-ai/whisper 这条路由、按 1 分/秒
 *    计费(effective_at 写未来就静默不上架 —— 这条先红,#289 的哨兵);
 * 2. 计费秒数的能力上限是 **600**(MAX_BILLABLE_SECONDS_BY_CAPABILITY),
 *    不是通用 30:duration 900 按 600 收、缺 duration fail-closed 也按 600 收;
 * 3. 价签公式与表单层(audio-forms estimateCredits)同口径,账实一致。
 */
import { acceptJob } from '@/platform/kernel/accept';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

let db: KernelTestDb;
let userId: string;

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
    credits: 2_000_000,
    remainingCredits: 2_000_000,
  });
});

async function charge(input: Record<string, unknown>) {
  const result = await acceptJob(db, {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'audio.transcribe',
    canonicalModelId: 'whisper-1',
    input: { audioUrl: 'https://media.test/vo.mp3', ...input },
  });
  expect(result.outcome).toBe('accepted');
  if (result.outcome !== 'accepted') throw new Error('not accepted');
  return result.job;
}

describe('whisper-1 受理(0109)', () => {
  it('按秒计费:12s → 12 分,价行与路由钉在 0109 那两行上', async () => {
    const job = await charge({ duration: 12 });
    expect(job.creditsCharged).toBe(12);
    expect(job.priceVersion).toBe('pv109-whisper-1');
    expect(job.providerRoute).toBe('fal-atool:fal-ai/whisper');
  });

  it('能力上限 600:900s 按 600 收,缺 duration 也按 600 收(fail-closed)', async () => {
    expect((await charge({ duration: 900 })).creditsCharged).toBe(600);
    expect((await charge({})).creditsCharged).toBe(600);
  });
});
