/**
 * AgentRelay —— agent 事件实时推送的中枢(Cloudflare Durable Object,批⑨车道 R)。
 *
 * 一个 DO 实例 = 一条 agent 会话,名字 `${kind}:${sessionId}`(kind ∈ ori |
 * director,Director 与 Ori 共用这一个类)。它只做两件事:
 *
 *   - `GET /connect?token=`:验票 → `WebSocketPair` → Hibernation API 收下
 *     server 端 → 先发一帧 `{type:'hello', seq}`(seq = 本 DO 记住的最后一个
 *     事件序号,客户端拿它跟本地尾巴对账,比本地新就拉一次快照)。
 *   - `POST /publish` `{ sessionId, events }`:把一批**已落库**的事件原样广播
 *     `{type:'events', events}` 给全部连接;把 max(seq) 记进 storage。
 *
 * 纪律:事件真相永远是 DB,这里只是快路。所以:
 *
 *   - DO 里不落用户数据:storage 只有一个 `lastSeq` 数字;事件本体只过手不存。
 *   - 任何一条连接 send 失败只影响那一条(关掉它,客户端自己重连 + 对账);
 *     `/publish` 永远 2xx 回给发布方 —— 发布方(agent-relay-publish.ts)本来
 *     也不 await 它。
 *   - Hibernation API:`ctx.acceptWebSocket` 收下的连接在 DO 空闲时不占内存、
 *     不计费;客户端 25s 一次的 `{"type":"ping"}` 由运行时自动回 pong
 *     (setWebSocketAutoResponse),连 DO 都不用唤醒。
 *
 * 票(token)的签发/验签在 ./ws-token.ts;worker 入口(src/worker.ts →
 * handleAgentWs)验一次决定路由到哪个 DO,DO 里再验一次 —— DO 不信任任何
 * 调用方,哪怕是自家 worker。
 *
 * ## 拒绝连接 = 先升级、再用关闭码关(审查实锤)
 *
 * 浏览器的 WebSocket API 看不到握手失败的 HTTP 状态码:401 / 501 / 503 到页面
 * 上都只是 onerror + onclose(1006),客户端分不清「这面没有中枢」和「网络抖
 * 了一下」,只能无限退避重连(每回都换票 = 两笔库查询)。所以 worker 入口
 * (handleAgentWs)对浏览器的**每一种**拒绝都走 rejectUpgrade:把升级做完
 * (101),随即用 ws-token.ts 的 WS_CLOSE 码关掉;页面在 `onclose.code` 上读到
 * 原因,`wsCloseIsFinal()` 决定放弃还是退避。DO 自己的 `/connect` 仍回 HTTP
 * 401 / 403 —— 它只被 worker 调,worker 负责翻译成关闭码。HTTP 状态码只剩
 * 426(根本不是 WebSocket 升级:curl / 探测器)还是直接回给请求方。
 *
 * 类型来源:本仓 app 侧不带 @cloudflare/workers-types(会重定义全局
 * Request/Response),`DurableObject` / `DurableObjectState` / `WebSocketPair`
 * 这些 workerd 专属的名字由 src/shared/types/cloudflare-workers.d.ts 的最小
 */
import { DurableObject } from 'cloudflare:workers';

import {
  agentRelayName,
  agentRelaySecret,
  verifyWsToken,
  WS_CLOSE,
  type AgentRelayEnv,
  type WsCloseCode,
} from './ws-token';

/* 密钥挑选与 env 形状归 ws-token.ts(签票的路由要用同一份);这里转出,
   worker 入口与既有引用不用改。 */
export { agentRelaySecret, type AgentRelayEnv };

/** worker 入口上 WebSocket 升级的路径(ws-token 端点回给客户端的 url 同字)。 */
export const AGENT_WS_PATH = '/api/agent/ws';
/** DO 内部路由;host 任意(DO 的 fetch 不走 DNS),只看 path。 */
export const RELAY_CONNECT_URL = 'https://relay/connect';
export const RELAY_PUBLISH_URL = 'https://relay/publish';

