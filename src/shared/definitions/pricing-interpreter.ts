/**
 * 影子计价解释器 —— 把一组 `PricingRule`(纯数据决策表)在一组计价维度上求值
 * 成一个**整数积分报价**。
 *
 * 为什么必须是纯函数、纯整数:同一份规则要在两个进程里给出同一个数 —— 浏览器
 * 工作台每改一次参数就试算一次(用户看到的价),内核受理时在 v1 计价旁边再跑
 * 一遍做对账。任何一处用了浮点、或者「按数组顺序取第一条」,两边就会在某些输入
 * 上分叉,而分叉的表现是「用户看到 350,账上扣了 400」。
 *
 * 与 `./condition-expression` 同源的三条约束(总函数不抛 / 不做隐式转换 / 错误
 * 是返回值)见那个文件的头注,这里不重复。本文件额外守三条资金语义:
 *
 * ① **维度不在场是错,不是「谓词为假」**。判成假只会让优先级更低、通常也更便宜
 *   的兜底规则接管 —— 账面上一切正常,没有任何痕迹。所以只要一条候选规则(已经
 *   过了 模型/工具/能力/版本 那道闸)引用了不在场的维度,整次求值就报
 *   `PRICING_DIMENSION_INVALID`,哪怕另一条规则已经命中了。代价是「同一模型下
 *   所有规则用到的维度必须都在场」—— 这正是编译期要把 `pricingDimensions`
 *   声明全的原因。
 *
 * ② **只做整数乘法,每个操作数与乘积都过 `Number.isSafeInteger`**。积分按整数
 *   记账,越过 `2**53-1` 之后加一都加不动;越界宁可报错,也不出一个静默变形的价。
 *
 * ③ **选规则不看数组顺序**:先按 优先级降序 + ruleId 升序 排一份副本再走(库里
 *   `ORDER BY` 变一下不该改价),同优先级并列直接报 `PRICING_RULE_AMBIGUOUS` ——
 *   「先写的赢」会让两条都以为自己生效的规则一直共存到某天顺序变了才炸。
 *
 * 一期只出挂牌价:`discountCredits` 是字面量 `0`,会员与活动叠加(以及
 * `exclusiveGroup` 的分组语义)不在这一层。
 *
 * 本文件只 import 类型 —— 它要跟着工作台一起进浏览器包,不能碰 node/react。
 */
import type {
  PricingFormula,
  PricingPredicate,
  PricingRule,
} from '@/shared/contracts/pricing-rule';
import type { DefinitionScalar } from '@/shared/contracts/tool-definition';

export interface PricingContext {
  modelId: string;
  toolId: string;
  capability: string;
  pricingVersion: string;
  dimensions: Readonly<Record<string, DefinitionScalar>>;
}

export interface PriceQuote {
  pricingVersion: string;
  ruleId: string;
  listCredits: number;
  /** 一期恒 0。写成字面量类型 —— 二期加会员/活动时必须显式放宽,而不是悄悄变。 */
  discountCredits: 0;
  finalCredits: number;
  quantity: number;
  breakdown: Array<{ label: string; credits: number }>;
}

export type PricingResult =
  | { ok: true; quote: PriceQuote }
  | {
      ok: false;
      error: {
        code:
          | 'PRICING_RULE_NOT_FOUND'
          | 'PRICING_RULE_AMBIGUOUS'
          | 'PRICING_DIMENSION_INVALID';
        dimension?: string;
      };
    };

/** 失败分支的错误码 —— 从公开类型里推,免得同一个联合写两遍会漂。 */
type PricingErrorCode = Extract<PricingResult, { ok: false }>['error']['code'];

const failure = (
  code: PricingErrorCode,
  dimension?: string
): PricingResult => ({
  ok: false,
  /*
   * 只有「归因得到某个维度」的错才带 dimension,而且是**不存在这个键**而不是
   * `dimension: undefined`:这个对象会被内核序列化进影子观测日志,空键是噪音。
   * 归因规则:错在用户能改的维度值上(缺失/类型不对/不是安全整数/查不到价目行)
   * 就带上它,错在规则常量上就不带 —— 否则上游会把红框画在一个其实没毛病的
   * 控件上。
   */
  error: dimension === undefined ? { code } : { code, dimension },
});

/**
 * 只认自有键。`dimensions['constructor']` 走原型链会摸到一个函数 —— 那既不是
 * 「维度不在场」也不是一个 JSON 值,而维度名完全可能就叫 `constructor`
 * (契约的 id 正则放行它)。价目表 `creditsByValue` 同理。
 */
