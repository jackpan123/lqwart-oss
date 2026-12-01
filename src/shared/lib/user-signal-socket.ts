/**
 * 用户级状态信号的浏览器端连接(contracts/user-signal.ts)。
 *
 * 每个标签页一条 `user:${userId}` WebSocket(模块级单例,由 AppContext 在
 * window;各读面用 `onUserSignal` 订阅,自己决定重拉什么。
 *
 *   - 换票 `POST /api/agent/ws-token { kind: 'user', sessionId: userId }`;
 *     4xx / 501 = 这一面没有中枢,本次装载不再试;
 *   - 25s 心跳、45s 无帧看门狗、1s→30s 指数退避 + 25% 抖动,稳过 10s 才归零;
 *   - 中枢的 4401/4403/4501 关闭码 = 放弃(wsCloseIsFinal);
 *   - **重连成功派一条 `resync`**:断线期间推丢的信号补不回来(DO 不存信号),
 *     订阅方收到 resync 就当「什么都可能变了」重拉一次。
 *
 * 信号只是快路:读面保留慢速兜底轮询,`isUserSignalLive()` 告诉它们现在
 * 能不能放慢。
 */
import { wsCloseIsFinal } from '@/platform/relay/ws-token';

import {
  USER_SIGNAL_EVENT,
  UserSignal,
  type UserSignalTopic,
} from '@/shared/contracts/user-signal';

const WS_TOKEN_PATH = '/api/agent/ws-token';
const WS_HEARTBEAT_MS = 25_000;
const WS_BACKOFF_MIN_MS = 1_000;
const WS_BACKOFF_MAX_MS = 30_000;
const WS_BACKOFF_JITTER = 0.25;
const WS_STABLE_MS = 10_000;
const WS_IDLE_DEAD_MS = 45_000;
const WS_WATCHDOG_TICK_MS = 10_000;
const WS_READY_OPEN = 1;

/** 派发到 window 的载荷:一条服务端信号,或重连后的 resync。 */
export type UserSignalDetail =
  | { kind: 'signal'; signal: UserSignal }
  | { kind: 'resync' };

let current: Connection | null = null;

export function startUserSignalSocket(userId: string): void {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (current?.userId === userId) return;
  current?.close();
  current = new Connection(userId);
}

export function stopUserSignalSocket(): void {
  current?.close();
  current = null;
}

/** 推送通道此刻是否开着 —— 开着时读面可以把兜底轮询放慢。 */
export function isUserSignalLive(): boolean {
  return current?.live ?? false;
}

/**
 * 订阅信号。`topics` 给了就只收这些 topic 的信号;resync 总是收。
 * 返回撤销函数(放进 useEffect 的 cleanup)。
 */
export function onUserSignal(
  handler: (detail: UserSignalDetail) => void,
  topics?: readonly UserSignalTopic[]
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const listener = (ev: Event) => {
    const detail = (ev as CustomEvent<UserSignalDetail>).detail;
    if (!detail) return;
    if (
      detail.kind === 'signal' &&
      topics &&
      !topics.includes(detail.signal.topic)
    ) {
      return;
    }
    handler(detail);
  };
  window.addEventListener(USER_SIGNAL_EVENT, listener);
  return () => window.removeEventListener(USER_SIGNAL_EVENT, listener);
}

function emit(detail: UserSignalDetail): void {
  window.dispatchEvent(new CustomEvent(USER_SIGNAL_EVENT, { detail }));
}

type TokenResult =
  | { status: 'ok'; url: string }
  | { status: 'unavailable' }
  | { status: 'retry' };

async function requestUrl(userId: string): Promise<TokenResult> {
  let res: Response;
  try {
    res = await fetch(WS_TOKEN_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'user', sessionId: userId }),
    });
  } catch {
    return { status: 'retry' };
  }
  if (!res.ok) {
    return res.status >= 500 && res.status !== 501
      ? { status: 'retry' }
      : { status: 'unavailable' };
  }
  const body = (await res.json().catch(() => null)) as {
    data?: { url?: unknown };
    url?: unknown;
  } | null;
  const path = body?.data?.url ?? body?.url;
  if (typeof path !== 'string' || !path) return { status: 'unavailable' };
  if (/^wss?:\/\//i.test(path)) return { status: 'ok', url: path };
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return { status: 'ok', url: `${scheme}://${window.location.host}${path}` };
}

