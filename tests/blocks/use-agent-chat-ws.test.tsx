// @vitest-environment happy-dom
/**
 * agent 聊天数据环的 WebSocket 快路(批⑨,车道 C)。
 *
 * 要证的不是「能连上」,而是**连不上 / 断了 / 帧坏了 / 帧丢了都不会让页面变差**:
 * 事件真相恒在 DB,WS 只是快路。假 WebSocket 类从全局注入(`vi.stubGlobal`,
 * hook 在连接那一刻才读 `WebSocket`);`fetch` 是按 URL 分流的桩:快照 GET 记下
 * 每次的 after(可按会话给不同事件、可扣住不回、可让它网络错)、token POST 可
 * 切换应答、messages POST 吐一条攥在手里的 NDJSON 流(用来把 `sending` 撑开,
 * 测轮询降级)。时钟是假的:退避 / 心跳 / 轮询间隔都按毫秒推;`Math.random`
 * 钉成 0,退避抖动在专门那条用例里才打开。
 */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  useAgentChat,
  type AgentChatEndpoints,
  type AgentChatErrorCopy,
} from '@/shared/blocks/agent-chat/use-agent-chat';
import type {
  AgentEvent,
  AgentEventKind,
  AgentSessionBase,
} from '@/shared/contracts/agent-chat';

const refreshCredits = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ refreshCredits }),
}));

/* ------------------------------------------------------------------ *
 * 假 WebSocket
 * ------------------------------------------------------------------ */

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  /** 0 CONNECTING / 1 OPEN / 3 CLOSED —— 与真类同值,hook 按字面量 1 判开。 */
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    if (this.readyState !== 1)
      throw new Error('send on a socket that is not open');
    this.sent.push(data);
  }

  /** 客户端主动关。浏览器是异步派 close,这里同步派 —— 更狠:hook 必须先摘
   *  handler 再 close,否则自己的关闭会被当成掉线去重连。 */
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }

  /* —— 服务端视角的三个动作 —— */
  serverOpen() {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverFrame(frame: unknown) {
    this.onmessage?.({
      data: typeof frame === 'string' ? frame : JSON.stringify(frame),
    });
  }
  serverClose() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
}

const lastSocket = () =>
  FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
const pings = (ws: FakeWebSocket) =>
  ws.sent.filter((s) => JSON.parse(s).type === 'ping').length;

/* ------------------------------------------------------------------ *
 * fetch 桩:快照 / token / messages 三条路
 * ------------------------------------------------------------------ */

let serverTurnRunning = false;
const sessionOf = (id: string): AgentSessionBase => ({
  id,
  status: 'active',
  agentModel: 'anthropic/claude-sonnet-5.5',
  autoMode: null,
  turnRunning: serverTurnRunning,
  lastSeq: 0,
  createdAt: 0,
  updatedAt: 0,
});

const ev = (
  seq: number,
  kind: AgentEventKind = 'status',
  id = `e${seq}`
): AgentEvent => ({
  id,
  seq,
  messageId: null,
  kind,
  payload: null,
  rendered: false,
  createdAt: seq,
});

/** 库里的事件(所有会话共用);要按会话区分时写 serverEventsByKey。 */
let serverEvents: AgentEvent[] = [];
let serverEventsByKey: Record<string, AgentEvent[]> = {};
const eventsFor = (key: string) => serverEventsByKey[key] ?? serverEvents;
/** 每次快照 GET 的 after 值(0 = 全量)。 */
const snapshotCalls: number[] = [];
/** 快照 GET 发出的那一刻(还没回)—— 换会话竞态用它在窗口里注帧。 */
let onSnapshotRequest: ((key: string, after: number) => void) | null = null;
/** 扣住快照不回,由用例决定谁先回。 */
let holdSnapshots = false;
const heldSnapshots: Array<{
  key: string;
  after: number;
  release: () => void;
}> = [];
/** 接下来 N 次快照 GET 网络错。 */
let snapshotFailures = 0;
/** 每次 token POST 的 body。 */
const tokenCalls: Array<{ kind: string; sessionId: string }> = [];
const messagesCalls: string[] = [];
const messagesBodies: Record<string, unknown>[] = [];
let tokenCounter = 0;
let tokenResponder: () => unknown = defaultToken;
let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

const jsonResponse = (payload: unknown, status = 200) => ({
  ok: status < 400,
  status,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => payload,
});

/** 仓库信封形状;每次一枚新 token,好证重连拿的是新的。 */
function defaultToken() {
  tokenCounter += 1;
  const token = `tok-${tokenCounter}`;
  return jsonResponse({
    success: true,
    data: { token, url: `/api/agent/ws?token=${token}` },
  });
}

