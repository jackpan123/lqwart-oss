// @vitest-environment jsdom
/**
 * useGenerationJob + StatusChannel 双传输行为测试(轨C)。
 *
 * 传输由全局桩驱动,不 mock 内部实现:
 *   - 轮询:vi.stubGlobal('fetch', …) 按调用序回放 itemEnvelope(JobSnapshot);
 *     NEXT_PUBLIC_SSE_DISABLED=1 强制走轮询分支,退避节奏用 fake timers 量。
 *   - SSE:vi.stubGlobal('EventSource', FakeEventSource) 手动喂帧;
 *     error/30s 静默两条降级路径都断言切换到轮询。
 *
 * (src/shared/contracts/job-progress.ts),必填字段一个都不能少(如
 * providerMessage: string | null)。status-channel.ts:97 对快照做
 * SnapshotEnvelope.safeParse,不过就 throw,再被 :120 的 catch 当成**一次网络
 * 失败**计入退避 —— 视图永远收不到快照,症状是 state 恒 null / status 恒
 * pending,而不是一条好读的断言失败。以后谁再给 JobSnapshot 加必填字段,记得
 * 同步补这里与 tests/bff/jobs-route.test.ts 的期望对象。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useGenerationJob } from '@/shared/hooks/use-generation-job';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// ---------------------------------------------------------------------------
// 桩件
// ---------------------------------------------------------------------------

type SnapSpec = { state: string; assetRefs?: string[]; errorCode?: string | null };

function snapshotEnvelope(jobId: string, spec: SnapSpec) {
  return {
    success: true,
    data: {
      jobId,
      state: spec.state,
      errorCode: spec.errorCode ?? null,
      providerMessage: null,
      assetRefs: spec.assetRefs ?? [],
      reservation: null,
      updatedAt: 1_722_700_000_000,
    },
  };
}

/** 按调用序回放的 fetch 桩;超出计划后重复末项。Error 项 = 网络失败。 */
function stubFetchPlan(plan: Array<string | Error | SnapSpec>) {
  const urls: string[] = [];
  const mock = vi.fn(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    const jobId = url.split('/').pop() ?? 'unknown';
    const item = plan[Math.min(urls.length - 1, plan.length - 1)];
    if (item instanceof Error) throw item;
    const spec: SnapSpec = typeof item === 'string' ? { state: item } : item;
    return {
      ok: true,
      status: 200,
      json: async () => snapshotEnvelope(jobId, spec),
    };
  });
  vi.stubGlobal('fetch', mock);
  return { mock, urls };
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  closed = false;
  private listeners = new Map<string, Array<(ev: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (ev: MessageEvent) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }

  close() {
    this.closed = true;
  }

  emit(type: string, data?: unknown) {
    for (const cb of this.listeners.get(type) ?? []) {
      cb({
        data: data === undefined ? '' : JSON.stringify(data),
      } as MessageEvent);
    }
  }
}

function progressFrame(
  jobId: string,
  seq: number,
  state: string,
  extra: { assetRefs?: string[] } = {},
) {
  return { jobId, seq, kind: 'state', state, ts: 1_722_700_000_000, ...extra };
}

