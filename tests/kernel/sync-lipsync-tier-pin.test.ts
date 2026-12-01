/**
 * 白牌 lip-sync(sync-lipsync-v3)的 syncMode 钉死(LQW-143)。
 *
 * 这条不是档位,是同类「由 canonical 决定」的参数:白牌按视频秒数计费,端点
 * `sync_mode` 取 loop / bounce / remap 时成片会跟更长的音频走。前端从不送
 * syncMode,端点默认就是 cut_off —— 钉成 cut_off 只堵直打那条路。
 */
import { acceptJob } from '@/platform/kernel/accept';
import { pinTierParams, TIER_PINS } from '@/platform/kernel/tier-pins';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

describe('pinTierParams — sync-lipsync-v3 syncMode', () => {
  it('表里有这一行,值是 cut_off', () => {
    expect(TIER_PINS['sync-lipsync-v3']).toEqual({ syncMode: 'cut_off' });
  });

  it.each(['loop', 'bounce', 'remap', 'silence'])('直打 syncMode=%s → cut_off', (mode) => {
    expect(
      pinTierParams('sync-lipsync-v3', {
        duration: 3,
        toolParams: { syncMode: mode, other: 1 },
      })
    ).toEqual({ duration: 3, toolParams: { syncMode: 'cut_off', other: 1 } });
  });

  it('前端形状(不带 toolParams)→ 补上 cut_off,其它键不动', () => {
    expect(pinTierParams('sync-lipsync-v3', { duration: 3, prompt: '' })).toEqual({
      duration: 3,
      prompt: '',
      toolParams: { syncMode: 'cut_off' },
    });
  });

  it('Aurora 的钉档不受影响', () => {
    expect(TIER_PINS['creatify-aurora']).toEqual({ videoMode: 'standard' });
    expect(TIER_PINS['creatify-aurora-pro']).toEqual({ videoMode: 'pro' });
  });
});

describe('acceptJob — sync-lipsync-v3 落库 input 钉 cut_off', () => {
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
      credits: 100_000,
      remainingCredits: 100_000,
      expiresAt: null,
    });
  });

  it('带 syncMode loop 受理 → 落库 cut_off,计费 = 单价 × 秒数(不改价)', async () => {
    const result = await acceptJob(db, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'video.lipsync',
      canonicalModelId: 'sync-lipsync-v3',
      input: {
        tool: 'lip-sync',
        prompt: '',
        videoUrl: 'https://media.example.com/test/v.mp4',
        audioUrl: 'https://media.example.com/test/a.mp3',
        duration: 3,
        toolParams: { syncMode: 'loop' },
      },
    });
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    const stored = JSON.parse(result.job.input as string);
    expect(stored.toolParams).toEqual({ syncMode: 'cut_off' });
    const [price] = await db
      .select()
      .from(schema.modelPrice)
      .where(eq(schema.modelPrice.id, result.job.priceVersion));
    expect(price.unit).toBe('second');
    expect(result.job.creditsCharged).toBe(price.credits * 3);
  });
});
