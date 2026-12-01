import { acceptJob } from '@/platform/kernel/accept';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const schema = await import('@/config/db/schema.postgres');
const {
  createDirectorSpendQuote,
  confirmDirectorSpendQuote,
  dismissDirectorSpendQuote,
  getDirectorSpendQuote,
  getDirectorSegmentQuote,
  getDirectorSpendQuoteByAskId,
  expireDueDirectorSpendQuotes,
  verifyDirectorSpendQuotePrices,
  createDirectorProductionRunQuote,
  isDirectorSpendQuoteEstimable,
  shouldAutoConfirmDirectorSpendQuote,
  getDirectorSpendConfirmSettings,
  updateDirectorSpendConfirmSettings,
  DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS,
} = await import('@/shared/models/director-spend-quote');
const { createDirectorStory } = await import('@/shared/models/director');
const { grantCreditsForUser } = await import('@/shared/models/credit');

let userId: string;
let storyId: string;

async function seedGrant(credits: number) {
  await testDb.insert(schema.credit).values({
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

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  // 与 tests/kernel/accept.test.ts 同姿态:单路由目标配置,关掉 openrouter
  // 逃生行,报价与受理都不会撞 AMBIGUOUS_ENABLED_ROUTES。
  await testDb
    .update(schema.modelProviderRoute)
    .set({ enabled: false })
    .where(eq(schema.modelProviderRoute.providerSlug, 'openrouter'));
  const created = (await createDirectorStory(userId, {
    brief: '报价门测试剧情。',
  }))!;
  storyId = created.story.id;
});

const imageItem = () => ({
  label: '生成首帧',
  tool: 'generate-image',
  canonicalModelId: 'gemini-3-pro-image',
  capability: 'image.t2i',
  input: { prompt: 'a boring test prompt', n: 2 },
});

describe('director_spend_quote — 非标准 capability(2026-10-23 线上实锤)', () => {
  it('模型自拟的 capability 尾段选不到路由 → NO_ENABLED_ROUTE;清洗后同一项报价成功', async () => {
    const { sanitizeQuoteItem } = await import(
      '@/platform/planning/coordination-tools'
    );
    const raw = {
      label: '便利店 · 多视图',
      canonicalModelId: 'gemini-3-pro-image',
      capability: 'image.multi_view',
    };
    const before = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      askId: testId('ask'),
      items: [raw],
    });
    expect(before).toMatchObject({
      outcome: 'model_unavailable',
      reason: 'NO_ENABLED_ROUTE',
    });

    const cleaned = sanitizeQuoteItem(raw);
    expect(cleaned).not.toHaveProperty('capability');
    expect(
      sanitizeQuoteItem({ ...raw, capability: 'image.i2i' })
    ).toMatchObject({ capability: 'image.i2i' });
    const after = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      askId: testId('ask'),
      items: [cleaned],
    });
    expect(after.outcome).toBe('created');
  });
});

