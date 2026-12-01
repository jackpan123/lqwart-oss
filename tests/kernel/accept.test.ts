import { acceptJob, type AcceptJobParams } from '@/platform/kernel/accept';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  expectRejects,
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
    expiresAt,
  });
}

// gemini-3-pro-image is seeded at 195 credits (0049 raised the pv0 4-credit
// pilot to the 75%-margin floor = 11; 0052 then rebased the whole catalogue
// onto the reference station's denomination, ×17.68 → 195) with the
// openrouter route — registry data drives price/mediaType/route pins.
//
// 本文件里的种子额与断言值都跟着那次面额换算等比放大过。改价表时它们**应该**
// 一起红 —— 这些数字就是「价表动了」的哨兵,别把它们改成从价表读回来的值,
// 那样一改就永远不会红了。
function acceptParams(
  userId: string,
  overrides: Partial<AcceptJobParams> = {}
): AcceptJobParams {
  return {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'image.t2i',
    canonicalModelId: 'gemini-3-pro-image',
    input: { prompt: 'a boring test prompt', n: 1 },
    ...overrides,
  };
}

async function countRows(db: KernelTestDb) {
  return {
    jobs: (await db.select().from(schema.job)).length,
    steps: (await db.select().from(schema.jobStep)).length,
    // W1-E:kernel_outbox 已退役(迁移 0007),受理事务改插 job_attempt
    // 派发账本行(ADR 0005 §3.2/E-01)——计数载体随之从 outbox 换成 attempts。
    attempts: (await db.select().from(schema.jobAttempt)).length,
    reservations: (await db.select().from(schema.creditReservation)).length,
    entries: (await db.select().from(schema.creditReservationEntry)).length,
  };
}