const ownValue = <T>(
  record: Readonly<Record<string, T>>,
  key: string
): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

/** 积分与数量都必须是「记得下账」的数:安全非负整数。 */
const isCountable = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0;

/** 谓词求值:命中与否,或者「这个维度没法用」。 */
type PredicateOutcome =
  | { ok: true; matched: boolean }
  | { ok: false; dimension?: string };

function evaluatePredicate(
  predicate: PricingPredicate,
  dimensions: Readonly<Record<string, DefinitionScalar>>
): PredicateOutcome {
  switch (predicate.op) {
    case 'eq': {
      const value = ownValue(dimensions, predicate.dimension);
      if (value === undefined)
        return { ok: false, dimension: predicate.dimension };
      /*
       * 严格相等,不做转换:`'5' === 5` 是不命中。跨类型在这里不报错(等值/集合
       * 都是白名单语义,不在名单里是正常结论)—— 一条都没命中会走到
       * `PRICING_RULE_NOT_FOUND`,受理方照样 fail closed。
       * (`typeof null === 'object'`,所以「两边都是 null」在这里自然相等。)
       */
      return { ok: true, matched: value === predicate.value };
    }

    case 'in': {
      const value = ownValue(dimensions, predicate.dimension);
      if (value === undefined)
        return { ok: false, dimension: predicate.dimension };
      // `some(===)` 而不是 `includes`:后者是 SameValueZero,会让 NaN 命中 NaN。
      return {
        ok: true,
        matched: predicate.values.some((candidate) => candidate === value),
      };
    }

    case 'gte':
    case 'lte': {
      const value = ownValue(dimensions, predicate.dimension);
      if (value === undefined)
        return { ok: false, dimension: predicate.dimension };
      /*
       * 门限只对真数字有意义。字符串数字('15')、NaN、±Infinity 一律报错而不是
       * 判假 —— 判假会让更便宜的兜底规则接管,而 '15' 恰恰是 fal 那种把时长
       * 序列化成字符串的方言最容易漏进来的东西。
       */
      if (typeof value !== 'number' || !Number.isFinite(value))
        return { ok: false, dimension: predicate.dimension };
      return {
        ok: true,
        matched:
          predicate.op === 'gte'
            ? value >= predicate.value
            : value <= predicate.value,
      };
    }

    case 'and': {
      /*
       * 不短路:先出现的**错**要盖过后面的真假。某一支已经判假就跳过其余的话,
       * 「引用了不在场的维度」这种写坏的规则会在恰好前一支为假的数据下永远查
       * 不出来,直到线上换一组参数才炸。有错时报**第一个**(位置靠前的先修)。
       */
      let firstFailure: PredicateOutcome | undefined;
      let matched = true;

      for (const child of predicate.predicates) {
        const outcome = evaluatePredicate(child, dimensions);
        if (!outcome.ok) {
          firstFailure ??= outcome;
          continue;
        }
        matched = matched && outcome.matched;
      }

      return firstFailure ?? { ok: true, matched };
    }

    default:
      /*
       * 契约之外的 op:下面这行是编译期的穷尽证明;运行时真漏进来(库里存的是
       * JSON,总有一天会有人手改)就当「算不出来」报,绝不当成命中。
       */
      predicate satisfies never;
      return { ok: false };
  }
}

/** 公式求值:一行明细所需的积分、数量与标签。 */
type FormulaOutcome = { credits: number; quantity: number; label: string };
type FormulaResult =
  | { ok: true; value: FormulaOutcome }
  | { ok: false; dimension?: string };

