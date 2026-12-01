/**
 * 进度通道单测(W2 轨B1):publishJobProgress/publishJobState 的写侧约定
 * (seq 单调、单 `json` 字段线格式过冻结契约、双键 TTL)与 Push-R6 判定
 * 线(failOps 注入 / cache=null 均不外溢);另以 fetch 桩钉住 Upstash
 * adapter 的 REST 命令形状(taskbus.test.ts 同款不碰网络纪律)。
 */
import { describe, expect, it } from 'vitest';

import { JobProgressEvent } from '@/shared/contracts/job-progress';
import {
  cacheFromEnv,
  compareStreamIds,
  createUpstashCache,
} from '@/shared/lib/cache/port';

import {
  PROGRESS_TTL_MS,
  progressSeqKey,
  progressStreamKey,
  publishJobProgress,
  publishJobState,
} from '../../services/shared/progress';
import { fakeCache } from './helpers';

const JOB = 'job-progress-1';

function parsedEvents(harness: ReturnType<typeof fakeCache>, jobId: string) {
  return harness.entries(progressStreamKey(jobId)).map((entry) => {
    expect(Object.keys(entry.fields)).toEqual(['json']);
    return JobProgressEvent.parse(JSON.parse(entry.fields.json));
  });
}

describe('publishJobState / publishJobProgress(写侧约定)', () => {
  it('seq 每 job 单调递增,事件 JSON 往返通过冻结契约', async () => {
    const harness = fakeCache();
    await publishJobState(harness.cache, JOB, 'ACCEPTED');
    await publishJobState(harness.cache, JOB, 'RUNNING');
    await publishJobState(harness.cache, 'job-other', 'ACCEPTED');

    const events = parsedEvents(harness, JOB);
    expect(events.map((e) => e.seq)).toEqual([1, 2]);
    expect(events.map((e) => e.state)).toEqual(['ACCEPTED', 'RUNNING']);
    expect(events.every((e) => e.kind === 'state')).toBe(true);
    expect(events.every((e) => e.jobId === JOB)).toBe(true);
    // 另一个 job 的 seq 各自从 1 起(键按 jobId 隔离)。
    expect(parsedEvents(harness, 'job-other').map((e) => e.seq)).toEqual([1]);
  });

  it('终态快照携带 assetRefs(media_asset r2Key 列表)', async () => {
    const harness = fakeCache();
    await publishJobState(harness.cache, JOB, 'SUCCEEDED', {
      assetRefs: ['outputs/job-progress-1/1/0.png'],
    });
    const [event] = parsedEvents(harness, JOB);
    expect(event.state).toBe('SUCCEEDED');
    expect(event.assetRefs).toEqual(['outputs/job-progress-1/1/0.png']);
  });

  it('stream 键与 seq 键都设了 TTL(瞬态数据纪律)', async () => {
    const harness = fakeCache();
    await publishJobState(harness.cache, JOB, 'ACCEPTED');
    expect(await harness.cache.pttl(progressStreamKey(JOB))).toBe(
      PROGRESS_TTL_MS
    );
    expect(await harness.cache.pttl(progressSeqKey(JOB))).toBe(PROGRESS_TTL_MS);
  });

  it('failOps 注入(Push-R6):publish 不抛、正常返回、零写入', async () => {
    const harness = fakeCache();
    harness.failOps = true;
    await expect(
      publishJobState(harness.cache, JOB, 'ACCEPTED')
    ).resolves.toBeUndefined();
    expect(harness.entries(progressStreamKey(JOB))).toEqual([]);
    // 注入解除后恢复发布,seq 从头正常走。
    harness.failOps = false;
    await publishJobState(harness.cache, JOB, 'ACCEPTED');
    expect(parsedEvents(harness, JOB).map((e) => e.seq)).toEqual([1]);
  });

  it('cache=null(env 未配置)直接返回,不抛', async () => {
    await expect(
      publishJobState(null, JOB, 'ACCEPTED')
    ).resolves.toBeUndefined();
    await expect(
      publishJobProgress(null, {
        jobId: JOB,
        seq: 0,
        kind: 'state',
        state: 'ACCEPTED',
        ts: Date.now(),
      })
    ).resolves.toBeUndefined();
  });
});

describe('fakeCache.xrangeAfter(SSE 断点续读语义)', () => {
  it('afterId=null 从头读;afterId 给定时严格只取其后;count 截断', async () => {
    const harness = fakeCache();
    const key = progressStreamKey(JOB);
    const first = await harness.cache.xadd(key, { json: '1' });
    const second = await harness.cache.xadd(key, { json: '2' });
    const third = await harness.cache.xadd(key, { json: '3' });

    const all = await harness.cache.xrangeAfter(key, null);
    expect(all.map((e) => e.id)).toEqual([first, second, third]);

    const afterFirst = await harness.cache.xrangeAfter(key, first);
    expect(afterFirst.map((e) => e.fields.json)).toEqual(['2', '3']);
    // 严格开区间:afterId 自身不回放(Last-Event-ID 语义)。
    expect(afterFirst.some((e) => e.id === first)).toBe(false);

    expect(await harness.cache.xrangeAfter(key, third)).toEqual([]);
    expect(
      (await harness.cache.xrangeAfter(key, null, 2)).map((e) => e.fields.json)
    ).toEqual(['1', '2']);
  });

  it('compareStreamIds 按两段数值比较(字典序陷阱:10-0 > 9-0)', () => {
    expect(compareStreamIds('9-0', '10-0')).toBe(-1);
    expect(compareStreamIds('10-2', '10-10')).toBe(-1);
    expect(compareStreamIds('10-1', '10-1')).toBe(0);
  });
});

