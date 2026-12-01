/**
 * POST /api/agent/relay/publish —— 事件推送的 HTTP 桥(2026-09-06)。
 *
 * Director agent 回合搬到 Cloud Run 执行器上跑之后,执行器进程没有
 * AgentRelay 的 DO binding;它把每一批**已落库**的事件 POST 到这里,Worker
 * 再原样交给 DO 广播给挂在 `/api/agent/ws` 上的浏览器。事件真相仍在 DB
 * (客户端轮询照旧兜底),这条桥只是让执行器上的回合也享有 WS 直播。
 *
 * 门:`x-platform-secret` 必须等于 PLATFORM_RPC_SECRET(与 Worker → platform-api
 * 的内网 RPC 同一把钥匙,反向复用)。密钥没配 → 404(fail-closed,不暴露
 * 端点存在);不匹配 → 404 同答。载荷 `{ kind, sessionId, events }`,
 * kind 认 'ori' | 'director'(agent 事件)与 'user'(用户级状态信号,
 * sessionId = 用户 id)。事件不做属主校验:能拿到这把钥匙的只有
 * 我们自己的服务,而且它推的东西已经在 DB 里 —— 这里只是广播。
 *
 * 无 DO binding(本地 next dev)→ 501,与 ws-token 路由同一口径。
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AgentEvent } from '@/shared/contracts/agent-chat';
import { UserSignal } from '@/shared/contracts/user-signal';
import { publishAgentEventsNow } from '@/shared/models/agent-relay-publish';

/* user 频道只收状态信号(contracts/user-signal.ts),会话频道只收 agent 事件 ——
   两种载荷不串台。 */
const Body = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['ori', 'director']),
    sessionId: z.string().min(1).max(128),
    events: z.array(AgentEvent).min(1).max(500),
  }),
  z.object({
    kind: z.literal('user'),
    sessionId: z.string().min(1).max(128),
    events: z.array(UserSignal).min(1).max(100),
  }),
]);

function secretsMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function POST(request: Request) {
  const secret = process.env.PLATFORM_RPC_SECRET;
  const provided = request.headers.get('x-platform-secret') ?? '';
  if (!secret || !provided || !secretsMatch(secret, provided)) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid publish payload' }, { status: 400 });
  }
  const { kind, sessionId, events } = parsed.data;
  const delivered = await publishAgentEventsNow(kind, sessionId, events);
  if (!delivered) {
    return NextResponse.json({ error: 'relay unavailable' }, { status: 501 });
  }
  return NextResponse.json({ ok: true, published: events.length });
}
