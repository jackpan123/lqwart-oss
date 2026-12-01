/**
 * 影子计价解释器 —— 决策表冻结测试。
 *
 * 这份解释器有两个消费方,而且必须给出**同一个整数**:浏览器工作台每改一次
 * 参数就试算一次(用户看到的价),内核受理时在 v1 计价旁边再跑一遍做对账。
 * 两边分叉的表现是「用户看到 350,账上扣了 400」,所以这里钉的不只是四条
 * Seedance 价算得对,还有三件资金语义:
 *
 * ① 选规则**不看数组顺序** —— 库里两条规则的相对顺序不该改价;同优先级并列
 *   是 `PRICING_RULE_AMBIGUOUS`(报错),不是「先写的赢」。
 * ② 维度不在场是**错**,不是「谓词为假」—— 判成假会让优先级更低、通常也更
 *   便宜的兜底规则接管,而账面上看起来一切正常。
 * ③ 只做整数运算,操作数与乘积都过 `Number.isSafeInteger`;越界宁可报错,也
 *   不出一个静默变形的价。
 *
 * 失败用例一律用 `toStrictEqual` 断言**整个返回对象**:错误是返回值不是异常,
 * 而且不该挂着 `dimension: undefined` 这种会被序列化进影子观测日志的空键。
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  PricingPredicate,
  PricingRule,
} from '@/shared/contracts/pricing-rule';
import type { DefinitionScalar } from '@/shared/contracts/tool-definition';
import {
  evaluatePricing,
  type PricingContext,
} from '@/shared/definitions/pricing-interpreter';

const PRICING_VERSION = '2026-08-20';
const MODEL_ID = 'byteplus-seedance-2';
const TOOL_ID = 'create-video';
const CAPABILITY = 'video.t2v';

/** 一条按秒计价的规则 —— 三条 Seedance 规则只有「命中条件 + 每秒价」不同。 */
const perSecond = (
  ruleId: string,
  when: PricingPredicate,
  creditsPerUnit: number,
  priority = 100
): PricingRule => ({
  pricingVersion: PRICING_VERSION,
  ruleId,
  modelId: MODEL_ID,
  toolId: TOOL_ID,
  capability: CAPABILITY,
  priority,
  exclusiveGroup: 'base',
  when,
  formula: { kind: 'rate', creditsPerUnit, quantityDimension: 'duration' },
  rounding: 'ceil',
});

const modeAndResolution = (
  mode: string,
  resolution: string
): PricingPredicate => ({
  op: 'and',
  predicates: [
    { op: 'eq', dimension: 'mode', value: mode },
    { op: 'eq', dimension: 'resolution', value: resolution },
  ],
});

/**
 * fast+480p 30 分/秒。三条互斥,所以同优先级不构成并列。
 */
const seedanceRules: readonly PricingRule[] = [
  perSecond('seedance-normal-720p', modeAndResolution('normal', '720p'), 80),
  perSecond('seedance-fast-720p', modeAndResolution('fast', '720p'), 70),
  perSecond('seedance-fast-480p', modeAndResolution('fast', '480p'), 30),
];

const quoteContext = (
  dimensions: Readonly<Record<string, DefinitionScalar>>
): PricingContext => ({
  modelId: MODEL_ID,
  toolId: TOOL_ID,
  capability: CAPABILITY,
  pricingVersion: PRICING_VERSION,
  dimensions,
});

const notFound = { ok: false, error: { code: 'PRICING_RULE_NOT_FOUND' } };
const ambiguous = { ok: false, error: { code: 'PRICING_RULE_AMBIGUOUS' } };
const invalidDimension = (dimension: string) => ({
  ok: false,
  error: { code: 'PRICING_DIMENSION_INVALID', dimension },
});

