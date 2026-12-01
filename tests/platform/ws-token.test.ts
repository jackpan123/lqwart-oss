/**
 * ws-token 签发/验签 + 握手契约的行为闸(批⑨,车道 R)。
 *
 * 纯函数、零 mock:跑的是真 Web Crypto(node 与 workerd 同一份实现),所以
 * 这里测的就是线上 worker 入口与 DO 里跑的那段代码。重点是每一条「不放行」
 * 的岔路都要回 null 而不是抛:DO 与 worker 入口拿它当唯一门闸,抛出去就是
 * 500,而 500 对探测者比 401 更有信息量。
 *
 * 后两段钉的是审查实锤的两个根因:签票与验票**必须同一个函数挑密钥**
 * (agentRelaySecret),以及浏览器只看得见关闭码、看不见握手状态码
 * (WS_CLOSE / wsCloseIsFinal 是客户端「放弃还是退避」的唯一依据)。
 */
import {
  agentRelayName,
  agentRelaySecret,
  signWsToken,
  verifyWsToken,
  WS_CLOSE,
  WS_TOKEN_TTL_MS,
  wsCloseIsFinal,
  type WsTokenClaims,
} from '@/platform/relay/ws-token';
import { describe, expect, it } from 'vitest';

const SECRET = 'unit-test-secret-not-for-production';
const NOW = 1_800_000_000_000;
const CLAIMS: WsTokenClaims = {
  kind: 'director',
  sessionId: 'ses_01J8ZK2Q7X',
  userId: 'usr_abc123',
  exp: NOW + WS_TOKEN_TTL_MS,
};

const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;

function decodePayload(token: string): Record<string, unknown> {
  const [payload] = token.split('.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

function encodePayload(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

describe('signWsToken / verifyWsToken', () => {
  it('签出的票能原样验回四个字段', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    await expect(verifyWsToken(token, SECRET, NOW)).resolves.toEqual(CLAIMS);
  });

  it('票是两段 base64url,放进查询串不需要再编码', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    const parts = token.split('.');
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(BASE64URL_SEGMENT);
    expect(parts[1]).toMatch(BASE64URL_SEGMENT);
    expect(encodeURIComponent(token)).toBe(token);
    /* HMAC-SHA256 = 32 字节 = 43 个 base64url 字符(无 padding)。 */
    expect(parts[1]).toHaveLength(43);
    expect(Object.keys(decodePayload(token)).sort()).toEqual([
      'exp',
      'kind',
      'sessionId',
      'userId',
    ]);
  });

  it('同 claims 同密钥签出同一张票(HMAC 是确定性的)', async () => {
    const a = await signWsToken(CLAIMS, SECRET);
    const b = await signWsToken(CLAIMS, SECRET);
    expect(a).toBe(b);
  });

  it('换一把密钥验不过', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    await expect(
      verifyWsToken(token, `${SECRET}-other`, NOW)
    ).resolves.toBeNull();
  });

  it('改 payload(不重签)验不过 —— 哪怕只是换了 sessionId', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    const [, signature] = token.split('.');
    const forged = `${encodePayload({ ...decodePayload(token), sessionId: 'ses_someone_else' })}.${signature}`;
    await expect(verifyWsToken(forged, SECRET, NOW)).resolves.toBeNull();
  });

  it('改签名验不过;签名段长度不对连 verify 都不跑', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    const [payload, signature] = token.split('.');
    const last = signature.at(-1) === 'A' ? 'B' : 'A';
    const flipped = `${payload}.${signature.slice(0, -1)}${last}`;
    await expect(verifyWsToken(flipped, SECRET, NOW)).resolves.toBeNull();
    const truncated = `${payload}.${signature.slice(0, -2)}`;
    await expect(verifyWsToken(truncated, SECRET, NOW)).resolves.toBeNull();
    /* 43 个字符 = 32 字节,长度对但值全错。 */
    const wrongBytes = `${payload}.${'A'.repeat(43)}`;
    await expect(verifyWsToken(wrongBytes, SECRET, NOW)).resolves.toBeNull();
  });

  it('过期以 exp <= now 为准,边界上不放行', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    await expect(verifyWsToken(token, SECRET, CLAIMS.exp - 1)).resolves.toEqual(
      CLAIMS
    );
    await expect(verifyWsToken(token, SECRET, CLAIMS.exp)).resolves.toBeNull();
    await expect(
      verifyWsToken(token, SECRET, CLAIMS.exp + 1)
    ).resolves.toBeNull();
  });

  it('now 缺省取 Date.now()', async () => {
    const fresh = await signWsToken(
      { ...CLAIMS, exp: Date.now() + WS_TOKEN_TTL_MS },
      SECRET
    );
    await expect(verifyWsToken(fresh, SECRET)).resolves.toMatchObject({
      sessionId: CLAIMS.sessionId,
    });
    const stale = await signWsToken({ ...CLAIMS, exp: Date.now() - 1 }, SECRET);
    await expect(verifyWsToken(stale, SECRET)).resolves.toBeNull();
  });

  it('不成形的票一律 null,不抛', async () => {
    const token = await signWsToken(CLAIMS, SECRET);
    const [payload, signature] = token.split('.');
    const junk = [
      '',
      'abc',
      '.',
      `.${signature}`,
      `${payload}.`,
      `${payload}.${signature}.extra`,
      `${payload}+${signature}`,
      `pay+load/with=padding.${signature}`,
      `${payload}.${signature.replace(/[A-Za-z]/, '*')}`,
      'not-base64!.also-not',
    ];
    for (const bad of junk) {
      await expect(verifyWsToken(bad, SECRET, NOW)).resolves.toBeNull();
    }
    await expect(
      verifyWsToken(undefined as unknown as string, SECRET, NOW)
    ).resolves.toBeNull();
  });

  it('签名对但 claims 形状不对也不放行', async () => {
    const forge = (claims: unknown) =>
      signWsToken(claims as WsTokenClaims, SECRET);
    const cases: unknown[] = [
      { ...CLAIMS, kind: 'nope' },
      { ...CLAIMS, kind: undefined },
      { ...CLAIMS, sessionId: '' },
      { ...CLAIMS, sessionId: 42 },
      { ...CLAIMS, userId: '' },
      { ...CLAIMS, userId: null },
      { ...CLAIMS, exp: String(CLAIMS.exp) },
      { ...CLAIMS, exp: Number.NaN },
    ];
    for (const claims of cases) {
      const token = await forge(claims);
      await expect(verifyWsToken(token, SECRET, NOW)).resolves.toBeNull();
    }
  });

  it('签票只序列化四个已知字段,多余字段进不了票', async () => {
    const token = await signWsToken(
      { ...CLAIMS, role: 'admin' } as WsTokenClaims,
      SECRET
    );
    expect(decodePayload(token)).not.toHaveProperty('role');
    await expect(verifyWsToken(token, SECRET, NOW)).resolves.toEqual(CLAIMS);
  });

  it('非 ASCII 字段按 UTF-8 走一圈不变形', async () => {
    const claims: WsTokenClaims = {
      ...CLAIMS,
      userId: '用户-ü-🙂',
      kind: 'ori',
    };
    const token = await signWsToken(claims, SECRET);
    expect(encodeURIComponent(token)).toBe(token);
    await expect(verifyWsToken(token, SECRET, NOW)).resolves.toEqual(claims);
  });

  it('空密钥:签票抛(配置错误必须响),验票 null', async () => {
    await expect(signWsToken(CLAIMS, '')).rejects.toThrow(/secret/);
    const token = await signWsToken(CLAIMS, SECRET);
    await expect(verifyWsToken(token, '', NOW)).resolves.toBeNull();
  });
});

