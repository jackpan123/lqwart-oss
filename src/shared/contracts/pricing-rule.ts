/**
 * 计价规则契约 —— 把「这单多少积分」写成**可序列化的数据**,不是回调代码。
 *
 * 为什么非得是数据:同一份规则要三处用 —— 浏览器里做输入即时试算(影子价)、
 * 服务端受理时定价、事后对账重放。回调只能在写它的那个进程里跑,数据能整批
 * 发到前端、原样存库、按版本比对。代价是表达力受限(只有 eq/in/gte/lte/and
 * 四种谓词、三种公式),这是刻意的:能被枚举的东西才能被审计。
 *
 * 积分一律非负整数 —— 内核扣费按整数积分记账,半个积分扣不出来;写成小数
 * 只会在四舍五入的那一步变成一笔对不上的账。
 *
 * ⚠️ 本文件对 `./tool-definition` **一无所知**(连 type 都不取):那边要在
 * `DefinitionBundle` 里装 `PricingRule[]`,必须取本文件的值,两边互取就是一个
 * ESM 求值环,先被求值的那个模块会在 TDZ 上炸(而且只在生产打包时炸)。两边
 * 共用的闸门都在 `./definition-primitives` 那个叶子里。
 */
import { z } from 'zod';

import {
  DefinitionScalarSchema,
  identifier,
  nonNegativeInt,
  referenceId,
  type DefinitionScalar,
} from './definition-primitives';

export type PricingPredicate =
  | { op: 'eq'; dimension: string; value: DefinitionScalar }
  | { op: 'in'; dimension: string; values: DefinitionScalar[] }
  | { op: 'gte' | 'lte'; dimension: string; value: number }
  | { op: 'and'; predicates: PricingPredicate[] };

export type PricingFormula =
  | { kind: 'fixed'; credits: number }
  | { kind: 'rate'; creditsPerUnit: number; quantityDimension: string }
  | {
      kind: 'lookup';
      dimension: string;
      creditsByValue: Record<string, number>;
    };

export interface PricingRule {
  pricingVersion: string;
  ruleId: string;
  modelId: string;
  toolId: string;
  capability: string;
  priority: number;
  exclusiveGroup: string;
  when: PricingPredicate;
  formula: PricingFormula;
  rounding: 'ceil' | 'floor' | 'nearest';
}

/**
 * 谓词。递归,所以走 `z.lazy` + 显式类型标注 —— 没有标注 TS 推不出自引用类型,
 * `z.infer` 会塌成 any,类型钉子也就白钉了。
 */
export const PricingPredicateSchema: z.ZodType<PricingPredicate> = z.lazy(() =>
  z.discriminatedUnion('op', [
    z.object({
      op: z.literal('eq'),
      dimension: identifier(),
      value: DefinitionScalarSchema,
    }),
    z.object({
      op: z.literal('in'),
      dimension: identifier(),
      // 空集合恒假 —— 这种规则只会让人以为自己配了价,实际永远不命中。
      values: z.array(DefinitionScalarSchema).min(1),
    }),
    z.object({
      // 门限比的是数量维度(秒/张),整数即可;两个 op 同形,合成一支
      // (拆成两支会让 `z.infer` 与手写类型分叉)。
      op: z.enum(['gte', 'lte']),
      dimension: identifier(),
      value: z.number().int(),
    }),
    z.object({
      op: z.literal('and'),
      predicates: z.array(PricingPredicateSchema).min(1),
    }),
  ])
);

/**
 * 公式。这里**故意不写** `: z.ZodType<PricingFormula>` 标注 —— `ZodType` 的
 * Output 是协变的,漏掉一支照样能赋值成功,类型钉子就成了摆设;不标注,才由
 * 测试里的 `expectTypeOf(...).toEqualTypeOf` 真正比对。
 */
export const PricingFormulaSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), credits: nonNegativeInt() }),
  z.object({
    kind: z.literal('rate'),
    creditsPerUnit: nonNegativeInt(),
    quantityDimension: identifier(),
  }),
  z.object({
    kind: z.literal('lookup'),
    dimension: identifier(),
    // key 是维度的**取值**('720p'、'16:9'),不是标识符,不能套 id 正则。
    creditsByValue: z.record(z.string().min(1), nonNegativeInt()),
  }),
]);

/** 一条规则。同样不加 `z.ZodType` 标注,理由见上。 */
export const PricingRuleSchema = z.object({
  pricingVersion: z.string().min(1),
  ruleId: identifier(),
  // canonical 模型 id 带点是既成事实(kling-2.5 / gemini-3.1-flash-image),
  // 用比标识符宽一档的引用正则(仍禁空格、禁数字开头)。
  modelId: referenceId(),
  toolId: identifier(),
  capability: z.string().min(1),
  /**
   * 命中顺序。不设非负下限:排序语义由解释器定,契约只保证它是整数
   * —— 小数优先级会让「谁先命中」依赖浮点比较。
   */
  priority: z.number().int(),
  /** 互斥组:同组内只有优先级最高的一条生效。 */
  exclusiveGroup: z.string().min(1),
  when: PricingPredicateSchema,
  formula: PricingFormulaSchema,
  rounding: z.enum(['ceil', 'floor', 'nearest']),
});
