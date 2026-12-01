/**
 * agent 事件 → WebSocket 中枢(Durable Object `AgentRelay`)的发布面(批⑨)。
 *
 * 事件真相永远是 DB(ori_event / director_agent_event);这条只是快路:
 * appendOriEvents / appendDirectorAgentEvents 落库**成功之后**把同一批事件
 * 喂给 DO,DO 再广播给挂在 `/api/agent/ws` 上的浏览器(多标签页 / 另一台
 * 设备也能看到回合进展)。所以这里每一条纪律都围绕「绝不让回合变差」:
 *
 *   - 没有 DO binding(本地 next dev / 单测 / Cloud Run)→ 静默跳过,行为
 *   - 拿 binding、建 stub、发请求、读响应,任何一步抛都吞掉只 console.warn;
 *     调用方的 append 永远看不到这里的错误。
 *   - 不 await:落库那一刻回合就该往下走,DO 的往返时间不进回合的关键路径;
 *     在途的 publish 交给 ctx.waitUntil,免得响应结束时被 workerd 连带取消。
 *
 * ## 交付语义(审查实锤:**不是**「轮询照旧兜底」)
 *
 * 这条快路是尽力而为,推丢一批**不会**被客户端的增量游标自动补回。客户端
 * (use-agent-chat.ts)把 WS 帧也并进事件流,并把 lastSeq 游标推到帧里最大
 * 的 seq;之后所有补账 —— sending 期间的轮询、流结束后的收尾 GET、hello
 * 对账 —— 都只拉 `?after=lastSeq`。于是「中间一批 publish 失败、后一批成功」
 * = 页面永久少一段(缺几个 token / 少一张状态卡),直到刷新;只有丢的是
 * **最后**一批才会被轮询拉回。彻底的解法只能在客户端(车道 C 的
 * use-agent-chat.ts):帧露出洞(首个 seq > 本地尾巴 + 1)就记下洞底,立刻、
 * 且此后每次对账都从洞底拉,直到 DB 把区间补齐。
 *
 * 服务端能做的是把失败窗口压到最小 —— **失败重试一次**:
 *   - stub.fetch reject(典型:部署时 DO 被 reset,"Durable Object reset
 *     because its code was updated")与 5xx 都在 AGENT_RELAY_RETRY_DELAY_MS
 *     后再试一次,并**重新取 stub** —— reset 之后旧 stub 已断,拿新的才打得
 *     到新实例;4xx 是契约问题,重试无益,不重试。
 *   - 重试也失败才算失败(warn 一行);重试成功也 warn 一行 `recovered`,
 *     tail 里看得出主路在抖。乱序无妨:客户端 mergeEvents 按 seq 排序去重,
 *     晚到的低 seq 照样插进去 —— 这正是重试能补洞的原因。
 */
import 'server-only';

import { getCloudflareContext } from '@opennextjs/cloudflare';

import {
  agentRelayName,
  type WsTokenKind,
} from '@/platform/relay/ws-token';
import type { AgentEvent } from '@/shared/contracts/agent-chat';
import type { UserSignal } from '@/shared/contracts/user-signal';
import { isCloudflareWorker } from '@/shared/lib/env';

/**
 * 两个域共用一条中枢;DO 名 = `${kind}:${sessionId}`(ws-token 的 claims
 * 同字)。名字的拼法与 kind 词表都从车道 R 的纯模块拿(DO 侧 idFromName
 * 用的同一个函数),这边只转出 —— 不在两处各写一份。
 */
export type AgentRelayKind = Exclude<WsTokenKind, 'user'>;
export { agentRelayName };

/**
 * DO binding 的结构类型。app 侧 tsconfig 没带 @cloudflare/workers-types
 * (那套会重定义全局 Request/Response,见 tsconfig exclude 注释),这里只
 * 声明用到的两个方法 —— 真 DurableObjectNamespace 天然满足它。
 */
export interface AgentRelayStub {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
}
export interface AgentRelayNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): AgentRelayStub;
}

/** DO 内部路由(车道 R 的 agent-relay.ts 同一字面量);host 任意,只看 path。 */
export const AGENT_RELAY_PUBLISH_URL = 'https://relay/publish';

/** wrangler.jsonc 里 durable_objects.bindings 的 name(车道 R 同字)。 */
export const AGENT_RELAY_BINDING = 'AGENT_RELAY';