class Connection {
  live = false;
  private closed = false;
  private unavailable = false;
  private connecting = false;
  private socket: WebSocket | null = null;
  private attempt = 0;
  private openedAt: number | null = null;
  private lastFrameAt = 0;
  private everOpened = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;

  constructor(readonly userId: string) {
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('online', this.wake);
    window.addEventListener('offline', this.dropSocket);
    void this.connect();
  }

  close(): void {
    this.closed = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('online', this.wake);
    window.removeEventListener('offline', this.dropSocket);
    this.clearRetry();
    this.stopTimers();
    const ws = this.socket;
    this.socket = null;
    this.live = false;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try {
        ws.close();
      } catch {
        // 已经关了。
      }
    }
  }

  private async connect(): Promise<void> {
    if (this.closed || this.unavailable || this.connecting || this.socket) {
      return;
    }
    this.connecting = true;
    const got = await requestUrl(this.userId);
    this.connecting = false;
    if (this.closed) return;
    if (got.status === 'unavailable') {
      this.unavailable = true;
      return;
    }
    if (got.status === 'retry') {
      this.scheduleRetry();
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(got.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = ws;
    ws.onopen = () => {
      if (this.closed || this.socket !== ws) return;
      this.openedAt = Date.now();
      this.lastFrameAt = Date.now();
      this.live = true;
      this.stopTimers();
      this.heartbeat = setInterval(() => {
        try {
          if (ws.readyState === WS_READY_OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        } catch {
          // 连接已经在死,close 事件会接手。
        }
      }, WS_HEARTBEAT_MS);
      this.watchdog = setInterval(() => {
        if (this.socket !== ws) return;
        if (Date.now() - this.lastFrameAt > WS_IDLE_DEAD_MS) this.dropSocket();
      }, WS_WATCHDOG_TICK_MS);
      /* 断线期间推丢的信号补不回来:重连上就让订阅方整体重拉一次。 */
      if (this.everOpened) emit({ kind: 'resync' });
      this.everOpened = true;
    };
    ws.onmessage = (ev) => {
      if (this.closed || this.socket !== ws) return;
      this.lastFrameAt = Date.now();
      this.handleFrame(ev.data);
    };
    ws.onclose = (ev) => {
      if (this.socket === ws) this.socket = null;
      this.stopTimers();
      this.live = false;
      if (
        this.openedAt !== null &&
        Date.now() - this.openedAt >= WS_STABLE_MS
      ) {
        this.attempt = 0;
      }
      this.openedAt = null;
      if (this.closed) return;
      if (wsCloseIsFinal(ev.code)) {
        this.unavailable = true;
        return;
      }
      this.scheduleRetry();
    };
  }

  private handleFrame(data: unknown): void {
    if (typeof data !== 'string') return;
    let frame: unknown;
    try {
      frame = JSON.parse(data);
    } catch {
      return;
    }
    const { type, events } = (frame ?? {}) as {
      type?: unknown;
      events?: unknown;
    };
    if (type !== 'events' || !Array.isArray(events)) return;
    for (const raw of events) {
      const parsed = UserSignal.safeParse(raw);
      if (parsed.success) emit({ kind: 'signal', signal: parsed.data });
    }
  }

  private scheduleRetry(): void {
    if (this.closed || this.unavailable || this.retryTimer) return;
    const base = Math.min(
      WS_BACKOFF_MAX_MS,
      WS_BACKOFF_MIN_MS * 2 ** this.attempt
    );
    this.attempt += 1;
    const delay = base + Math.random() * base * WS_BACKOFF_JITTER;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private stopTimers(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.watchdog) clearInterval(this.watchdog);
    this.heartbeat = null;
    this.watchdog = null;
  }

  /** 掐掉当前 socket;onclose 接手重连。 */
  private dropSocket = (): void => {
    const ws = this.socket;
    if (!ws) return;
    try {
      ws.close();
    } catch {
      // 已经在关了 —— onclose 照样会来。
    }
  };

  /** 回前台 / 网络回来:识破假活连接,或跳过退避立刻重连。 */
  private wake = (): void => {
    if (this.closed || this.unavailable) return;
    if (this.socket) {
      if (Date.now() - this.lastFrameAt > WS_IDLE_DEAD_MS) this.dropSocket();
      return;
    }
    if (this.connecting) return;
    this.clearRetry();
    this.attempt = 0;
    void this.connect();
  };

  private onVisibility = (): void => {
    if (document.visibilityState === 'visible') this.wake();
  };
}
