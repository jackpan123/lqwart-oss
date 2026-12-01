/**
 * POST /api/agent/ws-token —— 换一张 WebSocket 连接票(批⑨)。
 *
 * body `{ kind: 'ori' | 'director' | 'user', sessionId }` →(`user` 时 sessionId
 * 必须是登录用户自己的 id —— 用户级状态信号频道,见 contracts/user-signal.ts)
 *
 *   200 `{ success: true, data: { token, url }, token, url }`
 *       url 是相对路径 `/api/agent/ws?token=…`,客户端自己拼 `wss://{host}`;
 *       token 只在这条查询串里出现一次(连接那一下),5 分钟过期。
 *       顶层与 data 里各放一份:仓库里其它 BFF 都是 itemJson 信封
 *       (客户端 `Envelope<T>` 读 data),而批⑨规格写的是裸 `{ token, url }`
 *       —— 两种读法都能过,不给并行车道留一个整合失败点。
 *   401 未登录;400 入参不成形;404 会话不存在 / 非属主(两者同答,不泄露
 *       别人的会话存在与否 —— 属主校验都在模型层的 where 里)。
 *   429 同一 (user, kind, session) 一分钟内换票超过 WS_TOKEN_BURST_MAX 张
 *       —— 换票风暴的断路器,见 allowWsTokenBurst。
 *   501 本部署面没有 AgentRelay(本地 next dev / Cloud Run)或签名密钥没配
 *
 *   客户端(use-agent-chat.ts requestWsUrl)的分流:4xx 与 501 = 本会话不再
 *   试;其它 5xx / 网络错 = 退避重试。所以 429 一出,风暴当场停。
 *
 * 与 DO 侧共用同一密钥同一算法:`AGENT_WS_SECRET`,缺省回落 `AUTH_SECRET`
 * (better-auth 那把,生产已配)。签发/验签的纯函数归车道 R 的
 * `@/platform/relay/ws-token`;这里只负责「谁」「哪条会话」的门。
 *
 * ⚠️ 合并顺序(审查实锤):本文件**静态 import 车道 R 的模块**,R 没落地时
 * tsc 与 next build 都停在那一行(TS2307),CF 前端面直接构建失败。push dev
 * 即上线 —— 本路由必须与 R **同一次**落 dev,或 R 先落。不能为了解耦把 HMAC
 * 在这边再抄一份:两份实现必漂移,漂移的症状是每张票都验不过、每个标签页
 * 每秒重连(见 429 那条)。
 */
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { z } from 'zod';

import { envConfigs } from '@/config';
import { signWsToken, WS_TOKEN_TTL_MS } from '@/platform/relay/ws-token';
import { errorJson } from '@/shared/lib/bff-envelope';
import { getAgentRelayNamespace } from '@/shared/models/agent-relay-publish';
import { getDirectorAgentSessionById } from '@/shared/models/director-agent';
import { getOriSession } from '@/shared/models/ori-session';
import { getSignUser } from '@/shared/models/user';

/*
 * 票的寿命 WS_TOKEN_TTL_MS(5 分钟)从车道 R 的模块拿,不在这边再抄一份:
 * 只够握手用,断线重连由客户端重新换票,不续期。
 *
 * **claims.exp 是 epoch 毫秒**(`Date.now() + WS_TOKEN_TTL_MS`),不是 JWT
 * 惯例的秒 —— 与 R 的 verifyWsToken(`exp <= now` 即过期,now = Date.now())
 * 同刻度。单位错哪边都静默(tsc 看两边都是 number):验签按秒读毫秒 = 票
 * 永不过期,拿到 URL 里 token 的人能无限期订阅这条会话;按毫秒读秒 = 票签
 * 出来就已过期,每个标签页每秒换票重连而页面毫无提示。所以
 * tests/models/agent-relay-publish.test.ts 的「ws-token 契约」段用**本路由的
 * 真实调用形态**钉死:签出的票 5 分钟内验得过、5 分零 1 秒后 verify 必为 null。
 */

/**
 * 换票风暴的断路器(审查实锤:客户端 onopen 就把退避归零,中枢「先接受再
 * 关」—— 密钥两侧不一致、exp 单位失配、DO 在 reset 循环里 —— 时每个标签页
 * 每秒换一次票,每张票都是两笔库查询,没有上限)。同一 (user, kind, session)
 * 在 WS_TOKEN_BURST_WINDOW_MS 内超过 WS_TOKEN_BURST_MAX 张就回 429:客户端
 * 把 4xx 当「这面没有中枢」,本会话不再试,风暴当场停,页面回到纯轮询(与
 * 7 张/标签页,四个标签页同时重连也不到 30。
 *
 * 只在本 isolate 内存里记账 —— 粗保险丝,不是精确配额:CF 上不同 isolate
 * 各限各的,isolate 回收即清零;体量 ≤ WS_TOKEN_BURST_KEYS_MAX 键 × 30 个
 * 时间戳。被拒的请求不记账,窗口不会被风暴自己续命。
 */