describe('acceptJob — canActAndCharge single batch (ADR 0002 S4+S8)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    // Task 7 makes this the production registry state. Task 2 enforces the
    // invariant first, so focused kernel tests use the target single-route
    // configuration instead of the legacy enabled escape-hatch rows.
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(eq(schema.modelProviderRoute.providerSlug, 'openrouter'));
  });

  it('accepts with registry-derived price, media type, and route pins', async () => {
    await seedGrant(db, userId, 884);
    const result = await acceptJob(db, acceptParams(userId));
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.state).toBe('ACCEPTED');
    // The hardcoded costCredits era is over: everything below is DATA.
    // Migration 0006 (owner decision: all-in fal) puts the fal route at
    // priority 50, ahead of openrouter's 100 — accept pins fal.
    expect(result.job.creditsCharged).toBe(195);
    expect(result.job.priceVersion).toBe('pv52-gemini-3-pro-image');
    expect(result.job.providerRoute).toBe('fal:fal-ai/nano-banana-pro');
    expect(result.job.mediaType).toBe('image');

    // 受理面契约(E-02;DDL 面由 dispatch-schema.test.ts 冻结):accepted 臂
    // 携带事务内预建的 attempt 句柄,初代 attemptNo=1、generation=0。
    expect(result.attempt.id).toBeTruthy();
    expect(result.attempt.attemptNo).toBe(1);
    expect(result.attempt.dispatchGeneration).toBe(0);
    const [attemptRow] = await db
      .select()
      .from(schema.jobAttempt)
      .where(eq(schema.jobAttempt.id, result.attempt.id));
    // 必须显式 'PENDING'(DDL 默认 'DISPATCHED' 会对补偿扫描隐身)。
    expect(attemptRow.dispatchState).toBe('PENDING');

    const rows = await countRows(db);
    expect(rows).toEqual({
      jobs: 1,
      steps: 1,
      attempts: 1,
      reservations: 1,
      entries: 1,
    });
    const [reservation] = await db.select().from(schema.creditReservation);
    expect(reservation.state).toBe('HELD');
    expect(reservation.credits).toBe(195);
    // Grants are NOT drained at accept — capture happens at settle (§9.4).
    const [grant] = await db.select().from(schema.credit);
    expect(grant.remainingCredits).toBe(884);
  });

  it('rejects unknown models without touching money', async () => {
    await seedGrant(db, userId, 884);
    const result = await acceptJob(
      db,
      acceptParams(userId, { canonicalModelId: 'model-from-the-future' })
    );
    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'MODEL_NOT_FOUND',
    });
    expect((await countRows(db)).jobs).toBe(0);
  });

  it('rejects non-live models (hidden/deprecated)', async () => {
    await seedGrant(db, userId, 884);
    await db
      .update(schema.canonicalModel)
      .set({ status: 'hidden' })
      .where(eq(schema.canonicalModel.id, 'gemini-3-pro-image'));
    const result = await acceptJob(db, acceptParams(userId));
    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'MODEL_NOT_LIVE',
    });
  });

  it('accepts a manual provider reassignment after the registry data flip', async () => {
    await seedGrant(db, userId, 884);
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(eq(schema.modelProviderRoute.id, 'fal:fal-ai/nano-banana-pro'));
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: true })
      .where(
        eq(schema.modelProviderRoute.id, 'openrouter:google/gemini-3-pro-image')
      );
    const result = await acceptJob(db, acceptParams(userId));
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    // This is one configured route, not runtime failover between two routes.
    expect(result.job.providerRoute).toBe(
      'openrouter:google/gemini-3-pro-image'
    );
  });

  it('rejects models when EVERY route is disabled', async () => {
    await seedGrant(db, userId, 884);
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(
        eq(schema.modelProviderRoute.canonicalModelId, 'gemini-3-pro-image')
      );
    const result = await acceptJob(db, acceptParams(userId));
    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'NO_ENABLED_ROUTE',
    });
  });

  it('picks the highest-priority route when a lower-priority escape hatch stays enabled', async () => {
    // 历史常态:主路由(50)旁挂一条休眠逃生行(priority 更大)。视频三模型
    // (fal 50 + openrouter 100)至今如此 —— 受理必须确定性取首,不得拒单。
    await seedGrant(db, userId, 884);
    await db.insert(schema.modelProviderRoute).values({
      id: 'stub:pixel-fallback',
      canonicalModelId: 'stub-pixel',
      providerSlug: 'stub',
      providerModelId: 'stub/pixel-fallback',
      priority: 100,
      enabled: true,
      constraints: '["t2i"]',
    });

    const result = await acceptJob(
      db,
      acceptParams(userId, { canonicalModelId: 'stub-pixel' })
    );

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.providerRoute).toBe('stub:pixel');
  });

  it('rejects same-priority overlapping routes before creating a job or reservation', async () => {
    // 同 priority 并列没有确定性赢家 —— 这才是真配置歧义,拒单可见。
    await seedGrant(db, userId, 884);
    await db.insert(schema.modelProviderRoute).values({
      id: 'stub:pixel-overlap',
      canonicalModelId: 'stub-pixel',
      providerSlug: 'stub',
      providerModelId: 'stub/pixel-overlap',
      priority: 50, // 与 stub:pixel(0005 seed)同优先级
      enabled: true,
      constraints: '["t2i"]',
    });

    const result = await acceptJob(
      db,
      acceptParams(userId, { canonicalModelId: 'stub-pixel' })
    );

    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'AMBIGUOUS_ENABLED_ROUTES',
    });
    expect(await countRows(db)).toEqual({
      jobs: 0,
      steps: 0,
      attempts: 0,
      reservations: 0,
      entries: 0,
    });
  });

  /*
   * 能力路由(0019):constraints 列按请求 capability 尾段过滤路由行。
   * 事故原型:i2i 请求钉上 fal t2i 端点(schema 无任何图片字段),参考图被
   * 供应商静默丢弃却判 SUCCEEDED。
   */
  it('capability routing: image.i2i pins the /edit route, same model & price', async () => {
    await seedGrant(db, userId, 884);
    const result = await acceptJob(
      db,
      acceptParams(userId, { capability: 'image.i2i' })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.providerRoute).toBe('fal-i2i:fal-ai/nano-banana-pro/edit');
    // i2i 与 t2i 共用同一 canonical_model 的现行价——不另立价格行。
    expect(result.job.creditsCharged).toBe(195);
  });

  it('capability routing: grok-imagine t2i vs i2i pin different endpoints', async () => {
    await seedGrant(db, userId, 884);
    const t2i = await acceptJob(
      db,
      acceptParams(userId, { canonicalModelId: 'grok-imagine' })
    );
    const i2i = await acceptJob(
      db,
      acceptParams(userId, {
        canonicalModelId: 'grok-imagine',
        capability: 'image.i2i',
      })
    );
    expect(t2i.outcome).toBe('accepted');
    expect(i2i.outcome).toBe('accepted');
    if (t2i.outcome !== 'accepted' || i2i.outcome !== 'accepted') return;
    expect(t2i.job.providerRoute).toBe('fal:xai/grok-imagine');
    expect(i2i.job.providerRoute).toBe('fal-i2i:xai/grok-imagine/edit');
  });

  it('capability routing: flux-2 系 i2i 走 /edit 路由(0021 参考图回填)', async () => {
    await seedGrant(db, userId, 884);
    const t2i = await acceptJob(
      db,
      acceptParams(userId, { canonicalModelId: 'flux-2-pro' })
    );
    const i2i = await acceptJob(
      db,
      acceptParams(userId, {
        canonicalModelId: 'flux-2-pro',
        capability: 'image.i2i',
      })
    );
    expect(t2i.outcome).toBe('accepted');
    expect(i2i.outcome).toBe('accepted');
    if (t2i.outcome !== 'accepted' || i2i.outcome !== 'accepted') return;
    expect(t2i.job.providerRoute).toBe('fal:fal-ai/flux-2-pro');
    expect(i2i.job.providerRoute).toBe('fal-i2i:fal-ai/flux-2-pro/edit');
  });

  it('capability routing: kling 单行双能力路由(t2i/i2i 同端点)两个 lane 都接', async () => {
    // 0020:kling t2i/i2i 是同一个 fal 端点。分两行会撞 uq_model_provider_route
    // 被 ON CONFLICT 静默吞行(code review #139 抓到的坑),所以是一行
    // '["t2i","i2i"]'——这条测试钉死「两个 lane 都能解析到该行」。
    await seedGrant(db, userId, 884);
    const t2i = await acceptJob(
      db,
      acceptParams(userId, { canonicalModelId: 'kling-o1' })
    );
    const i2i = await acceptJob(
      db,
      acceptParams(userId, {
        canonicalModelId: 'kling-o1',
        capability: 'image.i2i',
      })
    );
    expect(t2i.outcome).toBe('accepted');
    expect(i2i.outcome).toBe('accepted');
    if (t2i.outcome !== 'accepted' || i2i.outcome !== 'accepted') return;
    expect(t2i.job.providerRoute).toBe('fal:fal-ai/kling-image/o1');
    expect(i2i.job.providerRoute).toBe('fal:fal-ai/kling-image/o1');
  });

  it('capability routing: no lane-matching route rejects with NO_ENABLED_ROUTE', async () => {
    await seedGrant(db, userId, 884);
    // 关掉 i2i 专用行:剩余行全是 '["t2i"]'(0019 已收窄),i2i 无供给。
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(
        eq(
          schema.modelProviderRoute.id,
          'fal-i2i:fal-ai/nano-banana-pro/edit'
        )
      );
    const result = await acceptJob(
      db,
      acceptParams(userId, { capability: 'image.i2i' })
    );
    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'NO_ENABLED_ROUTE',
    });
  });

  it('capability routing: malformed constraints JSON is treated as unrestricted', async () => {
    await seedGrant(db, userId, 884);
    await db
      .update(schema.modelProviderRoute)
      .set({ constraints: '{oops' })
      .where(eq(schema.modelProviderRoute.id, 'fal:fal-ai/nano-banana-pro'));
    const result = await acceptJob(
      db,
      acceptParams(userId, { capability: 'image.t2i' })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    // 坏 JSON 不因脏数据拒单:该行按 NULL(不限)参与选路,priority 仍最前。
    expect(result.job.providerRoute).toBe('fal:fal-ai/nano-banana-pro');
  });

  it('picks the newest effective price version', async () => {
    await seedGrant(db, userId, 884);
    await db.insert(schema.modelPrice).values({
      id: 'pv1-gemini-3-pro-image',
      canonicalModelId: 'gemini-3-pro-image',
      credits: 6,
      unit: 'job',
      effectiveAt: new Date(Date.now() - 1000),
    });
    const result = await acceptJob(db, acceptParams(userId));
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(6);
    expect(result.job.priceVersion).toBe('pv1-gemini-3-pro-image');
  });

  it('returns the existing job for a duplicate key with the same payload', async () => {
    await seedGrant(db, userId, 884);
    const params = acceptParams(userId);
    const first = await acceptJob(db, params);
    const second = await acceptJob(db, params);
    expect(first.outcome).toBe('accepted');
    expect(second.outcome).toBe('duplicate');
    if (first.outcome === 'accepted' && second.outcome === 'duplicate') {
      expect(second.job.id).toBe(first.job.id);
    }
    expect((await countRows(db)).jobs).toBe(1);
  });

  it('409s a duplicate key whose request hash differs', async () => {
    await seedGrant(db, userId, 884);
    const params = acceptParams(userId);
    await acceptJob(db, params);
    const conflicting = await acceptJob(db, {
      ...params,
      input: { prompt: 'a different prompt entirely' },
    });
    expect(conflicting.outcome).toBe('conflict');
    expect((await countRows(db)).jobs).toBe(1);
  });

  it('aborts the WHOLE batch on insufficient credits — zero partial rows', async () => {
    await seedGrant(db, userId, 442);
    expect((await acceptJob(db, acceptParams(userId))).outcome).toBe(
      'accepted'
    );
    expect((await acceptJob(db, acceptParams(userId))).outcome).toBe(
      'accepted'
    );
    // 442 - 195 - 195 = 52 available; a third 195-credit hold must fail atomically.
    const third = await acceptJob(db, acceptParams(userId));
    expect(third.outcome).toBe('insufficient_credits');
    expect(await countRows(db)).toEqual({
      jobs: 2,
      steps: 2,
      attempts: 2,
      reservations: 2,
      entries: 2,
    });
  });

  it('ignores expired grants when computing available credits', async () => {
    await seedGrant(db, userId, 1768, new Date(Date.now() - 60_000));
    const result = await acceptJob(db, acceptParams(userId));
    expect(result.outcome).toBe('insufficient_credits');
    expect((await countRows(db)).jobs).toBe(0);
  });

  it('yields exactly one job + one reservation for 20 concurrent same-key submits', async () => {
    await seedGrant(db, userId, 884);
    const params = acceptParams(userId);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => acceptJob(db, params))
    );
    const accepted = results.filter((r) => r.outcome === 'accepted');
    const duplicates = results.filter((r) => r.outcome === 'duplicate');
    expect(accepted).toHaveLength(1);
    expect(duplicates).toHaveLength(19);
    const rows = await countRows(db);
    expect(rows.jobs).toBe(1);
    expect(rows.reservations).toBe(1);
  });

  // Dialect note: the D1 idiom under test was db.batch(); the PG idiom is
  // the interactive transaction (ADR 0003 §2.2) — same pass line: a poison
  // statement leaves zero partial rows (PG-N2).
  it('transaction() rolls back earlier statements when a later one fails (PG-N2 semantics)', async () => {
    await seedGrant(db, userId, 884);
    const good = {
      id: testId('job'),
      ownerType: 'user',
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: 'same-key',
      requestHash: 'h',
      capability: 'image.t2i',
      mediaType: 'image',
      canonicalModelId: 'm',
      priceVersion: 'pv-1',
      creditsCharged: 1,
      input: '{}',
      deadlineAt: new Date(Date.now() + 60_000),
    } as const;
    await expectRejects(
      db.transaction(async (tx) => {
        await tx.insert(schema.job).values({ ...good });
        // Same idempotency key violates uq_job_owner_idempotency.
        await tx.insert(schema.job).values({ ...good, id: testId('job') });
      }),
      // pg wording: 'duplicate key value violates unique constraint' —
      // /UNIQUE/i matches it just as it matched sqlite's message.
      /UNIQUE/i
    );
    expect((await countRows(db)).jobs).toBe(0);
  });

  it('rejects any grant drain that would overdraw (trg_credit_grant_overdraw)', async () => {
    await seedGrant(db, userId, 89);
    await expectRejects(
      db.update(schema.credit).set({ remainingCredits: -1 }),
      /GRANT_OVERDRAWN/
    );
  });
});