describe('director_spend_quote — 多图参考按分镜方案清晰度计价(LQW-329)', () => {
  const plan = {
    mode: 'multi_ref' as const,
    videoModelSlug: 'seedance-2.5',
    resolution: '480p',
  };
  const segment = {
    label: '分镜 1 · 15 秒',
    canonicalModelId: 'seedance-2.5',
    capability: 'video.ref2v',
    input: { duration: 15 },
  };

  it('模型漏写清晰度 → 钉成方案的 480p,报 336/秒(不再按 720p 的 708/秒)', async () => {
    const { pinStoryboardPlanVideoItem } = await import(
      '@/platform/planning/coordination-tools'
    );
    const quote = async (items: (typeof segment)[]) => {
      const result = await createDirectorSpendQuote({
        userId,
        storyId,
        kind: 'spend',
        askId: testId('ask'),
        items,
      });
      expect(result.outcome).toBe('created');
      return result.outcome === 'created' ? result.quote : null;
    };

    const raw = await quote([segment]);
    expect(raw?.totalCredits).toBe(708 * 15);

    const pinned = pinStoryboardPlanVideoItem(segment, plan);
    expect(pinned.input).toEqual({ duration: 15, resolution: '480p' });
    expect((await quote([pinned]))?.totalCredits).toBe(336 * 15);
    expect(
      (
        await quote([
          pinStoryboardPlanVideoItem(
            { ...segment, input: { duration: 15, resolution: '720p' } },
            plan
          ),
        ])
      )?.totalCredits
    ).toBe(336 * 15);
  });

  it('换模型的视频项钉回方案模型;图片项、逐镜项目、宫格方案原样', async () => {
    const { pinStoryboardPlanVideoItem } = await import(
      '@/platform/planning/coordination-tools'
    );
    expect(
      pinStoryboardPlanVideoItem(
        { ...segment, canonicalModelId: 'kling-2.5', capability: 'video.i2v' },
        plan
      )
    ).toMatchObject({
      canonicalModelId: 'seedance-2.5',
      input: { duration: 15, resolution: '480p' },
    });
    expect(pinStoryboardPlanVideoItem(imageItem(), plan)).toEqual(imageItem());
    expect(pinStoryboardPlanVideoItem(segment, null)).toBe(segment);
    expect(pinStoryboardPlanVideoItem(segment, { ...plan, mode: 'grid' })).toBe(
      segment
    );
  });

  it('卡头出片规格:方案视频项 → 模型名 · 清晰度 · 画幅;图片报价与非多图参考不带', async () => {
    const { spendQuoteVideoSpec } = await import(
      '@/platform/planning/coordination-tools'
    );
    const pool = [{ slug: 'seedance-2.5', name: 'Seedance 2.5' }];
    const video = {
      items: [{ canonicalModelId: 'seedance-2.5', mediaType: 'video' }],
    } as Parameters<typeof spendQuoteVideoSpec>[0];
    const image = {
      items: [{ canonicalModelId: 'gemini-3-pro-image', mediaType: 'image' }],
    } as Parameters<typeof spendQuoteVideoSpec>[0];

    expect(spendQuoteVideoSpec(video, plan, pool, '16:9')).toEqual({
      model: 'Seedance 2.5',
      resolution: '480p',
      aspectRatio: '16:9',
    });
    expect(spendQuoteVideoSpec(video, plan, [], null)).toEqual({
      model: 'seedance-2.5',
      resolution: '480p',
    });
    expect(spendQuoteVideoSpec(image, plan, pool, '16:9')).toBeUndefined();
    expect(spendQuoteVideoSpec(video, null, pool, '16:9')).toBeUndefined();
  });
});

