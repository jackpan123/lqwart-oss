import { seedApprovedTestRoute } from './supply-fixture';
/**
 * 影子计价挂在真受理路径上(Task 11 第二半)—— 唯一要证明的事是**它什么都没改**。
 *
 * v2 对同一单报 400 分,v1 收 2,300 分。这个差值就是危险本身:只要影子那一侧
 * 有任何一处写回了 `chargedCredits`、预留额或账本行,用户被扣的钱就会在毫无预告
 * 的情况下变成另一个数。所以每个用例都把「作业上钉的价、预留额、reserve 分录」
 * 三处一起断言成 V1_CREDITS,而不只看返回值 —— 三处里任何一处漂了都是资金事故。
 *
 * 另外两条不变量:
 * ① flag 缺省就是关(`getFlag` 的全局默认是 'on',影子必须在调用点显式传 'off',
 *    否则「什么都没配」的库直接把影子打开);
 * ② 观察者抛错、影子求值失败,受理照常 202/accepted —— 影子永远不能挡受理。
 */
import type { ShadowPricingObservation } from '@/platform/definitions/shadow-pricing';
import {
  acceptJob,
  type AcceptJobHooks,
  type AcceptJobParams,
} from '@/platform/kernel/accept';
import { setFlag } from '@/platform/kernel/flags';
import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

/**
 * 迁移 0052:seedance-2.0 是 460 分/秒的按秒档(0049 的 26 分/秒 ×17.68 面额
 * 换算),默认 5 秒 → v1 恒 2,300。
 *
 * Normal 档),0052 把我们的面额对齐到它之后,这两个数第一次可以直接比 ——
 * 那是定价问题,不是本测试要管的事;这里只证明影子一分钱都没动过账。
 */
const V1_CREDITS = 2300;
/** 0084 起 720p 落在分档行上(同样 460 分/秒),price_version 随之换成那一行。 */
const V1_PRICE_VERSION = 'pv84-seedance-2.0-720p';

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
  });
}

/** 老链路归一化后的 create-video 输入:带 prompt、带签名 URL、没有 `mode`。 */
function videoParams(
  userId: string,
  overrides: Partial<AcceptJobParams> = {}
): AcceptJobParams {
  return {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'video.t2v',
    canonicalModelId: 'seedance-2.0',
    tool: 'create-video',
    input: {
      tool: 'create-video',
      prompt: 'ocean sunrise',
      visualReferences: ['https://r2.example/x.png?X-Amz-Signature=abc'],
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
      generate_audio: true,
    },
    ...overrides,
  };
}

/** 资金三处:作业上钉的价、预留额、reserve 分录 —— 一起看才算证明没漂。 */
async function moneyFacts(db: KernelTestDb, jobId: string) {
  const [job] = await db
    .select()
    .from(schema.job)
    .where(eq(schema.job.id, jobId));
  const [reservation] = await db
    .select()
    .from(schema.creditReservation)
    .where(eq(schema.creditReservation.jobId, jobId));
  const entries = await db
    .select()
    .from(schema.creditReservationEntry)
    .where(eq(schema.creditReservationEntry.reservationId, reservation.id));
  return {
    creditsCharged: job.creditsCharged,
    priceVersion: job.priceVersion,
    reservationCredits: reservation.credits,
    entryTypes: entries.map((entry) => entry.entryType),
    entryCredits: entries.map((entry) => entry.credits),
  };
}

