/**
 * 受理处的档位钉死(LQW-126)。
 *
 * Creatify Aurora 主条 / 影子条共用 fal-ai/creatify/aurora,档位只看
 * toolParams.videoMode;价按 canonical 收。这里钉三件事:
 *   1. 纯函数:表里的 canonical 覆盖档位键、保留其它键;表外原样(同一引用)。
 *   2. 受理:付哪一档的钱就落哪一档的 input(videoMode 与 reservation 同向)。
 *   3. 哨兵:真迁移链上凡是被两条以上 canonical 共用的 lipsync 端点,每条
 *      canonical 都必须在钉档表里 —— 以后谁再加共用端点的影子条,当场红。
 *
 * 价写字面数(107/秒 × 2 = 214,213/秒 × 2 = 426),与 accept.test.ts 头注同一
 * 纪律:改价表时它们应该一起红,别改成从价表读回来的值。
 */
import { acceptJob, type AcceptJobParams } from '@/platform/kernel/accept';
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

describe('pinTierParams — 纯函数', () => {
  it('主条 + videoMode pro → standard', () => {
    const out = pinTierParams('creatify-aurora', {
      duration: 2,
      toolParams: { videoMode: 'pro' },
    });
    expect(out).toEqual({ duration: 2, toolParams: { videoMode: 'standard' } });
  });

  it('影子条缺 toolParams → 新建并钉 pro', () => {
    expect(pinTierParams('creatify-aurora-pro', { duration: 2 })).toEqual({
      duration: 2,
      toolParams: { videoMode: 'pro' },
    });
  });

  it('影子条 + standard → pro', () => {
    expect(
      pinTierParams('creatify-aurora-pro', { toolParams: { videoMode: 'standard' } })
    ).toEqual({ toolParams: { videoMode: 'pro' } });
  });

  it('toolParams 里其它键保留,且不改动原对象', () => {
    const original = {
      prompt: '',
      toolParams: { videoMode: 'pro', guidance: 3, extra: 'x' },
    };
    const out = pinTierParams('creatify-aurora', original);
    expect(out).toEqual({
      prompt: '',
      toolParams: { videoMode: 'standard', guidance: 3, extra: 'x' },
    });
    expect(out).not.toBe(original);
    expect(original.toolParams.videoMode).toBe('pro');
  });

  it('表外 canonical 原样返回(同一引用)', () => {
    const avatar = { duration: 2, toolParams: { videoMode: 'pro' } };
    const omni = { duration: 2, resolution: '1080p' };
    expect(pinTierParams('kling-avatar', avatar)).toBe(avatar);
    expect(pinTierParams('omnihuman-1.5', omni)).toBe(omni);
  });

  it('非对象 input 原样返回', () => {
    expect(pinTierParams('creatify-aurora', null)).toBeNull();
    expect(pinTierParams('creatify-aurora', 'x')).toBe('x');
    const arr = [1];
    expect(pinTierParams('creatify-aurora', arr)).toBe(arr);
    expect(pinTierParams('creatify-aurora', undefined)).toBeUndefined();
  });
});

async function seedGrant(db: KernelTestDb, userId: string, credits: number) {
  await db.insert(schema.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'user' as const,
    ownerId: userId,
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits,
    remainingCredits: credits,
    expiresAt: null,
  });
}

function lipsyncParams(
  userId: string,
  overrides: Partial<AcceptJobParams> = {}
): AcceptJobParams {
  return {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'video.lipsync',
    canonicalModelId: 'creatify-aurora',
    input: {
      tool: 'lip-sync',
      prompt: '',
      imageUrl: 'https://media.example.com/suite/presets/lipsync-samples/s1.webp',
      audioUrl: 'https://media.example.com/test/2s.wav',
      duration: 2,
      toolParams: { videoMode: 'pro' },
    },
    ...overrides,
  };
}

describe('acceptJob — Creatify Aurora 档位按 canonical 钉死 (LQW-126)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await seedGrant(db, userId, 10_000);
  });

  it('主条带 videoMode pro → 落库 standard,预留 214', async () => {
    const result = await acceptJob(db, lipsyncParams(userId));
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(214);
    const stored = JSON.parse(result.job.input as string);
    expect(stored.toolParams.videoMode).toBe('standard');
    expect(stored.duration).toBe(2);
    const [reservation] = await db.select().from(schema.creditReservation);
    expect(reservation.state).toBe('HELD');
    expect(reservation.credits).toBe(214);
  });

  it('影子条不带 toolParams → 落库 pro,预留 426', async () => {
    const base = lipsyncParams(userId);
    const { toolParams: _drop, ...input } = base.input as Record<string, unknown>;
    const result = await acceptJob(db, {
      ...base,
      canonicalModelId: 'creatify-aurora-pro',
      input,
    });
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(426);
    const stored = JSON.parse(result.job.input as string);
    expect(stored.toolParams).toEqual({ videoMode: 'pro' });
    const [reservation] = await db.select().from(schema.creditReservation);
    expect(reservation.credits).toBe(426);
  });

  it('重放带原始 input 钉成同一份 → duplicate,不重复扣', async () => {
    const params = lipsyncParams(userId);
    const first = await acceptJob(db, params);
    expect(first.outcome).toBe('accepted');
    const again = await acceptJob(db, params);
    expect(again.outcome).toBe('duplicate');
    expect((await db.select().from(schema.creditReservation)).length).toBe(1);
  });
});

describe('哨兵:共用 lipsync 端点的 canonical 必须都在钉档表里', () => {
  it('真迁移链上同一 provider_model_id 的多条 canonical 全部有钉档', async () => {
    const { db } = await createKernelTestDb();
    const routes = await db
      .select({
        canonical: schema.modelProviderRoute.canonicalModelId,
        slug: schema.modelProviderRoute.providerSlug,
        model: schema.modelProviderRoute.providerModelId,
        constraints: schema.modelProviderRoute.constraints,
      })
      .from(schema.modelProviderRoute)
      .where(eq(schema.modelProviderRoute.enabled, true));
    const byEndpoint = new Map<string, Set<string>>();
    for (const r of routes) {
      if (!(r.constraints ?? '').includes('lipsync')) continue;
      const key = `${r.slug}:${r.model}`;
      const set = byEndpoint.get(key) ?? new Set<string>();
      set.add(r.canonical);
      byEndpoint.set(key, set);
    }
    const shared = [...byEndpoint].filter(([, set]) => set.size > 1);
    // 今天只有 aurora 这一对;数不到说明迁移链或查询变了,哨兵已失效。
    expect(shared.length).toBeGreaterThan(0);
    const problems: string[] = [];
    for (const [endpoint, set] of shared) {
      for (const canonical of set) {
        if (!TIER_PINS[canonical]) {
          problems.push(`${endpoint}: ${canonical} 共用端点却不在钉档表里`);
        }
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  }, 120_000);
});
