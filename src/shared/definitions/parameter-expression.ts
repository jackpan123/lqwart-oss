/**
 * 取参表达式解释器 —— 把 `ParamExpression` 在「字段值 + 模型常量 + 档位集合」
 * 上求值成一个 JSON 值,供编译器降成中立命令、供影子计价取计价维度的输入。
 *
 * 与条件解释器同源的三条约束(总函数 / 不求值不转换 / 错误带 JSON 指针)见
 * `./condition-expression` 顶部,这里不重复。本文件额外要守的是两条**资金语义**:
 *
 * - `undefined` 与 `null` 不是一回事。`undefined` = 这个键整个不送(下游
 *   `omitIfUndefined` 的判据),`null` = 显式送一个空值。混起来会让「不指定
 *   seed」变成「seed=null」,有的端点认,有的端点 422。
 *
 * - `allowed-or-first` / `allowed-or-omit` 是**档位收口**,不是提示:值越界时
 *   必须回落首档或整键省略,绝不能把越界值原样透出去。契约文件里那句注释说得
 *   很直白 —— 端点枚举外的值是 422 终态失败,而那一单用户已经付过钱了。
 *
 * 只 import 类型与同目录的条件解释器:这一支同样要进浏览器包(影子计价面板)。
 */
import type {
  DefinitionScalar,
  DefinitionValue,
  ParamExpression,
} from '@/shared/contracts/tool-definition';

import {
  evaluateCondition,
  type ExpressionResult,
} from './condition-expression';

/** 两支解释器共用一种结果形状 —— 调用方只认一个 `ok` 判别式。 */
export type { ExpressionResult };

type ExpressionErrorCode = Extract<
  ExpressionResult<never>,
  { ok: false }
>['error']['code'];

/** 求值上下文。字段值来自表单,modelValues/optionSets 来自 ModelDefinition。 */
interface ParameterContext {
  values: Readonly<Record<string, DefinitionValue>>;
  modelValues: Readonly<Record<string, DefinitionValue>>;
  optionSets: Readonly<Record<string, readonly DefinitionScalar[]>>;
}

const failure = (
  code: ExpressionErrorCode,
  path: string
): ExpressionResult<never> => ({ ok: false, error: { code, path } });

/*
 * 下面两个小工具在 `./condition-expression` 里也有一份。刻意不共享:那个文件的
 * 公开面按任务书只有三个名字,为了省十行就多导出两个内部件,等于把「哪些是契约」
 * 这件事弄糊。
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

export function evaluateParameterExpression(
  expression: ParamExpression,
  context: ParameterContext
): ExpressionResult<DefinitionValue | undefined> {
  return evaluate(expression, context, '');
}

function evaluate(
  expression: ParamExpression,
  context: ParameterContext,
  path: string
): ExpressionResult<DefinitionValue | undefined> {
  switch (expression.op) {
    case 'literal':
      return { ok: true, value: expression.value };

    case 'field': {
      const raw = ownValue(context.values, expression.fieldId);
      return raw === undefined
        ? failure('FIELD_VALUE_MISSING', path)
        : { ok: true, value: raw };
    }

    case 'model-value': {
      const raw = ownValue(context.modelValues, expression.key);
      return raw === undefined
        ? failure('FIELD_VALUE_MISSING', path)
        : { ok: true, value: raw };
    }

    case 'first': {
      const inner = evaluate(expression.value, context, `${path}/value`);
      if (!inner.ok) return inner;
      if (!Array.isArray(inner.value))
        return failure('EXPRESSION_TYPE_MISMATCH', `${path}/value`);
      // 空数组不是错误:「没传参考图」是一个正常状态,取首项的结果就是「没有」。
      return {
        ok: true,
        value: inner.value.length > 0 ? inner.value[0] : undefined,
      };
    }

    case 'coalesce': {
      /*
       * 回落链:第一个既不是 undefined 也不是 null 的值胜出。0 / '' / false 是
       * 真值,必须留下 —— 用 `??` 的语义而不是 `||`,后者会把「0 张」吃成默认值。
       * 命中即停,后面的分支不再求值(回落链本来就是短路语义);求值到的分支
       * 出错则整体失败,不把错误当成「这一支没值」偷偷跳过 —— 那才是把编译期
       * 就能发现的写错悄悄带到线上。
       */
      for (const [index, candidate] of expression.values.entries()) {
        const inner = evaluate(candidate, context, `${path}/values/${index}`);
        if (!inner.ok) return inner;
        if (inner.value !== undefined && inner.value !== null)
          return { ok: true, value: inner.value };
      }
      return { ok: true, value: undefined };
    }

    case 'min': {
      // 典型用途:min(用户要的张数, 模型 maxImages)。非数字一律报错,不猜。
      let smallest: number | undefined;
      for (const [index, candidate] of expression.values.entries()) {
        const inner = evaluate(candidate, context, `${path}/values/${index}`);
        if (!inner.ok) return inner;
        if (typeof inner.value !== 'number')
          return failure('EXPRESSION_TYPE_MISMATCH', `${path}/values/${index}`);
        if (smallest === undefined || inner.value < smallest)
          smallest = inner.value;
      }
      return { ok: true, value: smallest };
    }

    case 'allowed-or-first':
    case 'allowed-or-omit': {
      const inner = evaluate(expression.value, context, `${path}/value`);
      if (!inner.ok) return inner;

      const options = ownValue(context.optionSets, expression.optionSet);
      // 档位集合名写错 = 定义写坏了,不是「值不在档位里」。必须报,否则会静默
      // 回落成 undefined,表现为「这个参数怎么永远不生效」。
      if (options === undefined)
        return failure('FIELD_VALUE_MISSING', `${path}/optionSet`);

      const candidate = inner.value;
      if (
        isScalar(candidate) &&
        options.some((option) => option === candidate)
      ) {
        return { ok: true, value: candidate };
      }

      // 越界(含非标量:数组/对象根本不可能是一个档位)。
      if (expression.op === 'allowed-or-omit')
        return { ok: true, value: undefined };
      // 空档位集合应当在契约/编译期就被挡掉;真漏进来也不抛,按「没有首档可
      // 回落」处理成整键省略。
      return { ok: true, value: options.length > 0 ? options[0] : undefined };
    }

    case 'if': {
      const when = evaluateCondition(expression.when, context.values);
      // 条件树自己的指针是从根 `''` 起算的,接到 `/when` 后面才是这棵取参树里
      // 的绝对位置。
      if (!when.ok)
        return failure(when.error.code, `${path}/when${when.error.path}`);
      if (when.value) return evaluate(expression.then, context, `${path}/then`);
      if (expression.else === undefined) return { ok: true, value: undefined };
      return evaluate(expression.else, context, `${path}/else`);
    }

    default:
      // 编译期穷尽证明;运行时真漏进来按类型不匹配报,不抛。
      expression satisfies never;
      return failure('EXPRESSION_TYPE_MISMATCH', path);
  }
}
