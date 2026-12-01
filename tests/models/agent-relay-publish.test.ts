/**
 * agent-relay-publish + ws-token 路由(批⑨,车道 S):事件 → WS 中枢的快路
 * **绝不让回合变差**。
 *
 * 第一段纯 mock:无 binding / 拿不到 CF 上下文 / 不在 workerd → 零副作用;
 * 有 binding → stub.fetch 恰一次、DO 名与 body 契约、在途 promise 交给
 * waitUntil;fetch 抛 / 5xx → **换新 stub 重试一次**,重试也失败才 warn 一次;
 * 4xx 不重试;publish 本身永不抛。
 *
 * 第二段接真库(PGlite,真实迁移链):appendOriEvents /
 * appendDirectorAgentEvents 落库成功后才发布、推的是**库里那份**(与重放
 *
 * 第三段是对车道 R 的**可执行契约**(审查实锤:exp 单位失配 tsc 查不出):
 * `@/platform/relay/ws-token` 用变量说明符动态 import —— tests 在 tsconfig
 * include 里,写成字面量的话 R 没落地时 tsc 就在这里 TS2307;运行期解析不到
 * 就整段 skip(vitest 报 skipped 不报红),R 一落地自动变成硬断言:用路由的
 * 真实调用形态(exp = Date.now() + 5min,**毫秒**)签票,5 分钟内验得过、5 分
 * 零 1 秒后必为 null;再经路由本身打真 PGlite 验 401/400/404/501/429/200。
 * R 未落地时想跑这两段:用一个把该别名指到参考实现的 vitest 配置即可。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentEvent } from '@/shared/contracts/agent-chat';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

const state = vi.hoisted(() => ({
  isCloudflareWorker: true,
  contextThrows: false,
  env: {} as Record<string, unknown>,
  ctx: undefined as
    | { waitUntil: (work: Promise<unknown>) => void }
    | undefined,
}));

vi.mock('@/shared/lib/env', () => ({
  get isCloudflareWorker() {
    return state.isCloudflareWorker;
  },
  isProduction: false,
}));

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => {
    if (state.contextThrows) {
      throw new Error(
        '`getCloudflareContext` has been called without having called `initOpenNextCloudflareForDev`'
      );
    }
    return { env: state.env, ctx: state.ctx, cf: undefined };
  },
}));

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
/*   空串 = 没配 —— 这样「密钥没配 → 501」不受跑测试那台机器的 AUTH_SECRET 影响。 */
vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
}));
vi.mock('@/config', () => ({ envConfigs: { auth_secret: '' } }));

const {
  AGENT_RELAY_PUBLISH_URL,
  AGENT_RELAY_RETRY_DELAY_MS,
  agentRelayName,
  getAgentRelayNamespace,
  publishAgentEvents,
  publishUserSignals,
} = await import('@/shared/models/agent-relay-publish');
const { appendOriEvents, createOriSession, listOriEvents } = await import(
  '@/shared/models/ori-session'
);
const { createDirectorStory } = await import('@/shared/models/director');
const {
  appendDirectorAgentEvents,
  ensureDirectorAgentSession,
  listDirectorAgentEvents,
} = await import('@/shared/models/director-agent');
const { getSignUser } = await import('@/shared/models/user');

/* ------------------------------------------------------------------ *
 * 车道 R 的模块:有就测契约,没有就 skip(见文件头)
 * ------------------------------------------------------------------ */

interface WsTokenClaims {
  kind: 'ori' | 'director' | 'user';
  sessionId: string;
  userId: string;
  /** epoch 毫秒 —— 路由按 `Date.now() + 5min` 传。 */
  exp: number;
}
interface WsTokenModule {
  signWsToken(claims: WsTokenClaims, secret: string): string | Promise<string>;
  verifyWsToken(
    token: string,
    secret: string
  ): WsTokenClaims | null | Promise<WsTokenClaims | null>;
}
interface WsTokenRoute {
  POST(request: Request): Promise<Response>;
}

const WS_TOKEN_MODULE = '@/platform/relay/ws-token';
const WS_TOKEN_ROUTE = '@/app/api/agent/ws-token/route';

