/**
 * WebSocket 连接票的签发/验签 + 握手契约(批⑨,车道 R)—— 纯函数、零依赖,
 * node、workerd、浏览器三边同一份代码(Web Crypto HMAC-SHA256 到处都有
 * `crypto.subtle`;客户端只用到下面的关闭码常量,不会碰 crypto)。
 *
 * 票的形状:`base64url(JSON claims) + '.' + base64url(HMAC-SHA256(secret, 前半段))`
 * —— JWS 的骨架但不带 header:算法固定死,没必要给对方一个可协商的字段。
 *
 * 谁签谁验:
 *     校验之后签,`exp = Date.now() + WS_TOKEN_TTL_MS`(**Unix 毫秒**)。
 *   - 验:worker 入口(src/worker.ts → handleAgentWs,决定路由到哪个 DO)与
 *     DO 本身(AgentRelay `/connect`)各验一次。
 *   - 密钥三处**必须同一把**:签票的路由、worker 入口、DO 都该用本文件的
 *     `agentRelaySecret(env)` 从 Cloudflare env 里挑(`AGENT_WS_SECRET` 先于
 *     `AUTH_SECRET`,两者都是 wrangler secret)。路由若另走 process.env / 配置
 *     表兜底,就会出现「路由签得出、worker 验不过」—— 每张票都被 4401 关掉
 *     (审查实锤:本地 `wrangler dev` 没有 .dev.vars 而 .env 有 AUTH_SECRET
 *     时正是这样;生产两侧都读 wrangler secret,不受影响)。
 *
 * 验签失败的每一种情况(缺段 / 坏 base64 / 坏 JSON / 形状不对 / 签名不符 /
 * 过期)都回 null,不抛 —— 调用方只需要一个「放不放」的答案,细分原因在
 * 鉴权面上没有价值,反而是给探测者递信息。
 */

/**
 * `user`:用户级状态信号频道(contracts/user-signal.ts),sessionId = 用户 id,
 * 签票时校验它就是登录用户本人。
 */
export const WS_TOKEN_KINDS = ['ori', 'director', 'user'] as const;
export type WsTokenKind = (typeof WS_TOKEN_KINDS)[number];

/** 票的寿命:只够握手用;断线重连由客户端重新换票,不续期。 */
export const WS_TOKEN_TTL_MS = 5 * 60_000;

export interface WsTokenClaims {
  kind: WsTokenKind;
  sessionId: string;
  userId: string;
  /** 过期时刻,Unix 毫秒(与 `Date.now()` 同刻度);`exp <= now` 即过期。 */
  exp: number;
}

/** DO 实例名 = `${kind}:${sessionId}`;两个域共用同一个 AgentRelay 类。 */
export function agentRelayName(kind: WsTokenKind, sessionId: string): string {
  return `${kind}:${sessionId}`;
}

/** 签名密钥所在的 env 形状(wrangler secret,不进 vars);DO、worker 入口、路由三处同形。 */
export interface AgentRelayEnv {
  AGENT_WS_SECRET?: string;
  AUTH_SECRET?: string;
}

/**
 * 从 env 里挑签名密钥:`AGENT_WS_SECRET` 先于 `AUTH_SECRET`;空串 / 非字符串
 * 视同未配;两把都没有(或 env 本身缺席)→ null,不抛。签票的路由与验票的
 * worker / DO 都从这一个函数拿,两侧才不会各挑各的。
 */
export function agentRelaySecret(
  env: { AGENT_WS_SECRET?: unknown; AUTH_SECRET?: unknown } | null | undefined
): string | null {
  const pick = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null;
  return pick(env?.AGENT_WS_SECRET) ?? pick(env?.AUTH_SECRET);
}

/**
 * 中枢拒绝连接时用的**应用层关闭码**(RFC 6455 私用段 4000–4999)。
 *
 * 为什么不是 HTTP 状态码:浏览器的 WebSocket API 看不到握手失败的状态码 ——
 * 401 / 501 / 503 到了页面上都只是 onerror + onclose(1006),客户端分不清
 * 「这面没有中枢」和「网络抖了一下」,只能无限退避重连(每次都换票 = 两笔
 * 库查询,每个标签页每 30 秒来一回,直到关页)。所以 worker 入口拒绝也**先把
 * 升级做完**,再用这些码关掉:浏览器在 `onclose.code` 上读到原因,
 * `wsCloseIsFinal()` 告诉它该放弃还是退避。
 */