describe('evaluatePricing / captured Seedance decision table', () => {
  const cases = [
    [{ mode: 'normal', resolution: '720p', duration: 5 }, 400],
    [{ mode: 'fast', resolution: '720p', duration: 5 }, 350],
    [{ mode: 'fast', resolution: '720p', duration: 15 }, 1050],
    [{ mode: 'fast', resolution: '480p', duration: 15 }, 450],
  ] as const;

  it('prices every captured row', () => {
    for (const [dimensions, finalCredits] of cases) {
      expect(
        evaluatePricing(seedanceRules, quoteContext(dimensions))
      ).toMatchObject({
        ok: true,
        quote: { listCredits: finalCredits, finalCredits },
      });
    }
  });

  it('emits only safe integers, including every breakdown line', () => {
    for (const [dimensions] of cases) {
      const result = evaluatePricing(seedanceRules, quoteContext(dimensions));
      if (!result.ok)
        throw new Error(`expected a quote for ${dimensions.mode}`);

      for (const value of [
        result.quote.listCredits,
        result.quote.discountCredits,
        result.quote.finalCredits,
        result.quote.quantity,
        ...result.quote.breakdown.map((line) => line.credits),
      ]) {
        expect(Number.isSafeInteger(value)).toBe(true);
      }
    }
  });

  it('returns the winning rule, quantity and a deterministic breakdown', () => {
    expect(
      evaluatePricing(
        seedanceRules,
        quoteContext({ mode: 'fast', resolution: '720p', duration: 15 })
      )
    ).toStrictEqual({
      ok: true,
      quote: {
        pricingVersion: '2026-08-20',
        ruleId: 'seedance-fast-720p',
        listCredits: 1050,
        discountCredits: 0,
        finalCredits: 1050,
        quantity: 15,
        breakdown: [{ label: '70 credits × 15 duration', credits: 1050 }],
      },
    });
  });

  it('types discountCredits as the literal 0 so phase two must widen it on purpose', () => {
    const result = evaluatePricing(
      seedanceRules,
      quoteContext({ mode: 'fast', resolution: '480p', duration: 15 })
    );
    if (!result.ok) throw new Error('expected a quote');

    expectTypeOf(result.quote.discountCredits).toEqualTypeOf<0>();
    expect(result.quote.discountCredits).toBe(0);
  });
});

describe('evaluatePricing / rule selection', () => {
  /** 同一档位上的活动价,优先级更高。 */
  const promo = perSecond(
    'seedance-fast-720p-promo',
    modeAndResolution('fast', '720p'),
    20,
    200
  );
  const fastContext = () =>
    quoteContext({ mode: 'fast', resolution: '720p', duration: 5 });

  it('picks the greatest priority regardless of input order', () => {
    const forward = evaluatePricing([...seedanceRules, promo], fastContext());
    const reversed = evaluatePricing(
      [...seedanceRules, promo].reverse(),
      fastContext()
    );

    expect(forward).toMatchObject({
      ok: true,
      quote: { ruleId: 'seedance-fast-720p-promo', finalCredits: 100 },
    });
    expect(reversed).toStrictEqual(forward);
  });

  it('does not reorder the caller array', () => {
    const rules = [...seedanceRules, promo];
    const before = rules.map((rule) => rule.ruleId);

    evaluatePricing(rules, fastContext());

    expect(rules.map((rule) => rule.ruleId)).toEqual(before);
  });

  it('refuses to guess when two matches share the greatest priority', () => {
    const twin = perSecond(
      'seedance-fast-720p-twin',
      modeAndResolution('fast', '720p'),
      65
    );

    expect(
      evaluatePricing([...seedanceRules, twin], fastContext())
    ).toStrictEqual(ambiguous);
    expect(
      evaluatePricing([twin, ...seedanceRules], fastContext())
    ).toStrictEqual(ambiguous);
  });

  it('is not ambiguous when the tie sits below the winner', () => {
    const twin = perSecond(
      'seedance-fast-720p-twin',
      modeAndResolution('fast', '720p'),
      65
    );

    expect(
      evaluatePricing([...seedanceRules, twin, promo], fastContext())
    ).toMatchObject({
      ok: true,
      quote: { ruleId: 'seedance-fast-720p-promo', finalCredits: 100 },
    });
  });

  it('fails closed when nothing matches', () => {
    expect(
      evaluatePricing(
        seedanceRules,
        quoteContext({ mode: 'ultra', resolution: '720p', duration: 5 })
      )
    ).toStrictEqual(notFound);
    expect(evaluatePricing([], fastContext())).toStrictEqual(notFound);
  });

  it('never matches across model, tool, capability or pricing version', () => {
    for (const patch of [
      { modelId: 'byteplus-seedance-1' },
      { toolId: 'create-image' },
      { capability: 'video.i2v' },
      { pricingVersion: '2026-09-01' },
    ]) {
      expect(
        evaluatePricing(seedanceRules, { ...fastContext(), ...patch })
      ).toStrictEqual(notFound);
    }
  });
});

