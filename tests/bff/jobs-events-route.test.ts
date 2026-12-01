/**
 * SSE 进度端点测试(W2 轨B2;node 环境,route handler 直调不起 Next 服务)。
 *
 * 两层测面:
 *   - route 薄壳:getSignUser / platform-client / cacheFromEnv 全 vi.mock,
 *     审「session 门 → owner 校验 → SSE 响应头 → Last-Event-ID 接线」;
 *   - createJobEventsStream 流逻辑:deps 显式注入(本地小 fake cache,
 *     语义对齐 port.ts 开区间 xrangeAfter),vi.useFakeTimers 推进轮询/
 *     心跳/降级/硬顶时间线,读 ReadableStream 断言帧序。
 */
import { ErrorEnvelope } from '@/shared/contracts/http-envelope';
import { JobProgressEvent } from '@/shared/contracts/job-progress';
import type { JobBundle } from '@/shared/contracts/jobs';
import {
  cacheFromEnv,
  compareStreamIds,
  type CachePort,
} from '@/shared/lib/cache/port';
import { getJobBundle } from '@/shared/lib/platform-client';
import { getSignUser } from '@/shared/models/user';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/api/jobs/[id]/events/route';
import {
  createJobEventsStream,
  type JobEventsDeps,
} from '@/app/api/jobs/[id]/events/stream';

vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
  // 团队工作区第二期:提交取当前主体(null = 回落个人),读门按主体放行。
  getActiveOwner: vi.fn(async () => null),
  canUserAccessOwner: vi.fn(
    async (userId: string, owner: { ownerType: string; ownerId: string }) =>
      owner.ownerType === 'user' && owner.ownerId === userId
  ),
}));
vi.mock('@/shared/lib/platform-client', () => ({
  getJobBundle: vi.fn(),
}));
vi.mock('@/shared/lib/cache/port', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/shared/lib/cache/port')>();
  return { ...mod, cacheFromEnv: vi.fn(() => null) };
});

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const USER = { id: 'user-1' } as unknown as SignUser;

const mockGetSignUser = vi.mocked(getSignUser);
const mockGetJobBundle = vi.mocked(getJobBundle);
const mockCacheFromEnv = vi.mocked(cacheFromEnv);

// ---------------------------------------------------------------------------
// 夹具与小工具
// ---------------------------------------------------------------------------

function bundleWith(
  state: string,
  over: { ownerId?: string; assets?: JobBundle['assets'] } = {}
): JobBundle {
  return {
    job: {
      id: 'job-1',
      ownerType: 'user' as const,
      ownerId: over.ownerId ?? 'user-1',
      state,
      errorCode: null,
      attemptCount: 1,
      currentInstanceId: null,
    },
    reservation: { id: 'res-1', state: 'HELD', credits: 2 },
    dispatch: null,
    assets: over.assets ?? [],
  };
}

function progressEvent(over: Partial<JobProgressEvent>): JobProgressEvent {
  return {
    jobId: 'job-1',
    seq: 1,
    kind: 'progress',
    state: 'RUNNING',
    ts: 1_700_000_000_000,
    ...over,
  };
}

/** 本地小 fake(只实现 SSE 读侧要用的 xrangeAfter;开区间语义对齐 port.ts)。 */
function localFakeCache() {
  const entries: { id: string; fields: Record<string, string> }[] = [];
  let clock = 0;
  const unused = async (): Promise<never> => {
    throw new Error('fake cache: not used by SSE read side');
  };
  const harness = {
    failOps: false,
    /** xrangeAfter 收到的 afterId 序列(断言 Last-Event-ID 传递)。 */
    calls: [] as (string | null)[],
    add(event: JobProgressEvent): string {
      const id = `${++clock}-0`;
      entries.push({ id, fields: { json: JSON.stringify(event) } });
      return id;
    },
    cache: {
      setNxPx: unused,
      pttl: unused,
      incr: unused,
      pexpire: unused,
      xadd: unused,
      async xrangeAfter(_key, afterId) {
        if (harness.failOps) {
          throw new Error('fake cache: injected read failure');
        }
        harness.calls.push(afterId);
        return entries
          .filter(
            (e) => afterId === null || compareStreamIds(e.id, afterId) > 0
          )
          .map((e) => ({ id: e.id, fields: { ...e.fields } }));
      },
    } satisfies CachePort as CachePort,
  };
  return harness;
}

interface SseFrame {
  event?: string;
  data?: string;
  id?: string;
  comments: string[];
}

