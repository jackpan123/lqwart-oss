/**
 * Agent Ori Auto 模式的两道钱闸(批⑤)—— 纯函数,不碰库。
 *
 * 守的是「下单的与收费的是同一个回合」那条资金纪律:可用额扣掉这一单
 * 之后必须还剩回合 token 费的头寸,单次自动下单不得越过上限,任何一个
 * 入参不成形都按 fail-closed 拦下。
 */
import { describe, expect, it } from 'vitest';

import {
  autoGate,
  ORI_AUTO_FOLLOW_UP_WAIT_MS,
  ORI_AUTO_MAX_CREDITS_PER_RUN,
  ORI_AUTO_MAX_HOPS,
  ORI_AUTO_RESUME_MS,
} from '@/config/agent/ori-auto';
import { AGENT_MAX_AUTO_HOPS } from '@/shared/contracts/agent-chat';

const RESERVE = 200;
const LIMIT = ORI_AUTO_MAX_CREDITS_PER_RUN;

function gate(credits: number, availableCredits: number) {
  return autoGate({
    credits,
    availableCredits,
    reserve: RESERVE,
    limit: LIMIT,
  });
}

describe('autoGate 余额闸', () => {
  it('可用额 − 单价 ≥ 头寸 → 放行(余额刚好等于头寸也放行)', () => {
    expect(gate(89, 1000)).toEqual({ ok: true });
    expect(gate(800, 1000)).toEqual({ ok: true });
    expect(gate(0, RESERVE)).toEqual({ ok: true });
  });

  it('可用额 − 单价 < 头寸 → insufficient_credits(差一分也拦)', () => {
    expect(gate(801, 1000)).toEqual({
      ok: false,
      reason: 'insufficient_credits',
    });
    expect(gate(0, RESERVE - 1)).toEqual({
      ok: false,
      reason: 'insufficient_credits',
    });
    /* 可用额本身可以是负数(HELD 超过余额):自然拦下。 */
    expect(gate(10, -50)).toEqual({
      ok: false,
      reason: 'insufficient_credits',
    });
  });

  it('余额或头寸不是有限数 → fail-closed 按余额不足拦', () => {
    expect(gate(10, Number.NaN)).toEqual({
      ok: false,
      reason: 'insufficient_credits',
    });
    expect(gate(10, Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(
      autoGate({
        credits: 10,
        availableCredits: 10_000,
        reserve: Number.NaN,
        limit: LIMIT,
      })
    ).toEqual({ ok: false, reason: 'insufficient_credits' });
  });
});

describe('autoGate 单次上限闸', () => {
  it('单价 ≤ 上限 → 放行(刚好等于上限也放行)', () => {
    expect(gate(LIMIT, 100_000)).toEqual({ ok: true });
  });

  it('单价 > 上限 → over_limit', () => {
    expect(gate(LIMIT + 1, 100_000)).toEqual({
      ok: false,
      reason: 'over_limit',
    });
  });

  it('两道都不过时先报余额不足(那才是用户要处理的事)', () => {
    expect(gate(LIMIT + 1, 100)).toEqual({
      ok: false,
      reason: 'insufficient_credits',
    });
  });

  it('单价不成形(NaN / 负数)→ 按超限拦,绝不放行', () => {
    expect(gate(Number.NaN, 100_000)).toEqual({
      ok: false,
      reason: 'over_limit',
    });
    expect(gate(-1, 100_000)).toEqual({ ok: false, reason: 'over_limit' });
  });

  it('上限不成形 → 按超限拦', () => {
    expect(
      autoGate({
        credits: 10,
        availableCredits: 100_000,
        reserve: RESERVE,
        limit: Number.NaN,
      })
    ).toEqual({ ok: false, reason: 'over_limit' });
  });
});

describe('Auto 模式常量的边界关系', () => {
  it('Ori 的接力上限必须低于契约层的总闸', () => {
    expect(ORI_AUTO_MAX_HOPS).toBeLessThan(AGENT_MAX_AUTO_HOPS);
  });

  it('接力棒内的等待预算在短回合安全线内(< 65s 被掐线)', () => {
    expect(ORI_AUTO_FOLLOW_UP_WAIT_MS).toBeLessThan(65_000);
  });

  it('四种媒体类型都有首棒间隔,且都不超过客户端的 120s 夹取上限', () => {
    for (const mediaType of ['image', 'video', 'audio', 'world'] as const) {
      const ms = ORI_AUTO_RESUME_MS[mediaType];
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(120_000);
    }
  });
});
