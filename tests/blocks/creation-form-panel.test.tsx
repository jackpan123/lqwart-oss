// @vitest-environment happy-dom
/**
 * `CreationFormPanel`(图片工作台左栏抽出来的表单面板,批⑦)的两个宿主契约:
 *
 * - mode 'chat':`initialInput`(工作台提交体形状)水合进字段 → 点主钮时
 *   `onSubmit` 收到**同形**的提交体;不碰 URL、不写 creation-memory、不渲染
 *   dock;顶栏是 h2 + ✕;主钮文案可换、报价随张数实时重算。
 * - mode 'workbench'(不接 initialInput):记忆恢复(模型 + 表单快照)、URL 段
 *   同步、dock、提交批交给 `onSubmitBatch` —— 与抽取前的 ImageWorkbench 同一
 *   条路。
 *
 * 两种模式下面板自己都**不打网络**:这里的 fetch 是「一被调用就抛」的桩,并且
 * 每个用例结束核一次调用数为 0 —— 提交总线归宿主,面板里任何一次请求都可能是
 * 真扣积分的那一次。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImageModel } from '@/shared/blocks/image-suite/types';

const setIsShowSignModal = vi.fn();

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({
    children,
    ...rest
  }: {
    children: React.ReactNode;
    'aria-label'?: string;
  }) => <a aria-label={rest['aria-label']}>{children}</a>,
}));
/** 上下文里的余额(三口径);null = 未加载,Auto 不做预算回落。 */
const appState = vi.hoisted(() => ({
  credits: null as null | {
    remainingCredits: number;
    balanceCredits: number;
    heldCredits: number;
    availableCredits: number;
  },
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'u1' },
    credits: appState.credits,
    setIsShowSignModal,
  }),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn() }),
}));
// TipTap 在 happy-dom 里立不起来;提示词框换成一根 textarea,契约(value/onChange)不变。
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    placeholder,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    ariaLabel?: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
// 浮层与弹层各有自己的测试;这里只管面板把它们**挂在了哪里**(见 overlay 用例)。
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
  ReferencePickerPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-reference-picker" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/brand-kit-panel', () => ({
  BrandKitPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-brand-kit" /> : null,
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
  ModelBrandIcon: () => <span data-testid="stub-brand-icon" />,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav data-testid="stub-dock" />,
}));

/*
 * happy-dom 在 node 26 下没有 window.localStorage(node 自带的 localStorage
 * 实验实现把它顶掉了,值是 undefined):补一对内存 Storage,记忆/handoff 的
 * 读写语义(getItem/setItem/removeItem/clear)照原样走。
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

const { CreationFormPanel } = await import(
  '@/shared/blocks/image-suite/creation-form-panel'
);
const { toolBySlug, AUTO_MODEL_SLUG, MULTI_MODEL_SLUG } = await import(
  '@/shared/blocks/image-suite/data'
);

const REF_URL = 'https://media.test/refs/cat.png';
const MEMORY_KEY = 'lqwart:creation-memory';

function model(
  overrides: Partial<ImageModel> & Pick<ImageModel, 'slug'>
): ImageModel {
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
    ratios: ['1:1', '3:4', '4:3', '16:9'],
    resolutionTiers: ['1K', '2K'],
    countMax: 8,
    i2i: true,
    autoPolishDefault: false,
    ...overrides,
  };
}

/** gpt 面:Quality/Format 扩展段都在,提交体带 quality/outputFormat。 */
const GPT = model({
  slug: 'gpt-image-2',
  name: 'GPT Image 2',
  credits: 4,
  extras: { quality: true, outputFormat: true },
});
/** 默认段模型(routeSlug = create-image 的 defaultModel,记忆恢复只在这个落点查)。 */
const NANO = model({
  slug: 'gemini-3.1-flash-image',
  routeSlug: 'nano-banana-2',
  name: 'Nano Banana 2',
  credits: 1,
});
const MODELS = [NANO, GPT];

const tool = toolBySlug('create-image')!;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const fetchMock = vi.fn(async () => {
  throw new Error('panel must not fetch');
});

function render(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
}