describe('agentRelayName', () => {
  it('DO 名 = kind:sessionId', () => {
    expect(agentRelayName('ori', 'ses_1')).toBe('ori:ses_1');
    expect(agentRelayName('director', 'ses_2')).toBe('director:ses_2');
  });
});

describe('agentRelaySecret(签票路由与验票 worker / DO 共用的密钥挑选)', () => {
  it('AGENT_WS_SECRET 先于 AUTH_SECRET', () => {
    expect(agentRelaySecret({ AGENT_WS_SECRET: 'a', AUTH_SECRET: 'b' })).toBe(
      'a'
    );
  });

  it('AGENT_WS_SECRET 缺 / 空串 / 非字符串时回落 AUTH_SECRET', () => {
    expect(agentRelaySecret({ AUTH_SECRET: 'b' })).toBe('b');
    expect(agentRelaySecret({ AGENT_WS_SECRET: '', AUTH_SECRET: 'b' })).toBe(
      'b'
    );
    expect(agentRelaySecret({ AGENT_WS_SECRET: 42, AUTH_SECRET: 'b' })).toBe(
      'b'
    );
  });

  it('两把都没有 → null 不抛;env 本身缺席也 null', () => {
    expect(agentRelaySecret({})).toBeNull();
    expect(
      agentRelaySecret({ AGENT_WS_SECRET: '', AUTH_SECRET: '' })
    ).toBeNull();
    expect(agentRelaySecret({ AUTH_SECRET: null })).toBeNull();
    expect(agentRelaySecret(undefined)).toBeNull();
    expect(agentRelaySecret(null)).toBeNull();
  });

  it('两侧从同一份 env 挑出同一把,票才验得过;一侧漏了 AGENT_WS_SECRET 就是「路由能签、worker 验不过」', async () => {
    const env = { AGENT_WS_SECRET: 'dedicated-key', AUTH_SECRET: 'auth-key' };
    const signer = agentRelaySecret(env);
    expect(signer).toBe('dedicated-key');
    const token = await signWsToken(CLAIMS, signer as string);
    await expect(
      verifyWsToken(token, agentRelaySecret({ ...env }) as string, NOW)
    ).resolves.toEqual(CLAIMS);
    await expect(
      verifyWsToken(
        token,
        agentRelaySecret({ AUTH_SECRET: 'auth-key' }) as string,
        NOW
      )
    ).resolves.toBeNull();
  });
});

describe('WS_CLOSE / wsCloseIsFinal(浏览器只看得见关闭码)', () => {
  it('关闭码全在 RFC 6455 私用段 4000–4999,且互不相同', () => {
    const codes = Object.values(WS_CLOSE);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      expect(Number.isInteger(code)).toBe(true);
      expect(code).toBeGreaterThanOrEqual(4000);
      expect(code).toBeLessThanOrEqual(4999);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('放弃(置 unavailable,与 ws-token 端点 4xx/501 同待遇):票坏 / 不属于本会话 / 这面没有中枢', () => {
    expect(wsCloseIsFinal(WS_CLOSE.BAD_TOKEN)).toBe(true);
    expect(wsCloseIsFinal(WS_CLOSE.FORBIDDEN)).toBe(true);
    expect(wsCloseIsFinal(WS_CLOSE.RELAY_UNAVAILABLE)).toBe(true);
  });

  it('退避重连(今天的行为):中枢故障、所有标准码、未登记的码', () => {
    expect(wsCloseIsFinal(WS_CLOSE.RELAY_ERROR)).toBe(false);
    for (const code of [
      1000,
      1001,
      1005,
      1006,
      1011,
      1012,
      1013,
      3000,
      4000,
      4402,
      4999,
      Number.NaN,
    ]) {
      expect(wsCloseIsFinal(code)).toBe(false);
    }
  });
});
