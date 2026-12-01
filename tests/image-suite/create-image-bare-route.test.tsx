// @vitest-environment happy-dom

import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImageModel } from '@/shared/blocks/image-suite/types';

/**
 * cookie 不单独造:next/headers 的 cookies() 直接读 document.cookie —— 与浏览器
 * 真实行为同构(面板写的 lqwart_cim_model 就是下次请求带上去的那一份)。
 */
const server = vi.hoisted(() => ({
  owner: null as { id: string } | null,
  availableCredits: 0,
  createModels: [] as unknown[],
  redirects: [] as string[],
}));

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  redirect: ({ href, locale }: { href: string; locale: string }) => {
    server.redirects.push(`/${locale}${href}`);
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const hit = document.cookie
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${name}=`));
      if (!hit) return undefined;
      const value = decodeURIComponent(hit.slice(name.length + 1));
      return value ? { name, value } : undefined;
    },
  }),
}));
vi.mock('@/shared/models/user', () => ({
  getActiveOwner: async () => server.owner,
}));
vi.mock('@/shared/models/credit', () => ({
  getCreditSummary: async () => ({
    availableCredits: server.availableCredits,
  }),
}));
vi.mock('@/shared/models/model-catalog', () => ({
  fetchImageModelCatalog: async () => ({ createModels: server.createModels }),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'u1' },
    credits: null,
    setIsShowSignModal: vi.fn(),
  }),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn() }),
}));
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel?: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({
    open,
    entries,
    onSelect,
  }: {
    open: boolean;
    entries?: Array<{ slug: string }>;
    onSelect?: (slug: string) => void;
  }) =>
    open ? (
      <div data-testid="stub-model-selector">
        {(entries ?? []).map((entry) => (
          <button
            key={entry.slug}
            type="button"
            data-pick={entry.slug}
            onClick={() => onSelect?.(entry.slug)}
          />
        ))}
      </div>
    ) : null,
}));
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));
vi.mock('@/shared/blocks/image-suite/brand-kit-panel', () => ({
  BrandKitPanel: () => null,
}));
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-confirm-dialog', () => ({
  AssetConfirmDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/prompt-tools-dialogs', () => ({
  ImageToPromptDialog: () => null,
  PromptExpandDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/reference-preview-lightbox', () => ({
  ReferencePreviewLightbox: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-anchored-popover', () => ({
  AssetAnchoredPopover: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/provider-icons', () => ({
  ModelBrandIcon: () => <span />,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav />,
}));

// happy-dom 在 node 26 下没有 window.localStorage:补一对内存 Storage。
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
  Object.defineProperty(globalThis, name, { value: storage, configurable: true });
}

const { CreationFormPanel } = await import(
  '@/shared/blocks/image-suite/creation-form-panel'
);
const { toolBySlug } = await import('@/shared/blocks/image-suite/data');
const { stashHandoff } = await import('@/shared/blocks/image-suite/handoff');
const { default: CreateImageShellPage } = await import(
  '@/app/[locale]/(app)/suite/create-image/page'
);

const MEMORY_KEY = 'lqwart:creation-memory';
const BASE = '/en/suite/create-image';

function model(overrides: Partial<ImageModel> & Pick<ImageModel, 'slug'>): ImageModel {
  return {
    routeSlug: overrides.slug,
    name: overrides.slug,
    tagline: '',
    description: '',
    provider: 'test',
    vendorFilter: 'Test',
    badges: [],
    featureTags: [],
    refImagesMax: 10,
    refImageMaxMb: 20,
    credits: 1,
    ratios: ['1:1', '4:3'],
    resolutionTiers: ['1K', '2K'],
    countMax: 4,
    i2i: true,
    autoPolishDefault: false,
    ...overrides,
  };
}

const NANO = model({
  slug: 'gemini-3.1-flash-image',
  routeSlug: 'nano-banana-2',
  name: 'Nano Banana 2',
});
const ZIMG = model({
  slug: 'z-image-turbo',
  routeSlug: 'z-image',
  name: 'Z-Image',
  extras: { quality: { tiers: ['low', 'medium', 'high'], default: 'medium' } },
});
const GPT2 = model({
  slug: 'gpt-image-2',
  name: 'GPT Image 2',
  extras: { quality: true, outputFormat: true },
});
const POOL = [NANO, ZIMG, GPT2];
const tool = toolBySlug('create-image')!;

/* ---------------- FakeAppRouter(见头注) ---------------- */

type HistoryState = Record<string, unknown> | null;
const nativeReplaceState = window.history.replaceState;
const router = {
  canonicalUrl: '',
  /** 经补丁进来的外部写入(不带 __NA 的那些)= 页内改地址的次数。 */
  externalWrites: [] as Array<{ url: string; stateKeys: string[] }>,
  restores: [] as string[],
};

function FakeAppRouter({ children }: { children: React.ReactNode }) {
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
        router.restores.push(router.canonicalUrl);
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

/* ---------------- 夹具 ---------------- */

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let modelByToolWrites: string[] = [];
const fetchMock = vi.fn(async () => {
  throw new Error('panel must not fetch');
});

const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

function land(path: string) {
  // 水合那一次提交:HistoryUpdater 把 __NA + 路由树写进 state(此时补丁还没装)。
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

function mount(initialModelSlug: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <FakeAppRouter>
        <CreationFormPanel
          mode="workbench"
          tool={tool}
          models={POOL}
          initialModelSlug={initialModelSlug}
          onSubmit={vi.fn(async () => true)}
          onSubmitBatch={vi.fn(async () => true)}
          onClose={vi.fn()}
        />
      </FakeAppRouter>
    );
  });
}

function remember(slug: string | null) {
  window.localStorage.setItem(
    MEMORY_KEY,
    JSON.stringify({
      v: 1,
      modelByTool: slug ? { 'create-image': slug } : {},
      formByTool: {},
    })
  );
}

const qualityFace = () =>
  /Quality(Low|Medium|High)/.exec(container!.textContent ?? '')?.[1];
const modelFace = () =>
  Array.from(container!.querySelectorAll('button')).find((button) =>
    button.textContent?.startsWith('Model')
  )?.textContent;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.cookie = 'lqwart_cim_model=; Path=/; Max-Age=0';
  router.canonicalUrl = '';
  router.externalWrites = [];
  router.restores = [];
  modelByToolWrites = [];
  server.owner = { id: 'u1' };
  server.availableCredits = 100;
  server.createModels = POOL;
  server.redirects = [];
  const storage = window.localStorage;
  const setItem = storage.setItem.bind(storage);
  vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
    if (key === MEMORY_KEY) {
      const parsed = JSON.parse(value) as { modelByTool?: Record<string, string> };
      const slug = parsed.modelByTool?.['create-image'];
      if (slug) modelByToolWrites.push(slug);
    }
    setItem(key, value);
  });
});

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Create Image 裸路由落点(LQW-257)', () => {
  it('记忆 = z-image、初始段 = nano-banana-2:只改一次地址,路由器同步,之后的路由提交不再写回', async () => {
    remember(ZIMG.slug);
    land(`${BASE}/nano-banana-2`);
    mount(NANO.slug);

    // 挂载那一帧不写地址(补丁还没装好)。
    expect(router.externalWrites).toHaveLength(0);
    await wait(0);
    await wait(350);

    expect(window.location.pathname).toBe(`${BASE}/z-image`);
    // 页内只改一次,且经过了路由器补丁(canonicalUrl 同步到 z-image)。
    expect(router.externalWrites).toHaveLength(1);
    expect(router.externalWrites[0].url).toBe(`${BASE}/z-image`);
    expect(router.canonicalUrl).toBe(`${BASE}/z-image`);
    // 改写后 history.state 原有的键都在(__NA / 路由树 / 自定义键)。
    const state = window.history.state as Record<string, unknown>;
    expect(state.__NA).toBe(true);
    expect(state.__PRIVATE_NEXTJS_INTERNALS_TREE).toEqual({ tree: 'T' });
    expect(state.custom).toBe('keep');

    // 路由器之后任何一次状态提交:地址不回到 nano-banana-2。
    routerCommit();
    expect(window.location.pathname).toBe(`${BASE}/z-image`);
    await wait(50);
    expect(window.location.pathname).toBe(`${BASE}/z-image`);

    // 模型记忆从头到尾没写过默认模型;落地 cookie 写的是 routeSlug。
    expect(modelByToolWrites).not.toContain(NANO.slug);
    expect(modelByToolWrites.at(-1)).toBe(ZIMG.slug);
    expect(document.cookie).toContain('lqwart_cim_model=z-image');

    // 卡面是 Z-Image,没有草稿 → Quality 是它的默认 Medium(原 LQW-230)。
    expect(modelFace()).toContain('Z-Image');
    expect(qualityFace()).toBe('Medium');
  });

  it('直链优先:记忆是 z-image 时打开 /gpt-image-2 → 不改地址,停在 gpt-image-2', async () => {
    remember(ZIMG.slug);
    land(`${BASE}/gpt-image-2`);
    mount(GPT2.slug);
    await wait(0);
    await wait(350);
    expect(router.externalWrites).toHaveLength(0);
    expect(window.location.pathname).toBe(`${BASE}/gpt-image-2`);
    expect(qualityFace()).toBe('Low');
  });

  it('无记忆:停在默认段 nano-banana-2,不改地址', async () => {
    land(`${BASE}/nano-banana-2`);
    mount(NANO.slug);
    await wait(0);
    await wait(350);
    expect(router.externalWrites).toHaveLength(0);
    expect(window.location.pathname).toBe(`${BASE}/nano-banana-2`);
    expect(modelByToolWrites.at(-1)).toBe(NANO.slug);
    expect(document.cookie).toContain('lqwart_cim_model=nano-banana-2');
  });

  it('handoff 带模型进场:按带来的模型走、不被记忆盖掉,地址同样经补丁只改一次', async () => {
    remember(ZIMG.slug);
    stashHandoff({
      tool: 'create-image',
      prompt: 'portrait of a beautiful woman, studio light',
      canonicalModelId: GPT2.slug,
    });
    land(`${BASE}/nano-banana-2`);
    mount(NANO.slug);
    await wait(0);
    await wait(350);
    expect(window.location.pathname).toBe(`${BASE}/gpt-image-2`);
    expect(router.canonicalUrl).toBe(`${BASE}/gpt-image-2`);
    expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
    routerCommit();
    expect(window.location.pathname).toBe(`${BASE}/gpt-image-2`);
    expect(modelByToolWrites).not.toContain(NANO.slug);
    expect(modelByToolWrites.at(-1)).toBe(GPT2.slug);
    expect(modelFace()).toContain('GPT Image 2');
  });

  it('用户在选择器里切模型:同步改地址(补丁早已装好),路由器跟着变', async () => {
    land(`${BASE}/nano-banana-2`);
    mount(NANO.slug);
    await wait(0);
    await act(async () => {
      Array.from(container!.querySelectorAll('button'))
        .find((button) => button.textContent?.startsWith('Model'))!
        .click();
    });
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>(`button[data-pick="${ZIMG.slug}"]`)!
        .click();
    });
    expect(window.location.pathname).toBe(`${BASE}/z-image`);
    expect(router.canonicalUrl).toBe(`${BASE}/z-image`);
    expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
    expect(qualityFace()).toBe('Medium');
  });
});

/*
 * 壳页 + 面板整条链(LQW-257 复核,dev 362aa45d)。
 *
 * 「来回改写」是两处各按自己的口径定模型段:服务端壳页按 cookie / 余额 redirect,
 * 面板挂载 effect 按 localStorage 记忆改地址。上面几条只单测面板一半;这里把
 * 真的 page.tsx 跑一遍拿到 redirect 目标,再在那个段上挂面板、做一次路由提交,
 * 连开几次裸路由 —— 锁住「每次落点相同、落定后页内零改写」。
 */
describe('Create Image 裸路由:壳页与面板不互相覆盖(LQW-257 复核)', () => {
  const routeToSlug = (path: string) => {
    const segment = path.split('/').pop();
    return POOL.find((entry) => entry.routeSlug === segment)!.slug;
  };

  /** 地址栏打开 /suite/create-image:壳页 redirect 一跳 → 在落点上水合面板。 */
  async function openBareRoute() {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    root = null;
    container = null;
    router.externalWrites = [];
    server.redirects = [];

    await CreateImageShellPage({ params: Promise.resolve({ locale: 'en' }) });
    // 壳页只 redirect 一次(= 浏览器 redirectCount 1)。
    expect(server.redirects).toHaveLength(1);
    const landed = server.redirects[0];
    land(landed);
    mount(routeToSlug(landed));
    await wait(0);
    await wait(350);
    // 路由器之后的状态提交(HistoryUpdater)按 canonicalUrl 写地址。
    routerCommit();
    await wait(50);
    return {
      landed,
      finalPath: window.location.pathname,
      appWrites: router.externalWrites.map((write) => write.url),
    };
  }

  it('有 cookie(记忆 z-image):壳页一跳直达 /z-image,页内零改写,连开三次落点不变', async () => {
    remember(ZIMG.slug);
    document.cookie = 'lqwart_cim_model=z-image; Path=/';

    for (let visit = 0; visit < 3; visit += 1) {
      const result = await openBareRoute();
      expect(result.landed).toBe(`${BASE}/z-image`);
      expect(result.appWrites).toEqual([]);
      expect(result.finalPath).toBe(`${BASE}/z-image`);
      expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
      expect(modelFace()).toContain('Z-Image');
    }
    expect(modelByToolWrites).not.toContain(NANO.slug);
  });

  it('只有 localStorage 的老用户:第一次落默认段、页内经补丁改一次;第二次起壳页直达 /z-image、零改写', async () => {
    remember(ZIMG.slug);

    const first = await openBareRoute();
    expect(first.landed).toBe(`${BASE}/nano-banana-2`);
    expect(first.appWrites).toEqual([`${BASE}/z-image`]);
    expect(first.finalPath).toBe(`${BASE}/z-image`);
    expect(router.canonicalUrl).toBe(`${BASE}/z-image`);
    // 面板顺手补上了落地 cookie,且记忆从没被写成默认模型。
    expect(document.cookie).toContain('lqwart_cim_model=z-image');
    expect(modelByToolWrites).not.toContain(NANO.slug);

    for (let visit = 0; visit < 2; visit += 1) {
      const again = await openBareRoute();
      expect(again.landed).toBe(`${BASE}/z-image`);
      expect(again.appWrites).toEqual([]);
      expect(again.finalPath).toBe(`${BASE}/z-image`);
    }
  });

  it('cookie 是 z-image 但买不起:壳页落默认段,面板不再按 localStorage 记忆改回 z-image,连开三次都停在默认段', async () => {
    remember(ZIMG.slug);
    document.cookie = 'lqwart_cim_model=z-image; Path=/';
    server.availableCredits = 0;

    for (let visit = 0; visit < 3; visit += 1) {
      const result = await openBareRoute();
      expect(result.landed).toBe(`${BASE}/nano-banana-2`);
      expect(result.appWrites).toEqual([]);
      expect(result.finalPath).toBe(`${BASE}/nano-banana-2`);
    }
  });

  it('未登录带 cookie:同样一跳直达记忆段,页内零改写', async () => {
    server.owner = null;
    remember(ZIMG.slug);
    document.cookie = 'lqwart_cim_model=z-image; Path=/';

    const result = await openBareRoute();
    expect(result.landed).toBe(`${BASE}/z-image`);
    expect(result.appWrites).toEqual([]);
    expect(result.finalPath).toBe(`${BASE}/z-image`);
  });
});
