/**
 * 取参表达式解释器 —— 行为冻结测试。
 *
 * 这一支把「表单里的字段值」降成「供应商参数值」,编译器和影子计价都用它。
 * 它比条件解释器更危险的地方在于:算错了不报错,只是**送出一个端点不认的值**
 * —— 那是 422 终态失败,而那一单用户已经付过钱了(契约文件里写死的那条注释)。
 * 所以这里逐 op 钉三件事:
 * ① 档位收口(`allowed-or-first` / `allowed-or-omit`)在值越界时**必须**回落
 *   或整键省略,不许把越界值原样透出去;
 * ② `undefined`(整键省略)与 `null`(显式空值)是两回事 —— `coalesce` 只跳过
 *   这两者,别的假值(0 / '' / false)是真值必须留下;
 * ③ 错误是返回值,且 `path` 指到出错的那个子表达式(`/values/1/value`)。
 */
import { describe, expect, it } from 'vitest';

import type {
  DefinitionScalar,
  DefinitionValue,
} from '@/shared/contracts/tool-definition';
import { evaluateParameterExpression } from '@/shared/definitions/parameter-expression';

const CONTEXT: {
  values: Readonly<Record<string, DefinitionValue>>;
  modelValues: Readonly<Record<string, DefinitionValue>>;
  optionSets: Readonly<Record<string, readonly DefinitionScalar[]>>;
} = {
  values: {
    prompt: 'a cat riding a bike',
    duration: 5,
    imageCount: 8,
    aspectRatio: '16:9',
    seed: null,
    hd: false,
    referenceImages: [
      { url: 'https://media.example.com/a.png' },
      { url: 'https://media.example.com/b.png' },
    ],
    emptyImages: [],
  },
  modelValues: {
    maxImages: 4,
    defaultAspectRatio: '1:1',
    endpoint: { path: 'fal-ai/flux/dev' },
  },
  optionSets: {
    durations: [5, 10],
    aspectRatios: ['1:1', '16:9', '9:16'],
  },
};

const missing = (path: string) => ({
  ok: false,
  error: { code: 'FIELD_VALUE_MISSING', path },
});

const mismatch = (path: string) => ({
  ok: false,
  error: { code: 'EXPRESSION_TYPE_MISMATCH', path },
});

describe('evaluateParameterExpression / literal · field · model-value', () => {
  it('returns literals unchanged, including arrays and objects', () => {
    expect(
      evaluateParameterExpression({ op: 'literal', value: 'jpeg' }, CONTEXT)
    ).toEqual({ ok: true, value: 'jpeg' });
    expect(
      evaluateParameterExpression({ op: 'literal', value: null }, CONTEXT)
    ).toEqual({ ok: true, value: null });
    expect(
      evaluateParameterExpression(
        { op: 'literal', value: { size: { width: 1024, height: 1024 } } },
        CONTEXT
      )
    ).toEqual({ ok: true, value: { size: { width: 1024, height: 1024 } } });
  });

  it('reads field values, including a present null and a present false', () => {
    expect(
      evaluateParameterExpression({ op: 'field', fieldId: 'prompt' }, CONTEXT)
    ).toEqual({ ok: true, value: 'a cat riding a bike' });
    expect(
      evaluateParameterExpression({ op: 'field', fieldId: 'seed' }, CONTEXT)
    ).toEqual({ ok: true, value: null });
    expect(
      evaluateParameterExpression({ op: 'field', fieldId: 'hd' }, CONTEXT)
    ).toEqual({ ok: true, value: false });
    expect(
      evaluateParameterExpression(
        { op: 'field', fieldId: 'referenceImages' },
        CONTEXT
      )
    ).toEqual({
      ok: true,
      value: [
        { url: 'https://media.example.com/a.png' },
        { url: 'https://media.example.com/b.png' },
      ],
    });
  });

  /** 根表达式自己错了,指针就是根指针 `''` —— 不是 `'/'`,也不是省略。 */
  it('reports a missing field at the root pointer', () => {
    expect(
      evaluateParameterExpression({ op: 'field', fieldId: 'nope' }, CONTEXT)
    ).toEqual(missing(''));
  });

  it('reads model values and reports a missing key', () => {
    expect(
      evaluateParameterExpression(
        { op: 'model-value', key: 'maxImages' },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 4 });
    expect(
      evaluateParameterExpression(
        { op: 'model-value', key: 'endpoint' },
        CONTEXT
      )
    ).toEqual({ ok: true, value: { path: 'fal-ai/flux/dev' } });
    expect(
      evaluateParameterExpression({ op: 'model-value', key: 'nope' }, CONTEXT)
    ).toEqual(missing(''));
  });

  /** 键只查自有属性:`toString` 走原型链摸到的是函数,不是模型常量。 */
  it('does not read inherited properties off values or modelValues', () => {
    expect(
      evaluateParameterExpression({ op: 'field', fieldId: 'toString' }, CONTEXT)
    ).toEqual(missing(''));
    expect(
      evaluateParameterExpression(
        { op: 'model-value', key: 'constructor' },
        CONTEXT
      )
    ).toEqual(missing(''));
  });
});