/**
 * 首发失败到重试之间的间隔。DO reset 的重启在百毫秒量级;等太久反而把
 * 「后一批先到、这一批晚到」的窗口拉宽(晚到本身无害,见文件头)。
 */
export const AGENT_RELAY_RETRY_DELAY_MS = 250;

/**
 * 取 AGENT_RELAY binding;拿不到一律 null(不抛)。
 *
 * `isCloudflareWorker` 前置:next dev 下 initOpenNextCloudflareForDev 会给出
 * 一份 wrangler 平台代理,里头可能真有一个 miniflare 的 DO 命名空间,但 DO
 * 类只在 src/worker.ts 里、next dev 根本没在跑 —— 那条路发了也是白发,
 * 还会让每次 append 都 warn 一行。单测 / Cloud Run 没有 `Cloudflare` 全局,
 * 同样在这一关就回 null,连 getCloudflareContext 都不碰。
 */
export function getAgentRelayNamespace(): AgentRelayNamespace | null {
  if (!isCloudflareWorker) return null;
  try {
    const { env } = getCloudflareContext() as unknown as {
      env?: Record<string, unknown>;
    };
    const binding = env?.[AGENT_RELAY_BINDING] as
      | Partial<AgentRelayNamespace>
      | undefined;
    if (
      !binding ||
      typeof binding.idFromName !== 'function' ||
      typeof binding.get !== 'function'
    ) {
      return null;
    }
    return binding as AgentRelayNamespace;
  } catch {
    return null;
  }
}

/**
 * 把在途的 publish 挂到请求之外(messages 路由 keepTurnAliveAfterDisconnect
 * 同款):workerd 在响应结束时会取消该请求名下还没完成的 I/O,回合本身已经
 * 靠 waitUntil 活着,publish(含它的重试)也得挂上去才不会在回合尾巴上丢帧。
 */
