/**
 * GPT Image 2 按 Quality 分档计价(LQW-220,迁移 0105)。
 *
 * 价签(creditsForVariant)与实扣(内核 billingVariant → pickVariantPrice)共用
 * shared/models/price-variant 的同一份规则、同一只拼键函数 billingVariantOf。
 * 这里钉三件事:
 *
 * 1. 拼键:quality 段 `~<quality>` 接在分辨率 / 帧率之后、音轨之前;
 * 2. 选行:价表有 quality 档的模型只认 quality 命中,缺 / 不认识 → 最贵档
 *    (fail-closed);价表只有「裸」quality 档(`~low`,不带分辨率)的模型,分辨率段
 *    不参与匹配;价表**没有** quality 档的模型(今天除 gpt-image-2 外全部),
 * 3. 真迁移链:gpt-image-2 Low / Medium / High 实扣 89 / 89 / 319,面上露的每个
 *    Quality 档都有价行、不多登记,兄弟模型实扣不变。
 */
import { acceptJob, type AcceptJobParams } from '@/platform/kernel/accept';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/config/db/schema.postgres';
import {
  CREATE_MODEL_DECOR,
  resolveQualityDecor,
} from '@/shared/blocks/image-suite/model-decor';
import {
  sceneRefCredits,
  sceneRefPricingInput,
} from '@/shared/blocks/video-suite/scene-ref-dialog';
import {
  billingVariantOf,
  composeVariant,
  creditsForVariant,
  newestPriceByVariant,
  pickVariantPrice,
} from '@/shared/models/price-variant';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from './helpers';

const NOW = new Date('2026-10-01T12:00:00Z');
const row = (credits: number, variant: string | null) => ({
  credits,
  variant,
  effectiveAt: new Date('2026-09-23T00:00:00Z'),
});

/** 0105 的形状:0052 不分档旧行 89 仍在,三行裸 quality 档。 */
const GPT2_ROWS = [
  row(89, null),
  row(89, '~low'),
  row(89, '~medium'),
  row(319, '~high'),
];
const GPT2_MODEL = {
  credits: 319,
  creditsByVariant: { '~low': 89, '~medium': 89, '~high': 319 },
};

describe('composeVariant / billingVariantOf · quality 段', () => {
  it('quality 拼成 `~<quality>`,位于帧率之后、音轨之前', () => {
    expect(composeVariant('1k', false, undefined, 'high')).toBe('1k~high');
    expect(composeVariant(null, undefined, undefined, 'low')).toBe('~low');
    expect(composeVariant('2k', true, 30, 'Medium')).toBe(
      '2k@30fps~Medium+audio'
    );
  });

  it('quality 缺失 / 非法 → 不拼,与此前逐字相同', () => {
    for (const bad of [undefined, null, '', '  ', 'lo w', 'low+audio', 3, {}]) {
      expect(composeVariant('720p', true, undefined, bad)).toBe('720p+audio');
      expect(composeVariant(undefined, undefined, undefined, bad)).toBeNull();
    }
  });

  it('billingVariantOf:视频读 resolution,图片读 resolutionTier,quality 随体', () => {
    expect(billingVariantOf({ resolution: '720p', generate_audio: true })).toBe(
      '720p+audio'
    );
    expect(billingVariantOf({ resolutionTier: '1k', quality: 'medium' })).toBe(
      '1k~medium'
    );
    // 两个都在时 resolution 优先(视频提交体的一等字段)。
    expect(
      billingVariantOf({ resolution: '1080p', resolutionTier: '1k' })
    ).toBe('1080p');
    expect(billingVariantOf({ quality: 'high' })).toBe('~high');
    expect(
      billingVariantOf({ resolution: '2k', toolParams: { frameRate: 60 } })
    ).toBe('2k@60fps');
    expect(billingVariantOf({})).toBeNull();
    expect(billingVariantOf(null)).toBeNull();
  });
});

