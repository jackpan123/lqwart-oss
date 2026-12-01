// @vitest-environment happy-dom
/**
 * Image Upscale 两个模型面的生成档控件(LQW-58 / LQW-60 / LQW-64)。
 *
 * 走工作台夹具(mode 'workbench' + onSubmitBatch 收提交,面板自己不打网络),
 * 断言:
 *   Refined / Creative 的「Choose an enhancement level」与提示词钮集;
 * - B1 / B2 / B4 / B5 / B6:Face enhancement 展开两杆、Auto prompt 联动、
 *   清空钮、切档重设默认、Generate from image 打开 Image to Prompt 弹层;
 * - S1–S5:提交体 `upscale` 节的形状(Precise 两支与改前一致);
 * - N6:其他三面提示词栏钮集不变。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImageModel } from '@/shared/blocks/image-suite/types';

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
// TipTap 在 happy-dom 里立不起来:换成 textarea,上限随 data 属性带出来核对。
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    placeholder,
    ariaLabel,
    maxLength,
  }: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    ariaLabel?: string;
    maxLength?: number;
  }) => (
    <textarea
      aria-label={ariaLabel}
      placeholder={placeholder}
      data-max-length={maxLength ?? ''}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: () => null,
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
// Image to Prompt 弹层:打开时渲染一个 role=dialog 桩,数它就知道开没开。
vi.mock('@/shared/blocks/image-suite/prompt-tools-dialogs', () => ({
  ImageToPromptDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" data-testid="stub-i2p" /> : null,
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
const { toolBySlug } = await import('@/shared/blocks/image-suite/data');

const MEMORY_KEY = 'lqwart:creation-memory';
const SRC = 'https://media.test/src/crane.png';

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
    ratios: ['1:1'],
    resolutionTiers: ['1K'],
    countMax: 8,
    i2i: true,
    autoPolishDefault: false,
    ...overrides,
  };
}

const TOPAZ = model({
  slug: 'topaz-upscale',
  routeSlug: 'topaz-lab',
  name: 'Topaz',
  credits: 89,
});
const HOUSE = model({
  slug: 'house-upscale',
  routeSlug: 'auto',
  name: 'LQW Art',
  credits: 36,
});
const UPSCALE_MODELS = [TOPAZ, HOUSE];

const upscaleTool = toolBySlug('image-upscale')!;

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

type Submission = { formId: string; input: Record<string, unknown> };

/** 工作台挂 upscale 面;记忆里预置源图(否则 Generate 被「缺源图」闸住)。 */
function renderUpscale(face: ImageModel) {
  window.localStorage.setItem(
    MEMORY_KEY,
    JSON.stringify({
      v: 1,
      modelByTool: {},
      formByTool: { 'image-upscale': { _v: 1, uploads: [SRC] } },
    })
  );
  window.history.replaceState(
    null,
    '',
    `/en/suite/image-upscale/${face.routeSlug}`
  );
  const onSubmitBatch = vi.fn(async () => true);
  render(
    <CreationFormPanel
      mode="workbench"
      tool={upscaleTool}
      models={UPSCALE_MODELS}
      initialModelSlug={face.slug}
      onSubmit={vi.fn(async () => true)}
      onSubmitBatch={onSubmitBatch}
      onClose={vi.fn()}
    />
  );
  return onSubmitBatch;
}

async function submit(
  onSubmitBatch: ReturnType<typeof vi.fn>
): Promise<Submission> {
  const before = onSubmitBatch.mock.calls.length;
  await act(async () => {
    container!
      .querySelector<HTMLButtonElement>('button[type="submit"]')!
      .click();
  });
  await wait(0);
  expect(onSubmitBatch.mock.calls.length).toBe(before + 1);
  const [submissions] = onSubmitBatch.mock.calls[before] as unknown as [
    Submission[],
  ];
  return submissions[0];
}

async function pickMode(label: string) {
  const group = container!.querySelector(
    '[role="radiogroup"][aria-label="Choose an upscale mode"]'
  )!;
  const button = Array.from(group.querySelectorAll('button')).find(
    (item) => item.textContent === label
  )!;
  await act(async () => {
    button.click();
  });
}

async function openAdvanced() {
  const toggle = Array.from(
    container!.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')
  ).find((button) => button.textContent?.includes('Advanced settings'))!;
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    await act(async () => {
      toggle.click();
    });
  }
  return toggle.parentElement!;
}