const PING_FRAME = '{"type":"ping"}';
const PONG_FRAME = '{"type":"pong"}';
/** storage 里唯一的一把键:最后广播过的事件 seq。 */
const LAST_SEQ_KEY = 'lastSeq';
/** workerd 单条 WebSocket 消息上限 1 MiB;留余量,超了拆成单事件帧。 */
const MAX_FRAME_BYTES = 900 * 1024;

const encoder = new TextEncoder();

/** worker 入口拿到的 env:多一个 DO binding(没部署 DO 的面上就是 undefined)。 */
export interface AgentRelayWorkerEnv extends AgentRelayEnv {
  AGENT_RELAY?: DurableObjectNamespace<AgentRelay>;
}

export function isWebSocketUpgrade(request: Request): boolean {
  return request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
}

function text(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  });
}

/**
 * 拒绝一条浏览器 WebSocket 连接的**唯一**正确姿势:先把升级做完(101),再用
 * 应用层关闭码把 server 端关掉 —— 浏览器看不到握手失败的 HTTP 状态码,但看得
 * 到关闭码(onopen 紧接着 onclose(code, reason))。客户端据
 * `wsCloseIsFinal(code)` 决定放弃还是退避。
 *
 * 只能用在 Upgrade 请求上:workerd 不许对非 Upgrade 请求回 webSocket。
 * reason 走的是 close 帧(≤ 123 字节),只给 DevTools 看,客户端逻辑只认 code。
 */
export function rejectUpgrade(code: WsCloseCode, reason: string): Response {
  const pair = new WebSocketPair();
  const server = pair[1];
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: pair[0] });
}

/** 一次 send 失败只影响这一条连接:关掉它,客户端自己重连 + 对账。 */
function send(ws: WebSocket, frame: string): boolean {
  try {
    ws.send(frame);
    return true;
  } catch (err) {
    console.warn('[agent-relay] send failed; closing socket', err);
    try {
      ws.close(1011, 'send failed');
    } catch {
      // 对端已经没了。
    }
    return false;
  }
}

function fitsFrame(frame: string): boolean {
  /* UTF-16 长度 ×3 是 UTF-8 字节数的上界,小帧不用真编码一遍。 */
  return (
    frame.length * 3 <= MAX_FRAME_BYTES ||
    encoder.encode(frame).byteLength <= MAX_FRAME_BYTES
  );
}

/** 整批装得下就一帧;装不下拆成单事件帧;单个事件还超就跳过(客户端拉快照兜底)。 */
function framesFor(events: unknown[]): string[] {
  const whole = JSON.stringify({ type: 'events', events });
  if (fitsFrame(whole)) return [whole];
  const frames: string[] = [];
  for (const event of events) {
    const single = JSON.stringify({ type: 'events', events: [event] });
    if (fitsFrame(single)) {
      frames.push(single);
    } else {
      console.warn(
        '[agent-relay] event exceeds the websocket frame budget; skipped (client reconciles from the snapshot)'
      );
    }
  }
  return frames;
}

interface PublishBody {
  sessionId: string;
  events: unknown[];
}

function parsePublish(body: unknown): PublishBody | null {
  if (!body || typeof body !== 'object') return null;
  const { sessionId, events } = body as {
    sessionId?: unknown;
    events?: unknown;
  };
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  if (!Array.isArray(events)) return null;
  return { sessionId, events };
}

function maxSeq(events: unknown[], floor: number): number {
  let max = floor;
  for (const event of events) {
    const seq =
      event && typeof event === 'object'
        ? (event as { seq?: unknown }).seq
        : undefined;
    if (typeof seq === 'number' && Number.isFinite(seq) && seq > max) {
      max = seq;
    }
  }
  return max;
}