const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const generateButton = () =>
  container!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const promptBox = () =>
  container!.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Prompt"]'
  )!;
const modelCardButton = () =>
  Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.startsWith('Model')
  )!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
  window.sessionStorage.clear();
  // 落地 cookie(LQW-257)会被选模型写上;不清的话串到下一个用例,记忆恢复
  // 就被 LQW-270 的 cookie 闸拦下。
  document.cookie = 'lqwart_cim_model=; Path=/; Max-Age=0';
  window.history.replaceState(null, '', '/en/suite/create-image/nano-banana-2');
});

afterEach(() => {
  appState.credits = null;
  expect(fetchMock).not.toHaveBeenCalled();
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe("CreationFormPanel · mode 'chat'", () => {
  const INITIAL_INPUT = {
    tool: 'create-image',
    prompt: 'a cat on a Lisbon rooftop at dusk',
    aspectRatio: '3:4',
    resolutionTier: '1k',
    imageCount: 2,
    autoEnhancePrompt: false,
    quality: 'low',
    outputFormat: 'png',
    visualReferences: [REF_URL],
    imageUrls: [REF_URL],
  };

  it('hydrates initialInput and hands the same-shaped input to onSubmit; no URL / memory / dock side effects', async () => {
    const onSubmit = vi.fn(async () => true);
    const onClose = vi.fn();
    const replaceState = vi.spyOn(window.history, 'replaceState');

    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={GPT.slug}
        initialInput={INITIAL_INPUT}
        onSubmit={onSubmit}
        onClose={onClose}
        submitLabel="Create"
      />
    );

    // 顶栏是 h2 + ✕,没有工具页的返回钮与 dock。
    expect(container!.querySelector('h2')?.textContent).toBe('Create Image');
    expect(
      container!.querySelector('a[aria-label="Back to Image"]')
    ).toBeNull();
    expect(container!.querySelector('[data-testid="stub-dock"]')).toBeNull();

    // 字段水合:prompt、参考图、张数、主钮文案与报价(4 分 × 2 张)。
    expect(promptBox().value).toBe(INITIAL_INPUT.prompt);
    expect(generateButton().textContent).toContain('Create');
    expect(generateButton().textContent).toContain('8');
    expect(container!.textContent).toContain('2/ 8');

    await act(async () => {
      generateButton().click();
    });
    await wait(0);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(input).toEqual(INITIAL_INPUT);
    expect(meta.formId).toBe('create-image:gpt-image-2');
    expect(meta.credits).toBe(8);

    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Increase image count"]'
        )!
        .click();
    });
    expect(generateButton().textContent).toContain('12');

    // 聊天模式:不碰 URL、不落记忆(debounce 300ms 后仍无)。
    await wait(350);
    expect(replaceState).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(MEMORY_KEY)).toBeNull();

    // 右上 ✕ = onClose。
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('button[aria-label="Close"]')!
        .click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the panel open when the host rejects the submission', async () => {
    const onSubmit = vi.fn(async () => false);
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={GPT.slug}
        initialInput={{ tool: 'create-image', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // 面板还在、主钮回到可点态(不是「Generating…」卡死)。
    expect(generateButton().disabled).toBe(false);
    expect(generateButton().textContent).toContain('Generate');
    expect(promptBox().value).toBe('hello');
  });

  it("submits exactly one order per click even if the multi pseudo-segment sneaks in, priced by that order's model", async () => {
    /*
     * 聊天宿主一张提案只吃一次 onSubmit(第 2 单起服务端必 409)。就算宿主把
     * multi 伪段当 initialModelSlug 塞进来,也只发 submissions[0],且 credits
     * 是**那一单模型**的价,不是按钮上的多模型总价。
     */
    const onSubmit = vi.fn(async () => true);
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={MULTI_MODEL_SLUG}
        initialInput={{ tool: 'create-image', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    // 按钮上仍是选中池累加(1 + 4)。
    expect(generateButton().textContent).toContain('5');
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number; slug: string },
    ];
    expect(meta.slug).toBe(NANO.slug);
    expect(meta.formId).toBe(`create-image:${NANO.slug}`);
    expect(meta.credits).toBe(NANO.credits);
  });

  it('keeps the mode tabs and the "switch to Image Variations" hint inert (no cross-tool switch in chat)', async () => {
    /*
     * 聊天模式的提交走 PATCH,服务端只认同一 tool 前缀的 formId:切到
     * variations 是条必败的死路,所以 tab 对只留形态、提示行不挂钮。
     */
    const NOREF = model({ slug: 'z-image', name: 'Z Image', refImagesMax: 0 });
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={[NOREF, GPT]}
        initialModelSlug={NOREF.slug}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    const tabs = container!.querySelector(
      '[role="tablist"][aria-label="Mode"]'
    )!;
    expect(tabs).not.toBeNull();
    expect(tabs.closest('[aria-disabled="true"]')).not.toBeNull();
    expect(container!.textContent).toContain('switch to Image Variations');
    expect(
      Array.from(container!.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('switch to Image Variations')
      )
    ).toBeUndefined();
    expect(container!.querySelector('h2')?.textContent).toBe('Create Image');
  });

  it("mounts overlays on the panel itself when overlayHost is 'self'", async () => {
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={GPT.slug}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      modelCardButton().click();
    });
    const panel = container!.querySelector(
      '[data-testid="creation-form-panel"]'
    )!;
    expect(
      panel.querySelector('[data-testid="stub-model-selector"]')
    ).not.toBeNull();
  });
});

