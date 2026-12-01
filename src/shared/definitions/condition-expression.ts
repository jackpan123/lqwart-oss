/**
 * 条件表达式解释器 —— 把 `ConditionExpr` 这棵 JSON 树在一组字段值上求值成真假。
 *
 * 三条设计约束,后面 11 个任务都靠它们:
 *
 * ① **总函数**:任何输入都返回一个结果,绝不抛。这不是洁癖 —— 同一个函数
 *   在浏览器里被表单 reducer 每次按键调一遍,一次异常就是整块面板白屏;在
 *   编译器里被批量调用,一次异常就是整份 bundle 编不出来。所以「错」是
 *   `{ ok: false, error }` 这种**值**,调用方能挑着处理。
 *
 * ② **不求值、不转换**:没有 `eval`/`new Function`,没有从字符串走属性链
 *   (`a[b][c]`),没有 `==` 与 `Number(x)`。表达式只能是契约里枚举的那几个 op,
 *   一律用判别联合 `switch` 分派。`'5' >= 5` 在这里是类型不匹配而不是 true ——
 *   表单值里字符串数字混着塞是常态,悄悄转换会让能力路由与价格一起算错,而且
 *   错得没有任何痕迹。
 *
 * ③ **错误带 JSON 指针**:`path` 指到出错的那个操作数(`/args/1/left`),根表
 *   达式自己出错时是根指针 `''`。下游要靠它把红框画在正确的控件上、把编译错误
 *   指到定义 JSON 的正确位置。
 *
 * 本文件只 import 类型:它要跟着表单 reducer 一起进浏览器包,不能碰 node/react。
 */
import type {
  ConditionExpr,
  ConditionValue,
  DefinitionScalar,
  DefinitionValue,
} from '@/shared/contracts/tool-definition';

export type ExpressionResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      error: {
        code: 'FIELD_VALUE_MISSING' | 'EXPRESSION_TYPE_MISMATCH';
        path: string;
      };
    };

/** 失败分支的错误形状 —— 从公开类型里推出来,免得同一个联合写两遍会漂。 */
type ExpressionErrorCode = Extract<
  ExpressionResult<never>,
  { ok: false }
>['error']['code'];

const failure = (
  code: ExpressionErrorCode,
  path: string
): ExpressionResult<never> => ({ ok: false, error: { code, path } });

/**
 * 只认自有键。`values['toString']` 走原型链会摸到一个函数 —— 那既不是「缺值」
 * 也不是 JSON 值,而 fieldId 完全可能就叫 `constructor`(契约的 id 正则放行它)。
 */
const ownValue = <T>(
  record: Readonly<Record<string, T>>,
  key: string
): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

const isScalar = (
  value: DefinitionValue | undefined
): value is DefinitionScalar =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean';

/** 取一个操作数的值。`count` 在这里就折成数字,上层只面对 JSON 值。 */
function resolveConditionValue(
  value: ConditionValue,
  values: Readonly<Record<string, DefinitionValue>>,
  path: string
): ExpressionResult<DefinitionValue> {
  switch (value.kind) {
    case 'literal':
      return { ok: true, value: value.value };
    case 'field': {
      const raw = ownValue(values, value.fieldId);
      // null 是「用户显式留空」,是一个真值;undefined 才是「这个字段不在场」。
      return raw === undefined
        ? failure('FIELD_VALUE_MISSING', path)
        : { ok: true, value: raw };
    }
    case 'count': {
      const raw = ownValue(values, value.fieldId);
      if (raw === undefined) return failure('FIELD_VALUE_MISSING', path);
      if (!Array.isArray(raw)) return failure('EXPRESSION_TYPE_MISMATCH', path);
      return { ok: true, value: raw.length };
    }
    default:
      // 契约之外的 kind:下面这行是编译期的穷尽证明;运行时真漏进来(库里存
      // 的是 JSON,总有一天会有人手改)就当类型不匹配报,而不是抛。
      value satisfies never;
      return failure('EXPRESSION_TYPE_MISMATCH', path);
  }
}

export function evaluateCondition(
  expression: ConditionExpr,
  values: Readonly<Record<string, DefinitionValue>>
): ExpressionResult<boolean> {
  return evaluate(expression, values, '');
}