async function loadWsTokenModule(): Promise<WsTokenModule | null> {
  try {
    return (await import(/* @vite-ignore */ WS_TOKEN_MODULE)) as WsTokenModule;
  } catch {
    return null;
  }
}

const wsToken = await loadWsTokenModule();
/* R 在而路由 import 不动 = 真问题,让它炸出来,不吞。 */
const wsTokenRoute: WsTokenRoute | null = wsToken
  ? ((await import(/* @vite-ignore */ WS_TOKEN_ROUTE)) as WsTokenRoute)
  : null;
if (!wsToken) {
  console.info(
    `[agent-relay-publish.test] ${WS_TOKEN_MODULE} 尚未落地(车道 R)—— ws-token 契约段与路由段 skip`
  );
}

/* ------------------------------------------------------------------ *
 * 假的 DO 命名空间
 * ------------------------------------------------------------------ */

interface PublishCall {
  name: string;
  input: string;
  init: RequestInit;
  at: number;
}

interface RelayOptions {
  /** 第 n 次(从 1 起)stub.fetch 的应答;默认恒 200。 */
  respond?: (call: number) => Promise<Response> | Response;
  /** 替换 ns.get(测同步抛)。 */
  get?: () => never;
  /** 额外塞进 CF env 的键(路由段用来放密钥)。 */
  env?: Record<string, unknown>;
}