describe('acceptJob × 影子计价:v2 只观测,绝不改账', () => {
  let db: KernelTestDb;
  let client: PGlite;
  let userId: string;
  let observations: ShadowPricingObservation[];
  let hooks: AcceptJobHooks;

  beforeEach(async () => {
    ({ db, client } = await createKernelTestDb());
    await seedApprovedTestRoute(db, 'seedance-2.0');
    userId = await seedUser(db);
    await seedGrant(db, userId, 3536);
    observations = [];
    hooks = {
      observePricingShadow: (observation) => {
        observations.push(observation);
      },
    };
  });

  it('flag 缺省(config 表里根本没这一行)= 关:观察者一次都不被调用', async () => {
    const result = await acceptJob(db, videoParams(userId), hooks);

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(observations).toHaveLength(0);
    expect(await moneyFacts(db, result.job.id)).toMatchObject({
      creditsCharged: V1_CREDITS,
      priceVersion: V1_PRICE_VERSION,
      reservationCredits: V1_CREDITS,
      entryTypes: ['reserve'],
      entryCredits: [V1_CREDITS],
    });
  });

  it('显式 off 同样不调用观察者', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'off');

    const result = await acceptJob(db, videoParams(userId), hooks);

    expect(result.outcome).toBe('accepted');
    expect(observations).toHaveLength(0);
  });

  it('on:观测到 400 分的 v2 报价,而作业/预留/分录三处仍是 2,300', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'on');

    const params = videoParams(userId);
    const result = await acceptJob(db, params, hooks);

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      event: 'pricing_shadow_v2',
      status: 'quoted',
      canonicalModelId: 'seedance-2.0',
      tool: 'create-video',
      capability: 'video.t2v',
      // 去重键取自受理参数,与落库的 job.idempotency_key 同一个串。
      idempotencyKey: params.idempotencyKey,
      definitionVersion: 'pilot-v1',
      v1PriceVersion: V1_PRICE_VERSION,
      v1Credits: V1_CREDITS,
      v2FinalCredits: 400,
      // 0052 面额换算后 v1 反超影子(2,300 vs 400)—— 差值因此转负。
      // 影子只观测不改账,方向变了也一样不许写回。
      deltaCredits: -1900,
    });
    // 观测里没有 prompt / 签名 URL(受理侧只把它交给日志,不做二次脱敏)。
    const serialized = JSON.stringify(observations[0]);
    expect(serialized).not.toContain('ocean sunrise');
    expect(serialized).not.toContain('X-Amz-Signature');
    // 与落库的那一行是同一个键 —— 聚合时才能把观测和作业对上。
    expect(result.job.idempotencyKey).toBe(observations[0].idempotencyKey);

    expect(await moneyFacts(db, result.job.id)).toMatchObject({
      creditsCharged: V1_CREDITS,
      priceVersion: V1_PRICE_VERSION,
      reservationCredits: V1_CREDITS,
      entryTypes: ['reserve'],
      entryCredits: [V1_CREDITS],
    });
    // 余额也只被扣了一次 2,300 的 hold(400 从未参与过任何资金判定)。
    const [grant] = await db
      .select()
      .from(schema.credit)
      .where(eq(schema.credit.userId, userId));
    expect(grant.remainingCredits).toBe(3536);
  });

  it('重放(duplicate,零扣费)也会产出观测 —— 两条共享同一个幂等键', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'on');

    // 同一个幂等键提交两次:第二次是 duplicate,一分钱都不收。
    const params = videoParams(userId);
    const first = await acceptJob(db, params, hooks);
    const replay = await acceptJob(db, params, hooks);

    expect(first.outcome).toBe('accepted');
    expect(replay.outcome).toBe('duplicate');
    // 影子在事务之前求值,所以重放照样出一条 quoted —— 聚合「v2 会多收多少」
    // 时必须按这个键去重,否则重放会把差额算两遍。
    expect(observations).toHaveLength(2);
    expect(observations.map((o) => o.status)).toEqual(['quoted', 'quoted']);
    expect(observations.map((o) => o.idempotencyKey)).toEqual([
      params.idempotencyKey,
      params.idempotencyKey,
    ]);

    // 资金侧只发生了一次:作业一行、预留一行、reserve 分录一条。
    expect(await db.select().from(schema.job)).toHaveLength(1);
    expect(await db.select().from(schema.creditReservation)).toHaveLength(1);
    expect(await db.select().from(schema.creditReservationEntry)).toHaveLength(
      1
    );
  });

  it('没有观察者的调用点连 flag 都不读(两参调用不为影子多付一次库往返)', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'on');

    // drizzle 的 pglite driver 走 client.query(sql, params);flag 查询是
    // acceptJob 里唯二碰 config 表的语句,按 SQL 文本数一数即可。
    const sql: string[] = [];
    const original = client.query.bind(client);
    const spy = vi.spyOn(client, 'query').mockImplementation(((
      query: string,
      ...rest: unknown[]
    ) => {
      if (typeof query === 'string') sql.push(query);
      return (original as (...args: unknown[]) => unknown)(query, ...rest);
    }) as typeof client.query);
    const configReads = () =>
      sql.filter((statement) => /from "config"/i.test(statement)).length;

    try {
      sql.length = 0;
      await acceptJob(db, videoParams(userId));
      // 只剩 kernel.accept_new_jobs 那一次(受理闸,影子之外的既有读)。
      expect(configReads()).toBe(1);

      sql.length = 0;
      await acceptJob(db, videoParams(userId), hooks);
      // 传了观察者才多读一次 kernel.pricing_shadow_v2。
      expect(configReads()).toBe(2);
      expect(observations).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('观察者自己抛错:受理照样成功,仍是 2,300', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'on');

    const result = await acceptJob(db, videoParams(userId), {
      observePricingShadow: () => {
        throw new Error('logger exploded');
      },
    });

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(await moneyFacts(db, result.job.id)).toMatchObject({
      creditsCharged: V1_CREDITS,
      reservationCredits: V1_CREDITS,
      entryCredits: [V1_CREDITS],
    });
  });

  it('影子求值失败(工具不在产物里):受理照样成功,观测如实报 definition_not_found', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'on');

    const result = await acceptJob(
      db,
      videoParams(userId, { tool: 'no-such-tool' }),
      hooks
    );

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      status: 'definition_not_found',
      v2FinalCredits: null,
      deltaCredits: null,
      v1Credits: V1_CREDITS,
    });
    expect(await moneyFacts(db, result.job.id)).toMatchObject({
      creditsCharged: V1_CREDITS,
      priceVersion: V1_PRICE_VERSION,
      reservationCredits: V1_CREDITS,
      entryCredits: [V1_CREDITS],
    });
  });

  it('没有传 hooks 的老调用点(两参形态)在 flag 开着时也不受影响', async () => {
    await setFlag(db, 'kernel.pricing_shadow_v2', 'on');

    const result = await acceptJob(db, videoParams(userId));

    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;
    expect(await moneyFacts(db, result.job.id)).toMatchObject({
      creditsCharged: V1_CREDITS,
      reservationCredits: V1_CREDITS,
    });
  });
});