const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  if (url === '/api/agent/ws-token') {
    expect(init?.method).toBe('POST');
    tokenCalls.push(JSON.parse(String(init?.body)));
    return tokenResponder();
  }
  if (/^\/api\/t\/sessions\/[^/]+\/messages$/.test(url)) {
    messagesCalls.push(url);
    messagesBodies.push(JSON.parse(String(init?.body)));
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/x-ndjson' }),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
        },
      }),
      json: async () => ({}),
    };
  }
  const m = url.match(/^\/api\/t\/([^/?]+)(?:\?after=(\d+))?$/);
  if (m) {
    const key = m[1];
    const after = Number(m[2] ?? 0);
    snapshotCalls.push(after);
    onSnapshotRequest?.(key, after);
    if (snapshotFailures > 0) {
      snapshotFailures -= 1;
      throw new Error('offline');
    }
    if (holdSnapshots) {
      await new Promise<void>((release) => {
        heldSnapshots.push({ key, after, release });
      });
    }
    return jsonResponse({
      success: true,
      data: {
        session: sessionOf(key),
        events: eventsFor(key).filter((e) => e.seq > after),
        configured: true,
      },
    });
  }
  throw new Error(`unexpected fetch: ${url}`);
});

/* ------------------------------------------------------------------ *
 * 渲染工具
 * ------------------------------------------------------------------ */

type Api = ReturnType<typeof useAgentChat>;
const latest: { api: Api | null } = { api: null };
const api = () => {
  if (!latest.api) throw new Error('hook not rendered');
  return latest.api;
};

const COPY: AgentChatErrorCopy = {
  turnFailed: 'failed',
  conflict: 'conflict',
  insufficientCredits: 'credits',
  unreachable: 'unreachable',
  connectionLost: 'lost',
};

function Harness({
  resetKey,
  wsKind,
  enabled = true,
  turnContext,
}: {
  resetKey: string;
  wsKind?: 'ori' | 'director';
  enabled?: boolean;
  turnContext?: Record<string, unknown>;
}) {
  const endpoints: AgentChatEndpoints = {
    snapshot: (after) =>
      `/api/t/${resetKey}${after > 0 ? `?after=${after}` : ''}`,
    messages: (sid) => `/api/t/sessions/${sid}/messages`,
    session: (sid) => `/api/t/sessions/${sid}`,
    ...(wsKind ? { wsKind } : {}),
  };
  latest.api = useAgentChat({
    resetKey,
    endpoints,
    errorCopy: COPY,
    enabled,
    turnContext,
  });
  return null;
}

let container: HTMLElement | null = null;
let root: Root | null = null;

function render(ui: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(ui);
  });
}
function rerender(ui: ReactElement) {
  act(() => {
    root!.render(ui);
  });
}
function unmount() {
  if (root) {
    const r = root;
    act(() => {
      r.unmount();
    });
  }
  container?.remove();
  root = null;
  container = null;
}

/** 推进假时钟 ms,并把微任务链(fetch 桩 → json → setState)跑干净。 */
const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
/** 挂载后到 WS 建出来要两轮:快照那一轮 + token 那一轮。 */
const settle = async () => {
  await tick(0);
  await tick(0);
};

async function mountAndOpen(wsKind: 'ori' | 'director' = 'ori') {
  render(<Harness resetKey="s1" wsKind={wsKind} />);
  await settle();
  expect(FakeWebSocket.instances).toHaveLength(1);
  const ws = lastSocket();
  act(() => ws.serverOpen());
  return ws;
}

const seqs = () => api().events.map((e) => e.seq);
const doneFrame = () => {
  streamController!.enqueue(new TextEncoder().encode('{"type":"done"}\n'));
  streamController!.close();
};

let visibility: 'visible' | 'hidden' = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('WebSocket', FakeWebSocket);
  /* 退避抖动钉死为 0:各档延迟才能按毫秒断言;抖动本身单独有一条用例。 */
  vi.spyOn(Math, 'random').mockReturnValue(0);
  FakeWebSocket.instances = [];
  serverEvents = [ev(1, 'user_message')];
  serverEventsByKey = {};
  serverTurnRunning = false;
  snapshotCalls.length = 0;
  onSnapshotRequest = null;
  holdSnapshots = false;
  heldSnapshots.length = 0;
  snapshotFailures = 0;
  tokenCalls.length = 0;
  messagesCalls.length = 0;
  messagesBodies.length = 0;
  tokenCounter = 0;
  tokenResponder = defaultToken;
  streamController = null;
  latest.api = null;
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  unmount();
  /* 扣住没放的快照全放掉,别让 promise 挂到下一个用例。 */
  for (const held of heldSnapshots) held.release();
  heldSnapshots.length = 0;
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/* ------------------------------------------------------------------ *
 * 连接
 * ------------------------------------------------------------------ */

