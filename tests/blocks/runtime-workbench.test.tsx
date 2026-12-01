// @vitest-environment happy-dom
/**
 * 影子工作台外壳的闸 —— 它是**暗发布**的面:名单内的人能看见、能改参数、能看
 * 到影子价,但**一条网络路径都不该有**。
 *
 * 所以这份测试里的 `fetch` 是一个「一被调用就抛」的桩,并且每个用例结束都核一次
 * 调用数为 0:影子面上任何一次请求都可能是真扣积分的那一次,而「不小心接上了
 * 生成接口」在人工点测里看不出来(它成功了才有产物,失败了只是转圈)。
 *
 * 另外三件只在浏览器里才成立的事:
 *
 *   1. 模型清单是**点开才装**的(`next/dynamic` + ssr:false)。这不是性能洁癖 ——
 *      清单里带着每个模型的诊断信息,首屏就发等于把暗发布的供给面摊在页面源码里;
 *   2. 换模型只改地址栏(`history.replaceState`),不发导航:整块面板的状态在本地,
 *      一次真导航会把用户刚填的东西冲掉;
 *   3. 诊断属性(`data-definition-version` / `data-catalog-version`)必须在根节点上
 *      —— 线上排障靠它回答「这个人看到的是哪一版定义、哪一版名录」。
 */
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PricingRule } from '@/shared/contracts/pricing-rule';
import type {
  RuntimeCatalogModel,
  RuntimeCatalogSnapshot,
} from '@/shared/contracts/runtime-catalog';
import type {
  CompiledClientModelDefinition,
  ConditionExpr,
  FieldDefinition,
  ModelToolBinding,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';

/**
 * `next/dynamic` 在 vitest 下要自己搭:真件依赖 Next 的 webpack/turbopack 运行时。
 * 这个替身保留被测的那条语义 —— loader **只在组件真被渲染时**才跑一次,而且只跑一次。
 *
 * 懒加载 loader 的调用计数。**不在 beforeEach 里清零**:`React.lazy` 解析过一次
 * 之后就把结果缓存住了(真的 `next/dynamic` 也一样 —— 那个块不会被下载第二遍),
 * 清零会让「第二次点开不再加载」这条断言变成一句谎话。所以它是**整个文件级**的
 * 计数,靠下面那条用例的「本文件里第一个点开清单的人」这一身份来解释。
 */
const dynamicImport = vi.hoisted(() => ({ calls: 0 }));

vi.mock('next/dynamic', async () => {
  const { createElement, lazy, Suspense } = await import('react');
  return {
    default: (loader: () => Promise<unknown>) => {
      const Lazy = lazy(async () => {
        // 计在这里而不是 `dynamic()` 那一层:要证的是「那个块什么时候真被取」,
        // 不是「谁调了一次工厂函数」。
        dynamicImport.calls += 1;
        return {
          default: (await loader()) as ComponentType<Record<string, unknown>>,
        };
      });
      return function DynamicStub(props: Record<string, unknown>) {
        return createElement(
          Suspense,
          { fallback: null },
          createElement(Lazy, props)
        );
      };
    },
  };
});

const { RuntimeWorkbench } = await import(
  '@/shared/blocks/runtime-workbench/runtime-workbench'
);

/* ------------------------------------------------------------------ *
 * fixture:两个模型的 create-video 快照(一个可预览、一个不可)
 * ------------------------------------------------------------------ */

const DEFINITION_VERSION = 'pilot-v1';
const PRICING_VERSION = 'pilot-v1';

const FAST_MODE: ConditionExpr = {
  op: 'eq',
  left: { kind: 'field', fieldId: 'mode' },
  right: { kind: 'literal', value: 'fast' },
};

const fields: FieldDefinition[] = [
  {
    kind: 'prompt',
    id: 'prompt',
    label: 'Describe your video',
    paramKey: 'prompt',
    rendererKey: 'prompt-textarea',
    fallbackRendererKey: 'prompt-textarea',
    resetPolicy: 'retain',
    retainWhenHidden: true,
    pricingOnly: false,
    defaultValue: '',
    minLength: 1,
    maxLength: 20_000,
  },
  {
    kind: 'choice',
    id: 'mode',
    label: 'Mode',
    paramKey: 'mode',
    rendererKey: 'choice-segmented',
    fallbackRendererKey: 'choice-select',
    resetPolicy: 'default',
    retainWhenHidden: true,
    pricingOnly: true,
    defaultValue: 'normal',
    options: [
      { id: 'mode-normal', label: 'Normal', value: 'normal' },
      { id: 'mode-fast', label: 'Fast', value: 'fast' },
    ],
  },
  {
    kind: 'choice',
    id: 'resolution',
    label: 'Resolution',
    paramKey: 'resolution',
    rendererKey: 'choice-select',
    fallbackRendererKey: 'choice-select',
    resetPolicy: 'default',
    retainWhenHidden: false,
    pricingOnly: false,
    defaultValue: '720p',
    options: [
      { id: 'res-720p', label: '720p', value: '720p' },
      { id: 'res-480p', label: '480p', value: '480p', enabledWhen: FAST_MODE },
    ],
  },
  {
    kind: 'number',
    id: 'duration',
    label: 'Duration',
    paramKey: 'duration',
    rendererKey: 'number-range',
    fallbackRendererKey: 'number-range',
    resetPolicy: 'default',
    retainWhenHidden: true,
    pricingOnly: false,
    defaultValue: 5,
    min: 4,
    max: 15,
    step: 1,
    unit: 's',
  },
  {
    kind: 'boolean',
    id: 'generateAudio',
    label: 'Audio',
    paramKey: 'generateAudio',
    rendererKey: 'boolean-switch',
    fallbackRendererKey: 'boolean-switch',
    resetPolicy: 'default',
    retainWhenHidden: true,
    pricingOnly: false,
    defaultValue: true,
  },
  {
    kind: 'media',
    id: 'visualReferences',
    label: 'Add visual references',
    paramKey: 'visualReferences',
    rendererKey: 'media-upload',
    fallbackRendererKey: 'media-upload',
    resetPolicy: 'clear',
    retainWhenHidden: false,
    pricingOnly: false,
    defaultValue: [],
    accept: ['image/*'],
    minItems: 0,
    maxItems: 4,
    maxItemBytes: 1024,
    maxTotalBytes: 4096,
  },
];

const tool = (toolFields: FieldDefinition[]): ToolDefinition => ({
  definitionVersion: '2026-08-20',
  toolId: 'create-video',
  route: {
    family: 'suite',
    slug: 'create-video',
    modelSegment: true,
    compatibilitySlugs: [],
  },
  title: 'Text to Video',
  capabilities: ['video.t2v'],
  selector: {
    selectorId: 'create-video-model',
    defaultModelRef: 'seedance-2.0',
    virtualModels: [],
  },
  fields: toolFields,
  layout: {
    shell: 'video-workbench-v1',
    sections: [
      {
        id: 'composer',
        slot: 'left-rail',
        fieldIds: ['visualReferences', 'prompt'],
      },
      { id: 'audio', slot: 'left-rail-half', fieldIds: ['generateAudio'] },
      {
        id: 'output',
        slot: 'output-popover',
        fieldIds: ['mode', 'resolution', 'duration'],
      },
    ],
  },
  rendererKeys: [
    'prompt-textarea',
    'choice-segmented',
    'choice-select',
    'number-range',
    'boolean-switch',
    'media-upload',
  ],
});

const binding = (bindingId: string, fieldIds: string[]): ModelToolBinding => ({
  bindingId,
  toolId: 'create-video',
  capabilityRules: [{ capability: 'video.t2v' }],
  fieldIds,
  command: { passthroughUnknown: true, bindings: [], drop: [] },
  pricingDimensions: [
    { dimensionId: 'mode', fieldId: 'mode', unit: 'job' },
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
    { dimensionId: 'duration', fieldId: 'duration', unit: 'second' },
  ],
});

const compiled = (
  canonicalModelId: string,
  name: string,
  modelBinding: ModelToolBinding
): CompiledClientModelDefinition => ({
  definition: {
    definitionVersion: '2026-08-20',
    canonicalModelId,
    referenceSlugs: [canonicalModelId],
    display: { name, description: '', badges: [], flags: [], order: 1 },
    mediaType: 'video',
    capabilities: ['video.t2v'],
    optionSets: {},
    modelValues: {},
    bindings: [modelBinding],
  },
  binding: modelBinding,
  compatibility: 'adapter-required',
});

const seedanceBinding = binding('seedance-2-0-create-video', [
  'prompt',
  'mode',
  'resolution',
  'duration',
  'generateAudio',
  'visualReferences',
]);
const ghostBinding = binding('ghost-1-0-create-video', [
  'prompt',
  'mode',
  'resolution',
  'duration',
]);

const seedanceCompiled = compiled(
  'seedance-2.0',
  'Seedance 2.0',
  seedanceBinding
);
const ghostCompiled = compiled('ghost-1.0', 'Ghost 1.0', ghostBinding);

/**
 * 第二个**可预览**的模型:字段集与 Seedance 不同(没有 mode / duration /
 * 参考图),深链段也不同。它存在的意义是让「换模型」这条路真的被走一遍 ——
 * 只有一个可预览模型时,点它等于点当前这个,reducer 原样返回,地址也被改写成
 * 同一个字符串,整条路径看着绿、其实一步都没走。
 */
const luminaBinding: ModelToolBinding = {
  bindingId: 'lumina-1-0-create-video',
  toolId: 'create-video',
  capabilityRules: [{ capability: 'video.t2v' }],
  fieldIds: ['prompt', 'resolution', 'generateAudio'],
  command: { passthroughUnknown: true, bindings: [], drop: [] },
  pricingDimensions: [
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
  ],
};
const luminaCompiled = compiled('lumina-1.0', 'Lumina 1.0', luminaBinding);

const rate = (
  ruleId: string,
  mode: string,
  creditsPerSecond: number
): PricingRule => ({
  pricingVersion: PRICING_VERSION,
  ruleId,
  modelId: 'seedance-2.0',
  toolId: 'create-video',
  capability: 'video.t2v',
  priority: 100,
  exclusiveGroup: 'seedance-2.0-base',
  when: {
    op: 'and',
    predicates: [
      { op: 'eq', dimension: 'mode', value: mode },
      { op: 'eq', dimension: 'resolution', value: '720p' },
    ],
  },
  formula: {
    kind: 'rate',
    creditsPerUnit: creditsPerSecond,
    quantityDimension: 'duration',
  },
  rounding: 'ceil',
});

const catalogModel = (
  model: CompiledClientModelDefinition,
  routeSlug: string,
  previewable: boolean
): RuntimeCatalogModel => ({
  modelId: model.definition.canonicalModelId,
  routeSlug,
  displayName: model.definition.display.name,
  lifecycle: 'live',
  compatibility: model.compatibility,
  previewable,
  selectable: false,
  routeReady: true,
  activePrice: {
    priceVersionId: `pv-${model.definition.canonicalModelId}`,
    credits: 26,
    unit: 'second',
    effectiveAt: '2026-08-19T12:00:00.000Z',
  },
  blockReasons: ['DEFINITION_INCOMPATIBLE'],
  definition: model,
});

const snapshotOf = (
  toolFields: FieldDefinition[] = fields
): RuntimeCatalogSnapshot => ({
  schemaVersion: 1,
  toolId: 'create-video',
  capability: 'video.t2v',
  definitionVersion: DEFINITION_VERSION,
  catalogVersion: 'cat-9f3c1a',
  generatedAt: '2026-08-20T09:00:00.000Z',
  cacheTag: `runtime-catalog:create-video:${DEFINITION_VERSION}`,
  defaultModelId: null,
  defaultPreviewModelId: 'seedance-2.0',
  toolDefinition: {
    tool: tool(toolFields),
    models: [seedanceCompiled, luminaCompiled, ghostCompiled],
    pricingRules: [
      rate('seedance-2-0-normal-720p', 'normal', 80),
      rate('seedance-2-0-fast-720p', 'fast', 70),
    ],
  },
  models: [
    // 可预览但**不可选**:暗发布正是这个形态(面板摆得出来,内核还不受理)。
    catalogModel(seedanceCompiled, 'byte-plus-seedance-2', true),
    catalogModel(luminaCompiled, 'lumina-1', true),
    // 连预览都不给的那一条 —— 它一个字都不该进浏览器上的清单。
    catalogModel(ghostCompiled, 'ghost-1', false),
  ],
});

/* ------------------------------------------------------------------ *
 * 装配
 * ------------------------------------------------------------------ */

let container: HTMLDivElement;
let root: Root;
const fetchSpy = vi.fn(() => {
  throw new Error('no network in shadow shell');
});

const ROUTE_BASE = '/en/suite/create-video';

/**
 * `SuiteShell` 在 mount 之后读一次面板宽度偏好。happy-dom 自带 localStorage,
 * 但这套 Node 的**内建实验性 `localStorage`** 会把它顶掉(没给
 * `--localstorage-file` 时它恒为 undefined),于是 `window.localStorage.getItem`
 * 直接抛。给一个最小实现 —— 面板宽度不是这份测试要证的东西。
 */
const memoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchSpy);
  fetchSpy.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  window.history.replaceState(
    { shadow: true },
    '',
    `${ROUTE_BASE}/byte-plus-seedance-2?ref=deep#panel`
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  /*
   * 影子面上一次请求都不该有 —— 每个用例都复核一遍。这一行必须排在
   * `unstubAllGlobals` **之前**:先把桩收了再断言,断的就是一个空壳。
   */
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

const mount = async (
  snapshot = snapshotOf(),
  extra: { releaseSha?: string } = {}
) => {
  await act(async () => {
    root.render(
      <RuntimeWorkbench
        snapshot={snapshot}
        activeModelId="seedance-2.0"
        routeBasePath={ROUTE_BASE}
        mode="shadow"
        {...extra}
      />
    );
  });
};

const shellRoot = () => {
  const element = container.querySelector<HTMLElement>(
    '[data-runtime-workbench-v2]'
  );
  if (!element) throw new Error('workbench root missing');
  return element;
};

const click = async (element: Element | null) => {
  if (!element) throw new Error('element to click is missing');
  await act(async () => {
    (element as HTMLElement).click();
  });
};

/**
 * 等一个条件成立,**按拍轮询**而不是「冲固定几拍」。
 *
 * 懒加载的块第一次点开时要真的去加载一个模块(vite 那边是一次真异步)。固定拍数
 * 在单文件下够用,一旦 8 个以上测试文件并行跑,那几拍就不够了 —— 表现是这条用例
 * 单跑绿、全量跑红,而**它旁边那条「点开之前不在」的断言在同样的条件下会假绿**
 * (清单没来得及挂,断言照样成立)。所以:等到出现为止,超时就报一句说得清的错。
 */
const waitFor = async (
  what: string,
  predicate: () => boolean,
  timeoutMs = 2_000
) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return;
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    }
    // 每一拍都等一个**真宏任务**:模块加载不是靠冲微任务能推进的。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
};

