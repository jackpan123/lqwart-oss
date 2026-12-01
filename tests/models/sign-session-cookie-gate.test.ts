/**
 * LQW-228 未登录短路:请求里既没有会话 cookie、也没有 Authorization 头时,
 * getSignSession 直接回 null,不读配置、不构造鉴权实例;只要带了会话 cookie
 * (包括伪造 / 过期的)或 Authorization 头,照旧交给 better-auth 完整校验 ——
 * 「有 cookie 就放行」是绝对不许的。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

let requestHeaders = new Headers();
const getSession = vi.fn();
const getAuth = vi.fn();
const memberQuery = vi.fn();

vi.mock('next/headers', () => ({
  headers: async () => requestHeaders,
}));
vi.mock('@/core/auth', () => ({
  getAuth: () => getAuth(),
}));
vi.mock('@/core/db', () => ({
  db: () => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: () => memberQuery() }) }),
    }),
  }),
}));

const { getSignSession, getSignUser, getActiveOwner } = await import(
  '@/shared/models/user'
);

const withHeaders = (init: Record<string, string> = {}) => {
  requestHeaders = new Headers(init);
};

beforeEach(() => {
  getSession.mockReset();
  getAuth.mockReset();
  memberQuery.mockReset();
  getAuth.mockImplementation(async () => ({ api: { getSession } }));
  withHeaders();
});

it('isolates concurrent authenticated requests and shares only their own session', async () => {
  const { runWithTiming } = await import('@/shared/lib/server-timing');
  getSession.mockImplementation(async ({ headers }: { headers: Headers }) => ({
    user: { id: headers.get('cookie')?.includes('second') ? 'u2' : 'u1' },
    session: { activeOrganizationId: null },
  }));
  withHeaders({ cookie: 'better-auth.session_token=first.sig' });
  const first = runWithTiming(() =>
    Promise.all([getSignUser(), getActiveOwner()])
  );
  withHeaders({ cookie: 'better-auth.session_token=second.sig' });
  const second = runWithTiming(() =>
    Promise.all([getSignUser(), getActiveOwner()])
  );
  const [[firstUser, firstOwner], [secondUser, secondOwner]] =
    await Promise.all([first, second]);
  expect(firstUser?.id).toBe('u1');
  expect(firstOwner?.ownerId).toBe('u1');
  expect(secondUser?.id).toBe('u2');
  expect(secondOwner?.ownerId).toBe('u2');
  expect(getSession).toHaveBeenCalledTimes(2);
});

it('still validates current organization membership after reusing the session', async () => {
  const { runWithTiming } = await import('@/shared/lib/server-timing');
  withHeaders({ cookie: 'better-auth.session_token=tok.sig' });
  getSession.mockResolvedValue({
    user: { id: 'u1' },
    session: { activeOrganizationId: 'org1' },
  });
  memberQuery
    .mockResolvedValueOnce([{ role: 'member' }])
    .mockResolvedValueOnce([]);
  const memberOwner = await runWithTiming(async () => {
    await getSignUser();
    return getActiveOwner();
  });
  expect(memberOwner).toMatchObject({
    ownerType: 'organization',
    ownerId: 'org1',
    role: 'member',
  });
  const removedOwner = await runWithTiming(async () => {
    await getSignUser();
    return getActiveOwner();
  });
  expect(removedOwner).toMatchObject({
    ownerType: 'user',
    ownerId: 'u1',
    role: null,
  });
  expect(getSession).toHaveBeenCalledTimes(2);
  expect(memberQuery).toHaveBeenCalledTimes(2);
});

it('shares a rejection only within its request and retries authentication on the next request', async () => {
  const { runWithTiming } = await import('@/shared/lib/server-timing');
  withHeaders({ cookie: 'better-auth.session_token=tok.sig' });
  const failure = new Error('session lookup failed');
  getSession
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({
      user: { id: 'u2' },
      session: { activeOrganizationId: null },
    });
  const failed = await runWithTiming(() =>
    Promise.allSettled([getSignUser(), getActiveOwner()])
  );
  expect(failed).toEqual([
    { status: 'rejected', reason: failure },
    { status: 'rejected', reason: failure },
  ]);
  expect((await runWithTiming(() => getSignUser()))?.id).toBe('u2');
  expect(getSession).toHaveBeenCalledTimes(2);
});

describe('getSignSession 未登录短路', () => {
  it('没有任何 cookie、没有 Authorization:回 null,不调 getAuth', async () => {
    expect(await getSignSession()).toBeNull();
    expect(await getSignUser()).toBeUndefined();
    expect(await getActiveOwner()).toBeNull();
    expect(getAuth).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
    expect(memberQuery).not.toHaveBeenCalled();
  });

  it('只有无关 cookie(语言、utm、会话数据缓存):照样短路', async () => {
    // session_data 是 cookieCache 的缓存 cookie;没有 session_token 时
    // better-auth 自己也直接回 null。
    withHeaders({
      cookie:
        'NEXT_LOCALE=en; utm_source=x; __Secure-better-auth.session_data=abc',
    });
    expect(await getSignSession()).toBeNull();
    expect(getAuth).not.toHaveBeenCalled();
  });

  it('有会话 cookie:调 getAuth,结果原样返回', async () => {
    withHeaders({ cookie: 'better-auth.session_token=tok.sig' });
    const session = {
      user: { id: 'u1' },
      session: { activeOrganizationId: null },
    };
    getSession.mockResolvedValue(session);
    expect(await getSignSession()).toBe(session);
    expect((await getSignUser())?.id).toBe('u1');
    expect(getAuth).toHaveBeenCalled();
    const passed = getSession.mock.calls[0][0].headers as Headers;
    expect(passed.get('cookie')).toContain('session_token=tok.sig');
  });

  it('伪造 / 过期的会话 cookie:照旧走 better-auth 完整校验,校验不过仍是 null', async () => {
    withHeaders({
      cookie: '__Secure-better-auth.session_token=forged.signature',
    });
    getSession.mockResolvedValue(null);
    expect(await getSignSession()).toBeNull();
    expect(getAuth).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(1);
    const passed = getSession.mock.calls[0][0].headers as Headers;
    expect(passed.get('cookie')).toContain('session_token=forged.signature');
  });

  it('没有 cookie 但带 Authorization 头:不短路,交给 better-auth', async () => {
    withHeaders({ authorization: 'Bearer some-token' });
    getSession.mockResolvedValue(null);
    expect(await getSignSession()).toBeNull();
    expect(getAuth).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});

it('validates the session once for the profile user and owner in one request', async () => {
  const { runWithTiming } = await import('@/shared/lib/server-timing');
  withHeaders({ cookie: 'better-auth.session_token=tok.sig' });
  getSession.mockResolvedValue({
    user: { id: 'u1' },
    session: { activeOrganizationId: null },
  });
  await runWithTiming(async () => {
    await getSignUser();
    await getActiveOwner();
  });
  expect(getSession).toHaveBeenCalledTimes(1);
});