/** DO `/connect` 回的 HTTP 状态 → 给浏览器看的关闭码。 */
function closeCodeForRelayStatus(status: number): WsCloseCode {
  if (status === 401) return WS_CLOSE.BAD_TOKEN;
  if (status === 403) return WS_CLOSE.FORBIDDEN;
  return WS_CLOSE.RELAY_ERROR;
}

/**
 * worker 入口的 `/api/agent/ws` 处理:验票 → 按 claims 选 DO → 把升级请求
 * 原样转给它。
 *
 * 只有「根本不是 WebSocket 升级」才回 HTTP 426(那是 curl / 探测器,不是
 * 浏览器);其余每一种拒绝都走 rejectUpgrade —— 升级做完再按 WS_CLOSE 关掉,
 * 原因写在关闭码里给页面看:
 *   4501 这一面没有 DO binding / 没配密钥(客户端据此放弃,行为与批⑨之前相同);
 *   4401 票坏 / 过期 / 两侧密钥不一致(放弃);4403 票不属于这条会话(放弃);
 *   4503 DO 抛错或回了 101 以外的状态(退避重连)。
 * 本函数自己不抛:stub.fetch 的 reject 也翻成 4503;src/worker.ts 的 catch
 * 只是最后一道网。
 */
export async function handleAgentWs(
  request: Request,
  env: AgentRelayWorkerEnv
): Promise<Response> {
  if (!isWebSocketUpgrade(request)) {
    return text(426, 'expected a websocket upgrade');
  }
  const relay = env.AGENT_RELAY;
  if (!relay) {
    return rejectUpgrade(
      WS_CLOSE.RELAY_UNAVAILABLE,
      'agent relay is not deployed on this face'
    );
  }
  const secret = agentRelaySecret(env);
  if (!secret) {
    return rejectUpgrade(
      WS_CLOSE.RELAY_UNAVAILABLE,
      'agent relay signing secret is not configured'
    );
  }
  const token = new URL(request.url).searchParams.get('token');
  const claims = token ? await verifyWsToken(token, secret) : null;
  if (!token || !claims) {
    return rejectUpgrade(WS_CLOSE.BAD_TOKEN, 'invalid or expired token');
  }

  let response: Response;
  try {
    const stub = relay.get(
      relay.idFromName(agentRelayName(claims.kind, claims.sessionId))
    );
    const target = new URL(RELAY_CONNECT_URL);
    target.searchParams.set('token', token);
    /* 用原请求做 init:Upgrade / Sec-WebSocket-* 头原样带过去,DO 回的 101 +
       webSocket 直接作为本 worker 的响应就完成了升级。 */
    response = await stub.fetch(new Request(target, request));
  } catch (err) {
    /* DO 部署中 reset / 过载 / 本地没有这个类:都是暂时的,让客户端退避。 */
    console.warn('[agent-relay] connect via durable object failed', err);
    return rejectUpgrade(WS_CLOSE.RELAY_ERROR, 'agent relay unavailable');
  }
  if (response.status === 101) return response;
  /* DO 没接。401 / 403 是票的问题(worker 刚验过同一张票,到这里只可能是
     两侧密钥不一致或路由错位),其余当中枢故障。正文不要了。 */
  void response.body?.cancel().catch(() => undefined);
  console.warn(
    `[agent-relay] durable object refused the connection: HTTP ${response.status}`
  );
  return rejectUpgrade(
    closeCodeForRelayStatus(response.status),
    `agent relay refused the connection (HTTP ${response.status})`
  );
}

export class AgentRelay extends DurableObject<AgentRelayEnv> {
  constructor(ctx: DurableObjectState, env: AgentRelayEnv) {
    super(ctx, env);
    /* 心跳由运行时代答,DO 继续休眠。每次构造(含休眠后唤醒)都设一遍是
       官方用法:auto-response 配置不随 DO 实例持久化。 */
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(PING_FRAME, PONG_FRAME)
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/connect') return this.connect(request, url);
    if (url.pathname === '/publish') {
      return request.method === 'POST'
        ? this.publish(request)
        : text(405, 'method not allowed');
    }
    return text(404, 'not found');
  }

