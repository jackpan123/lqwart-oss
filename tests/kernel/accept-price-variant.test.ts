/**
 * 按档取价(迁移 0074 + kernel/accept.ts 的 resolveModel)。
 *
 * ## 为什么有这一层
 *
 * `model_price` 原来是「一个模型一个价」;而供应商(至少 fal)按分辨率分档收费。
 * 结算是 `credits × 计费单位数`,`input.resolution` 全程不参与计价 —— 于是
 * 「往 `video-decor` 的 `resolutions` 里加一档」这个看起来纯 UI 的动作,可以把
 * seedance-2.0 的 4K 是 −19.5% 毛利(先摘档止血,再有了这条维度)。
 *
 * ## 这组用例钉死的四条规则
 *
 * 2. 命中某档 → 用那一档的价;
 * 4. **没命中 / 没带 resolution → 取分档价里最贵的那一行**(fail-closed,
 *    与 `billableSeconds` 缺失取上限同一条哲学:绕过表单直打 /rpc 的请求
 *    宁可多收,不可少收 —— 反过来会让人用一个空 `resolution` 换到最低档的价、
 *    拿到端点默认档的货)。
 *
 * 用的是 registry 里真有的视频模型 `wan-3.0`(unit='second',迁移 0054 的 89 分/秒,
 * 至今没有分档行),所以这组数同时是「价表动了要红」的哨兵之一。（2026-09-09 之前用的
 * 是 seedance-2.0,0084 给它上了分档价,基准模型换掉。）
 */
import { acceptJob, type AcceptJobParams } from '@/platform/kernel/accept';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

/** gemini-omni-flash:195 分/秒,不分档(variant IS NULL;UI 无分辨率位,端点无该字段)。
 * 2026-09-15 迁移 0098 给 wan-3.0 补了三档,这里的「不分档基线」换成它。 */
const BASE_CREDITS_PER_SECOND = 195;
const MODEL = 'gemini-omni-flash';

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

function params(
  input: Record<string, unknown>,
  canonicalModelId = MODEL
): AcceptJobParams {
  return {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'video.t2v',
    canonicalModelId,
    input: { prompt: 'a boring test prompt', ...input },
  };
}

async function seedVariantPrice(
  variant: string,
  credits: number,
  minutesAgo = 10
) {
  await db.insert(schema.modelPrice).values({
    id: testId('pv'),
    canonicalModelId: MODEL,
    credits,
    unit: 'second',
    variant,
    effectiveAt: new Date(Date.now() - minutesAgo * 60_000),
  });
}

async function charge(
  input: Record<string, unknown>,
  canonicalModelId = MODEL
): Promise<number> {
  const result = await acceptJob(db, params(input, canonicalModelId));
  expect(result.outcome).toBe('accepted');
  if (result.outcome !== 'accepted') throw new Error('not accepted');
  return result.job.creditsCharged;
}

