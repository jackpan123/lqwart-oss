/**
 * SSE 进度流核心逻辑(W2 轨B2 读侧;线格式冻结于
 * src/shared/contracts/job-progress.ts 头注,本文件逐条落地):
 *
 *   帧:      event: <kind>\n data: <JobProgressEvent JSON>\n id: <streamId>\n\n
 *   心跳:    距上一帧 ≥15s 推注释帧 ':hb\n\n'(客户端看门狗 30s = 2x 前提)
 *   断点续读: Last-Event-ID → xrangeAfter 严格开区间续读(port.ts 钉死语义)
 *   结束:    终态帧(state 映射 completed/failed)推出后 close
 *   降级:    Redis 不可用 → 'event: transport-degraded' 一次,转 PG 轮询源
 *
 * route.ts 是薄壳:鉴权 + owner 校验后把已取 bundle 交进来,本文件不做鉴权。
 * 独立成文件的原因还有硬约束:Next 16 build 会校验 route.ts 的导出面,
 * 流逻辑必须住在非 route 文件里才能被单测直接 import。
 *
 * 事件源两级(spec 硬线:Redis 永不为权威,任何疑点回退 Postgres):
 *   redis 源: 每 1s xrangeAfter('progress:{jobId}')(写侧约定见
 *             services/shared/progress.ts:单字段 json = JobProgressEvent);
 *             流开超 2min 后放宽 2s(控 CF Workers subrequest 上限)。
 *   pg 源:   cache 未配置、或 Redis 读连续失败 ≥2 次 → 通告降级后每 2s
 *             getJobBundle 合成 state 帧(state 不变不重发);连 PG 都连续
 *             失败 ≥3 次 → 关流(客户端 hook 自会切 polling,双层兜底)。
 *
 * 合成帧 seq 语义(JobProgressEvent.seq = INCR 单调,客户端按 seq 去重):
 *   起始快照帧 seq=0(INCR 从 1 起,0 恒不与真事件冲突;ts 如实取当刻);
 *   降级合成帧 seq=ts(epoch ms,「自增语义外的标记」——恒大于任何已收
 *   INCR seq,保证降级后客户端不把新态当重复帧丢弃)。合成帧不带 id: 行,
 *   不动客户端 Last-Event-ID 游标(游标只属于真 stream 条目)。
 *
 * 资源纪律:总时长 10min 硬顶后关流(客户端重连带 Last-Event-ID 续读);
 * abort / 流 cancel 即清定时器退出循环,不留悬挂 timer。
 */
import { JobProgressEvent } from '@/shared/contracts/job-progress';
import type { JobBundle } from '@/shared/contracts/jobs';
import type { CachePort } from '@/shared/lib/cache/port';
import { isTerminalUiStatus, mapKernelState } from '@/shared/lib/job-status-map';

/** Redis 源快轮询间隔。 */
const REDIS_POLL_FAST_MS = 1_000;
/** 流开超 REDIS_SLOW_AFTER_MS 后的放宽间隔。 */
const REDIS_POLL_SLOW_MS = 2_000;
const REDIS_SLOW_AFTER_MS = 2 * 60_000;
/** PG 降级源轮询间隔。 */
const PG_POLL_MS = 2_000;
/** 心跳:距上一帧写出 ≥15s 推 ':hb'。 */
const HEARTBEAT_IDLE_MS = 15_000;
/** 单连接总时长硬顶。 */
const MAX_STREAM_LIFETIME_MS = 10 * 60_000;
/** Redis 读连续失败该次数 → 降级 PG 源。 */
const REDIS_FAILURES_TO_DEGRADE = 2;
/** 降级后 getJobBundle 连续失败该次数 → 关流。 */
const PG_FAILURES_TO_CLOSE = 3;

const encoder = new TextEncoder();

export interface JobEventsDeps {
  /** null = env 未配置(cacheFromEnv fail-open),直接走 PG 降级源。 */
  cache: CachePort | null;
  /** PG 权威快照(平台读面;降级源 + 终态判定的回退真相)。 */
  getBundle(jobId: string): Promise<JobBundle | null>;
}

export interface JobEventsInit {
  jobId: string;
  /** 鉴权时已取的 bundle,直接合成起始快照帧(不再重复取)。 */
  bundle: JobBundle;
  /** 请求 Last-Event-ID header(无则 null,从流头读起)。 */
  lastEventId: string | null;
  /** 请求中止信号(客户端断连);触发即清理退出。 */
  signal: AbortSignal;
}

const isTerminalState = (state: string): boolean =>
  isTerminalUiStatus(mapKernelState(state));

/** 合成 state 快照帧(起始 seq=0 / 降级 seq=ts,见文件头注)。 */
function synthStateEvent(bundle: JobBundle, seq: number): JobProgressEvent {
  return {
    jobId: bundle.job.id,
    seq,
    kind: 'state',
    state: bundle.job.state,
    assetRefs: bundle.assets.map((a) => a.r2Key),
    ts: Date.now(),
  };
}

/** stream 条目 json → JobProgressEvent(坏形状 = null,跳帧但游标前进)。 */
function parseWireEvent(json: string): JobProgressEvent | null {
  try {
    const parsed = JobProgressEvent.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** 可中止 sleep:abort 立即返回并清定时器(不抛错,循环自查信号退出)。 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(onDone, ms);
    function onDone(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', onDone);
      resolve();
    }
    signal.addEventListener('abort', onDone);
  });
}