describe('价表只有裸 quality 档(gpt-image-2):按 quality 命中,分辨率不参与', () => {
  const cases: [string | null, number][] = [
    ['1k~low', 89],
    ['~low', 89],
    ['1k~medium', 89],
    ['2k~medium', 89],
    ['1k~high', 319],
    ['1K~HIGH', 319],
    // 缺 quality / auto / 不认识 → 最贵档(端点默认 quality 就是 high)。
    ['1k', 319],
    ['1k~auto', 319],
    ['~ultra', 319],
    [null, 319],
  ];
  it.each(cases)('内核 %s → %i', (wanted, credits) => {
    expect(pickVariantPrice(GPT2_ROWS, wanted, NOW)?.credits).toBe(credits);
  });
  it.each(cases)('价签 %s → %i(与内核同答)', (wanted, credits) => {
    expect(creditsForVariant(GPT2_MODEL, wanted)).toBe(credits);
  });
});

describe('价表带分辨率的 quality 档:只认精确命中', () => {
  const rows = [
    row(89, '1k~medium'),
    row(160, '4k~medium'),
    row(602, '4k~high'),
  ];
  const model = {
    credits: 602,
    creditsByVariant: { '1k~medium': 89, '4k~medium': 160, '4k~high': 602 },
  };
  const cases: [string | null, number][] = [
    ['1k~medium', 89],
    ['4k~medium', 160],
    ['4k~high', 602],
    ['~medium', 602],
    ['2k~medium', 602],
    ['1k', 602],
  ];
  it.each(cases)('内核 / 价签 %s → %i', (wanted, credits) => {
    expect(pickVariantPrice(rows, wanted, NOW)?.credits).toBe(credits);
    expect(creditsForVariant(model, wanted)).toBe(credits);
  });
});

describe('价表没有 quality 档:quality 段被剥掉,答案逐字不变', () => {
  const tables = {
    tiered: [row(160, '720p'), row(248, '1080p')],
    audioTiered: [
      row(124, '720p'),
      row(177, '720p+audio'),
      row(248, '1080p+audio'),
    ],
    fps: [row(18, '1080p@30fps'), row(36, '1080p@60fps')],
    flat: [row(195, null)],
  };
  const wants: [string | null | undefined, boolean | undefined, unknown][] = [
    ['720p', undefined, undefined],
    ['720p', true, undefined],
    ['1080p', true, undefined],
    ['1080p', false, 30],
    ['1080p', false, 60],
    [undefined, true, undefined],
    [undefined, undefined, undefined],
  ];
  for (const [name, rows] of Object.entries(tables)) {
    const model = {
      credits: pickVariantPrice(rows, null, NOW)!.credits,
      creditsByVariant: Object.fromEntries(
        rows
          .filter((r) => r.variant !== null)
          .map((r) => [r.variant as string, r.credits])
      ),
    };
    for (const [resolution, audio, fps] of wants) {
      for (const quality of ['low', 'high', 'auto']) {
        it(`${name}:${resolution ?? '∅'} / audio ${String(audio)} / ${String(fps)} / ${quality}`, () => {
          const bare = composeVariant(resolution, audio, fps);
          const withQuality = composeVariant(resolution, audio, fps, quality);
          expect(pickVariantPrice(rows, withQuality, NOW)).toBe(
            pickVariantPrice(rows, bare, NOW)
          );
          expect(creditsForVariant(model, withQuality)).toBe(
            creditsForVariant(model, bare)
          );
        });
      }
    }
  }
});

describe('VFX Create with AI 价签(scene-ref-dialog)', () => {
  it('gpt-image-2 送 quality low,价签 = Low 档 89;其余模型不送、价签 = credits', () => {
    expect(sceneRefPricingInput('gpt-image-2')).toEqual({ quality: 'low' });
    expect(
      sceneRefCredits({
        slug: 'gpt-image-2',
        name: 'GPT Image 2',
        ...GPT2_MODEL,
      })
    ).toBe(89);
    expect(sceneRefPricingInput('gemini-3.1-flash-image')).toEqual({});
    expect(
      sceneRefCredits({
        slug: 'gemini-3.1-flash-image',
        name: 'Nano Banana 2',
        credits: 89,
      })
    ).toBe(89);
    // 宿主没透传分档表(旧宿主):退回 credits(最贵档),面上只会多写不会少写。
    expect(
      sceneRefCredits({
        slug: 'gpt-image-2',
        name: 'GPT Image 2',
        credits: 319,
      })
    ).toBe(319);
  });
});

// —— 真迁移链 ——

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
  canonicalModelId: string,
  input: Record<string, unknown>
): AcceptJobParams {
  return {
    ownerId: userId,
    createdByUserId: userId,
    idempotencyKey: testId('idem'),
    capability: 'image.t2i',
    canonicalModelId,
    input: { prompt: 'portrait of a beautiful woman, studio light', ...input },
  };
}