/** fake timers 下推进 ms 并冲刷微任务(含 ms=0 纯冲刷)。 */
async function flushAsync(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  FakeEventSource.instances = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 轮询传输
// ---------------------------------------------------------------------------

describe('useGenerationJob / polling', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SSE_DISABLED', '1');
  });

  it('jobId=null → idle,不发任何请求', () => {
    const { mock } = stubFetchPlan(['SUCCEEDED']);
    const { result } = renderHook(() => useGenerationJob(null));
    expect(result.current).toMatchObject({
      jobId: null,
      state: null,
      status: 'idle',
      assetRefs: [],
      errorCode: null,
      transport: null,
    });
    expect(mock).not.toHaveBeenCalled();
  });

  it('pending→generating→completed 演进、退避节奏、终态停轮、onSettled 恰一次', async () => {
    const { mock } = stubFetchPlan([
      'ACCEPTED',
      'RUNNING',
      'RUNNING',
      { state: 'SUCCEEDED', assetRefs: ['jobs/job-1/out.png'] },
    ]);
    const onSettled = vi.fn();
    const { result } = renderHook(() => useGenerationJob('job-1', { onSettled }));

    // 订阅即打首发(t=0)。
    await flushAsync(0);
    expect(result.current.status).toBe('pending');
    expect(result.current.state).toBe('ACCEPTED');
    expect(result.current.transport).toBe('polling');
    expect(mock).toHaveBeenCalledTimes(1);
    expect(String(mock.mock.calls[0][0])).toBe('/api/jobs/job-1');

    // 退避序列:1.5s → 3s → 5s(封顶)。
    await flushAsync(1500); // t=1500,第 2 发
    expect(result.current.status).toBe('generating');
    expect(result.current.state).toBe('RUNNING');
    expect(mock).toHaveBeenCalledTimes(2);

    await flushAsync(3000); // t=4500,第 3 发
    expect(mock).toHaveBeenCalledTimes(3);

    await flushAsync(5000); // t=9500,第 4 发 → 终态
    expect(mock).toHaveBeenCalledTimes(4);
    expect(result.current.status).toBe('completed');
    expect(result.current.state).toBe('SUCCEEDED');
    expect(result.current.assetRefs).toEqual(['jobs/job-1/out.png']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled.mock.calls[0][0]).toMatchObject({
      jobId: 'job-1',
      status: 'completed',
      assetRefs: ['jobs/job-1/out.png'],
    });

    // 终态停轮:再过 30s 无新请求、onSettled 不重复。
    await flushAsync(30_000);
    expect(mock).toHaveBeenCalledTimes(4);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('连续 fetch 失败:上报后继续退避重试,恢复后照常完成', async () => {
    const boom = new Error('network down');
    const { mock } = stubFetchPlan([boom, boom, boom, 'SUCCEEDED']);
    const onSettled = vi.fn();
    const { result } = renderHook(() => useGenerationJob('job-1', { onSettled }));

    await flushAsync(0); // 失败 1
    await flushAsync(1500); // 失败 2
    await flushAsync(3000); // 失败 3 → 通道 onError → hook console.warn
    expect(mock).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe('pending'); // 尚无首帧,保持 pending
    expect(console.warn).toHaveBeenCalled();

    await flushAsync(5000); // 第 4 发成功 → 终态
    expect(result.current.status).toBe('completed');
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('jobId 切换:重置视图、停旧订阅、新任务独立结算', async () => {
    const urls: string[] = [];
    const mock = vi.fn(async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      const jobId = url.split('/').pop() ?? 'unknown';
      return {
        ok: true,
        status: 200,
        json: async () =>
          snapshotEnvelope(jobId, {
            state: jobId === 'job-2' ? 'SUCCEEDED' : 'RUNNING',
          }),
      };
    });
    vi.stubGlobal('fetch', mock);

    const onSettled = vi.fn();
    const { result, rerender } = renderHook(
      ({ jobId }: { jobId: string | null }) =>
        useGenerationJob(jobId, { onSettled }),
      { initialProps: { jobId: 'job-1' as string | null } },
    );

    await flushAsync(0);
    expect(result.current.status).toBe('generating');
    const job1Calls = urls.filter((u) => u.endsWith('job-1')).length;
    expect(job1Calls).toBeGreaterThan(0);

    // 切换 → 同步重置。
    rerender({ jobId: 'job-2' });
    expect(result.current).toMatchObject({
      jobId: 'job-2',
      state: null,
      status: 'pending',
      assetRefs: [],
      errorCode: null,
    });

    await flushAsync(0);
    expect(result.current.status).toBe('completed');
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled.mock.calls[0][0].jobId).toBe('job-2');

    // 旧订阅已停:继续走时间,job-1 请求数不再增长。
    await flushAsync(20_000);
    expect(urls.filter((u) => u.endsWith('job-1')).length).toBe(job1Calls);

    // 归零 → idle。
    rerender({ jobId: null });
    expect(result.current.status).toBe('idle');
    expect(result.current.jobId).toBeNull();
  });

  it('failed 终态带 errorCode,onSettled 收到失败视图', async () => {
    stubFetchPlan([
      'ACCEPTED',
      { state: 'FAILED', errorCode: 'provider_failed' },
    ]);
    const onSettled = vi.fn();
    const { result } = renderHook(() => useGenerationJob('job-9', { onSettled }));

    await flushAsync(0);
    await flushAsync(1500);
    expect(result.current.status).toBe('failed');
    expect(result.current.errorCode).toBe('provider_failed');
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled.mock.calls[0][0]).toMatchObject({
      status: 'failed',
      errorCode: 'provider_failed',
    });
  });

  it('卸载即停轮', async () => {
    const { mock } = stubFetchPlan(['RUNNING']);
    const { unmount } = renderHook(() => useGenerationJob('job-1'));
    await flushAsync(0);
    const callsAtUnmount = mock.mock.calls.length;
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mock).toHaveBeenCalledTimes(callsAtUnmount);
  });
});

// ---------------------------------------------------------------------------
// SSE 传输
// ---------------------------------------------------------------------------