describe("CreationFormPanel · mode 'workbench'", () => {
  it('restores creation-memory, syncs the model route segment, renders the dock and submits through onSubmitBatch', async () => {
    window.localStorage.setItem(
      MEMORY_KEY,
      JSON.stringify({
        v: 1,
        modelByTool: { 'create-image': GPT.slug },
        formByTool: {
          'create-image': {
            _v: 1,
            prompt: 'remembered prompt',
            aspect: '16:9',
            autoAspect: false,
            count: 3,
          },
        },
      })
    );
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const onSubmitBatch = vi.fn(async () => true);
    const onSubmit = vi.fn(async () => true);
    const onToolChange = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);

    render(
      <CreationFormPanel
        mode="workbench"
        tool={tool}
        models={MODELS}
        initialModelSlug={NANO.slug}
        onSubmit={onSubmit}
        onSubmitBatch={onSubmitBatch}
        onClose={vi.fn()}
        onToolChange={onToolChange}
        overlayHost="right"
        overlayContainer={host}
        submitError="Not enough credits — top up and try again."
      />
    );

    // 工具页形态:返回钮 + h1 + dock;宿主给的错误文案在提交条里。
    expect(
      container!.querySelector('a[aria-label="Back to Image"]')
    ).not.toBeNull();
    expect(container!.querySelector('h1')?.textContent).toBe('Create Image');
    expect(
      container!.querySelector('[data-testid="stub-dock"]')
    ).not.toBeNull();
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(
      'Not enough credits'
    );
    expect(onToolChange).toHaveBeenCalledWith(tool);

    // 记忆恢复:裸进默认段 → 换成上次用的 gpt 并把 URL 段写成它的 routeSlug。
    // 挂载期的改写推到 setTimeout(0) 之后(等 Next 的 history 补丁装好,LQW-257)。
    expect(replaceState).not.toHaveBeenCalled();
    await wait(0);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenLastCalledWith(
      expect.any(Object),
      '',
      '/en/suite/create-image/gpt-image-2'
    );
    expect(window.location.pathname).toBe('/en/suite/create-image/gpt-image-2');
    expect(promptBox().value).toBe('remembered prompt');
    expect(container!.textContent).toContain('3/ 8');

    // 浮层 portal 进右栏容器,而不是面板自身。
    await act(async () => {
      modelCardButton().click();
    });
    expect(
      host.querySelector('[data-testid="stub-model-selector"]')
    ).not.toBeNull();
    expect(
      container!.querySelector('[data-testid="stub-model-selector"]')
    ).toBeNull();

    await act(async () => {
      generateButton().click();
    });
    await wait(0);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(onSubmitBatch).toHaveBeenCalledTimes(1);
    const [submissions, meta] = onSubmitBatch.mock.calls[0] as unknown as [
      Array<{
        slug: string;
        modelName: string;
        formId: string;
        key: string;
        input: Record<string, unknown>;
      }>,
      { credits: number },
    ];
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({
      slug: GPT.slug,
      modelName: 'GPT Image 2',
      formId: 'create-image:gpt-image-2',
      key: GPT.slug,
    });
    expect(submissions[0].input).toMatchObject({
      tool: 'create-image',
      prompt: 'remembered prompt',
      aspectRatio: '16:9',
      resolutionTier: '1k',
      imageCount: 3,
      autoEnhancePrompt: false,
      quality: 'low',
      outputFormat: 'png',
      visualReferences: [],
    });
    expect(submissions[0].input).not.toHaveProperty('imageUrls');
    expect(meta.credits).toBe(12);

    // 记忆落盘(300ms debounce):快照与模型都写回工具页的键。
    await wait(350);
    const memory = JSON.parse(
      window.localStorage.getItem(MEMORY_KEY) ?? '{}'
    ) as {
      modelByTool: Record<string, string>;
      formByTool: Record<string, { prompt?: string; count?: number }>;
    };
    expect(memory.modelByTool['create-image']).toBe(GPT.slug);
    expect(memory.formByTool['create-image'].prompt).toBe('remembered prompt');
    expect(memory.formByTool['create-image'].count).toBe(3);
    host.remove();
  });

  it('prices Auto by the pre-resolved model and keeps the auto formId', async () => {
    const onSubmitBatch = vi.fn(async () => true);
    render(
      <CreationFormPanel
        mode="workbench"
        tool={tool}
        models={MODELS}
        initialModelSlug={AUTO_MODEL_SLUG}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={onSubmitBatch}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [submissions] = onSubmitBatch.mock.calls[0] as unknown as [
      Array<{ slug: string; modelName: string; formId: string }>,
    ];
    expect(submissions[0]).toMatchObject({
      slug: AUTO_MODEL_SLUG,
      modelName: 'Auto',
      formId: 'create-image:auto',
    });
  });

  /**
   * 预算回落(2026-09-15):余额不够预解析模型时按买得起的模型报价;formId
   * 仍是 auto(服务端同一规则再选一次,报价即实扣)。'logo' 命中 gpt 规则
   * (4 分),余额 2 → 回落到 1 分的 nano;余额未加载 → 不回落。
   */
  const AUTO_LOGO_INPUT = {
    tool: 'create-image',
    prompt: 'a logo for a coffee shop',
    imageCount: 1,
    autoEnhancePrompt: false,
  };

  async function submitAutoLogo() {
    const onSubmit = vi.fn(async () => true);
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={AUTO_MODEL_SLUG}
        initialInput={AUTO_LOGO_INPUT}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    return meta;
  }

  it('Auto 余额未加载:按规则命中的模型报价(不回落)', async () => {
    const meta = await submitAutoLogo();
    expect(meta.formId).toBe('create-image:auto');
    expect(meta.credits).toBe(GPT.credits);
  });

  it('Auto 余额不够规则命中的模型:按买得起的模型报价,formId 仍是 auto', async () => {
    appState.credits = {
      remainingCredits: 2,
      balanceCredits: 2,
      heldCredits: 0,
      availableCredits: 2,
    };
    const meta = await submitAutoLogo();
    expect(meta.formId).toBe('create-image:auto');
    expect(meta.credits).toBe(NANO.credits);
    expect(generateButton().textContent).toContain(String(NANO.credits));
  });

  it('Auto 余额够:选择不变', async () => {
    appState.credits = {
      remainingCredits: 40,
      balanceCredits: 40,
      heldCredits: 0,
      availableCredits: 40,
    };
    const meta = await submitAutoLogo();
    expect(meta.credits).toBe(GPT.credits);
  });
});