describe('director_spend_quote — 报价快照(ADR 0010 §5)', () => {
  it('uses the latest segment quote, including rejected quotes, and isolates its owner', async () => {
    const item = {
      ...imageItem(),
      input: {
        n: 1,
        directorSegment: {
          shotId: 'segment-1',
          fingerprint: 'revision',
          versionIds: [],
        },
      },
    };
    const first = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      askId: testId('ask'),
      items: [item],
    });
    expect(first.outcome).toBe('created');
    if (first.outcome !== 'created') return;
    await confirmDirectorSpendQuote(userId, first.quote.id);
    expect(
      (await getDirectorSegmentQuote(userId, storyId, 'segment-1'))?.status
    ).toBe('confirmed');
    const second = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      askId: testId('ask'),
      items: [item],
    });
    if (second.outcome !== 'created') throw new Error('second quote missing');
    await dismissDirectorSpendQuote(userId, second.quote.id);
    expect(
      (await getDirectorSegmentQuote(userId, storyId, 'segment-1'))?.id
    ).toBe(second.quote.id);
    expect(
      (await getDirectorSegmentQuote(userId, storyId, 'segment-1'))?.status
    ).toBe('dismissed');
    expect(
      await getDirectorSegmentQuote('another-owner', storyId, 'segment-1')
    ).toBeNull();
    expect(
      await getDirectorSegmentQuote(userId, storyId, 'another-segment')
    ).toBeNull();
  });
  it('报价数字 = 受理价(同一计价函数),快照冻结 items/total', async () => {
    const result = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      askId: testId('ask'),
      items: [
        imageItem(),
        {
          label: '生成视频',
          tool: 'generate-video',
          canonicalModelId: 'kling-2.5',
          capability: 'video.i2v',
          input: {
            prompt: 'p',
            imageUrl: 'https://media.test/a.png',
            duration: 10,
          },
        },
      ],
    });
    expect(result.outcome).toBe('created');
    if (result.outcome !== 'created') return;
    expect(result.quote.items).toEqual([
      {
        label: '生成首帧',
        tool: 'generate-image',
        canonicalModelId: 'gemini-3-pro-image',
        units: 2,
        credits: 390,
        mediaType: 'image',
        /* 提交体随行冻结(M4):确认前的漂移重算按它复算受理价。 */
        capability: 'image.t2i',
        input: { prompt: 'a boring test prompt', n: 2 },
      },
      {
        label: '生成视频',
        tool: 'generate-video',
        canonicalModelId: 'kling-2.5',
        units: 10,
        credits: 1070,
        mediaType: 'video',
        capability: 'video.i2v',
        input: {
          prompt: 'p',
          imageUrl: 'https://media.test/a.png',
          duration: 10,
        },
      },
    ]);
    expect(result.quote.totalCredits).toBe(1460);
    expect(result.quote.status).toBe('pending');

    // 同一提交体走真实 acceptJob:报价与受理同一只计价函数,此刻两价相等
    // (报价 = 上限;受理实扣可因降价/会员价低于报价,见下方漂移语义测试)。
    await seedGrant(10000);
    const acceptedImage = await acceptJob(testDb, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'image.t2i',
      canonicalModelId: 'gemini-3-pro-image',
      tool: 'generate-image',
      input: { prompt: 'a boring test prompt', n: 2 },
    });
    expect(acceptedImage.outcome).toBe('accepted');
    if (acceptedImage.outcome !== 'accepted') return;
    expect(acceptedImage.job.creditsCharged).toBe(
      result.quote.items[0].credits
    );

    const acceptedVideo = await acceptJob(testDb, {
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey: testId('idem'),
      capability: 'video.i2v',
      canonicalModelId: 'kling-2.5',
      tool: 'generate-video',
      input: {
        prompt: 'p',
        imageUrl: 'https://media.test/a.png',
        duration: 10,
      },
    });
    expect(acceptedVideo.outcome).toBe('accepted');
    if (acceptedVideo.outcome !== 'accepted') return;
    expect(acceptedVideo.job.creditsCharged).toBe(
      result.quote.items[1].credits
    );
  });

  it('整批制作未设预算上限 → 合计 0 且不可预估;设了上限 → 可预估', async () => {
    const start = {
      shotIds: ['shot-1', 'shot-2'],
      imageModelSlug: 'gemini-3-pro-image',
      videoModelSlug: 'seedance-1.5-pro',
      resolution: '720p',
    };
    const uncapped = await createDirectorProductionRunQuote({
      userId,
      storyId,
      start,
    });
    if (uncapped.outcome !== 'created') throw new Error(uncapped.outcome);
    expect(uncapped.quote.totalCredits).toBe(0);
    expect(isDirectorSpendQuoteEstimable(uncapped.quote)).toBe(false);

    const capped = await createDirectorProductionRunQuote({
      userId,
      storyId,
      start: { ...start, budgetLimit: 5_000 },
    });
    if (capped.outcome !== 'created') throw new Error(capped.outcome);
    expect(capped.quote.totalCredits).toBe(5_000);
    expect(isDirectorSpendQuoteEstimable(capped.quote)).toBe(true);
  });

  it('任一项无现行价/不可用 → 整单不落库', async () => {
    const result = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      items: [imageItem(), { label: 'x', canonicalModelId: 'ghost-model' }],
    });
    expect(result).toMatchObject({
      outcome: 'model_unavailable',
      reason: 'MODEL_NOT_FOUND',
      itemIndex: 1,
    });
    expect(await getDirectorSpendQuoteByAskId(userId, 'anything')).toBeNull();
    expect(
      await createDirectorSpendQuote({
        userId,
        storyId,
        kind: 'spend',
        items: [],
      })
    ).toEqual({ outcome: 'empty_items' });
    // 别人的 story 不能报价(属主谓词)。
    const other = await seedUser(testDb);
    expect(
      await createDirectorSpendQuote({
        userId: other,
        storyId,
        kind: 'spend',
        items: [imageItem()],
      })
    ).toEqual({ outcome: 'story_not_found' });
  });

  it('confirm:pending→confirmed,重复确认幂等返回同行', async () => {
    const created = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      items: [imageItem()],
    });
    if (created.outcome !== 'created') throw new Error('setup failed');
    const confirmed = await confirmDirectorSpendQuote(userId, created.quote.id);
    expect(confirmed.outcome).toBe('confirmed');
    if (confirmed.outcome !== 'confirmed') return;
    expect(confirmed.quote.confirmedAt).toBeTruthy();
    const again = await confirmDirectorSpendQuote(userId, created.quote.id);
    expect(again.outcome).toBe('already_confirmed');
    if (again.outcome !== 'already_confirmed') return;
    // 同一行:同一个 confirmed_at,无第二次状态迁移。
    expect(again.quote).toEqual(confirmed.quote);
    // confirmed 之后不能再 dismiss。
    expect(await dismissDirectorSpendQuote(userId, created.quote.id)).toEqual({
      outcome: 'confirmed',
    });
  });

  it('过期谓词:到期报价确认按 expired 拒,读面懒式落成 expired', async () => {
    const created = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      items: [imageItem()],
      ttlMs: -1000,
    });
    if (created.outcome !== 'created') throw new Error('setup failed');
    expect(await confirmDirectorSpendQuote(userId, created.quote.id)).toEqual({
      outcome: 'expired',
    });
    const stored = await getDirectorSpendQuote(userId, created.quote.id);
    expect(stored?.status).toBe('expired');
    expect(await expireDueDirectorSpendQuotes()).toBe(0);
    // 已过期不能再 dismiss。
    expect(await dismissDirectorSpendQuote(userId, created.quote.id)).toEqual({
      outcome: 'expired',
    });
  });

  it('dismiss:pending→dismissed 幂等,dismissed 后不可确认', async () => {
    const created = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'production_run',
      items: [imageItem()],
    });
    if (created.outcome !== 'created') throw new Error('setup failed');
    const dismissed = await dismissDirectorSpendQuote(userId, created.quote.id);
    expect(dismissed.outcome).toBe('dismissed');
    if (dismissed.outcome !== 'dismissed') return;
    expect(dismissed.quote.kind).toBe('production_run');
    const again = await dismissDirectorSpendQuote(userId, created.quote.id);
    expect(again).toEqual({
      outcome: 'already_dismissed',
      quote: dismissed.quote,
    });
    expect(await confirmDirectorSpendQuote(userId, created.quote.id)).toEqual({
      outcome: 'dismissed',
    });
  });

  it('属主隔离:他人 confirm/dismiss/get 一律 not_found;askId 读面同谓词', async () => {
    const askId = testId('ask');
    const created = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      askId,
      items: [imageItem()],
    });
    if (created.outcome !== 'created') throw new Error('setup failed');
    expect((await getDirectorSpendQuoteByAskId(userId, askId))?.id).toBe(
      created.quote.id
    );
    const other = await seedUser(testDb);
    expect(await getDirectorSpendQuote(other, created.quote.id)).toBeNull();
    expect(await getDirectorSpendQuoteByAskId(other, askId)).toBeNull();
    expect(await confirmDirectorSpendQuote(other, created.quote.id)).toEqual({
      outcome: 'not_found',
    });
    expect(await dismissDirectorSpendQuote(other, created.quote.id)).toEqual({
      outcome: 'not_found',
    });
    // 属主本人不受影响。
    expect(
      (await confirmDirectorSpendQuote(userId, created.quote.id)).outcome
    ).toBe('confirmed');
  });
});

