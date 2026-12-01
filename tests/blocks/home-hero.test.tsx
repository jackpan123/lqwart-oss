// @vitest-environment happy-dom
/**
 * 首页 hero(批⑪):Agent Ori composer + Chat|Tools 切换。
 *
 * 钉死的是**行为**,不是像素:
 * - Chat|Tools 是页面本地态:切过去 h1 换句、面板换成 Tools 视图,切回来 composer 回来;
 * - 点 chip / More 菜单项 = 把 starter 的 prompt 与参考图填进卡里,**不发送**
 *   (与聊天页空态一致);More 列的是首组之外的全部 starter,顺序按类别
 * - 选中 Director 时附件不可用([+] 禁用、chips 不出),发送只带 brief;
 * - Agent Ori 发送 = 写 sessionStorage `lqwart:ori:home-kickoff` + push
 *   `/suite/chat?kickoff=1`,**一条网络请求都没有**(fetch 桩计数 0);
 *   Run mode 选了 Auto 时 autoMode 随载荷走;
 * - 未登录点发送 = 弹登录,不跳不存;
 * - 切到 Director:占位符与运行模式文案换成 Director 那套,发送走
 *   POST /api/director/stories `{ brief, autoMode }` → push 编辑器地址。
 *
 * 打字机占位符靠 setTimeout 轮播,用假时钟钉住,免得用例跑到一半占位符换句、
 * 还满屏 act 警告。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const setIsShowSignModal = vi.fn();
let currentUser: { id: string } | null = { id: 'u1' };

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({
    push,
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/home',
  Link: ({
    children,
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: currentUser, setIsShowSignModal }),
}));
/* My Assets 弹窗拖着整个资产库取数链,这里只要它「能被引到」。 */
vi.mock('@/shared/blocks/agent-chat/my-assets-dialog', () => ({
  AgentMyAssetsDialog: () => null,
}));
/* Tools 视图是 H2 车道的件,自有测试;这里只证切换真的把它换上来。 */
vi.mock('@/shared/blocks/home/home-tools-view', () => ({
  HomeToolsView: () => <div data-testid="home-tools-view" />,
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const { HomeHero } = await import('@/shared/blocks/home/home-hero');
const { HOME_HERO_TITLES } = await import('@/shared/blocks/home/home-hero');
const {
  DIRECTOR_HOME_PLACEHOLDER,
  DIRECTOR_NO_ATTACHMENTS_HINT,
  HOME_AGENTS,
  MORE_STARTERS,
} = await import('@/shared/blocks/home/home-composer');
const { ORI_MODE_COPY } = await import('@/shared/blocks/ori/ori-mode-copy');
const { DIRECTOR_MODE_COPY } = await import(
  '@/shared/blocks/agent-chat/composer-controls'
);
const { ORI_STARTER_GROUPS, oriStarterById } = await import(
  '@/config/agent/ori-empty-state'
);
const { ORI_HOME_KICKOFF_KEY } = await import(
  '@/shared/blocks/ori/ori-home-kickoff'
);

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => {
  act(() => {
    root.render(node);
  });
};

const click = (el: Element | null | undefined) => {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to click');
  act(() => {
    el.click();
  });
};

const byText = (selector: string, text: string) =>
  Array.from(host.querySelectorAll(selector)).find(
    (el) => el.textContent?.trim() === text
  );

const textarea = () => {
  const el = host.querySelector('textarea');
  if (!el) throw new Error('no textarea');
  return el;
};

/** 用原生 setter 改值再派 input:React 的 onChange 认的是它自己没见过的值。 */
const typeInto = (el: HTMLTextAreaElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  )?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const sendButton = () =>
  host.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
const runModeButton = () =>
  host.querySelector<HTMLButtonElement>('button[aria-label^="Run mode:"]');
const agentButton = () =>
  host.querySelector<HTMLButtonElement>('button[aria-label^="Agent:"]');
const attachButton = () =>
  host.querySelector<HTMLButtonElement>('button[aria-label="Attach file"]');
const attachmentChips = () =>
  host.querySelectorAll('button[aria-label="Remove attachment"]');
/** 打开 Agent 选择器,点 label 那一行(行文本 = 标题 + 副标题,按前缀找)。 */
const CHAT = HOME_AGENTS[0];
const DIRECTOR = HOME_AGENTS[1];
const pickAgent = (label: string) => {
  click(agentButton());
  click(
    Array.from(
      host.querySelectorAll('[role="menu"] [role="menuitemradio"]')
    ).find((el) => el.textContent?.startsWith(label))
  );
};
/**
 * 运行模式浮层里的一项:同一颗钮里装着标题 + 副标题(`Run to the end` +
 * `Straight to the finished result`),按标题前缀找;触发钮本身排除在外
 * (它上面的短标签在 Director 那套里与菜单标题同字)。
 */
const modeMenuItem = (title: string) => {
  const trigger = runModeButton();
  return Array.from(
    trigger?.parentElement?.querySelectorAll('button') ?? []
  ).find((el) => el !== trigger && el.textContent?.startsWith(title));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  push.mockClear();
  setIsShowSignModal.mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => {
    throw new Error('unexpected fetch');
  });
  currentUser = { id: 'u1' };
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('home hero', () => {
  it('Chat|Tools 切换是本地态:h1 换句、视图换面板、切回来 composer 回来', () => {
    render(<HomeHero />);
    expect(host.querySelector('h1')?.textContent).toBe(HOME_HERO_TITLES.chat);
    const chatTab = byText('button[role="tab"]', 'Agents');
    const toolsTab = byText('button[role="tab"]', 'Tools');
    expect(chatTab?.getAttribute('aria-selected')).toBe('true');
    expect(toolsTab?.getAttribute('aria-selected')).toBe('false');
    expect(host.querySelector('textarea')).not.toBeNull();
    expect(host.querySelector('[data-testid="home-tools-view"]')).toBeNull();

    click(toolsTab);
    expect(host.querySelector('h1')?.textContent).toBe(HOME_HERO_TITLES.tools);
    expect(toolsTab?.getAttribute('aria-selected')).toBe('true');
    expect(
      host.querySelector('[data-testid="home-tools-view"]')
    ).not.toBeNull();
    expect(host.querySelector('textarea')).toBeNull();

    click(byText('button[role="tab"]', 'Agents'));
    expect(host.querySelector('h1')?.textContent).toBe(HOME_HERO_TITLES.chat);
    expect(host.querySelector('textarea')).not.toBeNull();
    expect(host.querySelector('[data-testid="home-tools-view"]')).toBeNull();
  });

  it('chip 行 = 首组三条;点 chip 把 prompt 与参考图填进卡里,不发送', () => {
    render(<HomeHero />);
    const first = ORI_STARTER_GROUPS[0].actions;
    const chips = Array.from(
      host.querySelectorAll('[aria-label="Creation suggestions"] button')
    ).map((el) => el.textContent?.trim());
    expect(chips).toEqual([...first.map((a) => a.title), 'More']);

    const pick = first[0];
    click(host.querySelector(`button[data-starter="${pick.id}"]`));

    expect(textarea().value).toBe(pick.prompt);
    const attached = Array.from(
      host.querySelectorAll('button[aria-label="Remove attachment"]')
    ).map((el) => el.parentElement?.textContent?.trim());
    expect(attached).toEqual(pick.references.map((r) => r.label));
    expect(push).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
  });

  it('More 是下拉菜单:其余 starter 按类别排(video → image → audio),点一条与点 chip 同效', () => {
    render(<HomeHero />);
    expect(host.querySelector('[role="menu"]')).toBeNull();
    click(byText('[aria-label="Creation suggestions"] button', 'More'));

    const items = Array.from(
      host.querySelectorAll('[role="menu"] [role="menuitem"]')
    );
    expect(items.map((el) => el.textContent?.trim())).toEqual(
      MORE_STARTERS.map((s) => s.title)
    );
    /* 每一条都真是某条 starter(id 对得上配置),不是只有标题对。 */
    const ids = items.map((el) => el.getAttribute('data-starter') ?? '');
    expect(ids.map((id) => oriStarterById(id)?.title)).toEqual(
      items.map((el) => el.textContent?.trim())
    );

    const pick = oriStarterById(ids[0]);
    if (!pick) throw new Error('fixture: first More item is not a starter');
    click(items[0]);
    expect(textarea().value).toBe(pick.prompt);
    /* 选完菜单收起。 */
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it('Agent Ori 发送:载荷进 sessionStorage、push /suite/chat?kickoff=1、零网络请求', () => {
    render(<HomeHero />);
    expect(sendButton()?.disabled).toBe(true);
    typeInto(textarea(), '  Film my perfume bottle on a beach  ');
    expect(sendButton()?.disabled).toBe(false);
    click(sendButton());

    const raw = sessionStorage.getItem(ORI_HOME_KICKOFF_KEY);
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    expect(stored.text).toBe('Film my perfume bottle on a beach');
    expect(stored.attachments).toEqual([]);
    expect(stored.autoMode).toBe(false);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/suite/chat?kickoff=1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Run mode 选 Auto(过确认视图)→ autoMode 随载荷走', () => {
    render(<HomeHero />);
    expect(runModeButton()?.textContent?.trim()).toBe(
      ORI_MODE_COPY.askShortTitle
    );
    click(runModeButton());
    click(modeMenuItem(ORI_MODE_COPY.autoTitle));
    /* Ori 切 Auto 要先过确认视图(同一个浮层)。 */
    expect(host.textContent).toContain(`Switch to ${ORI_MODE_COPY.autoTitle}?`);
    click(byText('button', 'Switch'));
    expect(runModeButton()?.textContent?.trim()).toBe(
      ORI_MODE_COPY.autoShortTitle
    );

    typeInto(textarea(), 'make me a poster');
    click(sendButton());
    const stored = JSON.parse(
      sessionStorage.getItem(ORI_HOME_KICKOFF_KEY) ?? '{}'
    ) as { autoMode: boolean };
    expect(stored.autoMode).toBe(true);
    expect(push).toHaveBeenCalledWith('/suite/chat?kickoff=1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未登录点发送 = 弹登录,不跳转、不落载荷', () => {
    currentUser = null;
    render(<HomeHero />);
    typeInto(textarea(), 'hello');
    click(sendButton());
    expect(setIsShowSignModal).toHaveBeenCalledWith(true);
    expect(push).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('切到 Director:占位符与 Run mode 换成 Director 那套,发送走建故事接口', async () => {
    fetchMock.mockImplementation(async () => ({
      json: async () => ({
        success: true,
        data: { project: { id: 'p1' }, story: { id: 's1' } },
      }),
    }));
    render(<HomeHero />);

    click(agentButton());
    const items = Array.from(
      host.querySelectorAll('[role="menu"] [role="menuitemradio"]')
    );
    expect(items.map((el) => el.textContent)).toEqual(
      HOME_AGENTS.map((a) => a.label + a.description)
    );
    expect(items[0].getAttribute('aria-checked')).toBe('true');
    click(items[1]);

    expect(agentButton()?.textContent?.trim()).toBe(DIRECTOR.label);
    expect(textarea().placeholder).toBe(DIRECTOR_HOME_PLACEHOLDER);
    expect(runModeButton()?.textContent?.trim()).toBe(
      DIRECTOR_MODE_COPY.askTitle
    );

    typeInto(textarea(), 'a viking trailer');
    await act(async () => {
      sendButton()?.click();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/director/stories');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      brief: 'a viking trailer',
      autoMode: false,
    });
    expect(push).toHaveBeenCalledWith(
      '/suite/director/s1?mode=chat&projectId=p1&kickoff=1'
    );
    expect(sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
  });

  it('选中 Director 时附件不可用:[+] 禁用、chips 不出、发送只带 brief;切回 Ori 附件回来', async () => {
    fetchMock.mockImplementation(async () => ({
      json: async () => ({
        success: true,
        data: { project: { id: 'p1' }, story: { id: 's1' } },
      }),
    }));
    render(<HomeHero />);
    const pick = ORI_STARTER_GROUPS[0].actions[0];
    click(host.querySelector(`button[data-starter="${pick.id}"]`));
    expect(attachmentChips()).toHaveLength(pick.references.length);
    expect(attachButton()?.disabled).toBe(false);
    expect(attachButton()?.closest('[title]')).toBeNull();

    pickAgent(DIRECTOR.label);
    expect(attachmentChips()).toHaveLength(0);
    expect(attachButton()?.disabled).toBe(true);
    expect(attachButton()?.closest('[title]')?.getAttribute('title')).toBe(
      DIRECTOR_NO_ATTACHMENTS_HINT
    );

    /* 附件状态没被清:切回 Agent Ori 原样回来。 */
    pickAgent(CHAT.label);
    expect(attachmentChips()).toHaveLength(pick.references.length);
    expect(attachButton()?.disabled).toBe(false);

    pickAgent(DIRECTOR.label);
    await act(async () => {
      sendButton()?.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/director/stories');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toEqual({ brief: pick.prompt, autoMode: false });
    expect(body).not.toHaveProperty('attachments');
    expect(sessionStorage.getItem(ORI_HOME_KICKOFF_KEY)).toBeNull();
  });

  it('Director 的 Run mode 不过确认视图,选 Auto 直接生效并进 body', async () => {
    fetchMock.mockImplementation(async () => ({
      json: async () => ({
        success: true,
        data: { project: { id: 'p1' }, story: { id: 's1' } },
      }),
    }));
    render(<HomeHero />);
    pickAgent(DIRECTOR.label);
    click(runModeButton());
    click(modeMenuItem(DIRECTOR_MODE_COPY.autoTitle));
    expect(host.textContent).not.toContain(
      `Switch to ${DIRECTOR_MODE_COPY.autoTitle}?`
    );
    expect(runModeButton()?.textContent?.trim()).toBe(
      DIRECTOR_MODE_COPY.autoTitle
    );

    typeInto(textarea(), 'brief');
    await act(async () => {
      sendButton()?.click();
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      brief: 'brief',
      autoMode: true,
    });
  });
});