describe('createUpstashCache(REST 命令形状,fetch 桩不碰网络)', () => {
  /** 记录每次 REST 命令数组,按命令回放 Upstash `{result}` 包。 */
  function upstashStub(results: Record<string, unknown> = {}) {
    const commands: unknown[][] = [];
    const impl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body)) as unknown[];
      commands.push(command as unknown[]);
      const name = String(command[0]).toUpperCase();
      const canned: Record<string, unknown> = {
        SET: 'OK',
        INCR: 7,
        PTTL: 7_200_000,
        PEXPIRE: 1,
        XADD: '1722772800000-0',
        XRANGE: [],
        ...results,
      };
      return new Response(JSON.stringify({ result: canned[name] ?? null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    return { impl, commands };
  }

  const opts = { url: 'https://fake.upstash.io', token: 'tok' };

  it('setNxPx/incr/pexpire/xadd 发出的命令数组与返回值正确', async () => {
    const stub = upstashStub();
    const cache = createUpstashCache({ ...opts, fetchImpl: stub.impl });

    expect(await cache.setNxPx('lock:a', 'v', 5000)).toBe(true);
    expect(await cache.incr('progress:seq:j1')).toBe(7);
    await cache.pexpire('progress:j1', 1000);
    expect(await cache.xadd('progress:j1', { json: '{"a":1}' })).toBe(
      '1722772800000-0'
    );

    // 命令数组形状照 SDK 序列化现状钉死(set 族小写、stream 族大写)。
    expect(stub.commands[0]).toEqual(['set', 'lock:a', 'v', 'nx', 'px', 5000]);
    expect(stub.commands[1]).toEqual(['incr', 'progress:seq:j1']);
    expect(stub.commands[2]).toEqual(['pexpire', 'progress:j1', 1000]);
    expect(stub.commands[3]).toEqual([
      'XADD',
      'progress:j1',
      '*',
      'json',
      '{"a":1}',
    ]);
  });

  it('xrangeAfter:afterId 用 "(" 开区间前缀,SDK 解析过的对象值重新序列化为字符串', async () => {
    const stub = upstashStub({
      XRANGE: [
        ['1722772800000-0', ['json', '{"jobId":"j1","seq":1}']],
        ['1722772800001-0', ['json', '{"jobId":"j1","seq":2}']],
      ],
    });
    const cache = createUpstashCache({ ...opts, fetchImpl: stub.impl });

    const fromStart = await cache.xrangeAfter('progress:j1', null);
    expect(stub.commands[0]).toEqual(['XRANGE', 'progress:j1', '-', '+']);
    expect(fromStart.map((e) => e.id)).toEqual([
      '1722772800000-0',
      '1722772800001-0',
    ]);
    // SDK 会把 field 值 JSON.parse 成对象;端口契约回到字符串,且往返无损。
    expect(typeof fromStart[0].fields.json).toBe('string');
    expect(JSON.parse(fromStart[1].fields.json)).toEqual({
      jobId: 'j1',
      seq: 2,
    });

    const after = await cache.xrangeAfter(
      'progress:j1',
      '1722772800000-0',
      50
    );
    expect(stub.commands[1]).toEqual([
      'XRANGE',
      'progress:j1',
      '(1722772800000-0',
      '+',
      'COUNT',
      50,
    ]);
    // 防御性过滤兜底:即便服务端把 afterId 本身回了,也被剔除。
    expect(after.map((e) => e.id)).toEqual(['1722772800001-0']);
  });

  it('failOps 注入在发请求之前生效(Push-R1 failCreate 同款)', async () => {
    const stub = upstashStub();
    const cache = createUpstashCache({
      ...opts,
      fetchImpl: stub.impl,
      failOps: () => true,
    });
    await expect(cache.incr('k')).rejects.toThrow(/Push-R6/);
    await expect(cache.xadd('k', { json: 'x' })).rejects.toThrow(/Push-R6/);
    expect(stub.commands).toEqual([]);
  });

  it('cacheFromEnv:env 齐备构造,缺任一返回 null(fail-open)', () => {
    expect(cacheFromEnv({})).toBeNull();
    expect(cacheFromEnv({ UPSTASH_REDIS_REST_URL: 'https://x' })).toBeNull();
    expect(
      cacheFromEnv({ UPSTASH_REDIS_REST_TOKEN: 'tok' })
    ).toBeNull();
    expect(
      cacheFromEnv({
        UPSTASH_REDIS_REST_URL: 'https://fake.upstash.io',
        UPSTASH_REDIS_REST_TOKEN: 'tok',
      })
    ).not.toBeNull();
  });
});