/** 点开模型清单,并等到它真的挂上来(第一次会触发那次动态 import)。 */
const openSelector = async () => {
  await click(query('[data-model-selector-toggle]'));
  await waitFor(
    'the lazily loaded model selector to mount',
    () => query('[data-model-selector]') !== null
  );
};

const query = <T extends Element = Element>(selector: string) =>
  container.querySelector<T>(selector);
const queryAll = (selector: string) => [
  ...container.querySelectorAll(selector),
];

/* ------------------------------------------------------------------ *
 * 用例
 * ------------------------------------------------------------------ */

describe('RuntimeWorkbench — diagnostics and seeding', () => {
  it('stamps the definition and catalog versions on the root element', async () => {
    const snapshot = snapshotOf();
    await mount(snapshot);

    expect(shellRoot().dataset).toMatchObject({
      runtimeWorkbenchV2: 'shadow',
      definitionVersion: snapshot.definitionVersion,
      catalogVersion: snapshot.catalogVersion,
    });
  });

  /*
   * 第三个诊断属性:发布 SHA。前两个回答「哪一版定义/名录」,这一个回答
   * 「哪一版代码」—— 定义与名录都对得上、面却不对的时候,只有它能把范围
   * 收到某一次部署上。值由服务端一路传下来(构建期注入 → RSC 入口 → 这里),
   * 外壳自己不去读 env:这个组件是 'use client' 的,在浏览器里 `process.env`
   * 只有构建期被内联过的东西,读它等于把「有没有内联成功」变成一个运行期谜题。
   */
  it('stamps the release sha handed down from the server', async () => {
    await mount(snapshotOf(), { releaseSha: 'abc123' });

    expect(shellRoot().dataset.releaseSha).toBe('abc123');
  });

  it('seeds the active model from the server-rendered prop', async () => {
    await mount();

    expect(shellRoot().dataset.activeModel).toBe('seedance-2.0');
    expect(query('[data-model-selector-toggle]')?.textContent).toContain(
      'Seedance 2.0'
    );
  });

  it('renders every field of the active binding through the whitelisted renderers', async () => {
    await mount();

    expect(
      queryAll('[data-field]').map((node) => node.getAttribute('data-field'))
    ).toEqual([
      'visualReferences',
      'prompt',
      'generateAudio',
      'mode',
      'resolution',
      'duration',
    ]);
    // 上传在影子面上是**死件**:没有 input[type=file],也没有任何提交路径。
    expect(query('[data-media-placeholder]')?.textContent).toContain(
      'uploads disabled'
    );
    expect(query('input[type="file"]')).toBeNull();
    // 480p 只在 fast 下可选 —— 默认 normal 时它必须是 disabled 的那一档。
    expect(
      query<HTMLOptionElement>('[data-field="resolution"] option[value="480p"]')
        ?.disabled
    ).toBe(true);
  });
});

