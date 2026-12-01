// @vitest-environment happy-dom
/**
 * 首页 hero → /suite/chat 的 kickoff 消费端(批⑪,车道 H3)。
 *
 * 首页把 `{ text, attachments, autoMode }` 存进 sessionStorage 再跳
 * `/suite/chat?kickoff=1`;聊天面板挂载时要:
 *
 * - 只认 URL 上的 `kickoff=1`:有载荷没参数 → 一个字节不动(载荷留着);
 * - 有参数有载荷 → 先摘参数、取走载荷(取即删),再走懒创建链路建会话
 *   (POST /api/ori/sessions 带 autoModeEnabled)→ 快照装上后把 text + 附件
 *   交给数据环的 send;期间空态的建议 chip 不闪;
 * - 有参数没载荷 → 参数照摘、不建会话、空态照出;
 * - 刷新(同一地址再挂一次)不重发:参数已摘、载荷已删;
 * - 建会话失败 → 词与附件灌回输入框(seed),空态回来,draftPrefs 仍带着
 *   kickoff 的 autoMode 让重试那一次 POST 也带上;
 * - 文本超过 messages 路由的字数上限(4000)→ 不是坏数据:不建会话、不发,
 *   词与附件灌回输入框 + 输入区报错,autoMode 照样进 draftPrefs(修复轮:
 *   之前整包当坏数据删掉,字无声消失);正好 4000 字照发;
 * - 有会话的地址带 kickoff → 只摘参数,载荷不动、不发。
 *
 * 面板的四个孩子(顶栏 / 消息列 / 空态 / 输入区)与数据环全换成桩:顶栏与数据
 * 环都会打网络,输入区是 TipTap(happy-dom 立不起来);这里要证的是**接线**,
 * 各件自己的测试各管各的。`fetch` 是计数桩:整份用例里它只该被建会话那一次
 * 调到,多一次都可能是真扣积分的那一次。
 */
import { act, useCallback, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';
import {
  AGENT_BRAIN_MODELS,
  type AgentChatAttachment,
  type AgentSessionBase,
} from '@/shared/contracts/agent-chat';

/** 输入区桩最近一次收到的 props(seed / draftPrefs 是要证的两项)。 */
const composerSeen = vi.hoisted(() => ({
  props: null as Record<string, unknown> | null,
}));
const sendMock = vi.hoisted(() => vi.fn<AgentChatApi['send']>());

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn() }),
}));
vi.mock('@/shared/blocks/ori/ori-chat-header', () => ({
  OriChatHeader: () => null,
}));
vi.mock('@/shared/blocks/ori/ori-chat-messages', () => ({
  OriChatMessages: () => <div data-testid="messages" />,
}));
vi.mock('@/shared/blocks/ori/ori-empty-state', () => ({
  OriEmptyState: () => <div data-testid="empty-state" />,
}));
vi.mock('@/shared/blocks/ori/ori-composer', () => ({
  OriComposer: (props: Record<string, unknown>) => {
    composerSeen.props = props;
    return <div data-testid="composer" />;
  },
}));
/* 数据环桩:有 sessionId 就当快照已装上(session.id = sessionId),send 走计数桩。 */
vi.mock('@/shared/blocks/ori/use-ori-chat', () => ({
  useOriChat: (sessionId: string | null): AgentChatApi => ({
    session: sessionId ? sessionOf(sessionId) : null,
    events: [],
    configured: true,
    loadFailed: false,
    sending: false,
    error: null,
    send: sendMock,
    answer: async () => true,
    updateSession: async () => true,
    stopRelay: () => {},
    relayStopped: false,
  }),
  oriSessionOf: (session: unknown) => session,
}));

function sessionOf(id: string): AgentSessionBase {
  return {
    id,
    status: 'active',
    agentModel: AGENT_BRAIN_MODELS[0].id,
    autoMode: null,
    lastSeq: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

/*
 * happy-dom 在 node 26 下没有 window.localStorage(node 自带的 localStorage
 * 实验实现把它顶掉了,值是 undefined):补一对内存 Storage,kickoff 载荷的
 * 读写语义(getItem/setItem/removeItem/clear)照原样走。与
 * creation-form-panel.test.tsx 同一只垫片。
 */
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  };
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  const storage = memoryStorage();
  Object.defineProperty(window, name, { value: storage, configurable: true });
  Object.defineProperty(globalThis, name, {
    value: storage,
    configurable: true,
  });
}

const { OriChatPanel } = await import('@/shared/blocks/ori/ori-chat-panel');
const {
  ORI_HOME_KICKOFF_KEY,
  ORI_HOME_KICKOFF_TEXT_MAX,
  stashOriHomeKickoff,
  takeOriHomeKickoff,
} = await import('@/shared/blocks/ori/ori-home-kickoff');

