/**
 * 条件表达式解释器 —— 行为冻结测试。
 *
 * 这个解释器有两个消费方,而且它们对「错」的容忍度完全不同:编译器在构建期跑
 * 它做可达性/环检查(错了要能精确指到是哪一支写坏了),浏览器端的表单 reducer
 * 每次按键都跑它算 visibleWhen/enabledWhen(错了绝不能把面板炸掉)。所以这里
 * 钉的不只是「真假算得对」,还有三件同等重要的事:
 * ① 错误是**返回值**不是异常 —— 每个失败用例都断言返回的整个对象;
 * ② 错误的 `path` 是 JSON 指针,指到**出错的那个操作数**(`/args/1/left`),
 *   路径漂了下游就没法把红框画在正确的控件上;
 *   数字混着塞」的表单值一旦被悄悄转换,价格与能力路由会一起算错。
 */
import { describe, expect, it } from 'vitest';

import type {
  ConditionExpr,
  DefinitionValue,
} from '@/shared/contracts/tool-definition';
import {
  collectConditionFieldIds,
  evaluateCondition,
} from '@/shared/definitions/condition-expression';

/** 按真实表单值写,不用 a/b 占位:数组/对象/null 三种「非标量」都要在场。 */
const VALUES: Readonly<Record<string, DefinitionValue>> = {
  mode: 'text-to-image',
  duration: 5,
  durationText: '5',
  imageCount: 2,
  hd: true,
  seed: null,
  referenceImages: [{ url: 'https://media.example.com/a.png' }],
  emptyImages: [],
  meta: { url: 'https://media.example.com/a.png' },
};

const truthy = { ok: true, value: true };
const falsy = { ok: true, value: false };

const missing = (path: string) => ({
  ok: false,
  error: { code: 'FIELD_VALUE_MISSING', path },
});

const mismatch = (path: string) => ({
  ok: false,
  error: { code: 'EXPRESSION_TYPE_MISMATCH', path },
});

describe('evaluateCondition / eq', () => {
  it('compares equal scalars of the same type', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'mode' },
          right: { kind: 'literal', value: 'text-to-image' },
        },
        VALUES
      )
    ).toEqual(truthy);

    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'duration' },
          right: { kind: 'literal', value: 5 },
        },
        VALUES
      )
    ).toEqual(truthy);

    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'hd' },
          right: { kind: 'literal', value: true },
        },
        VALUES
      )
    ).toEqual(truthy);
  });

  it('returns false for unequal scalars of the same type', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'mode' },
          right: { kind: 'literal', value: 'image-to-image' },
        },
        VALUES
      )
    ).toEqual(falsy);
  });

  it('treats a present null as a value, not as a missing field', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'seed' },
          right: { kind: 'literal', value: null },
        },
        VALUES
      )
    ).toEqual(truthy);
  });

  it('rejects cross-type comparison instead of coercing', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'durationText' },
          right: { kind: 'literal', value: 5 },
        },
        VALUES
      )
    ).toEqual(mismatch('/right'));

    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'seed' },
          right: { kind: 'literal', value: 'none' },
        },
        VALUES
      )
    ).toEqual(mismatch('/right'));
  });

  it('rejects arrays and objects on either side', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'referenceImages' },
          right: { kind: 'literal', value: 'x' },
        },
        VALUES
      )
    ).toEqual(mismatch('/left'));

    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'literal', value: 'x' },
          right: { kind: 'field', fieldId: 'meta' },
        },
        VALUES
      )
    ).toEqual(mismatch('/right'));
  });
});

describe('evaluateCondition / numeric comparisons', () => {
  it('evaluates gt / gte / lt / lte on numbers', () => {
    const duration = { kind: 'field', fieldId: 'duration' } as const;

    expect(
      evaluateCondition(
        { op: 'gt', left: duration, right: { kind: 'literal', value: 3 } },
        VALUES
      )
    ).toEqual(truthy);
    expect(
      evaluateCondition(
        { op: 'gt', left: duration, right: { kind: 'literal', value: 5 } },
        VALUES
      )
    ).toEqual(falsy);
    expect(
      evaluateCondition(
        { op: 'gte', left: duration, right: { kind: 'literal', value: 5 } },
        VALUES
      )
    ).toEqual(truthy);
    expect(
      evaluateCondition(
        { op: 'lt', left: duration, right: { kind: 'literal', value: 5 } },
        VALUES
      )
    ).toEqual(falsy);
    expect(
      evaluateCondition(
        { op: 'lt', left: duration, right: { kind: 'literal', value: 10 } },
        VALUES
      )
    ).toEqual(truthy);
    expect(
      evaluateCondition(
        { op: 'lte', left: duration, right: { kind: 'literal', value: 5 } },
        VALUES
      )
    ).toEqual(truthy);
  });

  it('reports a type mismatch for a string field in a numeric comparison', () => {
    expect(
      evaluateCondition(
        {
          op: 'gte',
          left: { kind: 'field', fieldId: 'duration' },
          right: { kind: 'literal', value: 5 },
        },
        { duration: '5' }
      )
    ).toEqual({
      ok: false,
      error: { code: 'EXPRESSION_TYPE_MISMATCH', path: '/left' },
    });
  });

  it('reports the right operand when only it is non-numeric', () => {
    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'literal', value: 5 },
          right: { kind: 'field', fieldId: 'mode' },
        },
        VALUES
      )
    ).toEqual(mismatch('/right'));
  });

  /** 操作数严格从左到右判完再看下一个:左边先错就报左边。 */
  it('reports the left operand first when both sides are bad', () => {
    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'field', fieldId: 'mode' },
          right: { kind: 'field', fieldId: 'nope' },
        },
        VALUES
      )
    ).toEqual(mismatch('/left'));
  });
});

