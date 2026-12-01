/**
 * 落地模型都是 89 分的 nano-banana-2,新用户首单必被拒 insufficient_credits)。
 *
 * 「买得起」的子集上重跑同一套规则(规则词表 → 默认顺序 → 候选池首位),
 * 子集为空则保留原选择,让内核诚实地回 insufficient_credits。
 */
import {
  AutoModelUnavailableError,
  selectAutoImageModel,
} from '@/platform/kernel/auto-image-model';
import { describe, expect, it } from 'vitest';

const pool = [
  {
    id: 'gemini-3.1-flash-image',
    live: true,
    uniquelyRoutable: true,
    credits: 89,
  },
  { id: 'gpt-image-2', live: true, uniquelyRoutable: true, credits: 89 },
  { id: 'qwen-image', live: true, uniquelyRoutable: true, credits: 54 },
  { id: 'z-image-turbo', live: true, uniquelyRoutable: true, credits: 18 },
  { id: 'seedream-5.0-pro', live: true, uniquelyRoutable: true, credits: 107 },
];

describe('selectAutoImageModel 预算回落', () => {
  it('不给预算:按规则词表 / 默认顺序选(与引入前一致)', () => {
    expect(selectAutoImageModel('a boat', pool)).toBe('gemini-3.1-flash-image');
    expect(selectAutoImageModel('a logo', pool)).toBe('gpt-image-2');
  });

  it('预算够:不改变选择', () => {
    expect(selectAutoImageModel('a boat', pool, { budgetCredits: 89 })).toBe(
      'gemini-3.1-flash-image'
    );
    expect(selectAutoImageModel('a logo', pool, { budgetCredits: 500 })).toBe(
      'gpt-image-2'
    );
  });

  it('预算不够:在买得起的子集上重跑规则(见面礼 40 分 → z-image-turbo)', () => {
    expect(selectAutoImageModel('a boat', pool, { budgetCredits: 40 })).toBe(
      'z-image-turbo'
    );
    // 60 分:gpt(89)买不起,默认顺序里下一个买得起的是 qwen(54),不是最便宜的。
    expect(selectAutoImageModel('a logo', pool, { budgetCredits: 60 })).toBe(
      'qwen-image'
    );
  });

  it('子集里规则 / 默认顺序都不命中时取子集首位(候选池顺序 = 目录顺序)', () => {
    const tie = [
      { id: 'a-first', live: true, uniquelyRoutable: true, credits: 18 },
      { id: 'b-second', live: true, uniquelyRoutable: true, credits: 18 },
      ...pool,
    ];
    expect(selectAutoImageModel('a boat', tie, { budgetCredits: 20 })).toBe(
      'a-first'
    );
  });

  it('一个都买不起:保留原选择(内核回 insufficient_credits,这里不抛)', () => {
    expect(selectAutoImageModel('a boat', pool, { budgetCredits: 5 })).toBe(
      'gemini-3.1-flash-image'
    );
    expect(selectAutoImageModel('a boat', pool, { budgetCredits: 0 })).toBe(
      'gemini-3.1-flash-image'
    );
  });

  it('候选没标价 / 预算非法:视同不给预算', () => {
    const unpriced = pool.map(({ credits: _credits, ...rest }) => rest);
    expect(selectAutoImageModel('a boat', unpriced, { budgetCredits: 1 })).toBe(
      'gemini-3.1-flash-image'
    );
    expect(
      selectAutoImageModel('a boat', pool, { budgetCredits: Number.NaN })
    ).toBe('gemini-3.1-flash-image');
    expect(selectAutoImageModel('a boat', pool, { budgetCredits: -1 })).toBe(
      'gemini-3.1-flash-image'
    );
  });

  it('回落不放行下架 / 不可路由的候选', () => {
    const withDead = [
      { id: 'dead-cheap', live: false, uniquelyRoutable: true, credits: 1 },
      {
        id: 'ambiguous-cheap',
        live: true,
        uniquelyRoutable: false,
        credits: 1,
      },
      ...pool,
    ];
    expect(
      selectAutoImageModel('a boat', withDead, { budgetCredits: 40 })
    ).toBe('z-image-turbo');
  });

  it('池空仍抛 AutoModelUnavailableError', () => {
    expect(() =>
      selectAutoImageModel('a boat', [], { budgetCredits: 40 })
    ).toThrow(AutoModelUnavailableError);
  });
});