const ATTACHMENT: AgentChatAttachment = {
  url: 'https://media.example.com/suite/presets/ori/starters/bag.webp',
  type: 'image',
  name: 'bag',
};
const PAYLOAD = {
  text: 'Film my perfume bottle on a beach at sunset',
  attachments: [ATTACHMENT],
  autoMode: true,
};

const fetchMock = vi.fn<typeof fetch>();
const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  });

/** 与 ori-chat-shell.tsx 同一条受控约定:sessionId 的真相在宿主手上。 */
function Harness({ initialSessionId }: { initialSessionId: string | null }) {
  const [sessionId, setSessionId] = useState(initialSessionId);
  const onSessionChange = useCallback((next: string | null) => {
    setSessionId(next);
  }, []);
  return (
    <OriChatPanel
      initialSessionId={initialSessionId}
      sessionId={sessionId}
      onSessionChange={onSessionChange}
    />
  );
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
}

function unmount() {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
}

/** 让建会话那次 fetch → json → setState → 快照 effect → send 整条链跑完。 */
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const emptyState = () =>
  container!.querySelector('[data-testid="empty-state"]');
const messages = () => container!.querySelector('[data-testid="messages"]');
const seedSeen = () =>
  composerSeen.props?.seed as
    | { text: string; attachments: AgentChatAttachment[] }
    | undefined;
const draftPrefsSeen = () =>
  composerSeen.props?.draftPrefs as
    | { agentModel: string; autoModeEnabled: boolean }
    | undefined;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async () =>
    jsonResponse({ success: true, data: { id: 's1', title: null } })
  );
  sendMock.mockImplementation(async () => true);
  composerSeen.props = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/suite/chat');
});

afterEach(() => {
  unmount();
});

describe('OriChatPanel · home kickoff', () => {
  it('kickoff=1 + payload: creates the session with autoMode, sends text + attachments, strips the param and the storage', async () => {
    window.history.replaceState(null, '', '/suite/chat?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify(PAYLOAD)
    );

    render(<Harness initialSessionId={null} />);

    /* 挂载那一帧:参数已摘、载荷已取走,建会话在飞;空态 chip 不闪。 */
    expect(window.location.search).toBe('');
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
    expect(emptyState()).toBeNull();
    expect(messages()).toBeNull();

    await settle();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ori/sessions');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      agentModel: AGENT_BRAIN_MODELS[0].id,
      autoModeEnabled: true,
    });

    /* 地址就地换成真会话(不带 kickoff),消息列顶掉空态。 */
    expect(window.location.pathname).toBe('/suite/chat/s1');
    expect(window.location.search).toBe('');
    expect(messages()).not.toBeNull();
    expect(emptyState()).toBeNull();

    /* 快照装上后第一条消息交给数据环:原文 + 附件,一次。 */
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(PAYLOAD.text, {
      attachments: [ATTACHMENT],
    });
    /* 输入框没被灌词:发出去的话词不该还躺在框里。 */
    expect(seedSeen()).toBeUndefined();
  });

  it('refresh after a kickoff does not send again', async () => {
    window.history.replaceState(null, '', '/suite/chat?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify(PAYLOAD)
    );
    render(<Harness initialSessionId={null} />);
    await settle();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledTimes(1);

    /* 刷新 = 同一地址(/suite/chat/s1,参数已摘)从路由重新挂一次。 */
    unmount();
    render(
      <Harness initialSessionId={window.location.pathname.split('/').pop()!} />
    );
    await settle();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
  });

  it('kickoff=1 without a payload: strips the param, shows the empty state, touches nothing', async () => {
    window.history.replaceState(null, '', '/suite/chat?kickoff=1&starter=x');
    render(<Harness initialSessionId={null} />);
    await settle();

    /* 只摘 kickoff,别的参数留着。 */
    expect(window.location.search).toBe('?starter=x');
    expect(window.location.pathname).toBe('/suite/chat');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(emptyState()).not.toBeNull();
    expect(seedSeen()).toBeUndefined();
  });

  it('payload without kickoff=1 is left alone', async () => {
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify(PAYLOAD)
    );
    render(<Harness initialSessionId={null} />);
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).not.toBeNull();
    expect(emptyState()).not.toBeNull();
    expect(seedSeen()).toBeUndefined();
  });

  it('session creation failure: seeds the composer with text + attachments and keeps autoMode for the retry', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ success: false, error: { message: 'nope' } })
    );
    window.history.replaceState(null, '', '/suite/chat?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify(PAYLOAD)
    );
    render(<Harness initialSessionId={null} />);
    await settle();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendMock).not.toHaveBeenCalled();
    /* 参数与载荷都已消费:再刷新不会再试一次。 */
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/suite/chat');
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
    /* 词与附件回到输入框,空态回来,Run mode 仍是 kickoff 带来的 Make it。 */
    expect(seedSeen()).toMatchObject({
      text: PAYLOAD.text,
      attachments: [ATTACHMENT],
    });
    expect(draftPrefsSeen()).toEqual({
      agentModel: AGENT_BRAIN_MODELS[0].id,
      autoModeEnabled: true,
    });
    expect(emptyState()).not.toBeNull();
    /* 报错走面板自己的显示位(composerAgent.error)。 */
    expect((composerSeen.props?.agent as AgentChatApi).error).toBe(
      'Could not start a new chat — try that again.'
    );
  });

  it('a bare { text } payload sends without extras and with autoMode off', async () => {
    window.history.replaceState(null, '', '/suite/chat?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({
        text: '  A 30-second short film about a long-distance goodbye  ',
      })
    );
    render(<Harness initialSessionId={null} />);
    await settle();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      agentModel: AGENT_BRAIN_MODELS[0].id,
      autoModeEnabled: false,
    });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(
      'A 30-second short film about a long-distance goodbye',
      undefined
    );
  });

  it('a payload over the message limit is kept, not sent: seeds the composer with text + attachments, shows an error, keeps autoMode', async () => {
    const tooLong = 'x'.repeat(ORI_HOME_KICKOFF_TEXT_MAX + 1);
    window.history.replaceState(null, '', '/suite/chat?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({ ...PAYLOAD, text: tooLong })
    );
    render(<Harness initialSessionId={null} />);
    await settle();
    await settle();

    /* 发了必被路由拒:一条请求都不打,也不留下一条空会话。 */
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    /* 参数与载荷照常消费:刷新不会再来一次。 */
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/suite/chat');
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
    /* 词与附件原样回到输入框,空态回来,Run mode 仍是 kickoff 带来的 Make it。 */
    expect(seedSeen()).toMatchObject({
      text: tooLong,
      attachments: [ATTACHMENT],
    });
    expect(draftPrefsSeen()).toEqual({
      agentModel: AGENT_BRAIN_MODELS[0].id,
      autoModeEnabled: true,
    });
    expect(emptyState()).not.toBeNull();
    expect(messages()).toBeNull();
    /* 报错走面板自己的显示位(composerAgent.error),数字从常量拼出来。 */
    expect((composerSeen.props?.agent as AgentChatApi).error).toBe(
      'That message is over 4,000 characters — trim it down and send it again.'
    );
  });

  it('a payload exactly at the message limit still sends', async () => {
    const atLimit = 'y'.repeat(ORI_HOME_KICKOFF_TEXT_MAX);
    window.history.replaceState(null, '', '/suite/chat?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({ text: atLimit })
    );
    render(<Harness initialSessionId={null} />);
    await settle();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(atLimit, undefined);
    expect(seedSeen()).toBeUndefined();
    expect((composerSeen.props?.agent as AgentChatApi).error).toBeNull();
  });

  it('kickoff on an existing session only strips the param', async () => {
    window.history.replaceState(null, '', '/suite/chat/s9?kickoff=1');
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify(PAYLOAD)
    );
    render(<Harness initialSessionId="s9" />);
    await settle();

    expect(window.location.pathname).toBe('/suite/chat/s9');
    expect(window.location.search).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).not.toBeNull();
    expect(messages()).not.toBeNull();
  });
});