const WS_TOKEN_BURST_WINDOW_MS = 60_000;
const WS_TOKEN_BURST_MAX = 30;
const WS_TOKEN_BURST_KEYS_MAX = 2_000;
const wsTokenBurst = new Map<string, number[]>();

function allowWsTokenBurst(key: string, now: number): boolean {
  const since = now - WS_TOKEN_BURST_WINDOW_MS;
  const hits = (wsTokenBurst.get(key) ?? []).filter((t) => t > since);
  const allowed = hits.length < WS_TOKEN_BURST_MAX;
  if (allowed) hits.push(now);
  wsTokenBurst.set(key, hits);
  if (wsTokenBurst.size > WS_TOKEN_BURST_KEYS_MAX) {
    for (const [other, stamps] of wsTokenBurst) {
      if (other === key) continue;
      if (stamps.length === 0 || stamps[stamps.length - 1] <= since) {
        wsTokenBurst.delete(other);
      }
    }
  }
  return allowed;
}

const TokenInput = z.object({
  kind: z.enum(['ori', 'director', 'user']),
  sessionId: z.string().trim().min(1).max(128),
});

/**
 * 签名密钥:wrangler secret 先于 process.env(OpenNext 每个请求把字符串
 * binding 灌进 process.env,两处通常同值;直接读 env 是为了不依赖那一步),
 * `AGENT_WS_SECRET` 先于 `AUTH_SECRET`。空串视同未配。
 */
function getAgentWsSecret(): string {
  let cfEnv: Record<string, unknown> | undefined;
  try {
    cfEnv = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {
    cfEnv = undefined;
  }
  const pick = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length > 0 ? value : undefined;
  return (
    pick(cfEnv?.AGENT_WS_SECRET) ??
    pick(process.env.AGENT_WS_SECRET) ??
    pick(cfEnv?.AUTH_SECRET) ??
    pick(process.env.AUTH_SECRET) ??
    pick(envConfigs.auth_secret) ??
    ''
  );
}

/**
 * 501:这一面没有实时中枢。信封词表(http-envelope,冻结契约)里没有
 * not_implemented 一档,状态码按批⑨规格给 501(客户端只看状态码决定
 * 连不连),code 取最贴近的 `accepts_disabled`。
 */
function relayUnavailable(message: string): Response {
  return Response.json(
    { success: false, error: { code: 'accepts_disabled', message } },
    { status: 501, headers: { 'cache-control': 'no-store' } }
  );
}

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = TokenInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      return errorJson('validation', 'invalid ws-token input');
    }
    const { kind, sessionId } = parsed.data;

    if (!allowWsTokenBurst(`${user.id}:${kind}:${sessionId}`, Date.now())) {
      console.warn(
        `[api/agent/ws-token] ${kind}:${sessionId} asked for more than ${WS_TOKEN_BURST_MAX} tokens in a minute; refusing (client falls back to polling)`
      );
      return errorJson(
        'rate_limited',
        'too many ws-token requests for this session',
        { retryable: true, retryAfterMs: WS_TOKEN_BURST_WINDOW_MS }
      );
    }

    /* 先看这一面有没有中枢,再碰库:next dev / Cloud Run 上每次装载会话都
       来问一次,不该为一个恒定的 501 多查一遍会话表。 */
    if (!getAgentRelayNamespace()) {
      return relayUnavailable('agent relay is not deployed on this face');
    }
    const secret = getAgentWsSecret();
    if (!secret) {
      console.warn(
        '[api/agent/ws-token] neither AGENT_WS_SECRET nor AUTH_SECRET is set; realtime relay disabled'
      );
      return relayUnavailable('agent relay signing secret is not configured');
    }

    /* user 频道(contracts/user-signal.ts)的「会话」就是用户本人:只给自己签,
       不碰库;别人的 id 与不存在的会话同答 404。 */
    const owned =
      kind === 'user'
        ? sessionId === user.id
        : kind === 'ori'
          ? await getOriSession(user.id, sessionId)
          : await getDirectorAgentSessionById(user.id, sessionId);
    if (!owned) return errorJson('not_found', 'session not found');

    /* epoch **毫秒**,与车道 R 的 verifyWsToken 同单位(见 WS_TOKEN_TTL_MS)。 */
    const expiresAtMs = Date.now() + WS_TOKEN_TTL_MS;
    const token = await signWsToken(
      { kind, sessionId, userId: user.id, exp: expiresAtMs },
      secret
    );
    const url = `/api/agent/ws?token=${encodeURIComponent(token)}`;
    return Response.json(
      { success: true as const, data: { token, url }, token, url },
      { status: 200, headers: { 'cache-control': 'no-store' } }
    );
  } catch (err) {
    console.error('[api/agent/ws-token] POST failed', err);
    return errorJson('internal', 'ws-token failed');
  }
}