/**
 * 组装 SSE ReadableStream:请求 abort 与流 cancel 汇成一个内部 stop 信号,
 * 泵循环退出后统一 close(close 二次/已 cancel 时抛错吞掉)。
 */
export function createJobEventsStream(
  init: JobEventsInit,
  deps: JobEventsDeps
): ReadableStream<Uint8Array> {
  const stop = new AbortController();
  const stopNow = (): void => stop.abort();
  if (init.signal.aborted) stopNow();
  else init.signal.addEventListener('abort', stopNow, { once: true });

  return new ReadableStream<Uint8Array>({
    start(controller) {
      void pumpJobEvents(controller, init, deps, stop.signal)
        .catch(() => undefined) // 循环内已逐层兜错;此处防未知异常打穿 start
        .finally(() => {
          init.signal.removeEventListener('abort', stopNow);
          try {
            controller.close();
          } catch {
            // 流已被 cancel / 已关闭 —— 收尾幂等。
          }
        });
    },
    cancel() {
      stopNow();
    },
  });
}

/** 泵循环(独立 async 函数;返回即关流,close 由 createJobEventsStream 收尾)。 */
async function pumpJobEvents(
  controller: ReadableStreamDefaultController<Uint8Array>,
  init: JobEventsInit,
  deps: JobEventsDeps,
  stopSignal: AbortSignal
): Promise<void> {
  const { jobId } = init;
  const streamKey = `progress:${jobId}`; // 写侧约定 services/shared/progress.ts
  const startedAt = Date.now();
  let lastWriteAt = Date.now();
  let broken = false; // enqueue 失败(流已被 cancel)→ 循环退出

  const write = (text: string): void => {
    if (broken || stopSignal.aborted) return;
    try {
      controller.enqueue(encoder.encode(text));
      lastWriteAt = Date.now();
    } catch {
      broken = true;
    }
  };

  const writeEvent = (
    eventName: string,
    dataJson: string,
    id?: string
  ): void => {
    write(
      `event: ${eventName}\ndata: ${dataJson}\n` +
        (id === undefined ? '' : `id: ${id}\n`) +
        '\n'
    );
  };

  // 降级通告帧:载荷刻意非 JobProgressEvent(注释性事件)——客户端只用它
  // 喂看门狗,解析失败即忽略(status-channel.ts handleFrame 既定行为)。
  const writeDegraded = (reason: string): void => {
    writeEvent(
      'transport-degraded',
      JSON.stringify({ jobId, reason, ts: Date.now() })
    );
  };

  // —— 起始:鉴权时已取的 bundle 立刻合成快照帧(客户端秒见现态);
  //    已终态则推完即关。
  let lastState = init.bundle.job.state;
  writeEvent('state', JSON.stringify(synthStateEvent(init.bundle, 0)));
  if (isTerminalState(lastState)) return;

  let source: 'redis' | 'pg' = deps.cache ? 'redis' : 'pg';
  if (source === 'pg') writeDegraded('cache-unconfigured');

  let afterId = init.lastEventId;
  let redisFailures = 0;
  let pgFailures = 0;

  while (!broken && !stopSignal.aborted) {
    if (Date.now() - startedAt >= MAX_STREAM_LIFETIME_MS) return; // 10min 硬顶

    const intervalMs =
      source === 'redis'
        ? Date.now() - startedAt >= REDIS_SLOW_AFTER_MS
          ? REDIS_POLL_SLOW_MS
          : REDIS_POLL_FAST_MS
        : PG_POLL_MS;
    await sleep(intervalMs, stopSignal);
    if (broken || stopSignal.aborted) return;

    if (source === 'redis' && deps.cache) {
      try {
        const entries = await deps.cache.xrangeAfter(streamKey, afterId);
        redisFailures = 0;
        for (const entry of entries) {
          afterId = entry.id; // 坏条目也前进游标,不空转重读
          const json = entry.fields.json;
          if (json === undefined) continue;
          const event = parseWireEvent(json);
          if (event === null) continue;
          writeEvent(event.kind, json, entry.id); // data=原样 json,不重序列化
          lastState = event.state;
          if (isTerminalState(event.state)) return; // 终态帧推出后关流
        }
      } catch {
        redisFailures += 1;
        if (redisFailures >= REDIS_FAILURES_TO_DEGRADE) {
          source = 'pg';
          writeDegraded('redis-read-failed');
        }
      }
    } else {
      // —— PG 降级源:快照轮询,state 变了才推(合成帧 seq=ts,见文件头注)。
      try {
        const bundle = await deps.getBundle(jobId);
        if (bundle === null) {
          pgFailures += 1; // 已鉴权后 null 视同读失败(job 消失属异常)
        } else {
          pgFailures = 0;
          if (bundle.job.state !== lastState) {
            lastState = bundle.job.state;
            writeEvent(
              'state',
              JSON.stringify(synthStateEvent(bundle, Date.now()))
            );
            if (isTerminalState(lastState)) return;
          }
        }
      } catch {
        pgFailures += 1;
      }
      if (pgFailures >= PG_FAILURES_TO_CLOSE) return; // 双层兜底:客户端自切 polling
    }

    if (!broken && Date.now() - lastWriteAt >= HEARTBEAT_IDLE_MS) {
      write(':hb\n\n'); // 注释帧防 CF/代理 ~100s 无字节断连
    }
  }
}
