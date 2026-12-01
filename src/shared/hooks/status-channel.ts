/**
 * 生成任务状态通道（轨C；手册卷2-12 §B.3 客户端面）。
 *
 * 双传输设计:
 *   - PollingStatusChannel: GET /api/jobs/{id}（itemEnvelope(JobSnapshot)）,
 *     1.5s 起步指数退避封顶 5s;终态停轮;连续失败 N 次报 onError 但继续
 *     退避重试（网络抖动韧性——轮询是兜底传输,自身不许放弃）。
 *   - SseStatusChannel: GET /api/jobs/{id}/events（帧 = JobProgressEvent）,
 *     seq 单调去重;onerror 或 >30s 无任何可观测帧 → 关流并**降级切换**到
 *     内部 PollingStatusChannel（onTransportChange('polling')）。
 *     NEXT_PUBLIC_SSE_DISABLED==='1' 或环境无 EventSource → 直接走轮询。
 *
 * SSE 服务端由并行轨交付;在其落地前 /events 端点 404 会立即触发 onerror
 * → 自动降级轮询——这正是设计内回退,前端无需感知服务端进度。
 * 注:服务端 ~15s 的 ':hb' 注释帧对 EventSource JS API 不可见（注释帧不
 * 触发事件）,客户端活性看门狗只能建立在可观测事件帧上（含 kind=heartbeat
 * 事件帧);30s 阈值 = 2× 服务端心跳期。
 */
import { JobProgressEvent, JobSnapshot } from '@/shared/contracts/job-progress';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import { isTerminalUiStatus, mapKernelState } from '@/shared/lib/job-status-map';

export type StatusTransport = 'sse' | 'polling';

/** 通道事件:state 必有;其余字段有则透传（W2 kernel 不产 phase/progress 值）。 */
export interface StatusChannelEvent {
  state: string;
  assetRefs?: string[];
  errorCode?: string | null;
  providerMessage?: string | null;
  phase?: string;
  progress?: number;
  etaSeconds?: number;
  queuePosition?: number;
}

export interface StatusChannelHandlers {
  onEvent(ev: StatusChannelEvent): void;
  onTransportChange?(t: StatusTransport): void;
  onError(e: unknown): void;
}

export interface StatusChannel {
  subscribe(jobId: string, handlers: StatusChannelHandlers): () => void;
}

const SnapshotEnvelope = itemEnvelope(JobSnapshot);

// ---------------------------------------------------------------------------
// PollingStatusChannel
// ---------------------------------------------------------------------------

export interface PollingOptions {
  /** 起步间隔（默认 1500ms）。 */
  initialIntervalMs?: number;
  /** 退避封顶（默认 5000ms）。 */
  maxIntervalMs?: number;
  /** 连续失败达到该次数时上报 onError（仍继续重试;默认 3）。 */
  failureNoticeEvery?: number;
}

export class PollingStatusChannel implements StatusChannel {
  private readonly initialIntervalMs: number;
  private readonly maxIntervalMs: number;
  private readonly failureNoticeEvery: number;

  constructor(opts: PollingOptions = {}) {
    this.initialIntervalMs = opts.initialIntervalMs ?? 1500;
    this.maxIntervalMs = opts.maxIntervalMs ?? 5000;
    this.failureNoticeEvery = opts.failureNoticeEvery ?? 3;
  }

  subscribe(jobId: string, handlers: StatusChannelHandlers): () => void {
    // 全部可变状态收在本次订阅闭包内——同一实例可被并发/重复订阅
    // （React StrictMode 双跑 effect 时 subscribe/unsubscribe/subscribe 安全）。
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let intervalMs = this.initialIntervalMs;
    let consecutiveFailures = 0;

    handlers.onTransportChange?.('polling');

    const scheduleNext = () => {
      if (closed) return;
      timer = setTimeout(() => void poll(), intervalMs);
      intervalMs = Math.min(intervalMs * 2, this.maxIntervalMs);
    };

    const poll = async () => {
      if (closed) return;
      controller = new AbortController();
      try {
        const res = await fetch('/api/jobs/' + jobId, {
          signal: controller.signal,
        });
        const body: unknown = await res.json();
        const parsed = SnapshotEnvelope.safeParse(body);
        if (!parsed.success) {
          // ErrorEnvelope 或形状不符——都按一次失败计,退避后重试。
          throw new Error(
            'poll /api/jobs/' + jobId + ' non-snapshot response (http ' + res.status + ')',
          );
        }
        if (closed) return;
        consecutiveFailures = 0;
        const snap = parsed.data.data;
        handlers.onEvent({
          state: snap.state,
          assetRefs: snap.assetRefs,
          errorCode: snap.errorCode,
          providerMessage: snap.providerMessage,
          phase: snap.phase,
          progress: snap.progress,
          etaSeconds: snap.etaSeconds,
          queuePosition: snap.queuePosition,
        });
        if (isTerminalUiStatus(mapKernelState(snap.state))) {
          closed = true; // 终态停轮。
          return;
        }
      } catch (e) {
        if (closed) return;
        consecutiveFailures += 1;
        if (consecutiveFailures % this.failureNoticeEvery === 0) {
          handlers.onError(e);
        }
      }
      scheduleNext();
    };

    void poll(); // 立即打一发首帧,退避序列从第二发起算。

    return () => {
      closed = true;
      if (timer !== null) clearTimeout(timer);
      controller?.abort();
    };
  }
}