function evaluate(
  expression: ConditionExpr,
  values: Readonly<Record<string, DefinitionValue>>,
  path: string
): ExpressionResult<boolean> {
  switch (expression.op) {
    case 'eq': {
      const left = resolveConditionValue(
        expression.left,
        values,
        `${path}/left`
      );
      if (!left.ok) return left;
      if (!isScalar(left.value))
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/left`);

      const right = resolveConditionValue(
        expression.right,
        values,
        `${path}/right`
      );
      if (!right.ok) return right;
      if (!isScalar(right.value))
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/right`);

      // 跨类型比较报错而不是恒假:`'5' === 5` 判成 false 会让人以为规则生效了,
      // 实际上那条规则永远不命中。报出来才能在编译期被改掉。
      // (`typeof null === 'object'`,所以「两边都是 null」在这里自然相等。)
      if (typeof left.value !== typeof right.value)
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/right`);

      return { ok: true, value: left.value === right.value };
    }

    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      // 严格从左到右:每个操作数「取值 + 判类型」一次做完,左边先错就报左边。
      const left = resolveConditionValue(
        expression.left,
        values,
        `${path}/left`
      );
      if (!left.ok) return left;
      if (typeof left.value !== 'number')
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/left`);

      const right = resolveConditionValue(
        expression.right,
        values,
        `${path}/right`
      );
      if (!right.ok) return right;
      if (typeof right.value !== 'number')
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/right`);

      const leftNumber = left.value;
      const rightNumber = right.value;
      switch (expression.op) {
        case 'gt':
          return { ok: true, value: leftNumber > rightNumber };
        case 'gte':
          return { ok: true, value: leftNumber >= rightNumber };
        case 'lt':
          return { ok: true, value: leftNumber < rightNumber };
        // 外层 case 已把 op 收窄到这四个,`default` 就是 'lte'。
        default:
          return { ok: true, value: leftNumber <= rightNumber };
      }
    }

    case 'in': {
      const resolved = resolveConditionValue(
        expression.value,
        values,
        `${path}/value`
      );
      if (!resolved.ok) return resolved;
      if (!isScalar(resolved.value))
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/value`);

      const needle = resolved.value;
      // `some(===)` 而不是 `includes`:后者是 SameValueZero,会让 NaN 命中 NaN。
      // 契约层已经拒了 NaN,这里不给它第二条路。类型不同就是不命中,不报错 ——
      // 集合是「白名单」语义,不在名单里是正常结论。
      return {
        ok: true,
        value: expression.set.some((candidate) => candidate === needle),
      };
    }

    case 'and':
    case 'or': {
      /*
       * 不短路。`and` 的第一支已经假、`or` 的第一支已经真,后面那几支照样求值:
       * 这个解释器同时被编译器用来做静态检查,短路会让写坏的分支在「恰好前一支
       * 决定了结果」的数据下永远查不出来,直到线上换一组值才炸。
       * 有错时返回**第一个**子错误(位置靠前的那个先修)。
       */
      let firstError: ExpressionResult<boolean> | undefined;
      let matched = expression.op === 'and';

      for (const [index, arg] of expression.args.entries()) {
        const result = evaluate(arg, values, `${path}/args/${index}`);
        if (!result.ok) {
          firstError ??= result;
          continue;
        }
        matched =
          expression.op === 'and'
            ? matched && result.value
            : matched || result.value;
      }

      return firstError ?? { ok: true, value: matched };
    }

    case 'not': {
      // 子表达式恒为布尔(整个求值器的返回类型就是布尔),不必再判类型。
      const result = evaluate(expression.arg, values, `${path}/arg`);
      return result.ok ? { ok: true, value: !result.value } : result;
    }

    default:
      expression satisfies never;
      return failure('EXPRESSION_TYPE_MISMATCH', path);
  }
}

/**
 * 这棵条件树引用到的全部 fieldId(去重,按首次出现排序)。
 *
 * 编译器用它连 visibleWhen/enabledWhen 的依赖图(查悬空引用与环),前端表单用它
 * 决定「哪个字段变了要重算哪些条件」。返回 Set 而不是数组:调用方基本都是在做
 * 「有没有」判断,数组会让那件事变成 O(n²)。
 */
export function collectConditionFieldIds(
  expression: ConditionExpr
): ReadonlySet<string> {
  const fieldIds = new Set<string>();
  collectInto(expression, fieldIds);
  return fieldIds;
}

function collectInto(expression: ConditionExpr, into: Set<string>): void {
  switch (expression.op) {
    case 'eq':
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      collectValueInto(expression.left, into);
      collectValueInto(expression.right, into);
      return;
    case 'in':
      collectValueInto(expression.value, into);
      return;
    case 'and':
    case 'or':
      for (const arg of expression.args) collectInto(arg, into);
      return;
    case 'not':
      collectInto(expression.arg, into);
      return;
    default:
      expression satisfies never;
  }
}

function collectValueInto(value: ConditionValue, into: Set<string>): void {
  switch (value.kind) {
    case 'literal':
      return;
    case 'field':
    case 'count':
      into.add(value.fieldId);
      return;
    default:
      value satisfies never;
  }
}