/** SSE 文本 → 帧数组(空块跳过;冒号注释行进 comments)。 */
function parseSse(text: string): SseFrame[] {
  const frames: SseFrame[] = [];
  for (const block of text.split('\n\n')) {
    if (block.trim() === '') continue;
    const frame: SseFrame = { comments: [] };
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) frame.comments.push(line.slice(1));
      else if (line.startsWith('event:')) frame.event = line.slice(6).trim();
      else if (line.startsWith('data:')) frame.data = line.slice(5).trim();
      else if (line.startsWith('id:')) frame.id = line.slice(3).trim();
    }
    frames.push(frame);
  }
  return frames;
}

/** 后台泵读流到字符串(fake timers 下靠微任务推进,不依赖真实时间)。 */
function collectStream(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  const state = {
    text: '',
    done: false,
    frames(): SseFrame[] {
      return parseSse(state.text);
    },
  };
  const reader = stream.getReader();
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      state.text += decoder.decode(value, { stream: true });
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      state.done = true;
    });
  return state;
}

/** 排空微任务队列(读流泵每帧要走几跳 then;fake timers 不管微任务)。 */
async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function parseData(frame: SseFrame): JobProgressEvent {
  return JobProgressEvent.parse(JSON.parse(frame.data ?? ''));
}

function makeStream(
  deps: Partial<JobEventsDeps> & { bundle?: JobBundle; lastEventId?: string | null }
) {
  const ac = new AbortController();
  const stream = createJobEventsStream(
    {
      jobId: 'job-1',
      bundle: deps.bundle ?? bundleWith('RUNNING'),
      lastEventId: deps.lastEventId ?? null,
      signal: ac.signal,
    },
    {
      cache: deps.cache ?? null,
      getBundle: deps.getBundle ?? (async () => null),
    }
  );
  return { ac, collected: collectStream(stream) };
}

function eventsRequest(headers: Record<string, string> = {}, signal?: AbortSignal) {
  return new Request('http://bff.test/api/jobs/job-1/events', {
    headers,
    signal,
  });
}

function getEvents(request: Request, id = 'job-1') {
  // Next 16:动态段 handler 第二参 params 是 Promise(jobs-route.test 同款)。
  return GET(request, { params: Promise.resolve({ id }) });
}

// ---------------------------------------------------------------------------
// route 薄壳:鉴权门与响应面
// ---------------------------------------------------------------------------