describe('useAgentChat · WebSocket 快路 · 连接', () => {
  it('会话装载后 POST {kind, sessionId} 换 token,连 ws(s)://{host}/api/agent/ws?token=', async () => {
    render(<Harness resetKey="s1" wsKind="director" />);
    /* 挂载那一帧:快照还没回来,不该先去换 token。 */
    expect(tokenCalls).toHaveLength(0);
    await settle();

    expect(snapshotCalls).toEqual([0]);
    expect(tokenCalls).toEqual([{ kind: 'director', sessionId: 's1' }]);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(lastSocket().url).toBe(
      `ws://${window.location.host}/api/agent/ws?token=tok-1`
    );
    /* 快路只是加法:快照照样装上,输入可用。 */
    expect(api().session?.id).toBe('s1');
    expect(seqs()).toEqual([1]);
    expect(api().error).toBeNull();
  });

  it('token 端点只给裸 {token} 时按默认路径拼;给绝对 ws(s) 地址时原样用', async () => {
    tokenResponder = () => jsonResponse({ token: 'bare' });
    render(<Harness resetKey="s1" wsKind="ori" />);
    await settle();
    expect(lastSocket().url).toBe(
      `ws://${window.location.host}/api/agent/ws?token=bare`
    );
    unmount();

    FakeWebSocket.instances = [];
    tokenResponder = () =>
      jsonResponse({
        success: true,
        data: { token: 'abs', url: 'wss://relay.example/ws?token=abs' },
      });
    render(<Harness resetKey="s1" wsKind="ori" />);
    await settle();
    expect(lastSocket().url).toBe('wss://relay.example/ws?token=abs');
  });

  it('没传 wsKind 不换 token;环境里没有 WebSocket 也不换', async () => {
    render(<Harness resetKey="s1" />);
    await settle();
    expect(api().session?.id).toBe('s1');
    expect(tokenCalls).toHaveLength(0);
    expect(FakeWebSocket.instances).toHaveLength(0);
    unmount();

    vi.stubGlobal('WebSocket', undefined);
    render(<Harness resetKey="s1" wsKind="ori" />);
    await settle();
    expect(api().session?.id).toBe('s1');
    expect(tokenCalls).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ *
 * 下行帧
 * ------------------------------------------------------------------ */

describe('useAgentChat · WebSocket 快路 · 帧', () => {
  it('events 帧按 seq 合并、与快照去重;坏帧不炸,对不上契约的 events 帧回 DB 对账', async () => {
    const ws = await mountAndOpen();
    expect(seqs()).toEqual([1]);

    /* seq 1 是快照里已有的:不重行。 */
    act(() =>
      ws.serverFrame({
        type: 'events',
        events: [ev(1, 'user_message'), ev(2), ev(3, 'token')],
      })
    );
    expect(seqs()).toEqual([1, 2, 3]);
    /* 重复帧(重连后中枢可能重推)不重行。 */
    act(() => ws.serverFrame({ type: 'events', events: [ev(2)] }));
    expect(seqs()).toEqual([1, 2, 3]);
    /* 推送来的事件不该再触发快照:快路就是为了省这一趟。 */
    expect(snapshotCalls).toEqual([0]);

    /* 坏 JSON / pong / 未知类型 / 二进制 / 空 events:忽略,不抛。 */
    act(() => {
      ws.serverFrame('not json at all');
      ws.serverFrame({ type: 'pong' });
      ws.serverFrame({ type: 'whatever', events: [ev(9)] });
      ws.serverFrame({ type: 'events', events: [] });
      ws.onmessage?.({ data: new ArrayBuffer(4) });
    });
    expect(seqs()).toEqual([1, 2, 3]);
    expect(snapshotCalls).toEqual([0]);

    /* 对不上契约的 events 帧:不猜着合并,拉一次 ?after=lastSeq 让 DB 说话。 */
    serverEvents = [
      ev(1, 'user_message'),
      ev(2),
      ev(3, 'token'),
      ev(4, 'media'),
    ];
    act(() => ws.serverFrame({ type: 'events', events: [{ bogus: true }] }));
    await tick(0);
    expect(snapshotCalls).toEqual([0, 3]);
    expect(seqs()).toEqual([1, 2, 3, 4]);
    expect(api().error).toBeNull();
  });

  it('hello 的 seq 比本地尾巴新就拉 ?after=lastSeq 对账;不比它新就什么都不做', async () => {
    const ws = await mountAndOpen();
    serverEvents = [
      ev(1, 'user_message'),
      ev(2),
      ev(3),
      ev(4, 'awaiting_user_input'),
    ];

    act(() => ws.serverFrame({ type: 'hello', seq: 4 }));
    await tick(0);
    expect(snapshotCalls).toEqual([0, 1]);
    expect(seqs()).toEqual([1, 2, 3, 4]);

    act(() => {
      ws.serverFrame({ type: 'hello', seq: 4 });
      ws.serverFrame({ type: 'hello', seq: 2 });
      ws.serverFrame({ type: 'hello' });
      ws.serverFrame({ type: 'hello', seq: 'nope' });
    });
    await tick(0);
    expect(snapshotCalls).toEqual([0, 1]);
  });

  it('心跳:开着时每 25s 一条 {type:"ping"},关了就停', async () => {
    const ws = await mountAndOpen();
    await tick(24_999);
    expect(pings(ws)).toBe(0);
    await tick(1);
    expect(pings(ws)).toBe(1);
    await tick(25_000);
    expect(pings(ws)).toBe(2);
    expect(ws.sent.every((s) => s === JSON.stringify({ type: 'ping' }))).toBe(
      true
    );

    act(() => ws.serverClose());
    await tick(60_000);
    expect(pings(ws)).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * 丢帧露出的洞(审查修复):对账不能只从尾巴往后拉
 * ------------------------------------------------------------------ */

describe('useAgentChat · WebSocket 快路 · 丢帧露出的洞', () => {
  it('帧的首个 seq 越过尾巴 +1(中间丢了一批)→ 先合上收到的,立刻从洞底回 DB 补齐', async () => {
    const ws = await mountAndOpen();
    /* 库里已落 1..5;seq 2,3 那一批的 publish 丢了(其中 3 是提问卡),4,5 到了。 */
    serverEvents = [
      ev(1, 'user_message'),
      ev(2),
      ev(3, 'ui_block'),
      ev(4),
      ev(5),
    ];
    act(() => ws.serverFrame({ type: 'events', events: [ev(4), ev(5)] }));
    /* 最新进展先可见,不等对账回来。 */
    expect(seqs()).toEqual([1, 4, 5]);
    await tick(0);
    /* 从洞底(发现时的尾巴 1)拉,不是从新尾巴 5。 */
    expect(snapshotCalls).toEqual([0, 1]);
    expect(seqs()).toEqual([1, 2, 3, 4, 5]);

    /* 补上之后:hello 不比尾巴新就不再拉;连续的帧照常不拉;重复帧不算洞。 */
    act(() => {
      ws.serverFrame({ type: 'hello', seq: 5 });
      ws.serverFrame({ type: 'events', events: [ev(6)] });
      ws.serverFrame({ type: 'events', events: [ev(4), ev(5), ev(6)] });
    });
    await tick(0);
    expect(snapshotCalls).toEqual([0, 1]);
    expect(seqs()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(api().error).toBeNull();
  });

  it('补洞的那次快照失败 → 洞记着:hello / 兜底轮询 / 收尾快照都从洞底拉,补上才回到尾巴', async () => {
    const ws = await mountAndOpen();
    serverEvents = [ev(1, 'user_message'), ev(2), ev(3), ev(4), ev(5)];
    snapshotFailures = 1;
    act(() => ws.serverFrame({ type: 'events', events: [ev(4), ev(5)] }));
    await tick(0);
    expect(snapshotCalls).toEqual([0, 1]);
    expect(seqs()).toEqual([1, 4, 5]);

    /* 重连 → hello.seq=5 不比本地尾巴新,但洞还在 → 从洞底拉(这次也失败)。 */
    act(() => ws.serverClose());
    await tick(1_000);
    const ws2 = lastSocket();
    act(() => ws2.serverOpen());
    snapshotFailures = 1;
    act(() => ws2.serverFrame({ type: 'hello', seq: 5 }));
    await tick(0);
    expect(snapshotCalls).toEqual([0, 1, 1]);
    expect(seqs()).toEqual([1, 4, 5]);

    /* sending 期间的兜底轮询(WS 开着,6s 一拍)也从洞底拉;这次成功 → 补齐。 */
    act(() => {
      void api().send('hi');
    });
    await tick(0);
    await tick(6_000);
    expect(snapshotCalls).toEqual([0, 1, 1, 1]);
    expect(seqs()).toEqual([1, 2, 3, 4, 5]);
    /* 洞补上了:下一拍回到从尾巴拉。 */
    await tick(6_000);
    expect(snapshotCalls).toEqual([0, 1, 1, 1, 5]);

    serverEvents = [...serverEvents, ev(6, 'awaiting_user_input')];
    act(doneFrame);
    await settle();
    expect(api().sending).toBe(false);
    expect(seqs()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(api().error).toBeNull();
  });

  it('回合收尾的快照也从洞底拉(WS 关着时发现洞、补洞失败的那条路)', async () => {
    const ws = await mountAndOpen();
    serverEvents = [ev(1, 'user_message'), ev(2), ev(3), ev(4), ev(5)];
    snapshotFailures = 1;
    act(() => ws.serverFrame({ type: 'events', events: [ev(4), ev(5)] }));
    await tick(0);
    expect(seqs()).toEqual([1, 4, 5]);

    act(() => {
      void api().send('hi');
    });
    await tick(0);
    serverEvents = [...serverEvents, ev(6, 'awaiting_user_input')];
    act(doneFrame);
    await settle();
    /* 收尾快照 after=1(洞底),不是 after=5。 */
    expect(snapshotCalls).toEqual([0, 1, 1]);
    expect(api().sending).toBe(false);
    expect(seqs()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('库里真的没有那几条(不是丢帧)→ 只回 DB 一次,不循环拉', async () => {
    const ws = await mountAndOpen();
    serverEvents = [ev(1, 'user_message'), ev(4), ev(5)];
    act(() => ws.serverFrame({ type: 'events', events: [ev(4), ev(5)] }));
    await tick(0);
    expect(snapshotCalls).toEqual([0, 1]);
    act(() => ws.serverFrame({ type: 'hello', seq: 5 }));
    await tick(30_000);
    expect(snapshotCalls).toEqual([0, 1]);
    expect(seqs()).toEqual([1, 4, 5]);
  });

  it('补洞快照在途时又露了新洞 → 不算补上,下一次对账仍从洞底拉', async () => {
    const ws = await mountAndOpen();
    serverEvents = [ev(1, 'user_message'), ev(2), ev(3), ev(4), ev(5)];
    holdSnapshots = true;
    act(() => ws.serverFrame({ type: 'events', events: [ev(3)] }));
    await tick(0);
    expect(heldSnapshots.map((h) => h.after)).toEqual([1]);
    /* 补 2 的那次还没回来,5 又越过了 4:库里 4 可能是在那次读之后才落的。 */
    act(() => ws.serverFrame({ type: 'events', events: [ev(5)] }));
    await tick(0);
    expect(heldSnapshots.map((h) => h.after)).toEqual([1, 1]);
    /* 第一次回来时只有 2,3(4,5 当时还没落库)。 */
    serverEventsByKey.s1 = [ev(1, 'user_message'), ev(2), ev(3)];
    heldSnapshots[0].release();
    await tick(0);
    expect(seqs()).toEqual([1, 2, 3, 5]);
    /* 洞没清:hello 不比尾巴新也要对账,且仍从洞底拉。 */
    act(() => ws.serverFrame({ type: 'hello', seq: 5 }));
    await tick(0);
    expect(heldSnapshots.map((h) => h.after)).toEqual([1, 1, 1]);
    delete serverEventsByKey.s1;
    heldSnapshots[2].release();
    await tick(0);
    expect(seqs()).toEqual([1, 2, 3, 4, 5]);
  });
});

/* ------------------------------------------------------------------ *
 * 降级:token 端点不在 / 网络错
 * ------------------------------------------------------------------ */

describe('useAgentChat · WebSocket 快路 · 降级', () => {
  it.each([404, 501, 401])(
    'token 端点 %i → 静默不连、不重试;快照与页面与今天完全一样',
    async (status) => {
      tokenResponder = () =>
        jsonResponse({ success: false, error: { code: 'nope' } }, status);
      render(<Harness resetKey="s1" wsKind="ori" />);
      await settle();
      expect(tokenCalls).toHaveLength(1);
      expect(FakeWebSocket.instances).toHaveLength(0);

      await tick(120_000);
      expect(tokenCalls).toHaveLength(1);
      expect(FakeWebSocket.instances).toHaveLength(0);
      /* 回前台也不再试:这个部署面就是没有中枢。 */
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await tick(0);
      expect(tokenCalls).toHaveLength(1);

      expect(api().session?.id).toBe('s1');
      expect(seqs()).toEqual([1]);
      expect(api().error).toBeNull();
      expect(api().loadFailed).toBe(false);
    }
  );

  it.each([4401, 4403, 4501])(
    '中枢用终态关闭码 %i 拒绝 → 本次装载内放弃,不再换票重连',
    async (code) => {
      render(<Harness resetKey="s1" wsKind="ori" />);
      await settle();
      expect(tokenCalls).toHaveLength(1);
      const ws = lastSocket();
      act(() => {
        ws.serverOpen();
      });
      /* 浏览器拿不到握手的 HTTP 状态码,中枢把拒绝翻成 4xxx 关闭码。 */
      act(() => {
        ws.readyState = 3;
        ws.onclose?.({ code });
      });
      await tick(120_000);
      expect(tokenCalls).toHaveLength(1);
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(api().error).toBeNull();
    }
  );

  it('4503(中枢暂时故障)不是终态:照退避换票重连', async () => {
    render(<Harness resetKey="s1" wsKind="ori" />);
    await settle();
    const ws = lastSocket();
    act(() => {
      ws.serverOpen();
    });
    act(() => {
      ws.readyState = 3;
      ws.onclose?.({ code: 4503 });
    });
    await tick(2_000);
    expect(tokenCalls).toHaveLength(2);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('token 端点网络错 / 5xx → 静默,按退避再试,恢复后照常连上', async () => {
    tokenResponder = () => {
      throw new Error('offline');
    };
    render(<Harness resetKey="s1" wsKind="ori" />);
    await settle();
    expect(tokenCalls).toHaveLength(1);
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(api().error).toBeNull();

    await tick(1_000);
    expect(tokenCalls).toHaveLength(2);
    tokenResponder = () => jsonResponse({ success: false }, 500);
    await tick(2_000);
    expect(tokenCalls).toHaveLength(3);
    expect(FakeWebSocket.instances).toHaveLength(0);

    tokenResponder = defaultToken;
    await tick(4_000);
    expect(tokenCalls).toHaveLength(4);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(api().error).toBeNull();
  });

  it('sending 期间的轮询:WS 开着 6s 兜底,关了回 1.2s;不 sending 时不轮询', async () => {
    const ws = await mountAndOpen();
    snapshotCalls.length = 0;
    /* 不 sending:WS 常开,轮询一次都不该有。 */
    await tick(12_000);
    expect(snapshotCalls).toEqual([]);

    act(() => {
      void api().send('hi');
    });
    await tick(0);
    expect(messagesCalls).toEqual(['/api/t/sessions/s1/messages']);
    expect(api().sending).toBe(true);

    snapshotCalls.length = 0;
    await tick(1_200);
    expect(snapshotCalls).toEqual([]);
    await tick(4_800);
    expect(snapshotCalls).toEqual([1]);

    /* 快路断了 → 轮询立刻回主路节奏。 */
    act(() => ws.serverClose());
    snapshotCalls.length = 0;
    await tick(1_200);
    expect(snapshotCalls).toEqual([1]);
    await tick(1_200);
    expect(snapshotCalls).toEqual([1, 1]);

    /* 回合收尾:流吐 done,sending 释放。 */
    serverEvents = [ev(1, 'user_message'), ev(2, 'awaiting_user_input')];
    act(doneFrame);
    await settle();
    expect(api().sending).toBe(false);
    expect(seqs()).toEqual([1, 2]);
    expect(api().error).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * 每棒上下文(Director 的界面语言)
 * ------------------------------------------------------------------ */

describe('useAgentChat · 每棒上下文', () => {
  it('turnContext 随发消息的请求体一起走;不传就不带', async () => {
    render(<Harness resetKey="s1" turnContext={{ locale: 'zh' }} />);
    await settle();
    act(() => {
      void api().send('hi');
    });
    await tick(0);
    expect(messagesBodies).toEqual([{ locale: 'zh', text: 'hi' }]);
    serverEvents = [ev(1, 'user_message'), ev(2, 'awaiting_user_input')];
    act(doneFrame);
    await settle();

    unmount();
    messagesBodies.length = 0;
    render(<Harness resetKey="s2" />);
    await settle();
    act(() => {
      void api().send('hi');
    });
    await tick(0);
    expect(messagesBodies).toEqual([{ text: 'hi' }]);
    act(doneFrame);
    await settle();
  });
});

/* ------------------------------------------------------------------ *
 * 重连与生命周期
 * ------------------------------------------------------------------ */

describe('useAgentChat · WebSocket 快路 · 重连与生命周期', () => {
  it('断线指数退避 1s→30s 封顶,每次换新 token;稳过 10s 再掉才归零', async () => {
    const ws = await mountAndOpen();
    expect(tokenCalls).toHaveLength(1);

    act(() => ws.serverClose());
    const delays = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
    for (const [i, delay] of delays.entries()) {
      await tick(delay - 1);
      expect(FakeWebSocket.instances).toHaveLength(i + 1);
      await tick(1);
      expect(FakeWebSocket.instances).toHaveLength(i + 2);
      expect(tokenCalls).toHaveLength(i + 2);
      expect(lastSocket().url).toContain(`token=tok-${i + 2}`);
      /* 这一枚也没开成 → 下一档。 */
      act(() => lastSocket().serverClose());
    }

    /* 开成功且稳过 10s → 计数归零,再掉线从 1s 重来。 */
    await tick(30_000);
    const reopened = lastSocket();
    act(() => reopened.serverOpen());
    await tick(10_000);
    act(() => reopened.serverClose());
    const before = FakeWebSocket.instances.length;
    await tick(999);
    expect(FakeWebSocket.instances).toHaveLength(before);
    await tick(1);
    expect(FakeWebSocket.instances).toHaveLength(before + 1);
    expect(api().error).toBeNull();
  });

  it('中枢「接受升级后立刻关」(open→close 循环)→ 退避照样升档,不是每秒一拍换 token', async () => {
    await mountAndOpen();
    for (let i = 0; i < 60; i += 1) {
      act(() => lastSocket().serverClose());
      await tick(1_000);
      act(() => lastSocket().serverOpen());
    }
    /* 60s 里 1+2+4+8+16+30 → 第 1/3/7/15/31s 各一枚,共 6 枚连接 / 6 次 token,
       不是 61。 */
    expect(FakeWebSocket.instances).toHaveLength(6);
    expect(tokenCalls).toHaveLength(6);
    expect(api().error).toBeNull();
  });

  it('开了不到 10s 就掉 → 按原档继续退;稳过 10s 再掉 → 从 1s 重来', async () => {
    const ws = await mountAndOpen();
    act(() => ws.serverClose());
    await tick(1_000);
    act(() => lastSocket().serverClose());
    await tick(2_000);
    expect(FakeWebSocket.instances).toHaveLength(3);

    const third = lastSocket();
    act(() => third.serverOpen());
    await tick(9_999);
    act(() => third.serverClose());
    /* 没稳够 → 下一档 4s。 */
    await tick(3_999);
    expect(FakeWebSocket.instances).toHaveLength(3);
    await tick(1);
    expect(FakeWebSocket.instances).toHaveLength(4);

    const fourth = lastSocket();
    act(() => fourth.serverOpen());
    await tick(10_000);
    act(() => fourth.serverClose());
    /* 稳过 10s → 归零,1s 重来。 */
    await tick(999);
    expect(FakeWebSocket.instances).toHaveLength(4);
    await tick(1);
    expect(FakeWebSocket.instances).toHaveLength(5);
  });

  it('退避带抖动:每档最多再加 25%(random=0.5 → 1s 档 1.125s、2s 档 2.25s)', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const ws = await mountAndOpen();
    act(() => ws.serverClose());
    await tick(1_124);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await tick(1);
    expect(FakeWebSocket.instances).toHaveLength(2);

    act(() => lastSocket().serverClose());
    await tick(2_249);
    expect(FakeWebSocket.instances).toHaveLength(2);
    await tick(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it('回前台:WS 已关就立刻重连(不等退避),挂着的退避计时器作废;后台不动', async () => {
    const ws = await mountAndOpen();
    act(() => ws.serverClose());
    await tick(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    /* 第二枚也没开成 → 退避 2s 在挂着。 */
    act(() => lastSocket().serverClose());

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await tick(0);
    expect(FakeWebSocket.instances).toHaveLength(3);
    /* 原来那颗 2s 计时器已作废:不会再多连一枚。 */
    await tick(2_000);
    expect(FakeWebSocket.instances).toHaveLength(3);

    /* 开着的时候回前台:不重复连。 */
    act(() => lastSocket().serverOpen());
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await tick(0);
    expect(FakeWebSocket.instances).toHaveLength(3);

    /* 切到后台再掉线:visibilitychange 不触发立即重连,只剩退避那条路。 */
    visibility = 'hidden';
    act(() => lastSocket().serverClose());
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await tick(0);
    expect(FakeWebSocket.instances).toHaveLength(3);
    await tick(1_000);
    expect(FakeWebSocket.instances).toHaveLength(4);
  });

  it('卸载:关掉连接,心跳与重连全停', async () => {
    const ws = await mountAndOpen();
    await tick(25_000);
    expect(pings(ws)).toBe(1);

    unmount();
    expect(ws.readyState).toBe(3);
    await tick(120_000);
    expect(pings(ws)).toBe(1);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(tokenCalls).toHaveLength(1);
  });

  it('换会话:旧连接关掉,按新 sessionId 换 token 重连', async () => {
    const ws = await mountAndOpen();
    serverEventsByKey.s2 = [ev(1, 'user_message'), ev(2)];
    rerender(<Harness resetKey="s2" wsKind="ori" />);
    await settle();

    expect(ws.readyState).toBe(3);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(tokenCalls).toEqual([
      { kind: 'ori', sessionId: 's1' },
      { kind: 'ori', sessionId: 's2' },
    ]);
    expect(api().session?.id).toBe('s2');
    expect(seqs()).toEqual([1, 2]);

    /* 旧连接上再来帧也不该进新会话(handler 已摘)。 */
    act(() => ws.serverFrame({ type: 'events', events: [ev(3)] }));
    expect(seqs()).toEqual([1, 2]);
  });

  it('换会话那一帧(refs 已清零、旧连接还挂着)旧连接来帧 → 不进新会话,新会话快照照常装上', async () => {
    serverEventsByKey.s1 = [
      ev(1, 'user_message', 'old-1'),
      ev(2, 'status', 'old-2'),
    ];
    serverEventsByKey.s2 = [
      ev(1, 'user_message', 'new-1'),
      ev(2, 'status', 'new-2'),
    ];
    const oldWs = await mountAndOpen();
    expect(api().events.map((e) => e.id)).toEqual(['old-1', 'old-2']);

    /* 新会话快照请求刚发出的那一刻(装载 effect 里,WS effect 还没轮到拆):
       旧会话的回合还在跑,中枢又推来一帧。 */
    let injected = false;
    onSnapshotRequest = (key) => {
      if (key !== 's2') return;
      onSnapshotRequest = null;
      expect(oldWs.onmessage).not.toBeNull();
      oldWs.serverFrame({
        type: 'events',
        events: [
          ev(1, 'user_message', 'old-1'),
          ev(2, 'status', 'old-2'),
          ev(3, 'token', 'old-3'),
        ],
      });
      injected = true;
    };
    rerender(<Harness resetKey="s2" wsKind="ori" />);
    await settle();

    expect(injected).toBe(true);
    expect(api().session?.id).toBe('s2');
    expect(api().events.map((e) => e.id)).toEqual(['new-1', 'new-2']);
    expect(oldWs.readyState).toBe(3);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(lastSocket().url).toContain('token=tok-2');
  });

  it('换会话后在途的旧会话快照才回来 → 丢弃,不进新会话', async () => {
    serverEventsByKey.s1 = [ev(1, 'user_message', 'old-1')];
    serverEventsByKey.s2 = [
      ev(1, 'user_message', 'new-1'),
      ev(2, 'status', 'new-2'),
    ];
    const ws = await mountAndOpen();
    /* 旧会话的对账快照发出去了(hello 说中枢的尾巴更新),还没回。 */
    holdSnapshots = true;
    serverEventsByKey.s1 = [
      ev(1, 'user_message', 'old-1'),
      ev(2, 'status', 'old-2'),
      ev(3, 'status', 'old-3'),
    ];
    act(() => ws.serverFrame({ type: 'hello', seq: 3 }));
    await tick(0);
    expect(heldSnapshots.map((h) => [h.key, h.after])).toEqual([['s1', 1]]);

    rerender(<Harness resetKey="s2" wsKind="ori" />);
    expect(heldSnapshots.map((h) => [h.key, h.after])).toEqual([
      ['s1', 1],
      ['s2', 0],
    ]);
    /* 旧的先回来(它先发出去)。 */
    heldSnapshots[0].release();
    await tick(0);
    expect(api().session).toBeNull();
    expect(api().events).toEqual([]);

    heldSnapshots[1].release();
    await settle();
    expect(api().session?.id).toBe('s2');
    expect(api().events.map((e) => e.id)).toEqual(['new-1', 'new-2']);
    expect(api().loadFailed).toBe(false);
  });

  it('enabled 变假:连接关掉;变真:重连', async () => {
    const ws = await mountAndOpen();
    rerender(<Harness resetKey="s1" wsKind="ori" enabled={false} />);
    await settle();
    expect(ws.readyState).toBe(3);
    expect(FakeWebSocket.instances).toHaveLength(1);

    rerender(<Harness resetKey="s1" wsKind="ori" enabled />);
    await settle();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});

describe('unfinished work recovery', () => {
  it('shows the saved continuation after a reload without silently starting a billable turn', async () => {
    serverEvents = [
      {
        ...ev(1, 'done'),
        payload: { autoContinue: { hop: 1, resumeAfterMs: 45000 } },
      },
    ];
    render(<Harness resetKey="a" wsKind="director" />);
    await tick();
    expect(api().error).toContain('Work paused before completion');
    expect(api().sending).toBe(false);
    expect(messagesCalls).toHaveLength(0);
  });
});

describe('active turn loaded after a page refresh', () => {
  it.each([false, true])(
    'settles the server lock without sending another turn (live socket: %s)',
    async (live) => {
      serverTurnRunning = true;
      render(<Harness resetKey="s1" wsKind="director" />);
      await settle();
      expect(api().turnRunning).toBe(true);
      expect(api().sending).toBe(false);
      const ws = lastSocket();
      if (live) act(() => ws.serverOpen());
      serverEvents = [ev(1, 'user_message'), ev(2, 'done')];
      serverTurnRunning = false;
      if (live)
        act(() => ws.serverFrame({ type: 'events', events: [ev(2, 'done')] }));
      await tick(live ? 6000 : 1200);
      expect(api().turnRunning).toBe(false);
      expect(seqs()).toEqual([1, 2]);
      expect(messagesCalls).toEqual([]);
      const reads = snapshotCalls.length;
      await tick(6000);
      expect(snapshotCalls.length).toBe(reads);
    }
  );
});
