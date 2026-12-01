// @vitest-environment jsdom
/**
 * session→context 桥接的瞬断语义(2026-08-12 冷启修复)。
 *
 * 钉住的核心口径:**get-session / get-user-info 报错 ≠ 未登录**。
 * 生产 Worker 冷启时首个 DB 连接偶发失败(部署后首访 500,刷新即好),
 * 这里逐条断言新语义:报错先退避重试;重试期间不下结论;重试耗尽也不拿
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppContextProvider, useAppContext } from '@/shared/contexts/app';

// isCheckSign 初值 = !!auth_secret;不 mock 的话测试环境里是 false,
// 「检查中」的骨架语义就测不到。
vi.mock('@/config', () => ({
  envConfigs: { auth_secret: 'test-secret' },
}));

type SessionState = {
  data: { user: { id: string } } | null;
  isPending: boolean;
  isRefetching: boolean;
  error: { status: number } | null;
  refetch: ReturnType<typeof vi.fn>;
};

let sessionState: SessionState;

vi.mock('@/core/auth/client', () => ({
  useSession: () => sessionState,
  getAuthClient: () => ({ oneTap: vi.fn() }),
}));

/** 每个 URL 一个应答函数;抛 Error = 网络/瞬断失败。 */
let userInfoReplies: Array<
  | { code: number; data?: unknown }
  | Promise<{ code: number; data?: unknown }>
  | Error
>;
let creditReplies: Array<
  | { code: number; data?: unknown }
  | Promise<{ code: number; data?: unknown }>
  | Error
>;

function CreditsProbe() {
  const { user, credits, refreshCredits, setUser, fetchUserInfo } =
    useAppContext();
  return (
    <>
      <output data-testid="credits">{JSON.stringify(credits)}</output>
      <output data-testid="usercredits">
        {JSON.stringify(user?.credits ?? null)}
      </output>
      <button onClick={() => void refreshCredits()}>Refresh credits</button>
      <button onClick={() => void fetchUserInfo()}>Reload profile</button>
      <button
        onClick={() => setUser({ id: 'u1' } as Parameters<typeof setUser>[0])}
      >
        Modal login
      </button>
    </>
  );
}

const readCredits = () =>
  JSON.parse(screen.getByTestId('credits').textContent ?? 'null');
const creditRequests = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url]) =>
      String(url).includes('/api/user/get-user-credits')
    );
const fullCredits = {
  remainingCredits: 5,
  balanceCredits: 9,
  heldCredits: 4,
  availableCredits: 5,
};
const renderCredits = () =>
  render(
    <AppContextProvider>
      <CreditsProbe />
    </AppContextProvider>
  );

function Probe() {
  const { user, isCheckSign } = useAppContext();
  return (
    <div data-testid="probe">
      {JSON.stringify({ id: user?.id ?? null, isCheckSign })}
    </div>
  );
}

const readProbe = (): { id: string | null; isCheckSign: boolean } =>
  JSON.parse(screen.getByTestId('probe').textContent ?? '{}');

const renderBridge = () =>
  render(
    <AppContextProvider>
      <Probe />
    </AppContextProvider>
  );

/** flush 微任务(fetch promise 链),不推进定时器。 */
const flush = () => act(async () => {});

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  sessionState = {
    data: null,
    isPending: false,
    isRefetching: false,
    error: null,
    refetch: vi.fn(),
  };
  userInfoReplies = [];
  creditReplies = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/user/get-user-info')) {
        const reply = await (userInfoReplies.shift() ?? {
          code: 0,
          data: { id: 'u1', email: 'u1@x.com' },
        });
        if (reply instanceof Error) throw reply;
        return { ok: true, json: async () => reply } as Response;
      }
      if (url.includes('/api/user/get-user-credits')) {
        const reply = await creditReplies.shift();
        if (reply instanceof Error) throw reply;
        return {
          ok: true,
          json: async () =>
            reply ?? {
              code: 0,
              data: {
                remainingCredits: 1,
                balanceCredits: 1,
                heldCredits: 0,
                availableCredits: 1,
              },
            },
        } as Response;
      }
      throw new Error(`unexpected fetch: ${url}`);
    })
  );
});

