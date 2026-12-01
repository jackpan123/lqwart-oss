/**
 * 计价规则契约冻结测试。
 *
 * 计价写成**数据**而不是回调:规则要能整批发给浏览器做影子试算,再原样存进
 * 库做对账 —— 一个函数做不到这两件事。既然是数据,它的形状闸就是唯一防线:
 * 积分必须是非负整数(半个积分扣不出来)、rounding 只有三档、谓词递归但不许
 * 掺进 NaN。这里逐条钉住,并保证 `z.infer` 与手写 interface 不分叉。
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import {
  PricingFormulaSchema,
  PricingPredicateSchema,
  PricingRuleSchema,
  type PricingFormula,
  type PricingPredicate,
  type PricingRule,
} from '@/shared/contracts/pricing-rule';

const baseRule = (): PricingRule => ({
  pricingVersion: '2026-08-20',
  ruleId: 'nano-banana-base',
  modelId: 'gemini-3.1-flash-image',
  toolId: 'create-image',
  capability: 'image.t2i',
  priority: 100,
  exclusiveGroup: 'base',
  when: { op: 'eq', dimension: 'quality', value: 'standard' },
  formula: { kind: 'fixed', credits: 12 },
  rounding: 'ceil',
});

const rateRule = (): PricingRule => ({
  ...baseRule(),
  ruleId: 'kling-duration',
  modelId: 'kling-2.5',
  toolId: 'create-video',
  capability: 'video.t2v',
  priority: 50,
  exclusiveGroup: 'duration',
  when: {
    op: 'and',
    predicates: [
      { op: 'in', dimension: 'resolution', values: ['720p', '1080p'] },
      { op: 'gte', dimension: 'duration', value: 5 },
      { op: 'lte', dimension: 'duration', value: 30 },
    ],
  },
  formula: { kind: 'rate', creditsPerUnit: 4, quantityDimension: 'duration' },
  rounding: 'nearest',
});

const lookupRule = (): PricingRule => ({
  ...baseRule(),
  ruleId: 'kling-resolution',
  formula: {
    kind: 'lookup',
    dimension: 'resolution',
    // key 是维度的**取值**(可能以数字开头,如 720p),不是标识符 —— 不能套 id 正则。
    creditsByValue: { '720p': 20, '1080p': 40 },
  },
  rounding: 'floor',
});

describe('pricing rule contract: round trips', () => {
  it('parses fixed, rate and lookup rules unchanged', () => {
    for (const rule of [baseRule(), rateRule(), lookupRule()]) {
      const parsed = PricingRuleSchema.parse(rule);
      expect(parsed).toEqual(rule);
      expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);
    }
  });

  it('parses nested predicates and every formula kind standalone', () => {
    const predicate: PricingPredicate = {
      op: 'and',
      predicates: [
        { op: 'eq', dimension: 'mode', value: 'text-to-image' },
        {
          op: 'and',
          predicates: [
            { op: 'in', dimension: 'aspectRatio', values: ['1:1', '16:9'] },
            { op: 'lte', dimension: 'imageCount', value: 4 },
          ],
        },
      ],
    };
    expect(PricingPredicateSchema.parse(predicate)).toEqual(predicate);

    const formulas: PricingFormula[] = [
      { kind: 'fixed', credits: 0 },
      { kind: 'rate', creditsPerUnit: 3, quantityDimension: 'imageCount' },
      { kind: 'lookup', dimension: 'resolution', creditsByValue: { '4k': 96 } },
    ];
    for (const formula of formulas) {
      expect(PricingFormulaSchema.parse(formula)).toEqual(formula);
    }
  });
});

describe('pricing rule contract: rejections', () => {
  it('reports the exact issue path for malformed rules', () => {
    const invalidCases = [
      {
        name: 'negative fixed credits',
        rule: { ...baseRule(), formula: { kind: 'fixed', credits: -1 } },
        issuePath: ['formula', 'credits'],
      },
      {
        name: 'fractional rate',
        rule: {
          ...baseRule(),
          formula: {
            kind: 'rate',
            creditsPerUnit: 1.5,
            quantityDimension: 'duration',
          },
        },
        issuePath: ['formula', 'creditsPerUnit'],
      },
      {
        name: 'fractional lookup value',
        rule: {
          ...baseRule(),
          formula: {
            kind: 'lookup',
            dimension: 'resolution',
            creditsByValue: { '720p': 1.5 },
          },
        },
        issuePath: ['formula', 'creditsByValue', '720p'],
      },
      {
        name: 'NaN credits',
        rule: {
          ...baseRule(),
          formula: { kind: 'fixed', credits: Number.NaN },
        },
        issuePath: ['formula', 'credits'],
      },
      {
        name: 'unknown rounding',
        rule: { ...baseRule(), rounding: 'round' },
        issuePath: ['rounding'],
      },
      {
        name: 'fractional priority',
        rule: { ...baseRule(), priority: 1.5 },
        issuePath: ['priority'],
      },
      {
        name: 'empty in-set',
        rule: {
          ...baseRule(),
          when: { op: 'in', dimension: 'mode', values: [] },
        },
        issuePath: ['when', 'values'],
      },
      {
        name: 'NaN inside a nested predicate',
        rule: {
          ...baseRule(),
          when: {
            op: 'and',
            predicates: [{ op: 'eq', dimension: 'mode', value: Number.NaN }],
          },
        },
        issuePath: ['when', 'predicates', 0, 'value'],
      },
      {
        name: 'ruleId with spaces',
        rule: { ...baseRule(), ruleId: 'nano banana base' },
        issuePath: ['ruleId'],
      },
    ] as const;

    for (const { name, rule, issuePath } of invalidCases) {
      const parsed = PricingRuleSchema.safeParse(rule);
      expect(parsed.success, name).toBe(false);
      expect(
        parsed.error?.issues.map((issue) => issue.path),
        name
      ).toContainEqual(issuePath);
    }
  });

  it('rejects unknown formula kinds, predicate ops and non-numeric thresholds', () => {
    expect(
      PricingFormulaSchema.safeParse({ kind: 'percent', credits: 1 }).success
    ).toBe(false);
    expect(
      PricingPredicateSchema.safeParse({ op: 'gt', dimension: 'd', value: 1 })
        .success
    ).toBe(false);
    expect(
      PricingPredicateSchema.safeParse({
        op: 'gte',
        dimension: 'd',
        value: '5',
      }).success
    ).toBe(false);
    expect(
      PricingPredicateSchema.safeParse({ op: 'and', predicates: [] }).success
    ).toBe(false);
    expect(
      PricingRuleSchema.safeParse({ ...baseRule(), pricingVersion: '' }).success
    ).toBe(false);
    // modelId 跟 canonical id 同一包络：带点行，带斜杠不行。
    expect(
      PricingRuleSchema.safeParse({
        ...baseRule(),
        modelId: 'seedream-5.0-lite',
      }).success
    ).toBe(true);
    expect(
      PricingRuleSchema.safeParse({
        ...baseRule(),
        modelId: 'fal-ai/seedream-5.0-lite',
      }).success
    ).toBe(false);
  });
});

describe('pricing rule contract: schema and type stay in lockstep', () => {
  it('infers exactly the exported interfaces', () => {
    expectTypeOf<
      z.infer<typeof PricingRuleSchema>
    >().toEqualTypeOf<PricingRule>();
    expectTypeOf<
      z.infer<typeof PricingPredicateSchema>
    >().toEqualTypeOf<PricingPredicate>();
    expectTypeOf<
      z.infer<typeof PricingFormulaSchema>
    >().toEqualTypeOf<PricingFormula>();
  });
});
