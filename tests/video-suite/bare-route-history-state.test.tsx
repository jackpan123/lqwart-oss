// @vitest-environment jsdom

import { useEffect, type ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-265-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

// 模型弹框:每条模型一颗直切钮(走面板真实的 onSelect → switchModel)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ onSelect }: { onSelect: (slug: string) => void }) => (
    <div>
      {['seedance-2.0', 'wan-2.2'].map((slug) => (
        <button key={slug} type="button" onClick={() => onSelect(slug)}>
          {`mock-select-${slug}`}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));

vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));

const { VideoFormPanel } = await import(
  '@/shared/blocks/video-suite/video-form-panel'
);

const I2V = videoToolBySlug('animate-video')!;
const LAST_MODEL_KEY = 'video-suite:last-model:animate-video';
const BARE = `/suite/${I2V.slug}`;

const pool = (slug: string) => ({
  ...VIDEO_MODEL_DECOR[slug],
  slug,
  name: slug,
  credits: 100,
  unit: 'second',
});
const MODELS = [
  pool('kling-3-omni-video'),
  pool('seedance-2.0'),
  pool('wan-2.2'),
];
const routeOf = (slug: string) => VIDEO_MODEL_DECOR[slug].routeSlug;

/* ---------------- FakeAppRouter(见头注) ---------------- */

type HistoryState = Record<string, unknown> | null;
const nativeReplaceState = window.history.replaceState;
const router = {
  canonicalUrl: '',
  /** 经补丁进来的外部写入(不带 __NA)= 页内改地址的次数。 */
  externalWrites: [] as Array<{ url: string; stateKeys: string[] }>,
  /** 补丁装好之前绕过它的原生写入(= 本票的病)。 */
  unpatchedWrites: [] as string[],
};

function FakeAppRouter({ children }: { children: ReactNode }) {
  useEffect(() => {
    const original = window.history.replaceState;
    window.history.replaceState = function replaceState(
      data: HistoryState,
      unused: string,
      url?: string | URL | null
    ) {
      if (data?.__NA || data?._N) {
        return original.call(window.history, data, unused, url);
      }
      const current = (window.history.state ?? {}) as Record<string, unknown>;
      router.externalWrites.push({
        url: String(url),
        stateKeys: Object.keys(current).sort(),
      });
      const next: Record<string, unknown> = { ...(data ?? {}) };
      if (current.__NA) next.__NA = current.__NA;
      if (current.__PRIVATE_NEXTJS_INTERNALS_TREE) {
        next.__PRIVATE_NEXTJS_INTERNALS_TREE =
          current.__PRIVATE_NEXTJS_INTERNALS_TREE;
      }
      if (url) {
        const parsed = new URL(String(url), window.location.href);
        router.canonicalUrl = parsed.pathname + parsed.search;
      }
      return original.call(window.history, next, unused, url);
    };
    return () => {
      window.history.replaceState = original;
    };
  }, []);
  return <>{children}</>;
}

/** HistoryUpdater:任何一次路由状态提交都按 canonicalUrl 重写地址(带 __NA)。 */
function routerCommit() {
  window.history.replaceState(
    { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: 'T' } },
    '',
    router.canonicalUrl
  );
}

/** 水合那一次提交:HistoryUpdater 把 __NA + 路由树写进 state(补丁还没装)。 */
function land(path: string) {
  nativeReplaceState.call(
    window.history,
    {
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: 'T' },
      custom: 'keep',
    },
    '',
    path
  );
  router.canonicalUrl = path;
}

function mount(initialModelSlug: string, mode: 'workbench' | 'chat') {
  return render(
    <FakeAppRouter>
      <VideoFormPanel
        mode={mode}
        tool={I2V}
        models={MODELS as never}
        initialModelSlug={initialModelSlug}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    </FakeAppRouter>
  );
}

const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

function expectStateKept() {
  const state = window.history.state as Record<string, unknown>;
  expect(state.__NA).toBe(true);
  expect(state.__PRIVATE_NEXTJS_INTERNALS_TREE).toEqual({ tree: 'T' });
  expect(state.custom).toBe('keep');
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: {
      configurable: true,
      value: () => new DOMRect(),
    },
  });
  window.localStorage.clear();
  window.sessionStorage.clear();
  router.canonicalUrl = '';
  router.externalWrites = [];
  router.unpatchedWrites = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, json: async () => ({}) }))
  );
  // 记录绕过补丁的原生写入:FakeAppRouter 的补丁装上后替换的是这一层之上。
  const recordingNative = function replaceState(
    this: History,
    data: HistoryState,
    unused: string,
    url?: string | URL | null
  ) {
    if (!data?.__NA && !data?._N) router.unpatchedWrites.push(String(url));
    return nativeReplaceState.call(window.history, data, unused, url);
  };
  window.history.replaceState = recordingNative;
});