describe('profile credit snapshot bootstrap', () => {
  it('ignores an old in-flight refresh after switching accounts', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [{ code: 0, data: { id: 'u1', credits: fullCredits } }];
    const view = renderCredits();
    await flush();
    let finishCredits!: (reply: { code: number; data: unknown }) => void;
    creditReplies = [
      new Promise((resolve) => {
        finishCredits = resolve;
      }),
    ];
    fireEvent.click(screen.getByRole('button', { name: 'Refresh credits' }));
    await flush();
    const nextCredits = {
      remainingCredits: 0,
      balanceCredits: 7,
      heldCredits: 7,
      availableCredits: 0,
    };
    userInfoReplies = [{ code: 0, data: { id: 'u2', credits: nextCredits } }];
    sessionState.data = { user: { id: 'u2' } };
    view.rerender(
      <AppContextProvider>
        <CreditsProbe />
      </AppContextProvider>
    );
    await flush();
    await act(async () => {
      finishCredits({ code: 0, data: fullCredits });
    });
    expect(readCredits()).toEqual(nextCredits);
    expect(
      JSON.parse(screen.getByTestId('usercredits').textContent ?? '{}')
        .remainingCredits
    ).toBe(0);
  });
  it('accepts a newer refresh after the modal user gains its workspace profile', async () => {
    sessionState.data = { user: { id: 'u1' } };
    let finishProfile!: (reply: { code: number; data: unknown }) => void;
    let finishCredits!: (reply: { code: number; data: unknown }) => void;
    userInfoReplies = [
      new Promise((resolve) => {
        finishProfile = resolve;
      }),
    ];
    creditReplies = [
      new Promise((resolve) => {
        finishCredits = resolve;
      }),
    ];
    renderCredits();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Modal login' }));
    await flush();
    await act(async () => {
      finishProfile({
        code: 0,
        data: {
          id: 'u1',
          credits: fullCredits,
          activeOwner: { ownerType: 'organization', ownerId: 'org1' },
        },
      });
    });
    const fresher = {
      remainingCredits: 1,
      balanceCredits: 9,
      heldCredits: 8,
      availableCredits: 1,
    };
    await act(async () => {
      finishCredits({ code: 0, data: fresher });
    });
    expect(readCredits()).toEqual(fresher);
    expect(
      JSON.parse(screen.getByTestId('usercredits').textContent ?? '{}')
        .remainingCredits
    ).toBe(1);
  });
  it('a late profile cannot replace credits refreshed after generation', async () => {
    sessionState.data = { user: { id: 'u1' } };
    let finishProfile!: (reply: { code: number; data: unknown }) => void;
    userInfoReplies = [
      new Promise((resolve) => {
        finishProfile = resolve;
      }),
    ];
    renderCredits();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Modal login' }));
    await flush();
    expect(readCredits().availableCredits).toBe(1);
    await act(async () => {
      finishProfile({ code: 0, data: { id: 'u1', credits: fullCredits } });
    });
    expect(readCredits().availableCredits).toBe(1);
    expect(
      JSON.parse(screen.getByTestId('usercredits').textContent ?? '{}')
        .remainingCredits
    ).toBe(1);
  });
  it('a new workspace never inherits the old workspace refresh', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [
      {
        code: 0,
        data: {
          id: 'u1',
          credits: fullCredits,
          activeOwner: { ownerType: 'organization', ownerId: 'org1' },
        },
      },
    ];
    renderCredits();
    await flush();
    let finishProfile!: (reply: { code: number; data: unknown }) => void;
    userInfoReplies = [
      new Promise((resolve) => {
        finishProfile = resolve;
      }),
    ];
    fireEvent.click(screen.getByRole('button', { name: 'Reload profile' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh credits' }));
    await flush();
    expect(readCredits().availableCredits).toBe(1);
    const org2Credits = {
      remainingCredits: 0,
      balanceCredits: 7,
      heldCredits: 7,
      availableCredits: 0,
    };
    await act(async () => {
      finishProfile({
        code: 0,
        data: {
          id: 'u1',
          credits: org2Credits,
          activeOwner: { ownerType: 'organization', ownerId: 'org2' },
        },
      });
    });
    expect(readCredits()).toEqual(org2Credits);
    expect(
      JSON.parse(screen.getByTestId('usercredits').textContent ?? '{}')
        .remainingCredits
    ).toBe(0);
  });
  it('shows the validated workspace balance and held credits without another request', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [
      {
        code: 0,
        data: {
          id: 'u1',
          credits: fullCredits,
          activeOwner: { ownerType: 'organization', ownerId: 'org1' },
        },
      },
    ];
    renderCredits();
    await flush();
    expect(readCredits()).toEqual(fullCredits);
    expect(creditRequests()).toHaveLength(0);
    await advance(10_000);
    expect(creditRequests()).toHaveLength(0);
  });

  it('keeps explicit refresh after generation and clears the snapshot on sign-out', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [{ code: 0, data: { id: 'u1', credits: fullCredits } }];
    const view = renderCredits();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh credits' }));
    await flush();
    expect(creditRequests()).toHaveLength(1);
    expect(readCredits().availableCredits).toBe(1);
    sessionState.data = null;
    view.rerender(
      <AppContextProvider>
        <CreditsProbe />
      </AppContextProvider>
    );
    await flush();
    expect(readCredits()).toBeNull();
  });

  it('legacy profiles still fetch the full summary and retry transient failures', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [
      { code: 0, data: { id: 'u1', credits: { remainingCredits: 5 } } },
    ];
    creditReplies = [new Error('cold connection')];
    renderCredits();
    await flush();
    expect(readCredits()).toBeNull();
    await advance(1_000);
    expect(creditRequests()).toHaveLength(2);
    expect(readCredits().availableCredits).toBe(1);
  });

  it('a different signed-in user replaces the previous credit snapshot', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [{ code: 0, data: { id: 'u1', credits: fullCredits } }];
    const view = renderCredits();
    await flush();
    const nextCredits = {
      remainingCredits: 0,
      balanceCredits: 7,
      heldCredits: 7,
      availableCredits: 0,
    };
    userInfoReplies = [{ code: 0, data: { id: 'u2', credits: nextCredits } }];
    sessionState.data = { user: { id: 'u2' } };
    view.rerender(
      <AppContextProvider>
        <CreditsProbe />
      </AppContextProvider>
    );
    await flush();
    expect(readCredits()).toEqual(nextCredits);
    expect(creditRequests()).toHaveLength(0);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('session→context 桥接:冷启瞬断语义', () => {
  it('真·未登录(空会话且无 error)立即收口,不重试', async () => {
    renderBridge();
    await flush();
    expect(readProbe()).toEqual({ id: null, isCheckSign: false });
    await advance(10_000);
    expect(sessionState.refetch).not.toHaveBeenCalled();
  });

  it('get-session 报错:不下登出结论,退避后 refetch', async () => {
    sessionState.error = { status: 500 };
    renderBridge();
    await flush();
    // 报错窗口内保持「检查中」——顶栏出骨架而不是 Login。
    expect(readProbe()).toEqual({ id: null, isCheckSign: true });
    expect(sessionState.refetch).not.toHaveBeenCalled();
    await advance(1_000);
    expect(sessionState.refetch).toHaveBeenCalledTimes(1);
    expect(readProbe().isCheckSign).toBe(true);
  });

  it('会话在、档案首拉失败:退避重试后落上登录态', async () => {
    sessionState.data = { user: { id: 'u1' } };
    userInfoReplies = [new Error('cold isolate blip')];
    renderBridge();
    await flush();
    // 首拉失败:还在重试窗口里,不许渲染成未登录。
    expect(readProbe()).toEqual({ id: null, isCheckSign: true });
    await advance(1_000);
    expect(readProbe()).toEqual({ id: 'u1', isCheckSign: false });
  });

  it('已登录后 get-session 持续报错:重试耗尽也不清登录态', async () => {
    sessionState.data = { user: { id: 'u1' } };
    const view = renderBridge();
    await flush();
    expect(readProbe().id).toBe('u1');

    // 模拟 atom 的错误更新流:每次 refetch 失败都会给一个新 error 对象。
    for (const delay of [1_000, 2_000, 4_000]) {
      sessionState.data = null;
      sessionState.error = { status: 500 };
      view.rerender(
        <AppContextProvider>
          <Probe />
        </AppContextProvider>
      );
      await advance(delay);
    }
    // 第四轮:重试额度用完 → 收口。错误证明不了登出,user 必须还在。
    sessionState.error = { status: 500 };
    view.rerender(
      <AppContextProvider>
        <Probe />
      </AppContextProvider>
    );
    await flush();
    expect(readProbe()).toEqual({ id: 'u1', isCheckSign: false });
  });

  it('服务端无错误地回了空会话(真登出)才清登录态', async () => {
    sessionState.data = { user: { id: 'u1' } };
    const view = renderBridge();
    await flush();
    expect(readProbe().id).toBe('u1');

    sessionState.data = null;
    sessionState.error = null;
    view.rerender(
      <AppContextProvider>
        <Probe />
      </AppContextProvider>
    );
    await flush();
    expect(readProbe()).toEqual({ id: null, isCheckSign: false });
  });
});
