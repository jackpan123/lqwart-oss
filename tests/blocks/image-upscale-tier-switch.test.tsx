// @vitest-environment happy-dom
/**
 * Image Upscale 切档口径(LQW-139)。
 *
 * - P1:Topaz Precise 的 Face enhancement 打开展开 Face strength / Face
 *   creativity 两杆(0–1 / 0.01 / 0.5),关掉收起;
 * - T1–T4:Topaz 面同名控件跨档保值,进 Precise 清提示词、Creativity 回 3,
 *   三档 Preset 各记各的;
 * - S1–S3:提交体 `upscale` 节。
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

const valueOf = (label: string) => range(label)?.value ?? null;

const subjectDetection = () =>
  container!.querySelector(
    '[role="radiogroup"][aria-label="Subject detection"] [aria-checked="true"]'
  )?.textContent ?? null;

async function pickSubject(label: string) {
  const button = Array.from(
    container!.querySelectorAll<HTMLButtonElement>(
      '[role="radiogroup"][aria-label="Subject detection"] button'
    )
  ).find((item) => item.textContent === label)!;
  await act(async () => {
    button.click();
  });
}

const promptBox = () =>
  container!.querySelector<HTMLTextAreaElement>('textarea');

/** 打开 Preset 卡、点选一档(按卡面名)。 */
async function pickPreset(label: string) {
  const toggle = Array.from(
    container!.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')
  ).find((button) => button.textContent?.includes('Preset'))!;
  await act(async () => {
    toggle.click();
  });
  const option = Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      '[role="radiogroup"][aria-label="Preset"] [role="radio"]'
    )
  ).find((button) => button.textContent?.includes(label))!;
  await act(async () => {
    option.click();
  });
}

const presetCardText = () =>
  Array.from(
    container!.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')
  ).find((button) => button.textContent?.includes('Preset'))!.textContent;

describe('Topaz Precise · Face enhancement 两杆(P1)', () => {
  it('打开展开两杆(0–1 / 0.01 / 0.5),关掉收起', async () => {
    renderUpscale(TOPAZ);
    const panel = await openAdvanced();
    expect(range('Face strength')).toBeNull();
    await toggleSwitch('Face enhancement');
    for (const label of ['Face strength', 'Face creativity']) {
      expect(rangeShape(range(label, panel))).toEqual({
        min: '0',
        max: '1',
        step: '0.01',
        value: '0.5',
      });
    }
    expect(panel.textContent).toContain('Face strength0.50');
    expect(panel.textContent).toContain('Face creativity0.50');
    const face = textNode(panel, 'Face enhancement');
    expect(before(face, range('Face strength', panel)!)).toBe(true);
    await toggleSwitch('Face enhancement');
    expect(range('Face strength')).toBeNull();
    expect(range('Face creativity')).toBeNull();
  });
});

describe('Topaz 切档:同名控件跨档保值(T1–T4)', () => {
  it('T1–T4:保值、进 Precise 清提示词与 Creativity、Preset 各记各的', async () => {
    renderUpscale(TOPAZ);

    // T1 Generative
    await pickMode('Generative');
    await openAdvanced();
    await setRange('Creativity', 5);
    await setRange('Texture', 4);
    await setRange('Sharpen', 0.3);
    await pickSubject('Foreground');
    await typeInto(promptBox()!, 'a paper crane on a wooden desk');
    await toggleSwitch('Face enhancement');
    await setRange('Face strength', 0.7);

    await pickMode('Creative');
    await openAdvanced();
    expect(valueOf('Creativity')).toBe('5');
    expect(valueOf('Texture')).toBe('4');
    expect(valueOf('Sharpen')).toBe('0.3');
    expect(subjectDetection()).toBe('Foreground');
    expect(promptBox()!.value).toBe('a paper crane on a wooden desk');
    expect(switchInput('Face enhancement')!.checked).toBe(true);
    expect(valueOf('Face strength')).toBe('0.7');
    expect(presetCardText()).toContain('Redefine');
    await pickPreset('Standard Max');
    expect(presetCardText()).toContain('Standard Max');

    // T2 → Precise
    await pickMode('Precise');
    await openAdvanced();
    expect(valueOf('Sharpen')).toBe('0.3');
    expect(subjectDetection()).toBe('Foreground');
    expect(switchInput('Face enhancement')!.checked).toBe(true);
    expect(valueOf('Face strength')).toBe('0.7');
    expect(presetCardText()).toContain('Standard v2');
    expect(valueOf('Fix compression')).toBe('0');
    expect(valueOf('Strength')).toBe('1');
    await setRange('Fix compression', 0.4);

    // T3 → Creative
    await pickMode('Creative');
    await openAdvanced();
    expect(promptBox()!.value).toBe('');
    expect(valueOf('Creativity')).toBe('3');
    expect(valueOf('Texture')).toBe('4');
    expect(valueOf('Sharpen')).toBe('0.3');
    expect(subjectDetection()).toBe('Foreground');
    expect(switchInput('Face enhancement')!.checked).toBe(true);
    expect(valueOf('Face strength')).toBe('0.7');
    expect(presetCardText()).toContain('Standard Max');

    // T4 → Precise
    await pickMode('Precise');
    await openAdvanced();
    expect(valueOf('Fix compression')).toBe('0.4');
  });

  it('Auto prompt 随 Generative ↔ Creative 保值,进 Precise 不重设', async () => {
    renderUpscale(TOPAZ);
    await pickMode('Generative');
    await openAdvanced();
    await toggleSwitch('Auto prompt');
    await pickMode('Creative');
    await openAdvanced();
    expect(switchInput('Auto prompt')!.checked).toBe(true);
    await pickMode('Precise');
    await pickMode('Generative');
    await openAdvanced();
    expect(switchInput('Auto prompt')!.checked).toBe(true);
  });
});

describe('House 切档仍重设(T5)', () => {
  it('Refined 0.9 → Creative 0.65 → Refined 0.4', async () => {
    renderUpscale(HOUSE);
    await pickMode('Refined');
    await setRange('Choose an enhancement level', 0.9);
    await pickMode('Creative');
    expect(valueOf('Choose an enhancement level')).toBe('0.65');
    await pickMode('Refined');
    expect(valueOf('Choose an enhancement level')).toBe('0.4');
  });
});

describe('Topaz 提交体(S1–S3)', () => {
  it('S1:Precise 不动 → 键集同 LQW-58 S4,无脸部两杆', async () => {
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

  it('S2:Precise 打开 Face、0.7 / 0.3 → 多出两杆', async () => {
    const onSubmitBatch = renderUpscale(TOPAZ);
    await openAdvanced();
    await toggleSwitch('Face enhancement');
    await setRange('Face strength', 0.7);
    await setRange('Face creativity', 0.3);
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
      faceEnhancement: true,
      faceEnhancementStrength: 0.7,
      faceEnhancementCreativity: 0.3,
    });
  });

  it('S3:Generative 设值 → Precise → Creative 提交:提示词空、creativity 3、texture 保值', async () => {
    const onSubmitBatch = renderUpscale(TOPAZ);
    await pickMode('Generative');
    await openAdvanced();
    await setRange('Creativity', 5);
    await setRange('Texture', 4);
    await typeInto(promptBox()!, 'a paper crane on a wooden desk');
    await pickMode('Precise');
    await pickMode('Creative');
    const sub = await submit(onSubmitBatch);
    expect(sub.input.prompt ?? '').toBe('');
    expect(sub.input.upscale).toMatchObject({
      mode: 'creative',
      creativity: 3,
      texture: 4,
    });
  });
});