describe('evaluateCondition / in', () => {
  it('matches by strict equality', () => {
    expect(
      evaluateCondition(
        {
          op: 'in',
          value: { kind: 'field', fieldId: 'mode' },
          set: ['text-to-image', 'image-to-image'],
        },
        VALUES
      )
    ).toEqual(truthy);

    expect(
      evaluateCondition(
        {
          op: 'in',
          value: { kind: 'field', fieldId: 'mode' },
          set: ['image-to-image'],
        },
        VALUES
      )
    ).toEqual(falsy);
  });

  it('does not coerce a string value into a numeric set', () => {
    expect(
      evaluateCondition(
        {
          op: 'in',
          value: { kind: 'field', fieldId: 'durationText' },
          set: [5, 10],
        },
        VALUES
      )
    ).toEqual(falsy);
  });

  it('accepts a count on the left of a set membership test', () => {
    expect(
      evaluateCondition(
        {
          op: 'in',
          value: { kind: 'count', fieldId: 'referenceImages' },
          set: [1, 2],
        },
        VALUES
      )
    ).toEqual(truthy);
  });

  it('rejects a non-scalar value', () => {
    expect(
      evaluateCondition(
        {
          op: 'in',
          value: { kind: 'field', fieldId: 'referenceImages' },
          set: ['a'],
        },
        VALUES
      )
    ).toEqual(mismatch('/value'));
  });
});

describe('evaluateCondition / and · or · not', () => {
  const isText: ConditionExpr = {
    op: 'eq',
    left: { kind: 'field', fieldId: 'mode' },
    right: { kind: 'literal', value: 'text-to-image' },
  };
  const isLong: ConditionExpr = {
    op: 'gt',
    left: { kind: 'field', fieldId: 'duration' },
    right: { kind: 'literal', value: 10 },
  };
  const brokenLeft: ConditionExpr = {
    op: 'eq',
    left: { kind: 'field', fieldId: 'nope' },
    right: { kind: 'literal', value: 1 },
  };
  const brokenRight: ConditionExpr = {
    op: 'eq',
    left: { kind: 'literal', value: 1 },
    right: { kind: 'field', fieldId: 'alsoNope' },
  };

  it('ands and ors the child truth values', () => {
    expect(
      evaluateCondition({ op: 'and', args: [isText, isText] }, VALUES)
    ).toEqual(truthy);
    expect(
      evaluateCondition({ op: 'and', args: [isText, isLong] }, VALUES)
    ).toEqual(falsy);
    expect(
      evaluateCondition({ op: 'or', args: [isLong, isText] }, VALUES)
    ).toEqual(truthy);
    expect(
      evaluateCondition({ op: 'or', args: [isLong, isLong] }, VALUES)
    ).toEqual(falsy);
    expect(evaluateCondition({ op: 'and', args: [isText] }, VALUES)).toEqual(
      truthy
    );
  });

  it('negates with not', () => {
    expect(evaluateCondition({ op: 'not', arg: isText }, VALUES)).toEqual(
      falsy
    );
    expect(evaluateCondition({ op: 'not', arg: isLong }, VALUES)).toEqual(
      truthy
    );
  });

  it('returns the first child error, indexed by position', () => {
    expect(
      evaluateCondition(
        { op: 'and', args: [isText, brokenLeft, brokenRight] },
        VALUES
      )
    ).toEqual(missing('/args/1/left'));
  });

  /**
   * 不短路:`and` 的第一支已经假、`or` 的第一支已经真,后面那支照样要求值。
   * 理由是这个解释器同时被编译器用来做静态检查 —— 短路会让写坏的分支在
   * 「恰好前一支决定了结果」的数据下永远测不出来,直到线上换一组值才炸。
   */
  it('evaluates every child even when the result is already decided', () => {
    expect(
      evaluateCondition({ op: 'and', args: [isLong, brokenLeft] }, VALUES)
    ).toEqual(missing('/args/1/left'));
    expect(
      evaluateCondition({ op: 'or', args: [isText, brokenRight] }, VALUES)
    ).toEqual(missing('/args/1/right'));
  });

  it('composes pointers through nested combinators', () => {
    expect(
      evaluateCondition(
        {
          op: 'and',
          args: [
            isText,
            { op: 'or', args: [isLong, { op: 'not', arg: brokenLeft }] },
          ],
        },
        VALUES
      )
    ).toEqual(missing('/args/1/args/1/arg/left'));
  });
});