export const WS_CLOSE = {
  /** 票坏 / 过期 / 两侧密钥不一致:再换票也一样,放弃(与 ws-token 端点 4xx 同待遇)。 */
  BAD_TOKEN: 4401,
  /** 票不属于路由到的这条会话(程序 bug):放弃。 */
  FORBIDDEN: 4403,
  /** 这一面没有 DO binding / 没配密钥:等同 ws-token 端点 501,放弃。 */
  RELAY_UNAVAILABLE: 4501,
  /** 中枢暂时不可用(DO 抛错 / 部署中 reset / 回了非 101):退避重连。 */
  RELAY_ERROR: 4503,
} as const;
export type WsCloseCode = (typeof WS_CLOSE)[keyof typeof WS_CLOSE];

/**
 * 客户端 onclose 的分流:true = 这条会话不用再试(置 unavailable、回到纯轮询,
 * 与 ws-token 端点 4xx/501 同待遇);false = 按指数退避重连(含 1000 / 1006 等
 * 标准码 —— 今天的行为)。只认本文件登记过的码,未登记的 4xxx 也按可重试
 * 处理:新老版本错配时宁可多试几次,也不把一条好路永久关掉。
 */
export function wsCloseIsFinal(code: number): boolean {
  return (
    code === WS_CLOSE.BAD_TOKEN ||
    code === WS_CLOSE.FORBIDDEN ||
    code === WS_CLOSE.RELAY_UNAVAILABLE
  );
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** HMAC-SHA256 摘要恒为 32 字节;长度不对的签名段连 verify 都不用跑。 */
const HMAC_SHA256_BYTES = 32;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/* 返回类型钉死 `Uint8Array<ArrayBuffer>`:TS 5.7+ 的 `Uint8Array` 默认泛参是
   ArrayBufferLike(含 SharedArrayBuffer),喂不进 subtle.verify 的 BufferSource。 */
function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!BASE64URL_RE.test(text)) return null;
  const padded =
    text.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function isKind(value: unknown): value is WsTokenKind {
  return (
    typeof value === 'string' &&
    (WS_TOKEN_KINDS as readonly string[]).includes(value)
  );
}

/** 只认四个字段,多余的丢掉;任何一个不成形整张票作废。 */
function parseClaims(value: unknown): WsTokenClaims | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, sessionId, userId, exp } = value as Record<string, unknown>;
  if (!isKind(kind)) return null;
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  if (typeof userId !== 'string' || userId.length === 0) return null;
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  return { kind, sessionId, userId, exp };
}

/**
 * 签一张票。只序列化四个已知字段(canonical,票尽量短);空密钥直接抛 ——
 * 拿空 key 签票是配置错误,必须响,不能静默签出一张谁都能伪造的票
 * (Web Crypto 本身也拒绝零长 HMAC key,这里只是把错误说清楚)。
 */
export async function signWsToken(
  claims: WsTokenClaims,
  secret: string
): Promise<string> {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('ws-token: signing secret is empty');
  }
  const payload = toBase64Url(
    encoder.encode(
      JSON.stringify({
        kind: claims.kind,
        sessionId: claims.sessionId,
        userId: claims.userId,
        exp: claims.exp,
      })
    )
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret),
    encoder.encode(payload)
  );
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

/**
 * 验一张票:签名对 + 形状对 + 未过期 → claims;否则 null,永不抛。
 * `now` 可注入(单测卡边界);默认 `Date.now()`。
 */
export async function verifyWsToken(
  token: string,
  secret: string,
  now: number = Date.now()
): Promise<WsTokenClaims | null> {
  try {
    if (typeof token !== 'string' || token.length === 0) return null;
    if (typeof secret !== 'string' || secret.length === 0) return null;
    const dot = token.indexOf('.');
    if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
    const payload = token.slice(0, dot);
    if (!BASE64URL_RE.test(payload)) return null;
    const signature = fromBase64Url(token.slice(dot + 1));
    if (!signature || signature.length !== HMAC_SHA256_BYTES) return null;
    /* 先验签再解析:没签过名的字节不值得花 JSON.parse。subtle.verify 内部
       是常量时间比较,不用自己写 timingSafeEqual。 */
    const authentic = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      signature,
      encoder.encode(payload)
    );
    if (!authentic) return null;
    const raw = fromBase64Url(payload);
    if (!raw) return null;
    const claims = parseClaims(JSON.parse(decoder.decode(raw)));
    if (!claims || claims.exp <= now) return null;
    return claims;
  } catch {
    return null;
  }
}