describe('RuntimeWorkbench — the lazily mounted model list', () => {
  /*
   * ⚠️ 这条用例是**本文件里第一个点开清单的人** —— 下面那句
   * `dynamicImport.calls === 0` 就是靠这个身份成立的(`React.lazy` 与真的
   * `next/dynamic` 一样,解析过一次就缓存,不会有第二次加载)。有人把用例挪到
   * 别的用例后面时,它会**红**而不是假绿,那正是我们要的:重排了顺序就得重新
   * 想一遍「谁先点开」。
   */
  it('mounts the list only after the toggle is opened', async () => {
    await mount();

    // 挂载本身不该把那个块取下来:清单里带着诊断信息,首屏发出去等于把灰度期的
    // 供给面写进页面源码。
    expect(dynamicImport.calls).toBe(0);
    expect(query('[data-model-selector]')).toBeNull();
    expect(queryAll('[data-model-option]')).toHaveLength(0);

    await openSelector();

    expect(dynamicImport.calls).toBe(1);
    expect(
      queryAll('[data-model-option]').map((node) =>
        node.getAttribute('data-model-option')
      )
    ).toEqual(['seedance-2.0', 'lumina-1.0']);

    // 收起来再点开:块已经在手上了,不该再取第二遍。
    await click(query('[data-model-selector-toggle]'));
    expect(query('[data-model-selector]')).toBeNull();

    await openSelector();
    expect(dynamicImport.calls).toBe(1);
    expect(queryAll('[data-model-option]')).toHaveLength(2);
  });

  it('keeps unpreviewable models out of the shadow list entirely', async () => {
    await mount();
    await openSelector();

    expect(query('[data-model-option="ghost-1.0"]')).toBeNull();
    expect(container.textContent).not.toContain('Ghost 1.0');
  });
});