describe('evaluatePricing / dimensions fail closed', () => {
  it('reports an absent dimension instead of falling through to a cheaper rule', () => {
    expect(
      evaluatePricing(
        seedanceRules,
        quoteContext({ mode: 'fast', duration: 5 })
      )
    ).toStrictEqual(invalidDimension('resolution'));
  });

  it('errors even when a lower-priority rule already matched', () => {
    // 兜底规则本身命中(10 分/秒),但另一条候选引用了不在场的维度 —— 静默降价
    // 到 50 分正是这个解释器要防的事。
    const fallback = perSecond(
      'seedance-fallback',
      { op: 'gte', dimension: 'duration', value: 1 },
      10,
      1
    );

    expect(
      evaluatePricing(
        [...seedanceRules, fallback],
        quoteContext({ mode: 'fast', duration: 5 })
      )
    ).toStrictEqual(invalidDimension('resolution'));
  });

  it('errors when any candidate needs a dimension the context never declared', () => {
    // 命中的那条规则不需要 hdr,但同一个模型下有规则需要 —— 编译期的
    // pricingDimensions 必须声明全,否则整次求值就该报错。
    const hdr = perSecond(
      'seedance-hdr',
      { op: 'eq', dimension: 'hdr', value: true },
      500,
      10
    );

    expect(
      evaluatePricing(
        [...seedanceRules, hdr],
        quoteContext({ mode: 'fast', resolution: '720p', duration: 5 })
      )
    ).toStrictEqual(invalidDimension('hdr'));
  });

  it('requires a real number on gte/lte', () => {
    const tiered = perSecond(
      'seedance-long',
      { op: 'gte', dimension: 'duration', value: 10 },
      40
    );

    // '15' 是 fal 那种把时长序列化成字符串的方言最容易漏进来的东西:判假会让
    // 更便宜的规则接管,所以这里报错。
    expect(
      evaluatePricing([tiered], quoteContext({ duration: '15' }))
    ).toStrictEqual(invalidDimension('duration'));
    expect(
      evaluatePricing([tiered], quoteContext({ duration: Number.NaN }))
    ).toStrictEqual(invalidDimension('duration'));
    expect(
      evaluatePricing([tiered], quoteContext({ duration: null }))
    ).toStrictEqual(invalidDimension('duration'));
  });

  it('reads only own dimensions — a prototype member is not a value', () => {
    const proto = perSecond(
      'seedance-proto',
      { op: 'eq', dimension: 'constructor', value: 'x' },
      5
    );

    expect(
      evaluatePricing([proto], quoteContext({ duration: 1 }))
    ).toStrictEqual(invalidDimension('constructor'));
  });
});

describe('evaluatePricing / predicates', () => {
  it('compares gte and lte against the dimension', () => {
    const window = perSecond(
      'seedance-window',
      {
        op: 'and',
        predicates: [
          { op: 'gte', dimension: 'duration', value: 1 },
          { op: 'lte', dimension: 'duration', value: 10 },
        ],
      },
      40
    );

    expect(
      evaluatePricing([window], quoteContext({ duration: 10 }))
    ).toMatchObject({ ok: true, quote: { finalCredits: 400 } });
    expect(
      evaluatePricing([window], quoteContext({ duration: 11 }))
    ).toStrictEqual(notFound);
  });

  it('matches in-sets by identity and treats a type mismatch as no match', () => {
    const set = perSecond(
      'seedance-set',
      { op: 'in', dimension: 'resolution', values: ['720p', '1080p'] },
      50
    );

    expect(
      evaluatePricing([set], quoteContext({ resolution: '1080p', duration: 2 }))
    ).toMatchObject({ ok: true, quote: { finalCredits: 100 } });
    expect(
      evaluatePricing([set], quoteContext({ resolution: '480p', duration: 2 }))
    ).toStrictEqual(notFound);
  });

  it('compares eq without coercion — a stringified number is not the number', () => {
    const exact = perSecond(
      'seedance-count',
      { op: 'eq', dimension: 'imageCount', value: 2 },
      5
    );

    expect(
      evaluatePricing([exact], quoteContext({ imageCount: 2, duration: 1 }))
    ).toMatchObject({ ok: true, quote: { finalCredits: 5 } });
    expect(
      evaluatePricing([exact], quoteContext({ imageCount: '2', duration: 1 }))
    ).toStrictEqual(notFound);
  });

  it('treats null and booleans as ordinary present values', () => {
    const nullable = perSecond(
      'seedance-nullable',
      {
        op: 'and',
        predicates: [
          { op: 'eq', dimension: 'seed', value: null },
          { op: 'eq', dimension: 'hd', value: true },
        ],
      },
      7
    );

    expect(
      evaluatePricing(
        [nullable],
        quoteContext({ seed: null, hd: true, duration: 3 })
      )
    ).toMatchObject({ ok: true, quote: { finalCredits: 21 } });
    expect(
      evaluatePricing(
        [nullable],
        quoteContext({ seed: null, hd: false, duration: 3 })
      )
    ).toStrictEqual(notFound);
  });
});