describe('ori-home-kickoff storage helper', () => {
  it('stash → take round-trips and consumes; defaults fill in', () => {
    expect(stashOriHomeKickoff({ text: 'hi' })).toBe(true);
    expect(takeOriHomeKickoff()).toEqual({
      text: 'hi',
      attachments: [],
      autoMode: false,
    });
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
    expect(takeOriHomeKickoff()).toBeNull();
  });

  it("keeps an over-limit text intact: what to do with it is the panel's call, not the store's", () => {
    const tooLong = 'z'.repeat(ORI_HOME_KICKOFF_TEXT_MAX + 1);
    expect(stashOriHomeKickoff({ text: tooLong })).toBe(true);
    expect(takeOriHomeKickoff()).toEqual({
      text: tooLong,
      attachments: [],
      autoMode: false,
    });
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
  });

  it('drops (and clears) stale, malformed and off-contract payloads', () => {
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({ ...PAYLOAD, at: Date.now() - 6 * 60_000 })
    );
    expect(takeOriHomeKickoff()).toBeNull();
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();

    window.sessionStorage.setItem(ORI_HOME_KICKOFF_KEY, '{not json');
    expect(takeOriHomeKickoff()).toBeNull();
    expect(window.sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();

    /* 附件必须是 https 的 URL;空白文本不算消息。 */
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({
        text: 'x',
        attachments: [{ url: 'http://evil.example/a.png', type: 'image' }],
      })
    );
    expect(takeOriHomeKickoff()).toBeNull();
    window.sessionStorage.setItem(
      ORI_HOME_KICKOFF_KEY,
      JSON.stringify({ text: '   ' })
    );
    expect(takeOriHomeKickoff()).toBeNull();
  });
});