describe('RuntimeWorkbench — local state, price and URL', () => {
  it('reprices immediately when a pricing field changes, with no request', async () => {
    await mount();

    // normal + 720p = 80 分/秒 × 5 秒
    expect(
      query('[data-shadow-price]')?.getAttribute('data-list-credits')
    ).toBe('400');
    expect(query('[data-shadow-price]')?.textContent).toContain(
      PRICING_VERSION
    );

    await click(query('[data-field="mode"] [data-option-value="fast"]'));

    // fast + 720p = 70 分/秒 × 5 秒
    expect(
      query('[data-shadow-price]')?.getAttribute('data-list-credits')
    ).toBe('350');
  });

  it('switches models: URL, active model, fields and selector all follow', async () => {
    await mount();
    // 先在 Seedance 上做一个**模型局部**的选择,回程才有东西可恢复。
    await click(query('[data-field="mode"] [data-option-value="fast"]'));

    const replaceState = vi.spyOn(window.history, 'replaceState');
    const historyState = window.history.state;

    await openSelector();
    await click(query('[data-model-option="lumina-1.0"]'));

    // 地址栏换段、search 与 hash 原样带着(深链刷新要回到同一个模型)。
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenLastCalledWith(
      historyState,
      '',
      `${ROUTE_BASE}/lumina-1?ref=deep#panel`
    );
    expect(shellRoot().dataset.activeModel).toBe('lumina-1.0');
    // 面板换成第二条绑定的字段集(mode / duration / 参考图都不属于它)。
    expect(
      queryAll('[data-field]').map((node) => node.getAttribute('data-field'))
    ).toEqual(['prompt', 'generateAudio', 'resolution']);
    // 选完就收起来。
    expect(query('[data-model-selector]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    await openSelector();
    await click(query('[data-model-option="seedance-2.0"]'));

    expect(replaceState).toHaveBeenCalledTimes(2);
    expect(replaceState).toHaveBeenLastCalledWith(
      historyState,
      '',
      `${ROUTE_BASE}/byte-plus-seedance-2?ref=deep#panel`
    );
    expect(shellRoot().dataset.activeModel).toBe('seedance-2.0');
    expect(
      queryAll('[data-field]').map((node) => node.getAttribute('data-field'))
    ).toEqual([
      'visualReferences',
      'prompt',
      'generateAudio',
      'mode',
      'resolution',
      'duration',
    ]);
    // 离开之前选的 Fast 还在(会话值按模型存着,不是重新播种)。
    expect(
      query('[data-field="mode"] [data-option-value="fast"]')?.getAttribute(
        'aria-pressed'
      )
    ).toBe('true');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('leaves the address bar alone when the pick is already the active model', async () => {
    await mount();
    const replaceState = vi.spyOn(window.history, 'replaceState');

    await openSelector();
    await click(query('[data-model-option="seedance-2.0"]'));

    /*
     * reducer 对「切到当前这个模型」是原样返回 —— 地址栏也必须一起不动。
     * 两处判据分开写的话,会出现「地址变了、面板没变」,而刷新一次就把用户
     * 带到另一个模型上。
     */
    expect(replaceState).not.toHaveBeenCalled();
    expect(shellRoot().dataset.activeModel).toBe('seedance-2.0');
    // 但选择器照样收起来(点了要有反应)。
    expect(query('[data-model-selector]')).toBeNull();
  });
});

describe('RuntimeWorkbench — the shadow generate bar', () => {
  it('renders a disabled Shadow preview button and no submit path', async () => {
    await mount();

    const generate = query<HTMLButtonElement>('[data-generate-button]');
    expect(generate?.textContent).toBe('Shadow preview');
    expect(generate?.disabled).toBe(true);
    expect(generate?.getAttribute('type')).toBe('button');
    // 表单元素等于一条不经过 React 的提交路径 —— 影子面上不该存在。
    expect(container.querySelector('form')).toBeNull();

    await act(async () => {
      generate?.click();
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows an inert error panel for an unknown renderer and marks generate blocked', async () => {
    const broken: FieldDefinition[] = fields.map((field) =>
      field.id === 'duration'
        ? { ...field, rendererKey: 'wormhole-dial' }
        : field
    );

    await mount(snapshotOf(broken));

    const panel = query('[data-renderer-error]');
    expect(panel?.getAttribute('data-renderer-error')).toBe('wormhole-dial');
    // 名字是文本节点,不是被解释的标记。
    expect(panel?.textContent).toContain('wormhole-dial');
    expect(query('[data-field="duration"] input[type="range"]')).toBeNull();

    const generate = query<HTMLButtonElement>('[data-generate-button]');
    expect(generate?.disabled).toBe(true);
    expect(generate?.getAttribute('data-blocked')).toBe('renderer');
  });
});

describe('RuntimeWorkbench — the route notice', () => {
  it('renders an allowlisted notice and dismisses it without blocking the panel', async () => {
    await act(async () => {
      root.render(
        <RuntimeWorkbench
          snapshot={snapshotOf()}
          activeModelId="seedance-2.0"
          routeBasePath={ROUTE_BASE}
          notice="retired"
          mode="shadow"
        />
      );
    });

    expect(query('[data-route-notice="retired"]')).not.toBeNull();
    // 提示不挡面板:字段照常在。
    expect(query('[data-field="prompt"]')).not.toBeNull();

    await click(query('[data-route-notice-dismiss]'));

    expect(query('[data-route-notice]')).toBeNull();
    expect(query('[data-field="prompt"]')).not.toBeNull();
  });
});