  /**
   * 这里的 401 / 403 是 HTTP,不是关闭码:`/connect` 只被 worker 入口
   * (handleAgentWs)调,由它翻成浏览器看得见的 WS_CLOSE 码。
   */
  private async connect(request: Request, url: URL): Promise<Response> {
    if (!isWebSocketUpgrade(request)) {
      return text(426, 'expected a websocket upgrade');
    }
    const secret = agentRelaySecret(this.env);
    const token = url.searchParams.get('token');
    const claims = secret && token ? await verifyWsToken(token, secret) : null;
    if (!claims) return text(401, 'invalid or expired token');
    /* idFromName 造出来的 id 带 name:票上的会话必须就是本实例,防止 worker
       侧路由错位把 A 会话的票接到 B 会话的广播上。 */
    const name = this.ctx.id.name;
    if (
      typeof name === 'string' &&
      name !== agentRelayName(claims.kind, claims.sessionId)
    ) {
      return text(403, 'token is for another session');
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    send(server, JSON.stringify({ type: 'hello', seq: await this.lastSeq() }));
    return new Response(null, { status: 101, webSocket: client });
  }

  private async publish(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return text(400, 'publish body must be JSON');
    }
    const parsed = parsePublish(body);
    if (!parsed) return text(400, 'expected { sessionId, events: [] }');
    const name = this.ctx.id.name;
    if (typeof name === 'string' && !name.endsWith(`:${parsed.sessionId}`)) {
      return text(400, 'sessionId does not belong to this relay');
    }

    const previous = await this.lastSeq();
    const seq = maxSeq(parsed.events, previous);
    if (seq > previous) await this.ctx.storage.put(LAST_SEQ_KEY, seq);
    const sockets = this.ctx.getWebSockets();
    const delivered =
      parsed.events.length > 0 && sockets.length > 0
        ? this.broadcast(sockets, parsed.events)
        : 0;
    return json(200, { ok: true, seq, sockets: sockets.length, delivered });
  }

  private async lastSeq(): Promise<number> {
    const stored = await this.ctx.storage.get<number>(LAST_SEQ_KEY);
    return typeof stored === 'number' && Number.isFinite(stored) ? stored : 0;
  }

  /** 回「完整收到这一批」的连接数;失败的连接已被 send() 关掉。 */
  private broadcast(sockets: WebSocket[], events: unknown[]): number {
    const frames = framesFor(events);
    let delivered = 0;
    for (const ws of sockets) {
      let intact = true;
      for (const frame of frames) {
        if (!send(ws, frame)) {
          intact = false;
          break;
        }
      }
      if (intact) delivered += 1;
    }
    return delivered;
  }

  /* ---- Hibernation API 钩子:休眠中的 DO 由运行时按需唤醒来跑这几个。 ---- */

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    if (typeof message !== 'string') return;
    let frame: unknown;
    try {
      frame = JSON.parse(message);
    } catch {
      return;
    }
    const type =
      frame && typeof frame === 'object'
        ? (frame as { type?: unknown }).type
        : undefined;
    /* 自动应答只认字节级相同的那一句;别的序列化(带空格等)落到这里。
       网关自己存事件、能按 last_event_id 补帧,我们的 DO 只存一个 lastSeq
       数字,补不了帧;而客户端重连时直接回 DB 拉一次增量比问 DO 更强
       (DO 被重置/驱逐后它记的 seq 还会倒退回 0 —— use-agent-chat.ts 的
       hello 处理正是据此在重连时强制对账)。 */
    if (type === 'ping') send(ws, PONG_FRAME);
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string
  ): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // 对端已关,或 code 是 1005/1006 这类不允许回发的保留码。
    }
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.warn('[agent-relay] websocket error', error);
    try {
      ws.close(1011, 'websocket error');
    } catch {
      // 已经关了。
    }
  }
}