const range = (label: string, scope: ParentNode = container!) =>
  scope.querySelector<HTMLInputElement>(
    `input[type="range"][aria-label="${label}"]`
  );

async function setRange(label: string, value: number) {
  const input = range(label)!;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )!.set!;
  await act(async () => {
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function typeInto(box: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  )!.set!;
  await act(async () => {
    setter.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const switchInput = (label: string) =>
  container!.querySelector<HTMLInputElement>(
    `[role="switch"][aria-label="${label}"]`
  );

async function toggleSwitch(label: string) {
  await act(async () => {
    switchInput(label)!.click();
  });
}

function rangeShape(input: HTMLInputElement | null) {
  return input
    ? {
        min: input.min,
        max: input.max,
        step: input.step,
        value: input.value,
      }
    : null;
}

/** 提示词动作钮的 aria-label / 文字集合(限定在 scope 内)。 */
const PROMPT_ACTION_LABELS = [
  'Expand prompt editor',
  'Scan',
  'Enhance prompt',
  'Clear prompt',
  'Auto Polish',
];
function promptActions(scope: ParentNode = container!): string[] {
  const out: string[] = [];
  scope.querySelectorAll('button').forEach((button) => {
    const label = button.getAttribute('aria-label');
    if (label && PROMPT_ACTION_LABELS.includes(label)) out.push(label);
    else if (button.textContent?.trim() === 'Generate from image') {
      out.push('Generate from image');
    }
  });
  return out;
}

/** 按 DOM 序检查 a 在 b 之前。 */
function before(a: Node, b: Node) {
  return Boolean(
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
  );
}

/** 找到 textContent 恰为 text 的最内层元素。 */
function textNode(scope: ParentNode, text: string): Element {
  const found = Array.from(scope.querySelectorAll('*')).find(
    (el) => el.children.length === 0 && el.textContent?.trim() === text
  );
  if (!found) throw new Error(`text not found: ${text}`);
  return found;
}

/** 某个标题所在的区块卡(Block 外壳)。 */
function blockOf(title: string): Element {
  const heading = textNode(container!, title);
  return heading.closest('.rounded-\\[16px\\]')!;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe('Topaz 面 · Generative / Creative 的 Advanced(T1 / T2)', () => {
  it.each(['Generative', 'Creative'])(
    '%s:字段序列、默认值、钮集与上限',
    async (mode) => {
      renderUpscale(TOPAZ);
      await pickMode(mode);
      const panel = await openAdvanced();

      const order = [
        'Describe what you want',
        'Auto prompt',
        'Creativity',
        'Texture',
        'Sharpen',
        'Denoise',
        'Subject detection',
        'Face enhancement',
      ].map((text) => textNode(panel, text));
      for (let i = 1; i < order.length; i += 1) {
        expect(before(order[i - 1], order[i])).toBe(true);
      }
      const box = panel.querySelector<HTMLTextAreaElement>('textarea')!;
      expect(before(order[1], box)).toBe(true);
      expect(before(box, order[2])).toBe(true);
      expect(box.placeholder).toBe('For example: a lighthouse on a cliff in a storm.');
      expect(box.dataset.maxLength).toBe('1024');

      // 框内动作钮恰好一颗 Clear prompt(空时 disabled)。
      expect(promptActions(panel)).toEqual(['Clear prompt']);
      expect(
        panel.querySelector<HTMLButtonElement>(
          'button[aria-label="Clear prompt"]'
        )!.disabled
      ).toBe(true);

      expect(switchInput('Auto prompt')!.getAttribute('aria-checked')).toBe(
        'false'
      );
      expect(rangeShape(range('Creativity', panel))).toEqual({
        min: '1',
        max: '6',
        step: '1',
        value: '3',
      });
      expect(rangeShape(range('Texture', panel))).toEqual({
        min: '1',
        max: '5',
        step: '1',
        value: '3',
      });
      for (const label of ['Sharpen', 'Denoise']) {
        expect(rangeShape(range(label, panel))).toEqual({
          min: '0',
          max: '1',
          step: '0.01',
          value: '0',
        });
      }
      // 整数杆读数不带小数。
      const creativityRow = range('Creativity', panel)!.closest(
        'div.rounded-\\[12px\\]'
      )!.parentElement!;
      expect(creativityRow.textContent).toContain('Creativity3');
      expect(creativityRow.textContent).toContain('16');

      const subject = panel.querySelector(
        '[role="radiogroup"][aria-label="Subject detection"]'
      )!;
      expect(subject.querySelector('[aria-checked="true"]')!.textContent).toBe(
        'All'
      );
      expect(switchInput('Face enhancement')!.checked).toBe(false);

      for (const absent of ['Detail', 'Fix compression', 'Strength']) {
        expect(range(absent, panel)).toBeNull();
        expect(panel.textContent).not.toContain(`${absent}0`);
      }
      expect(panel.textContent).not.toContain('Detail');
    }
  );

  it('B1:Face enhancement 打开展开两杆,关掉收起', async () => {
    renderUpscale(TOPAZ);
    await pickMode('Generative');
    await openAdvanced();
    expect(range('Face strength')).toBeNull();
    await toggleSwitch('Face enhancement');
    for (const label of ['Face strength', 'Face creativity']) {
      expect(rangeShape(range(label))).toEqual({
        min: '0',
        max: '1',
        step: '0.01',
        value: '0.5',
      });
    }
    expect(textNode(container!, '0.50')).toBeTruthy();
    // 正下方:开关行之后紧跟两杆。
    expect(
      before(textNode(container!, 'Face enhancement'), range('Face strength')!)
    ).toBe(true);
    await toggleSwitch('Face enhancement');
    expect(range('Face strength')).toBeNull();
    expect(range('Face creativity')).toBeNull();
  });

  it('B2 / B4:Auto prompt 联动占位与置灰;Clear prompt 清空', async () => {
    renderUpscale(TOPAZ);
    await pickMode('Generative');
    const panel = await openAdvanced();
    const box = () => panel.querySelector<HTMLTextAreaElement>('textarea')!;

    await toggleSwitch('Auto prompt');
    expect(switchInput('Auto prompt')!.getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(box().placeholder).toBe(
      'Auto prompt is on — Topaz will generate the prompt.'
    );
    await toggleSwitch('Auto prompt');
    expect(box().placeholder).toBe('For example: a lighthouse on a cliff in a storm.');

    await typeInto(box(), 'a paper crane');
    await toggleSwitch('Auto prompt');
    const wrapper = box().closest('[aria-disabled]') as HTMLElement;
    expect(wrapper.getAttribute('aria-disabled')).toBe('true');
    expect(wrapper.style.pointerEvents).toBe('none');
    expect(wrapper.style.opacity).toBe('0.5');
    await toggleSwitch('Auto prompt');
    expect(box().closest('[aria-disabled]')).toBeNull();
    expect(box().value).toBe('a paper crane');

    const clear = panel.querySelector<HTMLButtonElement>(
      'button[aria-label="Clear prompt"]'
    )!;
    expect(clear.disabled).toBe(false);
    await act(async () => {
      clear.click();
    });
    expect(box().value).toBe('');
    expect(
      panel.querySelector<HTMLButtonElement>(
        'button[aria-label="Clear prompt"]'
      )!.disabled
    ).toBe(true);
  });
});

describe('Topaz 面 · 提交体(S1 / S4 / S5)', () => {
  it('S5:Generative 不动任何控件', async () => {
    const onSubmitBatch = renderUpscale(TOPAZ);
    await pickMode('Generative');
    const sub = await submit(onSubmitBatch);
    expect(sub.formId).toBe(`image-upscale:${TOPAZ.slug}`);
    const upscale = sub.input.upscale as Record<string, unknown>;
    expect(upscale).toMatchObject({
      mode: 'generative',
      preset: 'Redefine',
      creativity: 3,
      texture: 3,
      autoPrompt: false,
      faceEnhancement: false,
    });
    expect(upscale).not.toHaveProperty('faceEnhancementStrength');
    expect(upscale).not.toHaveProperty('faceEnhancementCreativity');
    expect(upscale).not.toHaveProperty('enhancementLevel');
  });

  it('S1:Redefine + 新控件 + Auto prompt 开 → prompt 置空', async () => {
    const onSubmitBatch = renderUpscale(TOPAZ);
    await pickMode('Generative');
    const panel = await openAdvanced();
    await setRange('Creativity', 5);
    await setRange('Texture', 4);
    await typeInto(
      panel.querySelector<HTMLTextAreaElement>('textarea')!,
      'a paper crane on a wooden desk'
    );
    await toggleSwitch('Auto prompt');
    await toggleSwitch('Face enhancement');
    await setRange('Face strength', 0.7);
    await setRange('Face creativity', 0.3);
    const sub = await submit(onSubmitBatch);
    expect(sub.input.prompt).toBe('');
    const upscale = sub.input.upscale as Record<string, unknown>;
    expect(upscale).toMatchObject({
      mode: 'generative',
      preset: 'Redefine',
      creativity: 5,
      texture: 4,
      autoPrompt: true,
      faceEnhancement: true,
      faceEnhancementStrength: 0.7,
      faceEnhancementCreativity: 0.3,
      factor: 2,
    });
    expect(upscale).not.toHaveProperty('enhancementLevel');
  });

  it('Auto prompt 关着时,Advanced 提示词原样进 prompt', async () => {
    const onSubmitBatch = renderUpscale(TOPAZ);
    await pickMode('Creative');
    const panel = await openAdvanced();
    await typeInto(
      panel.querySelector<HTMLTextAreaElement>('textarea')!,
      'a crane'
    );
    const sub = await submit(onSubmitBatch);
    expect(sub.input.prompt).toBe('a crane');
    expect(sub.input.upscale).toMatchObject({
      mode: 'creative',
      autoPrompt: false,
    });
  });

  it('S4:Precise 不动任何控件 → 键集与值与改前一致', async () => {
    const onSubmitBatch = renderUpscale(TOPAZ);
    const sub = await submit(onSubmitBatch);
    expect(sub.input.upscale).toEqual({
      mode: 'precise',
      factor: 2,
      preset: 'Standard V2',
      sharpen: 0,
      denoise: 0,
      fixCompression: 0,
      strength: 1,
      subjectDetection: 'All',
      faceEnhancement: false,
    });
  });

  it('N1:Precise 的 Face enhancement 打开展开两杆(LQW-139),不带生成档控件', async () => {
    renderUpscale(TOPAZ);
    await openAdvanced();
    await toggleSwitch('Face enhancement');
    expect(range('Face strength')).not.toBeNull();
    expect(range('Face creativity')).not.toBeNull();
    expect(range('Creativity')).toBeNull();
    expect(switchInput('Auto prompt')).toBeNull();
  });
});

describe('House 面(T3 / T4 / B5 / B6 / S2 / S3)', () => {
  it('T3:Refined 档紧跟模式段的 enhancement level(0.4,无读数)', async () => {
    renderUpscale(HOUSE);
    await pickMode('Refined');
    const block = blockOf('Choose an enhancement level');
    const modeBlock = blockOf('Choose an upscale mode');
    expect(modeBlock.nextElementSibling).toBe(block);
    expect(rangeShape(range('Choose an enhancement level', block))).toEqual({
      min: '0',
      max: '1',
      step: '0.01',
      value: '0.4',
    });
    // 区块文本 = 标题 + 两端刻度,没有数值读数。
    expect(block.textContent).toBe('Choose an enhancement level01');
    expect(container!.textContent).not.toContain('Version');
    expect(container!.querySelector('textarea')).toBeNull();
  });

  it('T4 / B6:Creative 档 enhancement 0.65 + 提示词两颗钮,Generate from image 开弹层', async () => {
    renderUpscale(HOUSE);
    await pickMode('Creative');
    const level = blockOf('Choose an enhancement level');
    expect(range('Choose an enhancement level', level)!.value).toBe('0.65');
    const promptBlock = blockOf('Describe what you want');
    expect(level.nextElementSibling).toBe(promptBlock);
    expect(promptBlock.textContent).toContain('Optional');
    const box = promptBlock.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(box.placeholder).toBe('For example: a lighthouse on a cliff in a storm.');
    expect(box.dataset.maxLength).toBe('3000');
    expect(promptActions(promptBlock)).toEqual([
      'Generate from image',
      'Clear prompt',
    ]);
    expect(promptBlock.querySelectorAll('button')).toHaveLength(2);
    expect(promptBlock.textContent).not.toContain('Auto Polish');

    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
    const gen = Array.from(promptBlock.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Generate from image'
    )!;
    expect(gen.querySelector('svg')).not.toBeNull();
    await act(async () => {
      gen.click();
    });
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);

    await typeInto(box, 'hello');
    await act(async () => {
      promptBlock
        .querySelector<HTMLButtonElement>('button[aria-label="Clear prompt"]')!
        .click();
    });
    expect(
      blockOf('Describe what you want').querySelector('textarea')!.value
    ).toBe('');
  });

  it('B5:切档重设 enhancement level;Precise 滑杆消失、Version 出现', async () => {
    renderUpscale(HOUSE);
    await pickMode('Refined');
    await setRange('Choose an enhancement level', 0.9);
    expect(range('Choose an enhancement level')!.value).toBe('0.9');
    await pickMode('Creative');
    expect(range('Choose an enhancement level')!.value).toBe('0.65');
    await setRange('Choose an enhancement level', 0.2);
    await pickMode('Refined');
    expect(range('Choose an enhancement level')!.value).toBe('0.4');
    await pickMode('Precise');
    expect(range('Choose an enhancement level')).toBeNull();
    expect(
      container!.querySelector('[role="radiogroup"][aria-label="Version"]')
    ).not.toBeNull();
  });

  it('S2:Creative + enhancement 0.8 + 提示词', async () => {
    const onSubmitBatch = renderUpscale(HOUSE);
    await pickMode('Creative');
    await setRange('Choose an enhancement level', 0.8);
    await typeInto(
      blockOf('Describe what you want').querySelector('textarea')!,
      'a paper crane on a wooden desk, soft morning light'
    );
    const sub = await submit(onSubmitBatch);
    expect(sub.formId).toBe(`image-upscale:${HOUSE.slug}`);
    expect(sub.input.prompt).toBe(
      'a paper crane on a wooden desk, soft morning light'
    );
    expect(sub.input.upscale).toEqual({
      mode: 'creative',
      enhancementLevel: 0.8,
    });
  });

  it('S3:Refined 不动 → enhancementLevel 0.4、prompt 空;Precise → version ultra', async () => {
    const onSubmitBatch = renderUpscale(HOUSE);
    await pickMode('Refined');
    const refined = await submit(onSubmitBatch);
    expect(refined.input.prompt).toBe('');
    expect(refined.input.upscale).toEqual({
      mode: 'refined',
      enhancementLevel: 0.4,
    });
    await pickMode('Precise');
    const precise = await submit(onSubmitBatch);
    expect(precise.input.upscale).toEqual({
      mode: 'precise',
      version: 'ultra',
    });
  });
});

describe('N6:其他图像面提示词栏钮集不变', () => {
  function renderFace(
    slug: string,
    models: ImageModel[],
    initialModelSlug: string,
    path: string
  ) {
    window.history.replaceState(null, '', path);
    render(
      <CreationFormPanel
        mode="workbench"
        tool={toolBySlug(slug)!}
        models={models}
        initialModelSlug={initialModelSlug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
  }

  it('create-image:Expand / Scan / Enhance / Clear / Auto Polish', () => {
    const nano = model({
      slug: 'gemini-3.1-flash-image',
      routeSlug: 'nano-banana-2',
    });
    renderFace(
      'create-image',
      [nano],
      nano.slug,
      '/en/suite/create-image/nano-banana-2'
    );
    expect(promptActions().sort()).toEqual(
      [
        'Expand prompt editor',
        'Scan',
        'Enhance prompt',
        'Clear prompt',
        'Auto Polish',
      ].sort()
    );
  });

  it('image-variations:Expand / Scan / Enhance / Clear', () => {
    const grok = model({
      slug: 'grok-imagine-image',
      routeSlug: 'grok-imagine',
    });
    renderFace(
      'image-variations',
      [grok],
      grok.slug,
      '/en/suite/image-variations/grok-imagine'
    );
    expect(promptActions().sort()).toEqual(
      ['Expand prompt editor', 'Scan', 'Enhance prompt', 'Clear prompt'].sort()
    );
  });

  it('change-image-background:Scan / Enhance / Clear', () => {
    const pro = model({ slug: 'gemini-3-pro-image' });
    renderFace(
      'change-image-background',
      [pro],
      pro.slug,
      '/en/suite/change-image-background'
    );
    expect(promptActions().sort()).toEqual(
      ['Scan', 'Enhance prompt', 'Clear prompt'].sort()
    );
  });
});