describe('按档取价', () => {
  it('没有任何分档行时,行为与加这一列之前逐字相同', async () => {
    /* registry 里 wan-3.0 只有不分档的行(0054 主条价)。 */
    const rows = await db
      .select({ variant: schema.modelPrice.variant })
      .from(schema.modelPrice)
      .where(eq(schema.modelPrice.canonicalModelId, MODEL));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.variant === null)).toBe(true);

    // 带 resolution 与不带,收的都是基准价 —— 这就是「地基不改行为」。
    expect(await charge({ duration: 5, resolution: '1080p' })).toBe(
      BASE_CREDITS_PER_SECOND * 5
    );
    expect(await charge({ duration: 5 })).toBe(BASE_CREDITS_PER_SECOND * 5);
  });

  it('命中某档就用那一档的价', async () => {
    await seedVariantPrice('1080p', 965);

    expect(await charge({ duration: 5, resolution: '1080p' })).toBe(965 * 5);
    // 没有 480p 的分档行 → 落到 fail-closed 那条(见下一个用例),不是基准价。
    expect(await charge({ duration: 5, resolution: '480p' })).toBe(965 * 5);
  });

  it('大小写不参与匹配(端点枚举里 2K / 768P 是照抄的大写)', async () => {
    await seedVariantPrice('2K', 700);

    expect(await charge({ duration: 3, resolution: '2k' })).toBe(700 * 3);
    expect(await charge({ duration: 3, resolution: '2K' })).toBe(700 * 3);
  });

  it('没命中 / 没带 resolution → 取分档价里最贵的一行(fail-closed)', async () => {
    await seedVariantPrice('1080p', 965);
    await seedVariantPrice('4k', 2200);

    // 空 resolution 不该换来最低档的价。
    expect(await charge({ duration: 2 })).toBe(2200 * 2);
    // 端点认识但我们没配价的档,同样按最贵的收。
    expect(await charge({ duration: 2, resolution: '8k' })).toBe(2200 * 2);
    // 非字符串 / 空串一律视同没带。
    expect(await charge({ duration: 2, resolution: '   ' })).toBe(2200 * 2);
    expect(await charge({ duration: 2, resolution: 720 })).toBe(2200 * 2);
    // 命中的那一档仍然按自己的价收,不受 fail-closed 影响。
    expect(await charge({ duration: 2, resolution: '1080p' })).toBe(965 * 2);
  });

  it('同一档有多版本时取 effective_at 最新的那条(价表只增不改)', async () => {
    await seedVariantPrice('1080p', 800, 60);
    await seedVariantPrice('1080p', 965, 5);

    expect(await charge({ duration: 1, resolution: '1080p' })).toBe(965);
  });

  it('未来生效的分档行不参与选行(与现行价闸同一条)', async () => {
    await db.insert(schema.modelPrice).values({
      id: testId('pv-future'),
      canonicalModelId: MODEL,
      credits: 9999,
      unit: 'second',
      variant: '1080p',
      effectiveAt: new Date(Date.now() + 24 * 3600_000),
    });

    // 未来那条不算数 → 没有任何现行分档行 → 回落基准价。
    expect(await charge({ duration: 1, resolution: '1080p' })).toBe(
      BASE_CREDITS_PER_SECOND
    );
  });

  it('落账的 price_version 指向真正被选中的那一行', async () => {
    await seedVariantPrice('1080p', 965);

    const result = await acceptJob(
      db,
      params({ duration: 1, resolution: '1080p' })
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') return;

    const [row] = await db
      .select({
        variant: schema.modelPrice.variant,
        credits: schema.modelPrice.credits,
      })
      .from(schema.modelPrice)
      .where(
        and(
          eq(schema.modelPrice.id, result.job.priceVersion),
          eq(schema.modelPrice.canonicalModelId, MODEL)
        )
      );
    expect(row?.variant).toBe('1080p');
    expect(row?.credits).toBe(965);
  });
});

/*
 * 音轨维度(迁移 0082,owner 2026-09-08 拍板「音轨开关要影响价」)。
 *
 * 供应商按音轨开关分价的模型(kling o3:std $0.084/0.112、pro $0.112/0.168
 * 音轨关/开)在 `model_price.variant` 里多一行 `'<档>+audio'`;内核的
 * billingVariant 把 `resolution` 与 `generate_audio`(resolve 后的键;直打 /rpc
 * 的老形状 `generateAudio` 也认)拼成请求键,`'x+audio'` 命不中退 `'x'`。
 * 规则本身在 tests/models/price-variant.test.ts 钉,这里验「接进内核了」。
 */