describe('evaluateParameterExpression / first', () => {
  it('takes the first array item', () => {
    expect(
      evaluateParameterExpression(
        { op: 'first', value: { op: 'field', fieldId: 'referenceImages' } },
        CONTEXT
      )
    ).toEqual({ ok: true, value: { url: 'https://media.example.com/a.png' } });
  });

  it('yields undefined for an empty array', () => {
    expect(
      evaluateParameterExpression(
        { op: 'first', value: { op: 'field', fieldId: 'emptyImages' } },
        CONTEXT
      )
    ).toEqual({ ok: true, value: undefined });
  });

  it('rejects a non-array inner value', () => {
    expect(
      evaluateParameterExpression(
        { op: 'first', value: { op: 'field', fieldId: 'prompt' } },
        CONTEXT
      )
    ).toEqual(mismatch('/value'));
  });

  it('propagates an inner error under /value', () => {
    expect(
      evaluateParameterExpression(
        { op: 'first', value: { op: 'field', fieldId: 'nope' } },
        CONTEXT
      )
    ).toEqual(missing('/value'));
  });
});

describe('evaluateParameterExpression / coalesce', () => {
  it('returns the first value that is neither undefined nor null', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            { op: 'field', fieldId: 'seed' },
            { op: 'field', fieldId: 'aspectRatio' },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: '16:9' });

    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            { op: 'field', fieldId: 'prompt' },
            { op: 'literal', value: 'fallback' },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 'a cat riding a bike' });
  });

  /** 0 / '' / false 是**真值**,不能跟「没有」混为一谈。 */
  it('keeps falsy but present values', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            { op: 'field', fieldId: 'hd' },
            { op: 'literal', value: true },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: false });
  });

  it('skips an omitted branch and falls through to the next', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            {
              op: 'allowed-or-omit',
              value: { op: 'literal', value: 99 },
              optionSet: 'durations',
            },
            { op: 'literal', value: 10 },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 10 });
  });

  it('yields undefined when every branch is undefined or null', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            { op: 'field', fieldId: 'seed' },
            { op: 'literal', value: null },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: undefined });
  });

  it('propagates a branch error under /values/<index>', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            { op: 'field', fieldId: 'prompt' },
            { op: 'field', fieldId: 'nope' },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 'a cat riding a bike' });

    expect(
      evaluateParameterExpression(
        {
          op: 'coalesce',
          values: [
            { op: 'field', fieldId: 'nope' },
            { op: 'literal', value: 'fallback' },
          ],
        },
        CONTEXT
      )
    ).toEqual(missing('/values/0'));
  });
});

describe('evaluateParameterExpression / min', () => {
  it('takes the smallest number', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'min',
          values: [
            { op: 'field', fieldId: 'imageCount' },
            { op: 'model-value', key: 'maxImages' },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 4 });

    expect(
      evaluateParameterExpression(
        {
          op: 'min',
          values: [
            { op: 'literal', value: 12 },
            { op: 'field', fieldId: 'duration' },
            { op: 'literal', value: 8 },
          ],
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 5 });

    expect(
      evaluateParameterExpression(
        { op: 'min', values: [{ op: 'literal', value: 3 }] },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 3 });
  });

  it('rejects a non-numeric branch at its own pointer', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'min',
          values: [
            { op: 'literal', value: 3 },
            { op: 'field', fieldId: 'aspectRatio' },
          ],
        },
        CONTEXT
      )
    ).toEqual(mismatch('/values/1'));
  });

  it('propagates a branch error under /values/<index>', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'min',
          values: [
            { op: 'literal', value: 3 },
            { op: 'model-value', key: 'nope' },
          ],
        },
        CONTEXT
      )
    ).toEqual(missing('/values/1'));
  });
});

describe('evaluateParameterExpression / allowed-or-first', () => {
  it('falls back to the first declared option', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'duration' },
          optionSet: 'durations',
        },
        {
          values: { duration: 99 },
          modelValues: {},
          optionSets: { durations: [5, 10] },
        }
      )
    ).toEqual({ ok: true, value: 5 });
  });

  it('passes an allowed value through', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'aspectRatio' },
          optionSet: 'aspectRatios',
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: '16:9' });
  });

  /** 类型不同就是不在档位里 —— '5' 不认作 5,否则又是一个 422。 */
  it('does not coerce when checking membership', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'literal', value: '5' },
          optionSet: 'durations',
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 5 });
  });

  it('falls back when the value is not a scalar at all', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'referenceImages' },
          optionSet: 'aspectRatios',
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: '1:1' });
  });

  it('reports an unknown option set at /optionSet', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'duration' },
          optionSet: 'nope',
        },
        CONTEXT
      )
    ).toEqual(missing('/optionSet'));
  });

  it('propagates an inner error under /value', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'nope' },
          optionSet: 'durations',
        },
        CONTEXT
      )
    ).toEqual(missing('/value'));
  });

  /**
   * 空档位集合在契约层就该被挡掉,这里只钉「真漏进来也不炸」:
   * 没有首档可回落 = 整键省略,而不是抛异常或送一个 undefined 进 JSON。
   */
  it('stays total when an option set is empty', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-first',
          value: { op: 'literal', value: 5 },
          optionSet: 'empty',
        },
        { values: {}, modelValues: {}, optionSets: { empty: [] } }
      )
    ).toEqual({ ok: true, value: undefined });
  });
});