/**
 * 报价 = 保守上限 —— 现行价低于报价放行(受理按实计,少收不作废),
 * 高于报价才 drift 作废;模型下架照常报错。
 */
describe('verifyDirectorSpendQuotePrices — 报价上限语义', () => {
  it('同价/降价 → match;涨价 → drift;下架 → model_unavailable', async () => {
    const created = await createDirectorSpendQuote({
      userId,
      storyId,
      kind: 'spend',
      items: [imageItem()],
    });
    if (created.outcome !== 'created') throw new Error('setup failed');
    const quote = created.quote;
    expect(quote.items[0]?.credits).toBe(390);

    /* 同价:match。 */
    expect(await verifyDirectorSpendQuotePrices(quote)).toEqual({
      outcome: 'match',
    });

    /* 降价(实扣将低于报价):放行 —— 用户确认的是上限,少收不走作废。 */
    await testDb.insert(schema.modelPrice).values({
      id: testId('pv-lower'),
      canonicalModelId: 'gemini-3-pro-image',
      credits: 100,
      unit: 'job',
      effectiveAt: new Date(Date.now() - 2000),
    });
    expect(await verifyDirectorSpendQuotePrices(quote)).toEqual({
      outcome: 'match',
    });

    /* 涨价(实扣将高于报价):drift,门接线层作废报价,绝不静默多收。 */
    await testDb.insert(schema.modelPrice).values({
      id: testId('pv-higher'),
      canonicalModelId: 'gemini-3-pro-image',
      credits: 300,
      unit: 'job',
      effectiveAt: new Date(Date.now() - 1000),
    });
    expect(await verifyDirectorSpendQuotePrices(quote)).toEqual({
      outcome: 'drift',
      itemIndex: 0,
      canonicalModelId: 'gemini-3-pro-image',
      quotedCredits: 390,
      currentCredits: 600,
    });

    /* 模型下架:照常 model_unavailable。 */
    await testDb
      .update(schema.modelProviderRoute)
      .set({ enabled: false })
      .where(
        eq(schema.modelProviderRoute.canonicalModelId, 'gemini-3-pro-image')
      );
    const unavailable = await verifyDirectorSpendQuotePrices(quote);
    expect(unavailable.outcome).toBe('model_unavailable');
  });
});