describe('CreationFormPanel · Quality 随模型默认(LQW-183)', () => {
  const ZIMG = model({
    slug: 'z-image-turbo',
    routeSlug: 'z-image',
    name: 'Z-Image',
    extras: {
      quality: { tiers: ['low', 'medium', 'high'], default: 'medium' },
    },
  });
  const GROK = model({
    slug: 'grok-imagine-image-2',
    name: 'Grok Imagine Image 2.0',
    extras: { quality: { tiers: ['low', 'medium'], default: 'low' } },
  });
  const POOL = [NANO, GPT, ZIMG, GROK];

  const qualityFace = () =>
    /Quality(Low|Medium|High)/.exec(container!.textContent ?? '')?.[1];
  const pick = async (slug: string) => {
    await act(async () => {
      modelCardButton().click();
    });
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>(`button[data-pick="${slug}"]`)!
        .click();
    });
  };

  it('切模型后 Quality 卡面回新模型自己的默认', async () => {
    render(
      <CreationFormPanel
        mode="workbench"
        tool={tool}
        models={POOL}
        initialModelSlug={GPT.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(qualityFace()).toBe('Low');

    await pick(ZIMG.slug);
    expect(qualityFace()).toBe('Medium');

    await pick(GROK.slug);
    expect(qualityFace()).toBe('Low');

    await pick(ZIMG.slug);
    expect(qualityFace()).toBe('Medium');
  });
});