describe('音轨维度(0082)', () => {
  it('generate_audio:true 收 +audio 那一档;false / 不带 收不带后缀的档', async () => {
    await seedVariantPrice('720p', 124);
    await seedVariantPrice('720p+audio', 177);

    expect(
      await charge({ duration: 5, resolution: '720p', generate_audio: true })
    ).toBe(177 * 5);
    expect(
      await charge({ duration: 5, resolution: '720p', generate_audio: false })
    ).toBe(124 * 5);
    expect(await charge({ duration: 5, resolution: '720p' })).toBe(124 * 5);
    // 直打 /rpc 的驼峰形状同样认。
    expect(
      await charge({ duration: 5, resolution: '720p', generateAudio: true })
    ).toBe(177 * 5);
    // 只有明确为 true 才算开:字符串 'true' / 1 不算。
    expect(
      await charge({ duration: 5, resolution: '720p', generate_audio: 'true' })
    ).toBe(124 * 5);
  });

  it('没按音轨分价的档:音轨开照旧收那一档(没有 +audio 行的模型行为不变)', async () => {
    await seedVariantPrice('1080p', 965);

    expect(
      await charge({ duration: 2, resolution: '1080p', generate_audio: true })
    ).toBe(965 * 2);
  });

  it('表单默认送 generate_audio:true 的不分档模型:与加这一维之前逐字相同', async () => {
    // registry 里 wan-3.0 只有不分档行 → 拼出 '720p+audio' 也落回基准价。
    expect(
      await charge({ duration: 5, resolution: '720p', generate_audio: true })
    ).toBe(BASE_CREDITS_PER_SECOND * 5);
  });

  it('反向不退:只有 +audio 行、请求音轨关 → fail-closed 取最贵,不少收', async () => {
    await seedVariantPrice('720p+audio', 177);
    await seedVariantPrice('1080p+audio', 248);

    expect(
      await charge({ duration: 1, resolution: '720p', generate_audio: false })
    ).toBe(248);
  });

  it('迁移 0084 落库:seedance 家族按档实扣,720p 与旧单价同数(价表哨兵)', async () => {
    const sd = (id: string, input: Record<string, unknown>) =>
      charge({ duration: 5, generate_audio: true, ...input }, id);
    expect(await sd('seedance-2.0', { resolution: '480p' })).toBe(213 * 5);
    expect(await sd('seedance-2.0', { resolution: '720p' })).toBe(460 * 5);
    expect(await sd('seedance-2.0', { resolution: '1080p' })).toBe(1008 * 5);
    expect(await sd('seedance-2.0', { resolution: '4k' })).toBe(2299 * 5);
    // 不带档(API 直打)→ fail-closed 最贵档。
    expect(await sd('seedance-2.0', {})).toBe(2299 * 5);
    expect(await sd('seedance-2.0-fast', { resolution: '480p' })).toBe(160 * 5);
    expect(await sd('seedance-2.0-fast', { resolution: '720p' })).toBe(372 * 5);
    expect(await sd('seedance-2.0-mini', { resolution: '480p' })).toBe(124 * 5);
    expect(await sd('seedance-2.0-mini', { resolution: '720p' })).toBe(230 * 5);
    expect(await sd('seedance-2.5', { resolution: '480p' })).toBe(336 * 5);
    expect(await sd('seedance-2.5', { resolution: '720p' })).toBe(708 * 5);
  });

  it('迁移 0082 落库:kling-3-omni-video 三档 × 音轨六行按表实扣(价表哨兵)', async () => {
    const OMNI = 'kling-3-omni-video';
    const rows = await db
      .select({
        variant: schema.modelPrice.variant,
        credits: schema.modelPrice.credits,
      })
      .from(schema.modelPrice)
      .where(eq(schema.modelPrice.canonicalModelId, OMNI));
    const byVariant = Object.fromEntries(
      rows.filter((row) => row.variant).map((row) => [row.variant, row.credits])
    );
    expect(byVariant).toEqual({
      '720p': 124,
      '720p+audio': 177,
      '1080p': 177,
      '1080p+audio': 248,
      '4k': 619,
      '4k+audio': 619,
    });

    const omni = (input: Record<string, unknown>) => charge(input, OMNI);
    expect(
      await omni({ duration: 5, resolution: '720p', generate_audio: true })
    ).toBe(177 * 5);
    expect(
      await omni({ duration: 5, resolution: '720p', generate_audio: false })
    ).toBe(124 * 5);
    expect(
      await omni({ duration: 5, resolution: '1080p', generate_audio: true })
    ).toBe(248 * 5);
    expect(
      await omni({ duration: 5, resolution: '1080p', generate_audio: false })
    ).toBe(177 * 5);
    expect(
      await omni({ duration: 5, resolution: '4k', generate_audio: true })
    ).toBe(619 * 5);
    // 不带档(API 直打)→ fail-closed 最贵档。
    expect(await omni({ duration: 5, generate_audio: true })).toBe(619 * 5);
  });

  it('charges the corrected native-H3 768P tier and leaves the old snapshot row intact', async () => {
    const result = await acceptJob(
      db,
      params({ duration: 5, resolution: '768P' }, 'minimax-h3')
    );
    expect(result.outcome).toBe('accepted');
    if (result.outcome !== 'accepted') throw new Error('not accepted');
    expect(result.job.creditsCharged).toBe(114 * 5);
    expect(result.job.providerRoute).toBe('minimax:MiniMax-H3');
    expect(result.job.priceVersion).toBe('pv137-minimax-h3-768p');
    const [historical] = await db
      .select()
      .from(schema.modelPrice)
      .where(eq(schema.modelPrice.id, 'pv136-minimax-h3-768p'));
    expect(historical?.credits).toBe(89);
  });
});