function keepAliveAfterResponse(work: Promise<unknown>): void {
  try {
    const { ctx } = getCloudflareContext() as {
      ctx?: { waitUntil?: (p: Promise<unknown>) => void };
    };
    ctx?.waitUntil?.(work);
  } catch {
    // 非 workerd:没有 ctx,进程本来就不会被回收。
  }
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

type PublishAttempt =
  | { ok: true }
  | { ok: false; retryable: boolean; reason: string; cause?: unknown };

/**
 * 一次投递。**每次都重新取 stub**(见文件头);同步抛(binding 坏了 / 名字
 * 非法)与 fetch reject 同一待遇 —— 都算「网络级失败」,可重试。永不抛。
 */
async function attemptPublish(
  relay: AgentRelayNamespace,
  name: string,
  body: string
): Promise<PublishAttempt> {
  try {
    const stub = relay.get(relay.idFromName(name));
    const res = await stub.fetch(AGENT_RELAY_PUBLISH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    if (res.ok) return { ok: true };
    return {
      ok: false,
      retryable: res.status >= 500,
      reason: `HTTP ${res.status}`,
    };
  } catch (err) {
    return { ok: false, retryable: true, reason: 'fetch threw', cause: err };
  }
}

/**
 * 首发 + 至多一次重试。所有出口都是 return:这个 promise 挂在 waitUntil
 * 上,永不 reject。
 */
async function deliver(
  relay: AgentRelayNamespace,
  name: string,
  body: string,
  tag: string
): Promise<void> {
  try {
    const first = await attemptPublish(relay, name, body);
    if (first.ok) return;
    if (!first.retryable) {
      console.warn(`${tag} rejected: ${first.reason}`);
      return;
    }
    await sleep(AGENT_RELAY_RETRY_DELAY_MS);
    const second = await attemptPublish(relay, name, body);
    if (second.ok) {
      console.warn(`${tag} recovered on retry (first attempt: ${first.reason})`);
      return;
    }
    const message = `${tag} failed after retry: ${second.reason}`;
    const cause = second.cause ?? first.cause;
    if (cause === undefined) console.warn(message);
    else console.warn(message, cause);
  } catch (err) {
    console.warn(`${tag} failed`, err);
  }
}

/**
 * 把一批**已落库**的事件推给该会话的 DO。同步返回、永不抛;无 binding 时
 * 零副作用。DO 侧契约(车道 R):`POST /publish` body `{ sessionId, events }`,
 * 广播 `{ type: 'events', events }` 给全部连接并记 lastSeq(同一回合多批
 * 可能乱序到达,lastSeq 取 max)。
 */
export function publishAgentEvents(
  kind: AgentRelayKind,
  sessionId: string,
  events: readonly AgentEvent[]
): void {
  publishToRelay(kind, sessionId, events);
}

/**
 * 用户级状态信号(contracts/user-signal.ts)→ 该用户的 `user:${userId}` 频道。
 * 与 publishAgentEvents 同一条投递链(DO 直投 / 执行器走 HTTP 桥 / 都没有就
 * 静默),同样即发即忘、永不抛。调用方必须在**事务提交之后**调用。
 */
export function publishUserSignals(
  userId: string,
  signals: readonly UserSignal[]
): void {
  if (!userId) return;
  publishToRelay('user', userId, signals);
}

function publishToRelay(
  kind: WsTokenKind,
  sessionId: string,
  events: readonly unknown[]
): void {
  if (events.length === 0) return;
  const name = agentRelayName(kind, sessionId);
  const tag = `[agent-relay] publish ${name}`;
  try {
    const relay = getAgentRelayNamespace();
    if (!relay) {
      /*
       * 2026-09-06:回合搬到 Cloud Run 执行器上跑之后,执行器进程没有 DO
       * binding,快路改走 HTTP:POST 给 Worker 的 `/api/agent/relay/publish`
       * (PLATFORM_RPC_SECRET 门),Worker 再转给 DO。没配这两个 env 的环境
       */
      const bridge = relayPublishBridge();
      if (!bridge) return;
      void deliverOverHttp(bridge, kind, sessionId, events, tag);
      return;
    }
    const body = JSON.stringify({ sessionId, events });
    keepAliveAfterResponse(deliver(relay, name, body, tag));
  } catch (err) {
    /* 连请求体都没拼出来(事件里有序列化不了的东西)—— 与网络失败同一待遇。 */
    console.warn(`${tag} skipped`, err);
  }
}

/** 非 Worker 进程的发布桥(执行器):Worker 端点 + 平台 RPC 密钥。 */
function relayPublishBridge(): { url: string; secret: string } | null {
  const url = process.env.AGENT_RELAY_PUBLISH_URL;
  const secret = process.env.PLATFORM_RPC_SECRET;
  if (!url || !secret) return null;
  return { url, secret };
}

/**
 * HTTP 桥投递:首发 + 一次重试,永不抛(与 DO 直投同一纪律)。Worker 侧的
 * `/api/agent/relay/publish` 收到后原样交给 DO,自己再做一次重试。
 */
async function deliverOverHttp(
  bridge: { url: string; secret: string },
  kind: WsTokenKind,
  sessionId: string,
  events: readonly unknown[],
  tag: string
): Promise<void> {
  const body = JSON.stringify({ kind, sessionId, events });
  const attempt = async (): Promise<PublishAttempt> => {
    try {
      const res = await fetch(bridge.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-platform-secret': bridge.secret,
        },
        body,
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) return { ok: true };
      return {
        ok: false,
        retryable: res.status >= 500,
        reason: `HTTP ${res.status}`,
      };
    } catch (err) {
      return { ok: false, retryable: true, reason: 'fetch threw', cause: err };
    }
  };
  try {
    const first = await attempt();
    if (first.ok) return;
    if (!first.retryable) {
      console.warn(`${tag} (http bridge) rejected: ${first.reason}`);
      return;
    }
    await sleep(AGENT_RELAY_RETRY_DELAY_MS);
    const second = await attempt();
    if (second.ok) return;
    console.warn(`${tag} (http bridge) failed after retry: ${second.reason}`);
  } catch (err) {
    console.warn(`${tag} (http bridge) failed`, err);
  }
}

/**
 * Worker 侧桥端点用:把一批事件直投 DO 并**等到**投递结束(HTTP 桥的调用方
 * 要拿到成败;而 publishAgentEvents 是即发即忘)。无 binding → false。
 */
export async function publishAgentEventsNow(
  kind: WsTokenKind,
  sessionId: string,
  events: readonly unknown[]
): Promise<boolean> {
  if (events.length === 0) return true;
  const relay = getAgentRelayNamespace();
  if (!relay) return false;
  const name = agentRelayName(kind, sessionId);
  await deliver(relay, name, JSON.stringify({ sessionId, events }), `[agent-relay] bridge ${name}`);
  return true;
}