describe('evaluateParameterExpression / allowed-or-omit', () => {
  it('passes an allowed value through', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-omit',
          value: { op: 'field', fieldId: 'duration' },
          optionSet: 'durations',
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 5 });
  });

  it('omits the key when the value is out of the option set', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-omit',
          value: { op: 'literal', value: '4:3' },
          optionSet: 'aspectRatios',
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: undefined });
  });

  it('reports an unknown option set at /optionSet', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'allowed-or-omit',
          value: { op: 'literal', value: 5 },
          optionSet: 'nope',
        },
        CONTEXT
      )
    ).toEqual(missing('/optionSet'));
  });
});

describe('evaluateParameterExpression / if', () => {
  const hasReference = {
    op: 'gt',
    left: { kind: 'count', fieldId: 'referenceImages' },
    right: { kind: 'literal', value: 0 },
  } as const;

  it('takes the then branch when the condition holds', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: hasReference,
          then: { op: 'literal', value: 'image-to-image' },
          else: { op: 'literal', value: 'text-to-image' },
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 'image-to-image' });
  });

  it('takes the else branch when the condition fails', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: {
            op: 'gt',
            left: { kind: 'count', fieldId: 'emptyImages' },
            right: { kind: 'literal', value: 0 },
          },
          then: { op: 'literal', value: 'image-to-image' },
          else: { op: 'literal', value: 'text-to-image' },
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: 'text-to-image' });
  });

  it('yields undefined when the condition fails and there is no else', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: {
            op: 'gt',
            left: { kind: 'count', fieldId: 'emptyImages' },
            right: { kind: 'literal', value: 0 },
          },
          then: { op: 'field', fieldId: 'referenceImages' },
        },
        CONTEXT
      )
    ).toEqual({ ok: true, value: undefined });
  });

  /** 条件里的错误指针要接在 `/when` 后面,不能从 `''` 重新开始。 */
  it('prefixes a condition error with /when', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: {
            op: 'gte',
            left: { kind: 'field', fieldId: 'aspectRatio' },
            right: { kind: 'literal', value: 1 },
          },
          then: { op: 'literal', value: 'x' },
        },
        CONTEXT
      )
    ).toEqual(mismatch('/when/left'));

    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: {
            op: 'and',
            args: [
              hasReference,
              {
                op: 'eq',
                left: { kind: 'field', fieldId: 'nope' },
                right: { kind: 'literal', value: 1 },
              },
            ],
          },
          then: { op: 'literal', value: 'x' },
        },
        CONTEXT
      )
    ).toEqual(missing('/when/args/1/left'));
  });

  it('propagates branch errors under /then and /else', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: hasReference,
          then: { op: 'field', fieldId: 'nope' },
          else: { op: 'literal', value: 'x' },
        },
        CONTEXT
      )
    ).toEqual(missing('/then'));

    expect(
      evaluateParameterExpression(
        {
          op: 'if',
          when: {
            op: 'gt',
            left: { kind: 'count', fieldId: 'emptyImages' },
            right: { kind: 'literal', value: 0 },
          },
          then: { op: 'literal', value: 'x' },
          else: { op: 'model-value', key: 'nope' },
        },
        CONTEXT
      )
    ).toEqual(missing('/else'));
  });
});

describe('evaluateParameterExpression / totality', () => {
  it('composes pointers through deep nesting', () => {
    expect(
      evaluateParameterExpression(
        {
          op: 'min',
          values: [
            { op: 'literal', value: 1 },
            {
              op: 'first',
              value: {
                op: 'coalesce',
                values: [{ op: 'field', fieldId: 'nope' }],
              },
            },
          ],
        },
        CONTEXT
      )
    ).toEqual(missing('/values/1/value/values/0'));
  });

  it('never throws on an empty context', () => {
    expect(() =>
      evaluateParameterExpression(
        {
          op: 'if',
          when: {
            op: 'eq',
            left: { kind: 'field', fieldId: 'nope' },
            right: { kind: 'literal', value: 1 },
          },
          then: {
            op: 'allowed-or-first',
            value: { op: 'model-value', key: 'nope' },
            optionSet: 'nope',
          },
        },
        { values: {}, modelValues: {}, optionSets: {} }
      )
    ).not.toThrow();
  });
});