function evaluateFormula(
  formula: PricingFormula,
  dimensions: Readonly<Record<string, DefinitionScalar>>
): FormulaResult {
  switch (formula.kind) {
    case 'fixed':
      // 常量坏掉是**规则**写坏了,不是用户填错了维度 —— 不归因到任何维度。
      if (!isCountable(formula.credits)) return { ok: false };
      return {
        ok: true,
        value: { credits: formula.credits, quantity: 1, label: 'flat rate' },
      };

    case 'rate': {
      const quantity = ownValue(dimensions, formula.quantityDimension);
      if (
        quantity === undefined ||
        typeof quantity !== 'number' ||
        !isCountable(quantity)
      )
        return { ok: false, dimension: formula.quantityDimension };
      if (!isCountable(formula.creditsPerUnit)) return { ok: false };

      const credits = formula.creditsPerUnit * quantity;
      /*
       * 乘积也要过闸:两个安全整数相乘照样能越过 2**53-1,越过之后的误差是无声
       * 的 —— 那正是「差一笔对不上账」的来源。数量是用户能改的那一侧,所以越界
       * 归因到数量维度。
       */
      if (!isCountable(credits))
        return { ok: false, dimension: formula.quantityDimension };

      return {
        ok: true,
        value: {
          credits,
          quantity,
          label: `${formula.creditsPerUnit} credits × ${quantity} ${formula.quantityDimension}`,
        },
      };
    }

    case 'lookup': {
      const value = ownValue(dimensions, formula.dimension);
      if (value === undefined)
        return { ok: false, dimension: formula.dimension };

      // 价目表的键是维度的**取值**('720p'、'16:9'、4),统一按 JSON 标量取字面量。
      const key = String(value);
      const credits = ownValue(formula.creditsByValue, key);
      // 查不到就是查不到,没有「默认档」—— 默认档会让新上的分辨率悄悄按最低价卖。
      if (credits === undefined)
        return { ok: false, dimension: formula.dimension };
      if (!isCountable(credits)) return { ok: false };

      return {
        ok: true,
        value: { credits, quantity: 1, label: `${formula.dimension}=${key}` },
      };
    }

    default:
      formula satisfies never;
      return { ok: false };
  }
}

/**
 * 取整。一期的操作数全是整数,三档其实都是恒等 —— 但闸留在这里而不是省掉:
 * 二期的百分比折扣会让它真的动起来,那时改的是这一个函数,而不是四处的调用点。
 */
function applyRounding(
  credits: number,
  rounding: PricingRule['rounding']
): number {
  switch (rounding) {
    case 'ceil':
      return Math.ceil(credits);
    case 'floor':
      return Math.floor(credits);
    case 'nearest':
      return Math.round(credits);
    default:
      rounding satisfies never;
      // 未知档位当「算不出来」,由调用点的整数闸拦下(fail closed)。
      return Number.NaN;
  }
}

export function evaluatePricing(
  rules: readonly PricingRule[],
  context: PricingContext
): PricingResult {
  // 排一份副本再走(不动调用方的数组):选哪条规则、以及报错指向哪个维度,都
  // 不该看调用方给的顺序。ruleId 是次序里最后一道决定性因素。
  const candidates = rules
    .filter(
      (rule) =>
        rule.modelId === context.modelId &&
        rule.toolId === context.toolId &&
        rule.capability === context.capability &&
        rule.pricingVersion === context.pricingVersion
    )
    .sort((left, right) => {
      if (left.priority !== right.priority)
        return right.priority - left.priority;
      // 按码元比,不用 `localeCompare` —— 后者的结果跟运行环境的 ICU/区域设置
      // 有关,浏览器与 Node 上排出不同顺序的话,同一份规则会在两处报出不同的
      // 维度名(价钱一样,但对账时看着像两回事)。
      if (left.ruleId < right.ruleId) return -1;
      return left.ruleId > right.ruleId ? 1 : 0;
    });

  const matched: PricingRule[] = [];
  for (const rule of candidates) {
    const outcome = evaluatePredicate(rule.when, context.dimensions);
    // 不 break、也不「已经有命中就忽略后面的错」:错要盖过命中。见头注 ①。
    if (!outcome.ok)
      return failure('PRICING_DIMENSION_INVALID', outcome.dimension);
    if (outcome.matched) matched.push(rule);
  }

  const winner = matched[0];
  if (winner === undefined) return failure('PRICING_RULE_NOT_FOUND');
  if (matched.filter((rule) => rule.priority === winner.priority).length > 1)
    return failure('PRICING_RULE_AMBIGUOUS');

  const formula = evaluateFormula(winner.formula, context.dimensions);
  if (!formula.ok)
    return failure('PRICING_DIMENSION_INVALID', formula.dimension);

  const credits = applyRounding(formula.value.credits, winner.rounding);
  if (!isCountable(credits)) return failure('PRICING_DIMENSION_INVALID');

  return {
    ok: true,
    quote: {
      pricingVersion: winner.pricingVersion,
      ruleId: winner.ruleId,
      listCredits: credits,
      discountCredits: 0,
      finalCredits: credits,
      quantity: formula.value.quantity,
      breakdown: [{ label: formula.value.label, credits }],
    },
  };
}