async function charge(
  canonicalModelId: string,
  input: Record<string, unknown>
): Promise<number> {
  const result = await acceptJob(db, params(canonicalModelId, input));
  expect(result.outcome).toBe('accepted');
  if (result.outcome !== 'accepted') throw new Error('not accepted');
  return result.job.creditsCharged;
}

describe('迁移 0105 落库:gpt-image-2 按 Quality 实扣', () => {
  it('价表三行裸 quality 档,面上每个 Quality 档都有行、不多登记,毛利 ≥ 75%', async () => {
    const rows = await db
      .select({
        credits: schema.modelPrice.credits,
        variant: schema.modelPrice.variant,
        cost: schema.modelPrice.unitCostUsdEst,
        unit: schema.modelPrice.unit,
        effectiveAt: schema.modelPrice.effectiveAt,
      })
      .from(schema.modelPrice)
      .where(eq(schema.modelPrice.canonicalModelId, 'gpt-image-2'));
    const newest = newestPriceByVariant(
      rows.map((r) => ({ ...r, effectiveAt: r.effectiveAt as Date }))
    );
    const tiered = [...newest.entries()].filter(([key]) => key !== '');
    expect(Object.fromEntries(tiered.map(([k, r]) => [k, r.credits]))).toEqual({
      '~low': 89,
      '~medium': 89,
      '~high': 319,
    });

    const face = resolveQualityDecor(
      CREATE_MODEL_DECOR['gpt-image-2']?.extras?.quality
    );
    expect(face?.tiers).toEqual(['low', 'medium', 'high']);
    expect(new Set(tiered.map(([key]) => key))).toEqual(
      new Set(face!.tiers.map((tier) => `~${tier}`))
    );
    for (const [key, r] of tiered) {
      expect(r.unit, key).toBe('job');
      const cost = Number(r.cost);
      expect(cost, key).toBeGreaterThan(0);
      expect(1 - cost / (r.credits * 0.0028286), key).toBeGreaterThanOrEqual(
        0.75
      );
    }
  });

  it('Low / Medium / High 各 89 / 89 / 319,张数照乘', async () => {
    const gpt2 = (input: Record<string, unknown>) =>
      charge('gpt-image-2', input);
    expect(await gpt2({ resolutionTier: '1k', quality: 'low' })).toBe(89);
    expect(await gpt2({ resolutionTier: '1k', quality: 'medium' })).toBe(89);
    expect(await gpt2({ resolutionTier: '1k', quality: 'high' })).toBe(319);
    expect(
      await gpt2({ resolutionTier: '1k', quality: 'high', imageCount: 2 })
    ).toBe(638);
    // VFX Create with AI 的提交形状:不带 resolutionTier,quality 显式 low。
    expect(await gpt2({ quality: 'low', aspectRatio: '16:9' })).toBe(89);
  });

  it('不带 quality(端点默认 high)/ auto → fail-closed 收 High 档', async () => {
    const gpt2 = (input: Record<string, unknown>) =>
      charge('gpt-image-2', input);
    expect(await gpt2({ resolutionTier: '1k' })).toBe(319);
    expect(await gpt2({})).toBe(319);
    expect(await gpt2({ quality: 'auto' })).toBe(319);
  });

  it('兄弟模型带 quality / resolutionTier 实扣不变(没有 quality 档的价表剥段)', async () => {
    const base = async (id: string) => {
      const rows = await db
        .select({
          credits: schema.modelPrice.credits,
          variant: schema.modelPrice.variant,
          effectiveAt: schema.modelPrice.effectiveAt,
        })
        .from(schema.modelPrice)
        .where(eq(schema.modelPrice.canonicalModelId, id));
      return pickVariantPrice(
        rows.map((r) => ({ ...r, effectiveAt: r.effectiveAt as Date })),
        null
      )!.credits;
    };
    for (const id of [
      'gpt-image-1.5',
      'gemini-3.1-flash-image',
      'flux-2-pro',
    ]) {
      const expected = await base(id);
      expect(
        await charge(id, { resolutionTier: '1k', quality: 'high' }),
        id
      ).toBe(expected);
      expect(await charge(id, { quality: 'low' }), id).toBe(expected);
    }
  });
});