/** 记下每次 ns.get 与 stub.fetch;响应由用例定;在途 promise 从 waitUntil 收。 */
function installRelay(options: RelayOptions = {}) {
  const calls: PublishCall[] = [];
  const pending: Promise<unknown>[] = [];
  let gets = 0;
  const respond =
    options.respond ?? (() => new Response('ok', { status: 200 }));
  const relay = {
    idFromName: (name: string) => ({ name }),
    get: (id: { name: string }) => {
      gets += 1;
      if (options.get) return options.get();
      return {
        fetch: async (input: string | URL | Request, init?: RequestInit) => {
          calls.push({
            name: id.name,
            input: String(input),
            init: init ?? {},
            at: Date.now(),
          });
          return respond(calls.length);
        },
      };
    },
  };
  state.env = { ...(options.env ?? {}), AGENT_RELAY: relay };
  state.ctx = {
    waitUntil: (work) => {
      pending.push(work);
    },
  };
  return {
    calls,
    pending,
    gets: () => gets,
    flush: async () => {
      await Promise.all(pending);
      await tick();
    },
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const sampleEvents = (): AgentEvent[] => [
  {
    id: 'oev_1',
    seq: 1,
    messageId: null,
    kind: 'status',
    payload: { text: 'thinking' },
    rendered: false,
    createdAt: 1_725_000_000_000,
  },
  {
    id: 'oev_2',
    seq: 2,
    messageId: 'msg_1',
    kind: 'token',
    payload: { text: 'hi' },
    rendered: true,
    createdAt: 1_725_000_000_001,
  },
];

const quietWarn = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

beforeEach(() => {
  state.isCloudflareWorker = true;
  state.contextThrows = false;
  state.env = {};
  state.ctx = undefined;
});

/* ================================================================== *
 * 一、publishAgentEvents(纯 mock)
 * ================================================================== */

describe('publishAgentEvents — 无 binding 时零副作用', () => {
  it('env 里没有 AGENT_RELAY → 不发、不 warn', async () => {
    const warn = quietWarn();
    expect(getAgentRelayNamespace()).toBeNull();
    expect(() =>
      publishAgentEvents('ori', 'ori_1', sampleEvents())
    ).not.toThrow();
    await tick();
    expect(warn).not.toHaveBeenCalled();
  });

  it('getCloudflareContext 抛(本地 node / 单测没有 OpenNext 上下文)→ 静默', async () => {
    const warn = quietWarn();
    const relay = installRelay();
    state.contextThrows = true;
    expect(getAgentRelayNamespace()).toBeNull();
    publishAgentEvents('director', 'das_1', sampleEvents());
    await tick();
    expect(relay.calls).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('binding 形状不对(不是 DO 命名空间)→ 视同没有', () => {
    state.env = { AGENT_RELAY: 'not-a-namespace' };
    expect(getAgentRelayNamespace()).toBeNull();
    state.env = { AGENT_RELAY: { idFromName: () => 'x' } };
    expect(getAgentRelayNamespace()).toBeNull();
  });

  it('不在 workerd(next dev / Cloud Run)→ 即使 env 里有 binding 也不碰', async () => {
    const warn = quietWarn();
    const relay = installRelay();
    state.isCloudflareWorker = false;
    expect(getAgentRelayNamespace()).toBeNull();
    publishAgentEvents('ori', 'ori_1', sampleEvents());
    await tick();
    expect(relay.calls).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('空事件批 → 不发', async () => {
    const relay = installRelay();
    publishAgentEvents('ori', 'ori_1', []);
    await tick();
    expect(relay.calls).toHaveLength(0);
    expect(relay.pending).toHaveLength(0);
  });
});

describe('publishUserSignals — 用户级状态信号走 user: 频道', () => {
  it('DO 名 user:userId、body { sessionId: userId, events: signals }', async () => {
    const warn = quietWarn();
    const relay = installRelay();
    const signals = [{ topic: 'jobs' as const, jobId: 'job_1', at: 1 }];

    publishUserSignals('usr_1', signals);
    await relay.flush();

    expect(relay.calls).toHaveLength(1);
    const [call] = relay.calls;
    expect(call.name).toBe('user:usr_1');
    expect(JSON.parse(String(call.init.body))).toEqual({
      sessionId: 'usr_1',
      events: signals,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('空 userId / 空信号批 → 不发', async () => {
    const relay = installRelay();
    publishUserSignals('', [{ topic: 'jobs', at: 1 }]);
    publishUserSignals('usr_1', []);
    await relay.flush();
    expect(relay.calls).toHaveLength(0);
  });
});

describe('publishAgentEvents — 有 binding', () => {
  it('首发成功:stub.fetch 恰一次、DO 名 kind:sessionId、POST /publish、body { sessionId, events },在途 promise 交给 waitUntil', async () => {
    const warn = quietWarn();
    const relay = installRelay();
    const events = sampleEvents();

    publishAgentEvents('director', 'das_1', events);
    expect(relay.pending).toHaveLength(1);
    await relay.flush();

    expect(agentRelayName('ori', 'ori_9')).toBe('ori:ori_9');
    expect(relay.calls).toHaveLength(1);
    expect(relay.gets()).toBe(1);
    const [call] = relay.calls;
    expect(call.name).toBe('director:das_1');
    expect(call.input).toBe(AGENT_RELAY_PUBLISH_URL);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(String(call.init.body))).toEqual({
      sessionId: 'das_1',
      events,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('stub.fetch reject 两次 → 换新 stub 重试一次、间隔 ≥ AGENT_RELAY_RETRY_DELAY_MS,最后只 warn 一次;publish 同步返回不抛', async () => {
    const warn = quietWarn();
    const relay = installRelay({
      respond: () => Promise.reject(new Error('DO unreachable')),
    });

    expect(() =>
      publishAgentEvents('ori', 'ori_1', sampleEvents())
    ).not.toThrow();
    await relay.flush();

    expect(relay.calls).toHaveLength(2);
    expect(relay.gets()).toBe(2);
    expect(relay.calls[1].at - relay.calls[0].at).toBeGreaterThanOrEqual(
      AGENT_RELAY_RETRY_DELAY_MS - 10
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      '[agent-relay] publish ori:ori_1 failed after retry'
    );
  });

  it('DO 回 5xx 两次 → 重试一次,最后只 warn 一次(带状态码)', async () => {
    const warn = quietWarn();
    const relay = installRelay({
      respond: () => new Response('nope', { status: 500 }),
    });

    publishAgentEvents('ori', 'ori_1', sampleEvents());
    await relay.flush();

    expect(relay.calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('HTTP 500');
  });

  it('首发 reject、重试成功 → 两次 fetch、两次取 stub、warn 一行 recovered(不算失败)', async () => {
    const warn = quietWarn();
    const relay = installRelay({
      respond: (call) =>
        call === 1
          ? Promise.reject(new Error('Durable Object reset because its code was updated'))
          : new Response('ok', { status: 200 }),
    });

    publishAgentEvents('director', 'das_1', sampleEvents());
    await relay.flush();

    expect(relay.calls).toHaveLength(2);
    expect(relay.gets()).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('recovered on retry');
  });

  it('首发 503、重试 200 → 同样算恢复', async () => {
    const warn = quietWarn();
    const relay = installRelay({
      respond: (call) =>
        call === 1
          ? new Response('busy', { status: 503 })
          : new Response('ok', { status: 200 }),
    });

    publishAgentEvents('ori', 'ori_1', sampleEvents());
    await relay.flush();

    expect(relay.calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('recovered on retry');
    expect(String(warn.mock.calls[0][0])).toContain('HTTP 503');
  });

  it('DO 回 4xx(契约问题)→ 不重试,只 warn 一次 rejected', async () => {
    const warn = quietWarn();
    const relay = installRelay({
      respond: () => new Response('bad body', { status: 400 }),
    });

    publishAgentEvents('ori', 'ori_1', sampleEvents());
    await relay.flush();

    expect(relay.calls).toHaveLength(1);
    expect(relay.gets()).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('rejected: HTTP 400');
  });

  it('ns.get 同步抛 → 与网络失败同待遇:重试一次、只 warn 一次,publish 不抛', async () => {
    const warn = quietWarn();
    const relay = installRelay({
      get: () => {
        throw new Error('namespace broken');
      },
    });
    expect(() =>
      publishAgentEvents('director', 'das_1', sampleEvents())
    ).not.toThrow();
    await relay.flush();

    expect(relay.calls).toHaveLength(0);
    expect(relay.gets()).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('failed after retry');
  });

  it('没有 ctx(拿不到 waitUntil)也照发', async () => {
    const relay = installRelay();
    state.ctx = undefined;
    publishAgentEvents('ori', 'ori_1', sampleEvents());
    await tick();
    expect(relay.calls).toHaveLength(1);
  });
});

/* ================================================================== *
 * 二、append → publish 接线(PGlite)
 * ================================================================== */

describe('append → publish 接线(PGlite,真实迁移链)', () => {
  let userId: string;
  let otherUserId: string;

  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
    userId = await seedUser(testDb);
    otherUserId = await seedUser(testDb);
  });

  it('appendOriEvents 落库成功后发布库里那份(与 listOriEvents 逐字同)', async () => {
    const warn = quietWarn();
    const session = await createOriSession(userId);
    expect(session).not.toBeNull();
    const relay = installRelay();

    const appended = await appendOriEvents(userId, session!.id, [
      { kind: 'status', payload: { text: 'thinking' } },
      { kind: 'token', payload: { text: 'hi' }, messageId: 'msg_1', rendered: true },
    ]);
    expect(appended).toHaveLength(2);
    await relay.flush();

    expect(relay.calls).toHaveLength(1);
    expect(relay.calls[0].name).toBe(`ori:${session!.id}`);
    const body = JSON.parse(String(relay.calls[0].init.body));
    expect(body.sessionId).toBe(session!.id);
    expect(body.events).toEqual(appended);
    expect(body.events).toEqual(await listOriEvents(userId, session!.id));
    expect(body.events.map((e: AgentEvent) => e.seq)).toEqual([1, 2]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('appendOriEvents 非属主 → null,不写也不发', async () => {
    const session = await createOriSession(userId);
    const relay = installRelay();
    const result = await appendOriEvents(otherUserId, session!.id, [
      { kind: 'status', payload: {} },
    ]);
    await tick();
    expect(result).toBeNull();
    expect(relay.calls).toHaveLength(0);
    expect(await listOriEvents(userId, session!.id)).toEqual([]);
  });

  it('appendDirectorAgentEvents 事务提交后发布,返回值不变、与重放逐字同、续批 seq 接上', async () => {
    const warn = quietWarn();
    const story = await createDirectorStory(userId, { brief: 'agent brief' });
    const session = await ensureDirectorAgentSession(userId, story!.story.id);
    expect(session).not.toBeNull();
    const relay = installRelay();

    const first = await appendDirectorAgentEvents(userId, session!.id, [
      { kind: 'status', payload: { text: 'thinking' } },
      { kind: 'token', payload: { text: 'hi' }, messageId: 'msg_1', rendered: true },
    ]);
    expect(first).toEqual({ firstSeq: 1, lastSeq: 2 });
    const second = await appendDirectorAgentEvents(userId, session!.id, [
      { kind: 'awaiting_user_input', payload: null },
    ]);
    expect(second).toEqual({ firstSeq: 3, lastSeq: 3 });
    await relay.flush();

    expect(relay.calls).toHaveLength(2);
    expect(relay.calls.map((c) => c.name)).toEqual([
      `director:${session!.id}`,
      `director:${session!.id}`,
    ]);
    const published = relay.calls.flatMap(
      (c) => JSON.parse(String(c.init.body)).events as AgentEvent[]
    );
    expect(published.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(published).toEqual(await listDirectorAgentEvents(userId, session!.id));
    expect(published[1]).toMatchObject({
      kind: 'token',
      messageId: 'msg_1',
      payload: { text: 'hi' },
      rendered: true,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('中枢 fetch 炸 → append 照常返回、事件照常落库、重试后只 warn 一次', async () => {
    const warn = quietWarn();
    const story = await createDirectorStory(userId, { brief: 'agent brief' });
    const session = await ensureDirectorAgentSession(userId, story!.story.id);
    const relay = installRelay({
      respond: () => Promise.reject(new Error('DO unreachable')),
    });

    const result = await appendDirectorAgentEvents(userId, session!.id, [
      { kind: 'status', payload: { text: 'x' } },
    ]);
    await relay.flush();

    expect(result).toEqual({ firstSeq: 1, lastSeq: 1 });
    expect(await listDirectorAgentEvents(userId, session!.id)).toHaveLength(1);
    expect(relay.calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('appendDirectorAgentEvents 非属主 → null,不写也不发', async () => {
    const story = await createDirectorStory(userId, { brief: 'agent brief' });
    const session = await ensureDirectorAgentSession(userId, story!.story.id);
    const relay = installRelay();
    const result = await appendDirectorAgentEvents(otherUserId, session!.id, [
      { kind: 'status', payload: {} },
    ]);
    await tick();
    expect(result).toBeNull();
    expect(relay.calls).toHaveLength(0);
    expect(await listDirectorAgentEvents(userId, session!.id)).toEqual([]);
  });
});

/* ================================================================== *
 * 三、对车道 R 的可执行契约(R 未落地自动 skip)
 * ================================================================== */

/** 路由给 claims 的形态:exp = 现在 + 5 分钟,**毫秒**。 */
const ROUTE_TTL_MS = 5 * 60_000;

describe.skipIf(!wsToken)(
  'ws-token 契约(车道 R 的 signWsToken / verifyWsToken;R 未落地自动 skip)',
  () => {
    const SECRET = 'contract-secret';
    const claimsNow = (): WsTokenClaims => ({
      kind: 'ori',
      sessionId: 'ori_contract',
      userId: 'user_contract',
      exp: Date.now() + ROUTE_TTL_MS,
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('导出 signWsToken / verifyWsToken 两个函数', () => {
      expect(typeof wsToken!.signWsToken).toBe('function');
      expect(typeof wsToken!.verifyWsToken).toBe('function');
    });

    it('路由形态的 claims 签出去再验回来,四个字段逐字同', async () => {
      const claims = claimsNow();
      const token = await wsToken!.signWsToken(claims, SECRET);
      expect(typeof token).toBe('string');
      expect(token.length).toBeGreaterThan(0);
      expect(await wsToken!.verifyWsToken(token, SECRET)).toMatchObject(claims);
    });

    it('exp 按**毫秒**过期:5 分钟内验得过,5 分零 1 秒后必为 null(单位失配在这里现形)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const t0 = 1_800_000_000_000;
      vi.setSystemTime(t0);
      const token = await wsToken!.signWsToken(claimsNow(), SECRET);

      vi.setSystemTime(t0 + ROUTE_TTL_MS - 1_000);
      expect(await wsToken!.verifyWsToken(token, SECRET)).not.toBeNull();

      vi.setSystemTime(t0 + ROUTE_TTL_MS + 1_000);
      expect(await wsToken!.verifyWsToken(token, SECRET)).toBeNull();
    });

    it('错密钥 / 篡改 / 垃圾 → null', async () => {
      const token = await wsToken!.signWsToken(claimsNow(), SECRET);
      expect(await wsToken!.verifyWsToken(token, 'another-secret')).toBeNull();
      const mid = Math.floor(token.length / 3);
      const flipped =
        token.slice(0, mid) +
        (token[mid] === 'A' ? 'B' : 'A') +
        token.slice(mid + 1);
      expect(await wsToken!.verifyWsToken(flipped, SECRET)).toBeNull();
      expect(await wsToken!.verifyWsToken('', SECRET)).toBeNull();
      expect(await wsToken!.verifyWsToken('not.a.token', SECRET)).toBeNull();
    });
  }
);

function tokenRequest(body: unknown): Request {
  return new Request('http://test/api/agent/ws-token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

interface TokenBody {
  success?: boolean;
  data?: { token?: string; url?: string };
  token?: string;
  url?: string;
  error?: { code?: string; retryAfterMs?: number };
}

describe.skipIf(!wsTokenRoute)(
  'POST /api/agent/ws-token(经路由打真 PGlite;R 未落地自动 skip)',
  () => {
    const SECRET = 'ws-secret-for-route-tests';
    const mockGetSignUser = vi.mocked(getSignUser);
    let userId: string;
    let otherUserId: string;

    beforeEach(async () => {
      ({ db: testDb } = await createKernelTestDb());
      userId = await seedUser(testDb);
      otherUserId = await seedUser(testDb);
      mockGetSignUser.mockResolvedValue({ id: userId } as never);
      /* 路由的密钥回落链里两个 process.env 档位钉成空串(空串 = 没配)。 */
      vi.stubEnv('AGENT_WS_SECRET', '');
      vi.stubEnv('AUTH_SECRET', '');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.useRealTimers();
    });

    const post = async (body: unknown) => {
      const res = await wsTokenRoute!.POST(tokenRequest(body));
      return { res, body: (await res.json()) as TokenBody };
    };

    it('未登录 → 401', async () => {
      installRelay({ env: { AGENT_WS_SECRET: SECRET } });
      mockGetSignUser.mockResolvedValue(undefined);
      const { res, body } = await post({ kind: 'ori', sessionId: 'x' });
      expect(res.status).toBe(401);
      expect(body.error?.code).toBe('unauthenticated');
    });

    it('入参不成形 → 400(坏 JSON / 非法 kind / 空 sessionId)', async () => {
      installRelay({ env: { AGENT_WS_SECRET: SECRET } });
      expect((await post('{not json')).res.status).toBe(400);
      expect((await post({ kind: 'nope', sessionId: 'x' })).res.status).toBe(400);
      expect((await post({ kind: 'ori', sessionId: '   ' })).res.status).toBe(400);
    });

    it('这一面没有 AGENT_RELAY → 501 accepts_disabled(客户端据此静默不连)', async () => {
      state.env = {};
      const session = await createOriSession(userId);
      const { res, body } = await post({ kind: 'ori', sessionId: session!.id });
      expect(res.status).toBe(501);
      expect(body.success).toBe(false);
      expect(body.error?.code).toBe('accepts_disabled');
    });

    it('有中枢但签名密钥一处都没配 → 501,并 warn', async () => {
      const warn = quietWarn();
      installRelay();
      const session = await createOriSession(userId);
      const { res } = await post({ kind: 'ori', sessionId: session!.id });
      expect(res.status).toBe(501);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('AGENT_WS_SECRET');
    });

    it('会话不存在 / 非属主 → 404(ori 与 director 同答)', async () => {
      installRelay({ env: { AGENT_WS_SECRET: SECRET } });
      const ori = await createOriSession(userId);
      const story = await createDirectorStory(userId, { brief: 'agent brief' });
      const director = await ensureDirectorAgentSession(userId, story!.story.id);

      mockGetSignUser.mockResolvedValue({ id: otherUserId } as never);
      expect((await post({ kind: 'ori', sessionId: ori!.id })).res.status).toBe(404);
      expect(
        (await post({ kind: 'director', sessionId: director!.id })).res.status
      ).toBe(404);
      expect(
        (await post({ kind: 'ori', sessionId: 'ori_does_not_exist' })).res.status
      ).toBe(404);
    });

    it('属主 → 200:信封与裸形状各一份、url 带 token、票用同一密钥验得过、exp = 现在 + 5 分钟(毫秒)、过期后 null', async () => {
      installRelay({ env: { AGENT_WS_SECRET: SECRET } });
      const story = await createDirectorStory(userId, { brief: 'agent brief' });
      const director = await ensureDirectorAgentSession(userId, story!.story.id);

      const before = Date.now();
      const { res, body } = await post({ kind: 'director', sessionId: director!.id });
      const after = Date.now();

      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(body.success).toBe(true);
      const token = body.data?.token;
      expect(typeof token).toBe('string');
      expect(body.token).toBe(token);
      const url = `/api/agent/ws?token=${encodeURIComponent(token!)}`;
      expect(body.data?.url).toBe(url);
      expect(body.url).toBe(url);

      const claims = await wsToken!.verifyWsToken(token!, SECRET);
      expect(claims).toMatchObject({
        kind: 'director',
        sessionId: director!.id,
        userId,
      });
      expect(claims!.exp).toBeGreaterThanOrEqual(before + ROUTE_TTL_MS);
      expect(claims!.exp).toBeLessThanOrEqual(after + ROUTE_TTL_MS);

      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(before + ROUTE_TTL_MS - 1_000);
      expect(await wsToken!.verifyWsToken(token!, SECRET)).not.toBeNull();
      vi.setSystemTime(after + ROUTE_TTL_MS + 1_000);
      expect(await wsToken!.verifyWsToken(token!, SECRET)).toBeNull();
    });

    it('密钥优先级:AGENT_WS_SECRET 先于 AUTH_SECRET;只配 AUTH_SECRET 也能签', async () => {
      const session = await createOriSession(userId);

      installRelay({ env: { AGENT_WS_SECRET: 'primary', AUTH_SECRET: 'fallback' } });
      const both = await post({ kind: 'ori', sessionId: session!.id });
      expect(both.res.status).toBe(200);
      expect(await wsToken!.verifyWsToken(both.body.token!, 'primary')).not.toBeNull();
      expect(await wsToken!.verifyWsToken(both.body.token!, 'fallback')).toBeNull();

      installRelay({ env: { AUTH_SECRET: 'fallback' } });
      const only = await post({ kind: 'ori', sessionId: session!.id });
      expect(only.res.status).toBe(200);
      expect(await wsToken!.verifyWsToken(only.body.token!, 'fallback')).not.toBeNull();
    });

    it('user 频道:只给自己签(sessionId = 登录用户 id),别人的 id 404', async () => {
      installRelay({ env: { AGENT_WS_SECRET: SECRET } });
      const own = await post({ kind: 'user', sessionId: userId });
      expect(own.res.status).toBe(200);
      const claims = await wsToken!.verifyWsToken(own.body.token!, SECRET);
      expect(claims).toMatchObject({ kind: 'user', sessionId: userId, userId });

      expect((await post({ kind: 'user', sessionId: otherUserId })).res.status).toBe(404);
    });

    it('换票风暴断路器:同一会话一分钟内第 31 张 → 429 rate_limited(客户端把 4xx 当「没有中枢」停下),别的会话不受影响', async () => {
      const warn = quietWarn();
      installRelay({ env: { AGENT_WS_SECRET: SECRET } });
      const storm = await createOriSession(userId);
      const calm = await createOriSession(userId);

      for (let i = 0; i < 30; i += 1) {
        expect((await post({ kind: 'ori', sessionId: storm!.id })).res.status).toBe(200);
      }
      const tripped = await post({ kind: 'ori', sessionId: storm!.id });
      expect(tripped.res.status).toBe(429);
      expect(tripped.body.error?.code).toBe('rate_limited');
      expect(tripped.body.error?.retryAfterMs).toBe(60_000);
      expect(warn).toHaveBeenCalledTimes(1);
      /* 被拒的不记账,但窗口内再来还是 429。 */
      expect((await post({ kind: 'ori', sessionId: storm!.id })).res.status).toBe(429);
      expect((await post({ kind: 'ori', sessionId: calm!.id })).res.status).toBe(200);
    });
  }
);
