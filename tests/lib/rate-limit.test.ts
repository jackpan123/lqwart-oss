/**
 * enforceMinIntervalRateLimit 后端选择测试(node 环境;W2 轨B3)。
 *
 * 注入面:__setCacheForTest —— 传 fake CachePort 钉住 Redis 路径,
 * 传 null 钉住进程内路径,afterEach 传 undefined 恢复 env 探测。
 * 审的是三条线:Redis 原子放行/拒绝(429 形状冻结)、Redis 故障
 * fall through 进程内(限流退化不放大故障)、null cache 的进程内
 * 行为回归(dev 零配置)。
 */
import type { CachePort } from '@/shared/lib/cache/port';
import {
  __setCacheForTest,
  enforceMinIntervalRateLimit,
} from '@/shared/lib/rate-limit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const notImplemented = (name: string) => async (): Promise<never> => {
  throw new Error(`fake cache: ${name} should not be called in this test`);
};

function fakeCache(overrides: Partial<CachePort> = {}): CachePort {
  return {
    setNxPx: notImplemented('setNxPx'),
    pttl: notImplemented('pttl'),
    incr: notImplemented('incr'),
    pexpire: notImplemented('pexpire'),
    xadd: notImplemented('xadd'),
    xrangeAfter: notImplemented('xrangeAfter'),
    ...overrides,
  };
}

function makeRequest(ip = '203.0.113.9') {
  return new Request('http://test.local/api/demo', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip },
  });
}

const OPTS = {
  intervalMs: 1000,
  keyPrefix: 'jobs-submit',
  extraKey: 'user-1',
};

describe('enforceMinIntervalRateLimit', () => {
  beforeEach(() => {
    // 进程内 Map 是 globalThis 单例,逐用例清空防串味。
    globalThis.__minIntervalRateLimitStore = undefined;
  });

  afterEach(() => {
    __setCacheForTest(undefined);
    vi.useRealTimers();
  });

  it('intervalMs 为 0 → 直接放行,不触任何后端', async () => {
    __setCacheForTest(fakeCache()); // 任何方法被调都会抛
    const res = await enforceMinIntervalRateLimit(makeRequest(), {
      intervalMs: 0,
    });
    expect(res).toBeNull();
  });

  it('Redis 路径:窗口首请求放行,键带 rl: 前缀与完整身份键', async () => {
    const setNxPx = vi.fn(async () => true);
    __setCacheForTest(fakeCache({ setNxPx }));

    const res = await enforceMinIntervalRateLimit(makeRequest(), OPTS);

    expect(res).toBeNull();
    expect(setNxPx).toHaveBeenCalledExactlyOnceWith(
      'rl:jobs-submit|POST|/api/demo|203.0.113.9|no-cookie|user-1',
      '1',
      1000
    );
  });

  it('Redis 路径:窗口未过 → 429,retry-after 取自 pttl(形状与进程内冻结一致)', async () => {
    __setCacheForTest(
      fakeCache({
        setNxPx: vi.fn(async () => false),
        pttl: vi.fn(async () => 1500),
      })
    );

    const res = await enforceMinIntervalRateLimit(makeRequest(), OPTS);

    expect(res).not.toBeNull();
    expect(res!.status).toBe(429);
    expect(res!.headers.get('retry-after')).toBe('2'); // ceil(1500ms / 1000)
    expect(res!.headers.get('cache-control')).toBe('no-store');
    expect(await res!.json()).toEqual({
      error: 'too_many_requests',
      message: 'Please retry after 2s.',
    });
  });

  it('Redis 路径:pttl 竞态返回 -2 → retry-after 钳到最小 1s', async () => {
    __setCacheForTest(
      fakeCache({
        setNxPx: vi.fn(async () => false),
        pttl: vi.fn(async () => -2),
      })
    );

    const res = await enforceMinIntervalRateLimit(makeRequest(), OPTS);

    expect(res!.status).toBe(429);
    expect(res!.headers.get('retry-after')).toBe('1');
  });

  it('Redis 抛错 → log.warn 后 fall through 进程内限流(退化不放大故障)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    __setCacheForTest(
      fakeCache({
        setNxPx: vi.fn(async () => {
          throw new Error('upstash down');
        }),
      })
    );

    // 首请求:Redis 失败 → 进程内 Map 空 → 放行(并记账)。
    expect(await enforceMinIntervalRateLimit(makeRequest(), OPTS)).toBeNull();
    // 紧随其后的第二请求:仍走进程内 → 429,证明兜底真在限流。
    const res = await enforceMinIntervalRateLimit(makeRequest(), OPTS);
    expect(res!.status).toBe(429);
    expect(res!.headers.get('retry-after')).toBe('1');
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('cache 为 null(env 未配置)→ 进程内行为回归:放行 → 窗口内 429 → 窗口过后放行', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    __setCacheForTest(null);

    expect(await enforceMinIntervalRateLimit(makeRequest(), OPTS)).toBeNull();

    const limited = await enforceMinIntervalRateLimit(makeRequest(), OPTS);
    expect(limited!.status).toBe(429);
    expect(limited!.headers.get('retry-after')).toBe('1');
    expect(await limited!.json()).toEqual({
      error: 'too_many_requests',
      message: 'Please retry after 1s.',
    });

    vi.setSystemTime(1_000_000 + 1001);
    expect(await enforceMinIntervalRateLimit(makeRequest(), OPTS)).toBeNull();
  });

  it('进程内路径按键隔离:不同身份互不限流', async () => {
    __setCacheForTest(null);

    expect(await enforceMinIntervalRateLimit(makeRequest('10.0.0.1'), OPTS)).toBeNull();
    // 不同 IP → 不同键,不受上一请求窗口影响。
    expect(await enforceMinIntervalRateLimit(makeRequest('10.0.0.2'), OPTS)).toBeNull();
  });
});
