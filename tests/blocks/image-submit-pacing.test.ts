/**
 * 图片工作台整批提交节流(LQW-103):同 formId 相邻两单留足服务端最小间隔、
 * 被 rate_limited 的按 retryAfterMs 以同一幂等键重试、不同 formId 不等。
 * 假时钟:now / sleep 注入,sleep 只推进时钟。
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SUBMIT_MIN_INTERVAL_MS,
  runPacedSubmissions,
  type PacedSendOutcome,
} from '@/shared/lib/submit-pacing';

function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
  };
}

interface Sub {
  formId: string;
  key: string;
}

describe('runPacedSubmissions', () => {
  it('十一条同 formId 的发出时刻两两间隔 ≥ 1100 ms,按入参顺序发出', async () => {
    const clock = fakeClock();
    const subs: Sub[] = Array.from({ length: 11 }, (_, i) => ({
      formId: 'camera-angle-control:gemini-2.5-flash-image',
      key: `angle-${i}`,
    }));
    const sent: Array<{ key: string; at: number }> = [];
    const results = await runPacedSubmissions(
      subs,
      async (sub): Promise<PacedSendOutcome<string>> => {
        sent.push({ key: sub.key, at: clock.now() });
        clock.advance(50); // 往返耗时
        return { kind: 'accepted', value: sub.key };
      },
      { now: clock.now, sleep: clock.sleep }
    );
    expect(results).toEqual(subs.map((s) => s.key));
    expect(sent.map((s) => s.key)).toEqual(subs.map((s) => s.key));
    expect(DEFAULT_SUBMIT_MIN_INTERVAL_MS).toBe(1100);
    for (let i = 1; i < sent.length; i += 1) {
      expect(sent[i].at - sent[i - 1].at).toBeGreaterThanOrEqual(1100);
    }
  });

  it('被限流的一单按 retryAfterMs 重试,并沿用原 Idempotency-Key', async () => {
    const clock = fakeClock();
    const formId = 'camera-angle-control:gemini-2.5-flash-image';
    const subs: Sub[] = [
      { formId, key: 'a' },
      { formId, key: 'b' },
      { formId, key: 'c' },
    ];
    const idempotencyKeys: Record<string, string> = {};
    const sent: Array<{
      key: string;
      idem: string;
      at: number;
      attempt: number;
    }> = [];
    let rejectedOnce = false;
    const results = await runPacedSubmissions(
      subs,
      async (sub, attempt): Promise<PacedSendOutcome<string>> => {
        idempotencyKeys[sub.key] ??= `idem-${sub.key}-${sent.length}`;
        sent.push({
          key: sub.key,
          idem: idempotencyKeys[sub.key],
          at: clock.now(),
          attempt,
        });
        if (sub.key === 'b' && !rejectedOnce) {
          rejectedOnce = true;
          return {
            kind: 'rate_limited',
            retryAfterMs: 1000,
            value: 'rejected',
          };
        }
        delete idempotencyKeys[sub.key];
        return { kind: 'accepted', value: `job-${sub.key}` };
      },
      { now: clock.now, sleep: clock.sleep }
    );
    expect(results).toEqual(['job-a', 'job-b', 'job-c']);
    const bSends = sent.filter((s) => s.key === 'b');
    expect(bSends).toHaveLength(2);
    expect(bSends[1].attempt).toBe(1);
    expect(bSends[1].idem).toBe(bSends[0].idem);
    expect(bSends[1].at - bSends[0].at).toBeGreaterThanOrEqual(1000);
    expect(bSends[1].at - bSends[0].at).toBeGreaterThanOrEqual(1100);
  });

  it('retryAfterMs 大于最小间隔时按 retryAfterMs 等', async () => {
    const clock = fakeClock();
    const at: number[] = [];
    let n = 0;
    await runPacedSubmissions(
      [{ formId: 'f' }],
      async (): Promise<PacedSendOutcome<null>> => {
        at.push(clock.now());
        n += 1;
        return n === 1
          ? { kind: 'rate_limited', retryAfterMs: 3000, value: null }
          : { kind: 'accepted', value: null };
      },
      { now: clock.now, sleep: clock.sleep }
    );
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(3000);
  });

  it('重试次数用尽后返回最后一次结果,不无限重试', async () => {
    const clock = fakeClock();
    let calls = 0;
    const results = await runPacedSubmissions(
      [{ formId: 'f' }],
      async (): Promise<PacedSendOutcome<string>> => {
        calls += 1;
        return {
          kind: 'rate_limited',
          retryAfterMs: 1000,
          value: 'rate_limited',
        };
      },
      { now: clock.now, sleep: clock.sleep }
    );
    expect(calls).toBe(3); // 首发 + 2 次重试
    expect(results).toEqual(['rate_limited']);
  });

  it('不同 formId 的多模型扇出不加间隔', async () => {
    const clock = fakeClock();
    const sleeps: number[] = [];
    const subs = ['a', 'b', 'c', 'd'].map((m) => ({
      formId: `create-image:${m}`,
    }));
    await runPacedSubmissions(
      subs,
      async (sub): Promise<PacedSendOutcome<string>> => ({
        kind: 'accepted',
        value: sub.formId,
      }),
      {
        now: clock.now,
        sleep: async (ms) => {
          sleeps.push(ms);
          await clock.sleep(ms);
        },
      }
    );
    expect(sleeps).toEqual([]);
    expect(clock.now()).toBe(0);
  });

  it('只有一单的提交不被延迟', async () => {
    const clock = fakeClock();
    const sleeps: number[] = [];
    const sentAt: number[] = [];
    await runPacedSubmissions(
      [{ formId: 'create-image:nano-banana-2' }],
      async (): Promise<PacedSendOutcome<null>> => {
        sentAt.push(clock.now());
        return { kind: 'accepted', value: null };
      },
      {
        now: clock.now,
        sleep: async (ms) => {
          sleeps.push(ms);
          await clock.sleep(ms);
        },
      }
    );
    expect(sleeps).toEqual([]);
    expect(sentAt).toEqual([0]);
  });

  it('failed 不重试', async () => {
    let calls = 0;
    await runPacedSubmissions(
      [{ formId: 'f' }],
      async (): Promise<PacedSendOutcome<null>> => {
        calls += 1;
        return { kind: 'failed', value: null };
      },
      { now: () => 0, sleep: async () => {} }
    );
    expect(calls).toBe(1);
  });
});