describe('二次确认规则(二次确认设置)', () => {
  const quote = (
    items: { mediaType: string; credits: number }[],
    kind: 'spend' | 'production_run' = 'spend'
  ) => ({
    kind,
    payload: kind === 'production_run' ? { budgetLimit: 1000 } : null,
    totalCredits: items.reduce((sum, item) => sum + item.credits, 0),
    items: items.map((item) => ({
      label: 'x',
      tool: null,
      canonicalModelId: 'm',
      units: 1,
      ...item,
    })),
  });
  const base = DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS;

  it('缺省全部出卡;开了对应类型且不超阈值才免确认', () => {
    const image = quote([{ mediaType: 'image', credits: 107 }]);
    expect(shouldAutoConfirmDirectorSpendQuote(image, base)).toBe(false);
    expect(
      shouldAutoConfirmDirectorSpendQuote(image, { ...base, skipImage: true })
    ).toBe(true);
    expect(
      shouldAutoConfirmDirectorSpendQuote(image, { ...base, skipVideo: true })
    ).toBe(false);
  });

  it('超过高积分强制确认阈值仍出卡;等于阈值不出卡', () => {
    const settings = { ...base, skipVideo: true, thresholdCredits: 300 };
    expect(
      shouldAutoConfirmDirectorSpendQuote(
        quote([{ mediaType: 'video', credits: 300 }]),
        settings
      )
    ).toBe(true);
    expect(
      shouldAutoConfirmDirectorSpendQuote(
        quote([{ mediaType: 'video', credits: 301 }]),
        settings
      )
    ).toBe(false);
  });

  it('混合类型须每类都免确认;未知类型与整批制作一律出卡', () => {
    const mixed = quote([
      { mediaType: 'image', credits: 50 },
      { mediaType: 'audio', credits: 20 },
    ]);
    expect(
      shouldAutoConfirmDirectorSpendQuote(mixed, { ...base, skipImage: true })
    ).toBe(false);
    expect(
      shouldAutoConfirmDirectorSpendQuote(mixed, {
        ...base,
        skipImage: true,
        skipAudio: true,
      })
    ).toBe(true);
    const all = { ...base, skipImage: true, skipAudio: true, skipVideo: true };
    expect(
      shouldAutoConfirmDirectorSpendQuote(
        quote([{ mediaType: 'world', credits: 10 }]),
        all
      )
    ).toBe(false);
    expect(
      shouldAutoConfirmDirectorSpendQuote(
        quote([{ mediaType: 'video', credits: 10 }], 'production_run'),
        all
      )
    ).toBe(false);
  });

  it('设置按项目落库;缺行读缺省值', async () => {
    expect(await getDirectorSpendConfirmSettings(userId, storyId)).toEqual(
      DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS
    );
    await updateDirectorSpendConfirmSettings(userId, storyId, {
      skipAudio: true,
      thresholdCredits: 500,
    });
    expect(await getDirectorSpendConfirmSettings(userId, storyId)).toEqual({
      ...DEFAULT_DIRECTOR_SPEND_CONFIRM_SETTINGS,
      skipAudio: true,
      thresholdCredits: 500,
    });
  });
});