describe('acceptJob — billing × imageCount and S9 capability gate', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(eq(schema.modelProviderRoute.providerSlug, 'openrouter'));
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(eq(schema.modelProviderRoute.id, 'modal:qwen-image-edit'));
  });

  it('charges unit price × imageCount (clamped to 8, same words as executor)', async () => {
    await seedGrant(db, userId, 1768);
    const result = await acceptJob(
      db,
      acceptParams(userId, {
        input: { prompt: 'p', imageCount: 3 },
      })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    // gemini-3-pro-image is 195 credits/job → 3 images = 585, reservation matches.
    expect(result.job.creditsCharged).toBe(585);
    const [reservation] = await db.select().from(schema.creditReservation);
    expect(reservation.credits).toBe(585);
  });

  it('clamps a hostile imageCount (99) to the 8-image ceiling', async () => {
    await seedGrant(db, userId, 1768);
    const result = await acceptJob(
      db,
      acceptParams(userId, { input: { prompt: 'p', imageCount: 99 } })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(1560);
  });

  it('charges the single-image price when imageCount is absent or junk', async () => {
    await seedGrant(db, userId, 1768);
    const result = await acceptJob(
      db,
      acceptParams(userId, { input: { prompt: 'p', imageCount: 'four' } })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(195);
  });

  /* ------------------------------------------------------------------ *
   * unit='second' 按秒计费(迁移 0049)。kling-2.5 在 0049 后是 6 积分/秒
   * (unit_cost $0.07/s / $0.012);表单层 resolve() 保证正常链路 duration
   * 恒为合法档,这里同时钉死直打 API 的畸形形态 —— 缺失/非法/越界一律
   * 按 30s 上限收(资金面 fail-closed,宁多收不少收)。
   * ------------------------------------------------------------------ */
  it("unit='second':计费 = 每秒单价 × input.duration", async () => {
    await seedGrant(db, userId, 1768);
    const result = await acceptJob(
      db,
      acceptParams(userId, {
        capability: 'video.i2v',
        canonicalModelId: 'kling-2.5',
        input: { prompt: 'p', imageUrl: 'https://media.test/a.png', duration: 10 },
      })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    // kling-2.5 是 107 分/秒(0052 面额换算后),10s → 1,070。
    expect(result.job.creditsCharged).toBe(1070);
    expect(result.job.priceVersion).toBe('pv52-kling-2.5');
    const [reservation] = await db.select().from(schema.creditReservation);
    expect(reservation.credits).toBe(1070);
  });

  it("unit='second':duration 缺失/非法按 30s 上限收(fail-closed)", async () => {
    await seedGrant(db, userId, 7072);
    const missing = await acceptJob(
      db,
      acceptParams(userId, {
        capability: 'video.i2v',
        canonicalModelId: 'kling-2.5',
        input: { prompt: 'p', imageUrl: 'https://media.test/a.png' },
      })
    );
    expect(missing.outcome).toBe('accepted');
    if (missing.outcome !== 'accepted') return;
    // 107 分/秒 × 30s 上限 = 3,210。
    expect(missing.job.creditsCharged).toBe(3210);

    const junk = await acceptJob(
      db,
      acceptParams(userId, {
        capability: 'video.i2v',
        canonicalModelId: 'kling-2.5',
        input: { prompt: 'p', imageUrl: 'https://media.test/a.png', duration: 'ten' },
      })
    );
    expect(junk.outcome).toBe('accepted');
    if (junk.outcome !== 'accepted') return;
    expect(junk.job.creditsCharged).toBe(3210);
  });

  it("unit='second':敌意 duration(999)夹到 30s 上限", async () => {
    await seedGrant(db, userId, 7072);
    const result = await acceptJob(
      db,
      acceptParams(userId, {
        capability: 'video.i2v',
        canonicalModelId: 'kling-2.5',
        input: { prompt: 'p', imageUrl: 'https://media.test/a.png', duration: 999 },
      })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(3210);
  });

  /* ------------------------------------------------------------------ *
   * lip-sync 池按秒:kling-avatar 89 分/秒,
   * 音频最长 300s —— 秒数上限按能力放开到 300(video.lipsync),其余能力
   * 仍是 30。fail-closed 语义不变:缺失/越界取**该能力的**上限。
   * ------------------------------------------------------------------ */
  it("video.lipsync:计费 = 每秒单价 × 音频秒数,上限 300s 而不是 30s", async () => {
    await seedGrant(db, userId, 60000);
    const lipsync = (input: Record<string, unknown>) =>
      acceptJob(
        db,
        acceptParams(userId, {
          capability: 'video.lipsync',
          canonicalModelId: 'kling-avatar',
          input: {
            imageUrl: 'https://media.test/a.png',
            audioUrl: 'https://media.test/a.mp3',
            ...input,
          },
        })
      );
    const six = await lipsync({ duration: 6 });
    expect(six.outcome).toBe('accepted');
    if (six.outcome !== 'accepted') return;
    // 89 分/秒 × 6s = 534(pv86)。
    expect(six.job.creditsCharged).toBe(534);
    expect(six.job.priceVersion).toBe('pv86-kling-avatar');

    const long = await lipsync({ duration: 300 });
    expect(long.outcome).toBe('accepted');
    if (long.outcome !== 'accepted') return;
    // 300s 音频按 300s 收(此前会被 30s 上限截成 2,670 —— 亏 8 倍)。
    expect(long.job.creditsCharged).toBe(26700);

    const missing = await lipsync({});
    expect(missing.outcome).toBe('accepted');
    if (missing.outcome !== 'accepted') return;
    // 缺失 fail-closed 到该能力的上限 300s。
    expect(missing.job.creditsCharged).toBe(26700);
  });

  /*
   * Dub Video(迁移 0099,LQW-110):heygen-translate 89 分/秒,源片最长 180s ——
   * 秒数上限按能力放开到 180(video.dub);缺失 fail-closed 到 180。
   */
  it('video.dub:计费 = 每秒单价 × 源片秒数,上限 180s,缺失 fail-closed 到 180s', async () => {
    await seedGrant(db, userId, 60000);
    const dub = (input: Record<string, unknown>) =>
      acceptJob(
        db,
        acceptParams(userId, {
          capability: 'video.dub',
          canonicalModelId: 'heygen-translate',
          input: {
            videoUrl: 'https://media.test/a.mp4',
            toolParams: { targetLanguage: 'ja', lipSync: true },
            ...input,
          },
        })
      );
    const ten = await dub({ duration: 10 });
    expect(ten.outcome).toBe('accepted');
    if (ten.outcome !== 'accepted') return;
    // 89 分/秒 × 10s 下限 = 890(pv99)。
    expect(ten.job.creditsCharged).toBe(890);
    expect(ten.job.priceVersion).toBe('pv99-heygen-translate');

    const long = await dub({ duration: 180 });
    expect(long.outcome).toBe('accepted');
    if (long.outcome !== 'accepted') return;
    // 180s 按 180s 收(缺省 30s 上限会截成 2,670)。
    expect(long.job.creditsCharged).toBe(16020);

    const missing = await dub({});
    expect(missing.outcome).toBe('accepted');
    if (missing.outcome !== 'accepted') return;
    expect(missing.job.creditsCharged).toBe(16020);
  });

  it("unit='job' 的模型不吃 duration —— 按次全价", async () => {
    await seedGrant(db, userId, 1768);
    const result = await acceptJob(
      db,
      acceptParams(userId, { input: { prompt: 'p', duration: 10 } })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(result.job.creditsCharged).toBe(195);
  });

  it('rejects a capability the model explicitly does not declare (i2i-only × t2i)', async () => {
    await seedGrant(db, userId, 1768);
    // nano-banana-pro-edit (migration 0011) declares {"i2i":true} only —
    // the exact production shape that used to sail through to a guaranteed
    // provider failure.
    const result = await acceptJob(
      db,
      acceptParams(userId, {
        canonicalModelId: 'nano-banana-pro-edit',
        capability: 'image.t2i',
      })
    );
    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'CAPABILITY_UNSUPPORTED',
    });
    // Refusal happens before any row is written.
    const rows = await countRows(db);
    expect(rows.jobs).toBe(0);
    expect(rows.reservations).toBe(0);
  });

  it('still accepts the capability the model does declare (i2i on the edit model)', async () => {
    await seedGrant(db, userId, 1768);
    const result = await acceptJob(
      db,
      acceptParams(userId, {
        canonicalModelId: 'nano-banana-pro-edit',
        capability: 'image.i2i',
      })
    );
    expect(result.outcome).toBe('accepted');
  });
});

describe('acceptJob — tool-level provider override (ADR 0006 §2.1)', () => {
  let db: KernelTestDb;
  let userId: string;

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(eq(schema.modelProviderRoute.providerSlug, 'openrouter'));
  });

  async function addOverride(input: {
    toolSlug: string;
    canonicalModelId: string;
    providerSlug: string;
  }) {
    await db.insert(schema.toolProviderOverride).values({
      id: testId('ovr'),
      toolSlug: input.toolSlug,
      canonicalModelId: input.canonicalModelId,
      providerSlug: input.providerSlug,
    });
  }

  it('pins the overridden provider for the tool, default routing elsewhere', async () => {
    await seedGrant(db, userId, 1768);
    // 重开 openrouter 逃生行,并钉 create-image 走它 —— 其余调用方仍走 fal。
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: true })
      .where(
        eq(schema.modelProviderRoute.id, 'openrouter:google/gemini-3-pro-image')
      );
    await addOverride({
      toolSlug: 'create-image',
      canonicalModelId: 'gemini-3-pro-image',
      providerSlug: 'openrouter',
    });

    const withTool = await acceptJob(
      db,
      acceptParams(userId, { tool: 'create-image' })
    );
    const withoutTool = await acceptJob(db, acceptParams(userId));
    expect(withTool.outcome).toBe('accepted');
    expect(withoutTool.outcome).toBe('accepted');
    if (withTool.outcome !== 'accepted' || withoutTool.outcome !== 'accepted')
      return;
    expect(withTool.job.providerRoute).toBe(
      'openrouter:google/gemini-3-pro-image'
    );
    expect(withoutTool.job.providerRoute).toBe('fal:fal-ai/nano-banana-pro');
  });

  it('overrides are scoped per (tool, model) — another tool is unaffected', async () => {
    await seedGrant(db, userId, 1768);
    await db
      .update(schema.modelProviderRoute)
      .set({ enabled: true })
      .where(
        eq(schema.modelProviderRoute.id, 'openrouter:google/gemini-3-pro-image')
      );
    await addOverride({
      toolSlug: 'edit-image',
      canonicalModelId: 'gemini-3-pro-image',
      providerSlug: 'openrouter',
    });

    const result = await acceptJob(
      db,
      acceptParams(userId, { tool: 'create-image' })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    // create-image 无覆盖行 → 模型默认路由(fal)。
    expect(result.job.providerRoute).toBe('fal:fal-ai/nano-banana-pro');
  });

  it('override provider with no usable route refuses — never silently falls back', async () => {
    await seedGrant(db, userId, 1768);
    // openrouter 行保持禁用(beEach 已关):覆盖指向它 → 无供给。
    await addOverride({
      toolSlug: 'create-image',
      canonicalModelId: 'gemini-3-pro-image',
      providerSlug: 'openrouter',
    });

    const result = await acceptJob(
      db,
      acceptParams(userId, { tool: 'create-image' })
    );
    expect(result).toEqual({
      outcome: 'model_unavailable',
      reason: 'NO_ENABLED_ROUTE',
    });
    // 拒单发生在写任何行之前(money-safe)。
    const rows = await countRows(db);
    expect(rows.jobs).toBe(0);
    expect(rows.reservations).toBe(0);
  });

  it('override pins the provider, capability split inside it still resolves', async () => {
    await seedGrant(db, userId, 1768);
    // fal 是默认:create-image 钉 fal 时 t2i/i2i 照常各自选端点。
    await addOverride({
      toolSlug: 'create-image',
      canonicalModelId: 'gemini-3-pro-image',
      providerSlug: 'fal',
    });
    const t2i = await acceptJob(
      db,
      acceptParams(userId, { tool: 'create-image', capability: 'image.t2i' })
    );
    const i2i = await acceptJob(
      db,
      acceptParams(userId, { tool: 'create-image', capability: 'image.i2i' })
    );
    expect(t2i.outcome).toBe('accepted');
    expect(i2i.outcome).toBe('accepted');
    if (t2i.outcome !== 'accepted' || i2i.outcome !== 'accepted') return;
    expect(t2i.job.providerRoute).toBe('fal:fal-ai/nano-banana-pro');
    expect(i2i.job.providerRoute).toBe('fal-i2i:fal-ai/nano-banana-pro/edit');
  });
});