afterEach(() => {
  cleanup();
  window.history.replaceState = nativeReplaceState;
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('视频工作台改地址保住路由状态(LQW-265)', () => {
  it('记忆模型不同于初始段:挂载后经补丁只改一次地址,state 原有键都在,路由提交不写回', async () => {
    window.localStorage.setItem(LAST_MODEL_KEY, routeOf('wan-2.2'));
    land(BARE);
    mount('kling-3-omni-video', 'workbench');

    // 挂载那一帧不写地址(补丁还没装好)。
    expect(router.externalWrites).toHaveLength(0);
    await wait(0);
    await wait(50);

    const target = `${BARE}/${routeOf('wan-2.2')}`;
    expect(window.location.pathname).toBe(target);
    expect(router.externalWrites).toHaveLength(1);
    expect(router.externalWrites[0].url).toBe(target);
    expect(router.externalWrites[0].stateKeys).toContain('__NA');
    expect(router.unpatchedWrites).toEqual([]);
    expect(router.canonicalUrl).toBe(target);
    expectStateKept();

    // 路由器之后任何一次状态提交:地址不回到裸路由。
    routerCommit();
    await wait(50);
    expect(window.location.pathname).toBe(target);
    expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
  });

  it('last-model 恢复 + 挂载期 handoff 都要切模型:只落最后那条,地址只改一次', async () => {
    window.localStorage.setItem(LAST_MODEL_KEY, routeOf('wan-2.2'));
    stashHandoff({
      tool: I2V.slug,
      modelRouteSlug: routeOf('seedance-2.0'),
    });
    land(BARE);
    mount('kling-3-omni-video', 'workbench');
    await wait(0);
    await wait(50);

    const target = `${BARE}/${routeOf('seedance-2.0')}`;
    expect(window.location.pathname).toBe(target);
    expect(router.externalWrites.map((write) => write.url)).toEqual([target]);
    expect(router.unpatchedWrites).toEqual([]);
    expectStateKept();
  });

  it('无记忆:不改地址,__NA 仍在', async () => {
    land(BARE);
    mount('kling-3-omni-video', 'workbench');
    await wait(0);
    await wait(50);
    expect(router.externalWrites).toHaveLength(0);
    expect(router.unpatchedWrites).toEqual([]);
    expect(window.location.pathname).toBe(BARE);
    expectStateKept();
  });

  it('直链优先:带段进来不被记忆改走', async () => {
    window.localStorage.setItem(LAST_MODEL_KEY, routeOf('wan-2.2'));
    const direct = `${BARE}/${routeOf('seedance-2.0')}`;
    land(direct);
    mount('seedance-2.0', 'workbench');
    await wait(0);
    await wait(50);
    expect(router.externalWrites).toHaveLength(0);
    expect(window.location.pathname).toBe(direct);
    expectStateKept();
  });

  it('用户切模型:同步经补丁改写一次,state 原有键都在', async () => {
    land(BARE);
    mount('kling-3-omni-video', 'workbench');
    await wait(0);
    expect(router.externalWrites).toHaveLength(0);

    fireEvent.click(screen.getByText('mock-select-wan-2.2'));
    const target = `${BARE}/${routeOf('wan-2.2')}`;
    // 同步:不等定时器。
    expect(window.location.pathname).toBe(target);
    expect(router.externalWrites.map((write) => write.url)).toEqual([target]);
    expect(router.canonicalUrl).toBe(target);
    expectStateKept();
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBe(
      routeOf('wan-2.2')
    );
  });

  it('聊天模式:切模型不改页面地址', async () => {
    window.localStorage.setItem(LAST_MODEL_KEY, routeOf('wan-2.2'));
    land('/chat/abc');
    mount('kling-3-omni-video', 'chat');
    await wait(0);
    fireEvent.click(screen.getByText('mock-select-wan-2.2'));
    await wait(50);
    expect(window.location.pathname).toBe('/chat/abc');
    expect(router.externalWrites).toHaveLength(0);
    expect(router.unpatchedWrites).toEqual([]);
    expectStateKept();
  });
});