describe('CreationFormPanel · 无草稿首挂载的 Quality 初值(LQW-230 / 257)', () => {
  const ZIMG = model({
    slug: 'z-image-turbo',
    routeSlug: 'z-image',
    name: 'Z-Image',
    extras: {
      quality: { tiers: ['low', 'medium', 'high'], default: 'medium' },
    },
  });
  const GPT15 = model({
    slug: 'gpt-image-1.5',
    routeSlug: 'gpt-image-1-5',
    name: 'GPT Image 1.5',
    extras: {
      quality: { tiers: ['low', 'medium', 'high'], default: 'medium' },
      outputFormat: true,
    },
  });
  const POOL = [NANO, GPT, ZIMG, GPT15];

  const qualityFace = () =>
    /Quality(Low|Medium|High)/.exec(container!.textContent ?? '')?.[1];
  const mount = (initialModelSlug: string) =>
    render(
      <CreationFormPanel
        mode="workbench"
        tool={tool}
        models={POOL}
        initialModelSlug={initialModelSlug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );

  it.each([
    ['z-image', ZIMG, 'Medium'],
    ['gpt-image-1-5', GPT15, 'Medium'],
    ['gpt-image-2', GPT, 'Low'],
  ] as const)(
    '直链 /%s:没有草稿时 Quality = 该模型默认档',
    async (_route, entry, face) => {
      window.history.replaceState(
        null,
        '',
        `/en/suite/create-image/${entry.routeSlug}`
      );
      mount(entry.slug);
      expect(qualityFace()).toBe(face);
      await wait(0);
      expect(qualityFace()).toBe(face);
    }
  );

  it('modelByTool 保留、formByTool 清空:裸路由由记忆恢复到 z-image → Medium', async () => {
    window.localStorage.setItem(
      MEMORY_KEY,
      JSON.stringify({
        v: 1,
        modelByTool: { 'create-image': ZIMG.slug },
        formByTool: {},
      })
    );
    mount(NANO.slug);
    await wait(0);
    expect(window.location.pathname).toBe('/en/suite/create-image/z-image');
    expect(qualityFace()).toBe('Medium');
  });

  it('有草稿:草稿里的 High 优先于模型默认(刷新后仍是 High)', async () => {
    window.localStorage.setItem(
      MEMORY_KEY,
      JSON.stringify({
        v: 1,
        modelByTool: { 'create-image': ZIMG.slug },
        formByTool: { 'create-image': { _v: 1, quality: 'high' } },
      })
    );
    mount(NANO.slug);
    await wait(0);
    expect(qualityFace()).toBe('High');

    // 直链(不走记忆恢复)同样认草稿。
    act(() => {
      root?.unmount();
    });
    container?.remove();
    window.history.replaceState(null, '', '/en/suite/create-image/z-image');
    mount(ZIMG.slug);
    await wait(0);
    expect(qualityFace()).toBe('High');
  });
});

describe('CreationFormPanel · GPT Image 2 价签随 Quality(LQW-220)', () => {
  /** 0105 形状:credits = 最贵档,分档价铺在 creditsByVariant(键同内核)。 */
  const GPT2 = model({
    slug: 'gpt-image-2',
    name: 'GPT Image 2',
    credits: 319,
    creditsByVariant: { '~low': 89, '~medium': 89, '~high': 319 },
    extras: { quality: true, outputFormat: true },
  });
  const POOL = [NANO, GPT2];

  async function submitWith(quality: string, imageCount: number) {
    const onSubmit = vi.fn(async () => true);
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={POOL}
        initialModelSlug={GPT2.slug}
        initialInput={{
          tool: 'create-image',
          prompt: 'portrait of a beautiful woman, studio light',
          aspectRatio: '1:1',
          imageCount,
          quality,
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    const face = generateButton().textContent ?? '';
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    return { face, input, meta };
  }

  it.each([
    ['low', 1, 89],
    ['medium', 1, 89],
    ['high', 1, 319],
    ['high', 2, 638],
  ])(
    'Quality %s × %i 张:面上价 = 报价 = %i,提交体带同一档',
    async (quality, count, credits) => {
      const { face, input, meta } = await submitWith(quality, count);
      expect(face).toContain(String(credits));
      expect(meta.credits).toBe(credits);
      expect(input.quality).toBe(quality);
    }
  );

  it('没有分档价的模型:价签仍是 credits × 张数', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <CreationFormPanel
        mode="chat"
        tool={tool}
        models={POOL}
        initialModelSlug={NANO.slug}
        initialInput={{
          tool: 'create-image',
          prompt: 'portrait of a beautiful woman',
          imageCount: 3,
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { credits: number },
    ];
    expect(meta.credits).toBe(NANO.credits * 3);
  });
});

describe('CreationFormPanel · 带参进场的模型与参考图(LQW-270)', () => {
  /** 不收参考图的模型(refImagesMax=0):截空参考图的元凶。 */
  const ZIMG = model({
    slug: 'z-image-turbo',
    routeSlug: 'z-image',
    name: 'Z-Image',
    refImagesMax: 0,
  });
  const GPT_REFS = model({
    slug: 'gpt-image-2',
    name: 'GPT Image 2',
    refImagesMax: 16,
  });
  const POOL = [NANO, GPT_REFS, ZIMG];
  const HANDOFF_KEY = 'suite:handoff';
  const REF_B = 'https://media.test/refs/dog.png';

  const stash = (handoff: Record<string, unknown>) =>
    window.sessionStorage.setItem(
      HANDOFF_KEY,
      JSON.stringify({ tool: 'create-image', ...handoff, at: Date.now() })
    );
  const rememberZImage = () =>
    window.localStorage.setItem(
      MEMORY_KEY,
      JSON.stringify({
        v: 1,
        modelByTool: { 'create-image': ZIMG.slug },
        formByTool: {},
      })
    );
  const mount = (initialModelSlug: string, pool = POOL) => {
    const onSubmitBatch = vi.fn(async () => true);
    render(
      <CreationFormPanel
        mode="workbench"
        tool={tool}
        models={pool}
        initialModelSlug={initialModelSlug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={onSubmitBatch}
        onClose={vi.fn()}
      />
    );
    return onSubmitBatch;
  };
  const submitted = async (onSubmitBatch: ReturnType<typeof mount>) => {
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [submissions] = onSubmitBatch.mock.calls.at(-1) as unknown as [
      Array<{ slug: string; input: Record<string, unknown> }>,
    ];
    return submissions[0];
  };

  it('跨页 Reference image:记忆 = z-image 也不被恢复盖掉,落 nano-banana-2 且带 1 张参考图', async () => {
    rememberZImage();
    stash({ refs: [REF_URL], prompt: 'keep me' });
    const onSubmitBatch = mount(NANO.slug);
    await wait(0);
    expect(window.location.pathname).toBe(
      '/en/suite/create-image/nano-banana-2'
    );
    const submission = await submitted(onSubmitBatch);
    expect(submission.slug).toBe(NANO.slug);
    expect(submission.input.visualReferences).toEqual([REF_URL]);
  });

  it('落在 z-image 上收到只带参考图的包裹:换到收参考图的默认模型', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/z-image');
    stash({ refs: [REF_URL], prompt: 'keep me' });
    const onSubmitBatch = mount(ZIMG.slug);
    await wait(0);
    expect(window.location.pathname).toBe(
      '/en/suite/create-image/nano-banana-2'
    );
    const submission = await submitted(onSubmitBatch);
    expect(submission.slug).toBe(NANO.slug);
    expect(submission.input.visualReferences).toEqual([REF_URL]);
  });

  it('同页 Reference image(HANDOFF_EVENT):z-image → nano-banana-2,prompt 保留', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/z-image');
    const onSubmitBatch = mount(ZIMG.slug);
    await wait(0);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value'
      )!.set!;
      setter.call(promptBox(), 'typed before');
      promptBox().dispatchEvent(new Event('input', { bubbles: true }));
    });
    stash({ refs: [REF_URL] });
    let taken = false;
    await act(async () => {
      taken = !window.dispatchEvent(
        new Event('suite:handoff', { cancelable: true })
      );
    });
    await wait(0);
    expect(taken).toBe(true);
    expect(window.location.pathname).toBe(
      '/en/suite/create-image/nano-banana-2'
    );
    expect(promptBox().value).toBe('typed before');
    const submission = await submitted(onSubmitBatch);
    expect(submission.slug).toBe(NANO.slug);
    expect(submission.input.visualReferences).toEqual([REF_URL]);
  });

  it('同页 Recreate(带 canonicalModelId=gpt-image-2):参考图按 gpt-image-2 的上限取,不被 z-image 截空', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/z-image');
    const onSubmitBatch = mount(ZIMG.slug);
    await wait(0);
    stash({
      refs: [REF_URL, REF_B],
      prompt: 'recreate me',
      canonicalModelId: GPT_REFS.slug,
    });
    await act(async () => {
      window.dispatchEvent(new Event('suite:handoff', { cancelable: true }));
    });
    await wait(0);
    expect(window.location.pathname).toBe('/en/suite/create-image/gpt-image-2');
    const submission = await submitted(onSubmitBatch);
    expect(submission.slug).toBe(GPT_REFS.slug);
    expect(submission.input.visualReferences).toEqual([REF_URL, REF_B]);
  });

  it('LQW-277 池里 GPT 排在 Nano 前:同页 Reference image 仍落默认模型 Nano Banana 2', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/z-image');
    const onSubmitBatch = mount(ZIMG.slug, [GPT_REFS, NANO, ZIMG]);
    await wait(0);
    stash({ refs: [REF_URL] });
    await act(async () => {
      window.dispatchEvent(new Event('suite:handoff', { cancelable: true }));
    });
    await wait(0);
    expect(window.location.pathname).toBe(
      '/en/suite/create-image/nano-banana-2'
    );
    const submission = await submitted(onSubmitBatch);
    expect(submission.slug).toBe(NANO.slug);
  });

  it('LQW-277 默认模型不在池:回落池里第一个收参考图的模型', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/z-image');
    const onSubmitBatch = mount(ZIMG.slug, [ZIMG, GPT_REFS]);
    await wait(0);
    stash({ refs: [REF_URL] });
    await act(async () => {
      window.dispatchEvent(new Event('suite:handoff', { cancelable: true }));
    });
    await wait(0);
    const submission = await submitted(onSubmitBatch);
    expect(submission.slug).toBe(GPT_REFS.slug);
  });

  it('已有落地 cookie:显式默认段不被记忆改走', async () => {
    rememberZImage();
    document.cookie = 'lqwart_cim_model=z-image; Path=/';
    mount(NANO.slug);
    await wait(0);
    expect(window.location.pathname).toBe(
      '/en/suite/create-image/nano-banana-2'
    );
  });

  it('无 cookie 无包裹(只有 localStorage 的老用户):照旧恢复到记忆模型', async () => {
    rememberZImage();
    mount(NANO.slug);
    await wait(0);
    expect(window.location.pathname).toBe('/en/suite/create-image/z-image');
  });
});