describe('evaluateCondition / count', () => {
  it('counts array items', () => {
    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'count', fieldId: 'referenceImages' },
          right: { kind: 'literal', value: 0 },
        },
        VALUES
      )
    ).toEqual(truthy);

    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'count', fieldId: 'emptyImages' },
          right: { kind: 'literal', value: 0 },
        },
        VALUES
      )
    ).toEqual(falsy);

    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'count', fieldId: 'referenceImages' },
          right: { kind: 'literal', value: 1 },
        },
        VALUES
      )
    ).toEqual(truthy);
  });

  it('rejects counting a non-array field', () => {
    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'count', fieldId: 'mode' },
          right: { kind: 'literal', value: 0 },
        },
        VALUES
      )
    ).toEqual(mismatch('/left'));

    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'literal', value: 0 },
          right: { kind: 'count', fieldId: 'meta' },
        },
        VALUES
      )
    ).toEqual(mismatch('/right'));
  });

  it('reports a missing field before trying to count it', () => {
    expect(
      evaluateCondition(
        {
          op: 'gt',
          left: { kind: 'count', fieldId: 'nope' },
          right: { kind: 'literal', value: 0 },
        },
        VALUES
      )
    ).toEqual(missing('/left'));
  });
});

describe('evaluateCondition / missing fields', () => {
  it('reports the pointer of the reference that is missing', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'nope' },
          right: { kind: 'literal', value: 'x' },
        },
        VALUES
      )
    ).toEqual(missing('/left'));

    expect(
      evaluateCondition(
        { op: 'in', value: { kind: 'field', fieldId: 'nope' }, set: ['x'] },
        VALUES
      )
    ).toEqual(missing('/value'));
  });

  /** fieldId 只查自有键:`toString` 走原型链能摸到一个函数,那不是字段值。 */
  it('does not read inherited properties off the values object', () => {
    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'toString' },
          right: { kind: 'literal', value: 'x' },
        },
        VALUES
      )
    ).toEqual(missing('/left'));

    expect(
      evaluateCondition(
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'constructor' },
          right: { kind: 'literal', value: 'x' },
        },
        VALUES
      )
    ).toEqual(missing('/left'));
  });

  it('never throws, even on an empty value bag', () => {
    expect(() =>
      evaluateCondition(
        {
          op: 'and',
          args: [
            {
              op: 'gte',
              left: { kind: 'count', fieldId: 'nope' },
              right: { kind: 'field', fieldId: 'alsoNope' },
            },
          ],
        },
        {}
      )
    ).not.toThrow();
  });
});

describe('collectConditionFieldIds', () => {
  it('collects field and count references in first-occurrence order', () => {
    const expression: ConditionExpr = {
      op: 'and',
      args: [
        {
          op: 'eq',
          left: { kind: 'field', fieldId: 'mode' },
          right: { kind: 'literal', value: 'image-to-image' },
        },
        {
          op: 'or',
          args: [
            {
              op: 'gt',
              left: { kind: 'count', fieldId: 'referenceImages' },
              right: { kind: 'literal', value: 0 },
            },
            {
              op: 'in',
              value: { kind: 'field', fieldId: 'duration' },
              set: [5],
            },
          ],
        },
        {
          op: 'not',
          arg: {
            op: 'eq',
            left: { kind: 'field', fieldId: 'mode' },
            right: { kind: 'field', fieldId: 'hd' },
          },
        },
      ],
    };

    const ids = collectConditionFieldIds(expression);

    expect(ids).toBeInstanceOf(Set);
    expect([...ids]).toEqual(['mode', 'referenceImages', 'duration', 'hd']);
  });

  it('returns an empty set for a literal-only expression', () => {
    expect([
      ...collectConditionFieldIds({
        op: 'eq',
        left: { kind: 'literal', value: 1 },
        right: { kind: 'literal', value: 1 },
      }),
    ]).toEqual([]);
  });
});