describe('useGenerationJob / sse', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  it('事件帧驱动演进,终态主动关流,onSettled 恰一次', async () => {
    stubFetchPlan(['RUNNING']); // 不应被用到
    const onSettled = vi.fn();
    const { result } = renderHook(() => useGenerationJob('job-1', { onSettled }));

    expect(result.current.transport).toBe('sse');
    expect(FakeEventSource.instances).toHaveLength(1);
    const es = FakeEventSource.instances[0];
    expect(es.url).toBe('/api/jobs/job-1/events');

    act(() => es.emit('state', progressFrame('job-1', 1, 'ACCEPTED')));
    expect(result.current.status).toBe('pending');

    act(() => es.emit('state', progressFrame('job-1', 2, 'RUNNING')));
    expect(result.current.status).toBe('generating');

    act(() =>
      es.emit(
        'state',
        progressFrame('job-1', 3, 'SUCCEEDED', {
          assetRefs: ['jobs/job-1/out.png'],
        }),
      ),
    );
    expect(result.current.status).toBe('completed');
    expect(result.current.assetRefs).toEqual(['jobs/job-1/out.png']);
    expect(es.closed).toBe(true); // 终态后客户端主动收尾
    expect(onSettled).toHaveBeenCalledTimes(1);

    // 终态后残帧不再产生任何效果。
    act(() => es.emit('state', progressFrame('job-1', 4, 'FAILED')));
    expect(result.current.status).toBe('completed');
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('seq 只前进:重复/回退帧丢弃,他人 jobId 帧丢弃', () => {
    stubFetchPlan(['RUNNING']);
    const { result } = renderHook(() => useGenerationJob('job-1'));
    const es = FakeEventSource.instances[0];

    act(() => es.emit('state', progressFrame('job-1', 5, 'RUNNING')));
    expect(result.current.state).toBe('RUNNING');

    act(() => es.emit('state', progressFrame('job-1', 1, 'ACCEPTED'))); // 回退
    expect(result.current.state).toBe('RUNNING');

    act(() => es.emit('state', progressFrame('job-1', 5, 'SUCCEEDED'))); // 重复 seq
    expect(result.current.status).toBe('generating');

    act(() => es.emit('state', progressFrame('job-x', 6, 'FAILED'))); // 串流防御
    expect(result.current.status).toBe('generating');

    act(() => es.emit('state', progressFrame('job-1', 6, 'SUCCEEDED')));
    expect(result.current.status).toBe('completed');
  });

  it('onerror → 关流并降级轮询(transport 变化),由快照完成任务', async () => {
    const { mock } = stubFetchPlan([
      { state: 'SUCCEEDED', assetRefs: ['jobs/job-1/out.png'] },
    ]);
    const onSettled = vi.fn();
    const { result } = renderHook(() => useGenerationJob('job-1', { onSettled }));
    const es = FakeEventSource.instances[0];
    expect(result.current.transport).toBe('sse');

    act(() => es.emit('state', progressFrame('job-1', 1, 'RUNNING')));
    expect(result.current.status).toBe('generating');

    act(() => es.emit('error')); // 端点 404/断连 → 设计内回退
    expect(es.closed).toBe(true);
    expect(result.current.transport).toBe('polling');

    await flushAsync(0); // 轮询立即首发
    expect(mock).toHaveBeenCalledTimes(1);
    expect(String(mock.mock.calls[0][0])).toBe('/api/jobs/job-1');
    expect(result.current.status).toBe('completed');
    expect(result.current.assetRefs).toEqual(['jobs/job-1/out.png']);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('>30s 无任何帧 → 静默看门狗降级轮询', async () => {
    const { mock } = stubFetchPlan(['SUCCEEDED']);
    const { result } = renderHook(() => useGenerationJob('job-1'));
    const es = FakeEventSource.instances[0];
    expect(result.current.transport).toBe('sse');

    await flushAsync(30_000);
    expect(es.closed).toBe(true);
    expect(result.current.transport).toBe('polling');
    expect(mock).toHaveBeenCalled();
    expect(result.current.status).toBe('completed');
  });

  it('NEXT_PUBLIC_SSE_DISABLED=1:有 EventSource 也直接走轮询', async () => {
    vi.stubEnv('NEXT_PUBLIC_SSE_DISABLED', '1');
    const { mock } = stubFetchPlan(['SUCCEEDED']);
    const { result } = renderHook(() => useGenerationJob('job-1'));

    expect(FakeEventSource.instances).toHaveLength(0);
    expect(result.current.transport).toBe('polling');
    await flushAsync(0);
    expect(mock).toHaveBeenCalled();
    expect(result.current.status).toBe('completed');
  });
});