/* ------------------------------------------------------------------ *
 * 帧率计价维度 + Upscale 按秒上限(LQW-45,0104 BytePlus vCube)
 *
 * vCube 在 fal 按「分辨率 × 帧率」分价,价表写 `'<分辨率>@<帧率>fps'` 档,请求侧
 * 帧率在 toolParams.frameRate。钉死三条:
 *   1. 价表有帧率档的模型:只认精确命中;缺帧率 / 帧率不认识 → 最贵档,
 *      绝不退到不带帧率的键(那会少收);
 *   3. video.upscale 的按秒上限是 60 s(上传闸同值),缺失 / 越界 fail-closed 到 60。
 * 用自造的 test-fps-upscale 条,不依赖迁移里的 vCube 行(内核先于价表上线)。
 * ------------------------------------------------------------------ */
describe('acceptJob — 帧率计价维度 + video.upscale 60 s 上限(LQW-45)', () => {
  let db: KernelTestDb;
  let userId: string;
  const MODEL = 'test-fps-upscale';

  beforeEach(async () => {
    ({ db } = await createKernelTestDb());
    userId = await seedUser(db);
    await seedGrant(db, userId, 1_000_000);
    await db.insert(schema.canonicalModel).values({
      id: MODEL,
      family: 'test',
      displayName: 'Test FPS Upscale',
      mediaType: 'video',
      capabilities: '{"upscale":true}',
      status: 'live',
    });
    await db.insert(schema.modelProviderRoute).values({
      id: `fal-test:${MODEL}`,
      canonicalModelId: MODEL,
      providerSlug: 'fal',
      providerModelId: 'fal-ai/test/upscale',
      priority: 55,
      enabled: true,
      constraints: '["upscale"]',
    });
    const at = new Date(Date.now() - 60_000);
    const rows: [string | null, number][] = [
      ['1080p@30fps', 18],
      ['1080p@60fps', 36],
      ['2k@30fps', 36],
      ['2k@60fps', 54],
      ['4k@30fps', 54],
      ['4k@60fps', 89],
      // 诱饵:不带帧率的分辨率档。有帧率档的模型缺帧率时绝不许退到它。
      ['2k', 5],
    ];
    await db.insert(schema.modelPrice).values(
      rows.map(([variant, credits]) => ({
        id: testId('pv-fps'),
        canonicalModelId: MODEL,
        credits,
        unit: 'second',
        variant,
        effectiveAt: at,
      }))
    );
  });

  const upscale = async (input: Record<string, unknown>) => {
    const result = await acceptJob(
      db,
      acceptParams(userId, {
        capability: 'video.upscale',
        canonicalModelId: MODEL,
        input: { prompt: '', videoUrl: 'https://media.test/a.mp4', ...input },
      })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') throw new Error('not accepted');
    return result.job.creditsCharged;
  };

  it('帧率档精确命中:分辨率 × 帧率各按自己的价', async () => {
    expect(
      await upscale({ duration: 5, resolution: '2k', toolParams: { frameRate: 30 } })
    ).toBe(36 * 5);
    expect(
      await upscale({ duration: 5, resolution: '1080p', toolParams: { frameRate: 60 } })
    ).toBe(36 * 5);
    expect(
      await upscale({ duration: 5, resolution: '4k', toolParams: { frameRate: 30 } })
    ).toBe(54 * 5);
    expect(
      await upscale({ duration: 5, resolution: '1080p', toolParams: { frameRate: 30 } })
    ).toBe(18 * 5);
  });

  it('缺帧率 / 帧率不认识 → 最贵档(fail-closed),不退到不带帧率的键', async () => {
    // 缺帧率:不许落到诱饵 '2k'(5/s),也不许落到 2k@30。
    expect(await upscale({ duration: 5, resolution: '2k' })).toBe(89 * 5);
    // 价表里没有的帧率档(120 未批)。
    expect(
      await upscale({ duration: 5, resolution: '1080p', toolParams: { frameRate: 120 } })
    ).toBe(89 * 5);
    // 非法值一律视同没给。
    expect(
      await upscale({ duration: 5, resolution: '1080p', toolParams: { frameRate: 'fast' } })
    ).toBe(89 * 5);
    // 缺分辨率。
    expect(await upscale({ duration: 5, toolParams: { frameRate: 30 } })).toBe(89 * 5);
  });

  it('video.upscale 的计费秒数上限是 60 s;缺失 / 越界 fail-closed 到 60', async () => {
    const tier = { resolution: '1080p', toolParams: { frameRate: 30 } };
    expect(await upscale({ ...tier, duration: 60 })).toBe(18 * 60);
    expect(await upscale({ ...tier, duration: 999 })).toBe(18 * 60);
    expect(await upscale({ ...tier })).toBe(18 * 60);
    // 其余能力仍是 30(kling-2.5 107/s,见上面的 30 s 用例)。
  });

  it('价表没有帧率档的模型:带不带 frameRate 收的逐字相同', async () => {
    const t2v = (input: Record<string, unknown>) =>
      acceptJob(
        db,
        acceptParams(userId, {
          capability: 'video.i2v',
          canonicalModelId: 'kling-2.5',
          input: { prompt: 'p', imageUrl: 'https://media.test/a.png', ...input },
        })
      );
    const without = await t2v({ duration: 5 });
    const withFps = await t2v({ duration: 5, toolParams: { frameRate: 60 } });
    expect(without.outcome).toBe('accepted');
    expect(withFps.outcome).toBe('accepted');
    if (without.outcome !== 'accepted' || withFps.outcome !== 'accepted') return;
    expect(withFps.job.creditsCharged).toBe(without.job.creditsCharged);
    expect(withFps.job.priceVersion).toBe(without.job.priceVersion);
  });
});