// ---------------------------------------------------------------------------
// SseStatusChannel
// ---------------------------------------------------------------------------

/** 结构化最小面——真 EventSource 与测试 fake 都满足。 */
interface EventSourceLike {
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void;
  close(): void;
}
type EventSourceCtor = new (url: string) => EventSourceLike;

/** SSE 帧的 event: 名 = JobProgressEvent.kind 值域 + 服务端降级通告。 */
const SSE_EVENT_NAMES = [
  'state',
  'progress',
  'queue',
  'heartbeat',
  'transport-degraded',
  'message',
] as const;

export interface SseOptions {
  /** 无任何可观测帧的降级阈值（默认 30_000ms = 2× 服务端心跳期）。 */
  silenceTimeoutMs?: number;
  /** 降级/禁用时使用的轮询通道（默认内建 PollingStatusChannel）。 */
  pollingChannel?: StatusChannel;
}

export class SseStatusChannel implements StatusChannel {
  private readonly silenceTimeoutMs: number;
  private readonly polling: StatusChannel;

  constructor(opts: SseOptions = {}) {
    this.silenceTimeoutMs = opts.silenceTimeoutMs ?? 30_000;
    this.polling = opts.pollingChannel ?? new PollingStatusChannel();
  }

  subscribe(jobId: string, handlers: StatusChannelHandlers): () => void {
    // 订阅时（而非构造时）解析 EventSource——测试可 stubGlobal,SSR 无窗口
    // 环境天然走轮询。NEXT_PUBLIC_* 由 Next 构建期内联,须字面量访问。
    const disabled = process.env.NEXT_PUBLIC_SSE_DISABLED === '1';
    const Ctor = (globalThis as { EventSource?: EventSourceCtor }).EventSource;
    if (disabled || typeof Ctor !== 'function') {
      return this.polling.subscribe(jobId, handlers);
    }

    let closed = false; // 外部退订
    let done = false; // 已见终态（其后的 onerror/静默不再降级）
    let es: EventSourceLike | null = null;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let innerUnsub: (() => void) | null = null;
    let lastSeq = -Infinity;

    const clearWatchdog = () => {
      if (watchdog !== null) {
        clearTimeout(watchdog);
        watchdog = null;
      }
    };

    const teardownSse = () => {
      clearWatchdog();
      if (es) {
        es.close();
        es = null;
      }
    };

    const resetWatchdog = () => {
      clearWatchdog();
      if (closed || done) return;
      watchdog = setTimeout(() => degrade(), this.silenceTimeoutMs);
    };

    const degrade = () => {
      teardownSse();
      if (closed || done) return;
      // 轮询通道自身会 onTransportChange('polling') 通告切换。
      innerUnsub = this.polling.subscribe(jobId, handlers);
    };

    const handleFrame = (ev: MessageEvent) => {
      if (closed || done) return;
      resetWatchdog(); // 任何帧（哪怕解析失败）都证明连接活着。
      let raw: unknown;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const parsed = JobProgressEvent.safeParse(raw);
      if (!parsed.success) return;
      const frame = parsed.data;
      if (frame.jobId !== jobId) return; // 防串流。
      if (frame.seq <= lastSeq) return; // seq 只前进,重复/乱序丢弃。
      lastSeq = frame.seq;
      handlers.onEvent({
        state: frame.state,
        assetRefs: frame.assetRefs,
        phase: frame.phase,
        progress: frame.progress,
        etaSeconds: frame.etaSeconds,
        queuePosition: frame.queuePosition,
        // JobProgressEvent 无 errorCode 字段——失败详情由轮询快照面补齐。
      });
      if (isTerminalUiStatus(mapKernelState(frame.state))) {
        // 服务端推终态帧后会关流;主动收尾避免关流触发 onerror 误降级。
        done = true;
        teardownSse();
      }
    };

    const source = new Ctor('/api/jobs/' + jobId + '/events');
    es = source;
    handlers.onTransportChange?.('sse');
    for (const name of SSE_EVENT_NAMES) {
      source.addEventListener(name, handleFrame);
    }
    source.addEventListener('open', () => resetWatchdog());
    source.addEventListener('error', (e) => {
      if (closed || done) return;
      handlers.onError(e);
      degrade(); // 端点 404/网络断连/服务未交付——设计内回退。
    });
    resetWatchdog();

    return () => {
      closed = true;
      done = true;
      teardownSse();
      innerUnsub?.();
    };
  }
}

/** 默认通道工厂:SSE 优先,自带禁用开关与降级回退。 */
export function createStatusChannel(): StatusChannel {
  return new SseStatusChannel();
}