describe('evaluatePricing / formulas', () => {
  const withFormula = (
    ruleId: string,
    formula: PricingRule['formula']
  ): PricingRule => ({
    ...perSecond(ruleId, { op: 'eq', dimension: 'mode', value: 'fast' }, 0),
    formula,
  });

  it('prices a fixed formula with quantity 1 and no dimension of its own', () => {
    expect(
      evaluatePricing(
        [withFormula('flat', { kind: 'fixed', credits: 12 })],
        quoteContext({ mode: 'fast' })
      )
    ).toStrictEqual({
      ok: true,
      quote: {
        pricingVersion: PRICING_VERSION,
        ruleId: 'flat',
        listCredits: 12,
        discountCredits: 0,
        finalCredits: 12,
        quantity: 1,
        breakdown: [{ label: 'flat rate', credits: 12 }],
      },
    });
  });

  it('prices a lookup by the dimension value', () => {
    const lookup = withFormula('by-resolution', {
      kind: 'lookup',
      dimension: 'resolution',
      creditsByValue: { '720p': 20, '1080p': 40 },
    });

    expect(
      evaluatePricing(
        [lookup],
        quoteContext({ mode: 'fast', resolution: '1080p' })
      )
    ).toStrictEqual({
      ok: true,
      quote: {
        pricingVersion: PRICING_VERSION,
        ruleId: 'by-resolution',
        listCredits: 40,
        discountCredits: 0,
        finalCredits: 40,
        quantity: 1,
        breakdown: [{ label: 'resolution=1080p', credits: 40 }],
      },
    });
  });

  it('stringifies a non-string lookup key', () => {
    const lookup = withFormula('by-count', {
      kind: 'lookup',
      dimension: 'imageCount',
      creditsByValue: { '1': 8, '4': 26 },
    });

    expect(
      evaluatePricing([lookup], quoteContext({ mode: 'fast', imageCount: 4 }))
    ).toMatchObject({
      ok: true,
      quote: { finalCredits: 26, breakdown: [{ label: 'imageCount=4' }] },
    });
  });

  it('has no default row — an unpriced value fails instead of selling cheap', () => {
    const lookup = withFormula('by-resolution', {
      kind: 'lookup',
      dimension: 'resolution',
      creditsByValue: { '720p': 20, '1080p': 40 },
    });

    expect(
      evaluatePricing(
        [lookup],
        quoteContext({ mode: 'fast', resolution: '4k' })
      )
    ).toStrictEqual(invalidDimension('resolution'));
    // 原型链上的键不是价目表里的一行。
    expect(
      evaluatePricing(
        [lookup],
        quoteContext({ mode: 'fast', resolution: 'constructor' })
      )
    ).toStrictEqual(invalidDimension('resolution'));
  });

  it('accepts a zero quantity and refuses fractional, negative or non-numeric ones', () => {
    const rate = withFormula('by-second', {
      kind: 'rate',
      creditsPerUnit: 70,
      quantityDimension: 'duration',
    });

    expect(
      evaluatePricing([rate], quoteContext({ mode: 'fast', duration: 0 }))
    ).toMatchObject({
      ok: true,
      quote: {
        finalCredits: 0,
        quantity: 0,
        breakdown: [{ label: '70 credits × 0 duration', credits: 0 }],
      },
    });

    for (const duration of [2.5, -1, '5', true, null] as const) {
      expect(
        evaluatePricing([rate], quoteContext({ mode: 'fast', duration }))
      ).toStrictEqual(invalidDimension('duration'));
    }
  });

  it('refuses a product beyond Number.MAX_SAFE_INTEGER', () => {
    const huge = withFormula('by-second', {
      kind: 'rate',
      creditsPerUnit: Number.MAX_SAFE_INTEGER,
      quantityDimension: 'duration',
    });

    // 边界上仍是一个可记账的整数。
    expect(
      evaluatePricing([huge], quoteContext({ mode: 'fast', duration: 1 }))
    ).toMatchObject({
      ok: true,
      quote: { finalCredits: Number.MAX_SAFE_INTEGER },
    });
    // 越过 2**53-1 之后加一都加不动 —— 宁可报错也不出一个静默变形的价。
    expect(
      evaluatePricing([huge], quoteContext({ mode: 'fast', duration: 3 }))
    ).toStrictEqual(invalidDimension('duration'));
  });
});

describe('evaluatePricing / rounding', () => {
  it('is wired for all three modes and never bends an integer price', () => {
    for (const rounding of ['ceil', 'floor', 'nearest'] as const) {
      expect(
        evaluatePricing(
          [
            {
              ...perSecond(
                'seedance-normal-720p',
                modeAndResolution('normal', '720p'),
                80
              ),
              rounding,
            },
          ],
          quoteContext({ mode: 'normal', resolution: '720p', duration: 5 })
        )
      ).toMatchObject({
        ok: true,
        quote: { listCredits: 400, finalCredits: 400 },
      });
    }
  });
});