describe('GET /api/jobs/[id]/events(route 薄壳)', () => {
  beforeEach(() => {
    mockGetSignUser.mockResolvedValue(USER);
    mockCacheFromEnv.mockReturnValue(null);
  });

  it('未登录 → 401 unauthenticated JSON 信封(非 SSE),不触上游', async () => {
    mockGetSignUser.mockResolvedValue(undefined);
    const res = await getEvents(eventsRequest());
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
    const envelope = ErrorEnvelope.parse(await res.json());
    expect(envelope.error.code).toBe('unauthenticated');
    expect(mockGetJobBundle).not.toHaveBeenCalled();
  });

  it('bundle 不存在 → 404 not_found JSON 信封', async () => {
    mockGetJobBundle.mockResolvedValue(null);
    const res = await getEvents(eventsRequest(), 'job-x');
    expect(res.status).toBe(404);
    const envelope = ErrorEnvelope.parse(await res.json());
    expect(envelope.error.code).toBe('not_found');
    expect(mockGetJobBundle).toHaveBeenCalledWith('job-x');
  });

  it('owner 不符 → 同形 404(不泄露存在性)', async () => {
    mockGetJobBundle.mockResolvedValue(null);
    const missingBody = await (await getEvents(eventsRequest())).json();
    mockGetJobBundle.mockResolvedValue(
      bundleWith('RUNNING', { ownerId: 'someone-else' })
    );
    const res = await getEvents(eventsRequest());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(missingBody);
  });

  it('通过校验 → SSE 响应头 + 起始快照帧(cache 未配置即带降级通告)', async () => {
    mockGetJobBundle.mockResolvedValue(bundleWith('RUNNING'));
    const res = await getEvents(eventsRequest());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(
      'text/event-stream; charset=utf-8'
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-accel-buffering')).toBe('no');

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    const second = decoder.decode((await reader.read()).value);
    await reader.cancel();

    const [snapshot] = parseSse(first);
    expect(snapshot.event).toBe('state');
    expect(snapshot.id).toBeUndefined(); // 合成帧不动 Last-Event-ID 游标
    const data = parseData(snapshot);
    expect(data).toMatchObject({
      jobId: 'job-1',
      seq: 0,
      kind: 'state',
      state: 'RUNNING',
    });
    const [degraded] = parseSse(second);
    expect(degraded.event).toBe('transport-degraded');
  });

  it('Last-Event-ID 与 request.signal 均接进流逻辑', async () => {
    vi.useFakeTimers();
    try {
      const harness = localFakeCache();
      mockCacheFromEnv.mockReturnValue(harness.cache);
      mockGetJobBundle.mockResolvedValue(bundleWith('RUNNING'));
      const ac = new AbortController();
      const res = await getEvents(
        eventsRequest({ 'last-event-id': '7-0' }, ac.signal)
      );
      const collected = collectStream(res.body!);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(harness.calls[0]).toBe('7-0'); // header → xrangeAfter afterId

      ac.abort(); // 客户端断连 → 泵退出、流终结
      await flushMicrotasks();
      expect(collected.done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// createJobEventsStream:流逻辑
// ---------------------------------------------------------------------------

describe('createJobEventsStream(流逻辑)', () => {
  it('起始态已终态 → 快照帧(含 assetRefs)推完即关流,不再降级/轮询', async () => {
    const { collected } = makeStream({
      bundle: bundleWith('SUCCEEDED', {
        assets: [{ r2Key: 'gen/job-1/a1/o0.png', contentType: 'image/png', bytes: 9 }],
      }),
    });
    await flushMicrotasks();
    expect(collected.done).toBe(true);
    const frames = collected.frames();
    expect(frames).toHaveLength(1);
    expect(frames[0].event).toBe('state');
    expect(parseData(frames[0])).toMatchObject({
      seq: 0,
      state: 'SUCCEEDED',
      assetRefs: ['gen/job-1/a1/o0.png'],
    });
  });

  describe('fake timers 时间线', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it('Redis 条目转帧:event=kind、id=stream id、data=原样 json', async () => {
      const harness = localFakeCache();
      const ev1 = progressEvent({ seq: 1, kind: 'progress', progress: 0.4 });
      const ev2 = progressEvent({ seq: 2, kind: 'queue', queuePosition: 3 });
      harness.add(ev1);
      harness.add(ev2);
      const { ac, collected } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(1_000);
      const frames = collected.frames();
      expect(frames).toHaveLength(3); // 快照 + 两条真事件
      expect(frames[1]).toMatchObject({
        event: 'progress',
        id: '1-0',
        data: JSON.stringify(ev1), // 原样 json,不重序列化
      });
      expect(frames[2]).toMatchObject({
        event: 'queue',
        id: '2-0',
        data: JSON.stringify(ev2),
      });
      ac.abort();
      await flushMicrotasks();
    });

    it('Last-Event-ID 续读:afterId 开区间传递,只回放其后条目', async () => {
      const harness = localFakeCache();
      harness.add(progressEvent({ seq: 1 })); // 1-0
      harness.add(progressEvent({ seq: 2 })); // 2-0
      const ev3 = progressEvent({ seq: 3 });
      harness.add(ev3); // 3-0
      const { ac, collected } = makeStream({
        cache: harness.cache,
        lastEventId: '2-0',
      });

      await vi.advanceTimersByTimeAsync(1_000);
      expect(harness.calls[0]).toBe('2-0');
      const frames = collected.frames();
      expect(frames).toHaveLength(2);
      expect(frames[1]).toMatchObject({ id: '3-0', data: JSON.stringify(ev3) });
      ac.abort();
      await flushMicrotasks();
    });

    it('续读游标随帧前进:第二轮 afterId=上轮最后 stream id', async () => {
      const harness = localFakeCache();
      harness.add(progressEvent({ seq: 1 }));
      const { ac, collected } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(1_000);
      harness.add(progressEvent({ seq: 2 }));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(harness.calls).toEqual([null, '1-0']);
      expect(collected.frames()).toHaveLength(3);
      ac.abort();
      await flushMicrotasks();
    });

    it('终态事件帧(SUCCEEDED)推出后关流', async () => {
      const harness = localFakeCache();
      const done = progressEvent({
        seq: 5,
        kind: 'state',
        state: 'SUCCEEDED',
        assetRefs: ['gen/job-1/a1/o0.png'],
      });
      harness.add(done);
      const { collected } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(1_000);
      await flushMicrotasks();
      expect(collected.done).toBe(true);
      const frames = collected.frames();
      expect(frames.at(-1)).toMatchObject({
        event: 'state',
        id: '1-0',
        data: JSON.stringify(done),
      });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('心跳:距上一帧满 15s 推 :hb 注释帧', async () => {
      const harness = localFakeCache();
      const { ac, collected } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(14_000);
      expect(collected.text).not.toContain(':hb');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(collected.text).toContain(':hb\n\n');
      ac.abort();
      await flushMicrotasks();
    });

    it('Redis 读连续失败 ≥2 → transport-degraded 一次,转 PG 轮询源', async () => {
      const harness = localFakeCache();
      harness.failOps = true;
      const getBundle = vi
        .fn<JobEventsDeps['getBundle']>()
        .mockResolvedValueOnce(bundleWith('RUNNING')) // 未变:去重不重发
        .mockResolvedValue(bundleWith('SUCCEEDED'));
      const { collected } = makeStream({ cache: harness.cache, getBundle });

      await vi.advanceTimersByTimeAsync(1_000); // 失败 #1:未降级
      expect(collected.text).not.toContain('transport-degraded');
      await vi.advanceTimersByTimeAsync(1_000); // 失败 #2:降级通告
      expect(collected.frames().filter((f) => f.event === 'transport-degraded'))
        .toHaveLength(1);
      expect(getBundle).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2_000); // PG #1:state 未变 → 无新帧
      expect(getBundle).toHaveBeenCalledTimes(1);
      expect(collected.frames().filter((f) => f.event === 'state')).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(2_000); // PG #2:SUCCEEDED → 推帧关流
      await flushMicrotasks();
      expect(collected.done).toBe(true);
      const frames = collected.frames();
      const stateFrames = frames.filter((f) => f.event === 'state');
      expect(stateFrames).toHaveLength(2);
      const synthetic = parseData(stateFrames[1]);
      expect(synthetic.state).toBe('SUCCEEDED');
      expect(synthetic.kind).toBe('state');
      expect(Number.isInteger(synthetic.seq)).toBe(true);
      expect(synthetic.seq).toBeGreaterThan(0); // seq=ts:恒越过 INCR seq
      expect(stateFrames[1].id).toBeUndefined(); // 合成帧无 id: 行
      expect(frames.filter((f) => f.event === 'transport-degraded')).toHaveLength(1);
    });

    it('cache=null → 立即 transport-degraded,PG 轮询终态即关', async () => {
      const getBundle = vi
        .fn<JobEventsDeps['getBundle']>()
        .mockResolvedValue(bundleWith('FAILED'));
      const { collected } = makeStream({ cache: null, getBundle });

      await flushMicrotasks();
      const frames = collected.frames();
      expect(frames[0].event).toBe('state');
      expect(frames[1].event).toBe('transport-degraded');
      expect(frames[1].id).toBeUndefined();

      await vi.advanceTimersByTimeAsync(2_000);
      await flushMicrotasks();
      expect(collected.done).toBe(true);
      expect(parseData(collected.frames().at(-1)!).state).toBe('FAILED');
    });

    it('降级后 getJobBundle 连续失败 ≥3 → 关流(双层兜底交客户端)', async () => {
      const getBundle = vi
        .fn<JobEventsDeps['getBundle']>()
        .mockRejectedValue(new Error('pg down'));
      const { collected } = makeStream({ cache: null, getBundle });

      await vi.advanceTimersByTimeAsync(4_000); // 失败 #1 #2:仍开
      expect(collected.done).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000); // 失败 #3:关流
      await flushMicrotasks();
      expect(collected.done).toBe(true);
      expect(getBundle).toHaveBeenCalledTimes(3);
      expect(collected.frames().filter((f) => f.event === 'state')).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('abort → 定时器清理、循环退出、流终结', async () => {
      const harness = localFakeCache();
      const { ac, collected } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(1_500);
      expect(vi.getTimerCount()).toBe(1); // 轮询 sleep 在挂
      ac.abort();
      await flushMicrotasks();
      expect(collected.done).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      const before = harness.calls.length;
      await vi.advanceTimersByTimeAsync(10_000); // abort 后不再轮询
      expect(harness.calls.length).toBe(before);
    });

    it('运行超 2min 后 Redis 轮询放宽到 2s(subrequest 上限纪律)', async () => {
      const harness = localFakeCache();
      const { ac } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(120_000);
      expect(harness.calls).toHaveLength(120); // 前 2min:1s 一发
      await vi.advanceTimersByTimeAsync(60_000);
      expect(harness.calls).toHaveLength(150); // 其后:2s 一发
      ac.abort();
      await flushMicrotasks();
    });

    it('总时长 10min 硬顶关流(期间心跳维持)', async () => {
      const harness = localFakeCache();
      const { collected } = makeStream({ cache: harness.cache });

      await vi.advanceTimersByTimeAsync(601_000);
      await flushMicrotasks();
      expect(collected.done).toBe(true);
      expect(collected.text).toContain(':hb\n\n');
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
