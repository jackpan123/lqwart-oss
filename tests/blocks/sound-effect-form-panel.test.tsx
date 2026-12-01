// @vitest-environment happy-dom
/**
 * `SoundEffectFormPanel`(Create Sound Effects 工作台左栏抽出来的表单面板,批⑩)
 * 的两个宿主契约:
 *
 * - mode 'chat':`initialInput`(工作台提交体形状 = `AudioSubmitInput`)水合进
 *   字段 → 点主钮时 `onSubmit` 收到**同形**的提交体(prompt / Auto 关掉时的
 *   duration / toolParams{promptInfluence,loop});顶栏是 h2 + ✕,没有返回钮与
 *   dock;主钮文案可换、宿主拒了面板保持打开。
 * - mode 'workbench'(不接 initialInput):返回钮 + h1 + dock、宿主给的
 *   submitError / submitting 直接落在提交条上、`onSubmit` 收到的就是抽取前
 *   `generation.submit({...})` 的那份入参。
 *
 * 两种模式下面板自己都**不打网络**:这里的 fetch 是「一被调用就抛」的桩,并且
 * 每个用例结束核一次调用数为 0 —— 提交总线归宿主(工作台的 useAudioGeneration /
 * 聊天的 PATCH+confirm),面板里任何一次请求都可能是真扣积分的那一次。
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AudioToolModel } from '@/shared/models/audio-catalog';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({
    children,
    ...rest
  }: {
    children: React.ReactNode;
    'aria-label'?: string;
    href?: string;
  }) => (
    <a aria-label={rest['aria-label']} href={rest.href}>
      {children}
    </a>
  ),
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
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav data-testid="stub-dock" />,
}));

const { SoundEffectFormPanel } = await import(
  '@/shared/blocks/audio-suite/sound-effect-form-panel'
);
const { audioToolBySlug } = await import('@/shared/blocks/audio-suite/data');

const tool = audioToolBySlug('create-sound-effect')!;

/** registry 投影的那一条(价签 7,与 data.ts 兜底的 10 刻意不同,便于分辨来源)。 */
const MODEL: AudioToolModel = {
  slug: 'eleven-sfx-v2',
  name: 'ElevenLabs Sound Effects v2',
  credits: 7,
  unit: 'job',
};

/** 面板 onSubmit 的形状(入参按契约写成 Record,AudioSubmitInput 可赋给它)。 */
type SubmitFn = (
  input: Record<string, unknown>,
  meta: { formId: string; credits: number }
) => Promise<boolean>;
const submitSpy = (impl: SubmitFn = async () => true) => vi.fn<SubmitFn>(impl);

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

const click = (element: HTMLElement | null | undefined) =>
  act(async () => {
    element!.click();
  });

const panelRoot = () =>
  container!.querySelector<HTMLDivElement>(
    '[data-testid="sound-effect-form-panel"]'
  )!;
/** 粘底 Generate 条里的主钮:GenerateBar 唯一一颗 type=button 且带 ✦ 价签的钮。 */
const generateButton = () =>
  Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) =>
      button.textContent?.startsWith('Generat') ||
      button.textContent?.startsWith('Create')
  )!;
const promptBox = () =>
  container!.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Sound description"]'
  )!;
const switchByLabel = (label: string) =>
  container!.querySelector<HTMLButtonElement>(
    `button[role="switch"][aria-label="${label}"]`
  );
const durationRange = () =>
  container!.querySelector<HTMLInputElement>(
    'input[type="range"][aria-label="Duration in seconds"]'
  );
const influenceRange = () =>
  container!.querySelector<HTMLInputElement>(
    'input[type="range"][aria-label="Prompt Influence"]'
  )!;

/** 受控 range 的改值:绕过 React 的 value tracker,再派发 input 事件。 */
const slide = (input: HTMLInputElement, value: string) =>
  act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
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

describe("SoundEffectFormPanel · mode 'chat'", () => {
  /** 提案的表单值:服务端 form_values(含注入的 tool)+ 一个目录上没有的键。 */
  const INITIAL_INPUT = {
    tool: 'create-sound-effect',
    prompt: 'A heavy wooden door creaking open slowly on rusty hinges.',
    duration: 3,
    toolParams: { promptInfluence: 0.6, loop: true },
    somethingTheModelMadeUp: 'ignored',
  };

  it('hydrates initialInput and hands the same-shaped AudioSubmitInput to onSubmit; h2 + ✕, no back link / dock', async () => {
    const onSubmit = submitSpy();
    const onClose = vi.fn();

    render(
      <SoundEffectFormPanel
        mode="chat"
        tool={tool}
        model={MODEL}
        initialModelSlug={MODEL.slug}
        initialInput={INITIAL_INPUT}
        onSubmit={onSubmit}
        onClose={onClose}
        submitLabel="Create"
      />
    );

    // 顶栏是 h2 + ✕,没有工具页的返回钮与 dock。
    expect(container!.querySelector('h2')?.textContent).toBe(
      'Create Sound Effects'
    );
    expect(container!.querySelector('h1')).toBeNull();
    expect(container!.querySelector('a[aria-label="Back"]')).toBeNull();
    expect(container!.querySelector('[data-testid="stub-dock"]')).toBeNull();
    expect(panelRoot().dataset.mode).toBe('chat');

    // 字段水合:描述、Loop 开、Auto 关 + 滑杆落在 3.0s、Prompt Influence 0.60。
    expect(promptBox().value).toBe(INITIAL_INPUT.prompt);
    expect(
      switchByLabel('Loop the generated sound')?.getAttribute('aria-checked')
    ).toBe('true');
    expect(container!.textContent).toContain('On');
    expect(switchByLabel('Auto duration')?.getAttribute('aria-checked')).toBe(
      'false'
    );
    expect(durationRange()?.value).toBe('3');
    expect(container!.textContent).toContain('3.0s');
    expect(influenceRange().value).toBe('0.6');
    expect(container!.textContent).toContain('0.60');

    // 主钮文案换成宿主给的,价签是 registry 那条(7),不是 data.ts 的兜底 10。
    expect(generateButton().textContent).toContain('Create');
    expect(generateButton().textContent).toContain('7');
    expect(generateButton().textContent).not.toContain('10');
    expect(generateButton().disabled).toBe(false);

    await click(generateButton());
    await wait(0);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    // 提交体 = 抽取前 generation.submit 的入参:tool 不在里面(hook / 服务端各自注入),
    // 认不出的键也不会被原样带回去。
    expect(input).toEqual({
      prompt: INITIAL_INPUT.prompt,
      duration: 3,
      toolParams: { promptInfluence: 0.6, loop: true },
    });
    expect(meta).toEqual({
      formId: 'create-sound-effect:eleven-sfx-v2',
      credits: 7,
    });

    // 右上 ✕ = onClose。
    await click(
      container!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to the face defaults when the proposal only carries a prompt, and Auto keeps duration out of the body', async () => {
    const onSubmit = submitSpy();
    render(
      <SoundEffectFormPanel
        mode="chat"
        tool={tool}
        model={MODEL}
        initialInput={{ tool: 'create-sound-effect', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );

    // 首帧:Auto 开(没有滑杆)、Loop 关、Prompt Influence 0.30。
    expect(switchByLabel('Auto duration')?.getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(durationRange()).toBeNull();
    expect(container!.textContent).toContain('Auto');
    expect(
      switchByLabel('Loop the generated sound')?.getAttribute('aria-checked')
    ).toBe('false');
    expect(container!.textContent).toContain('0.30');

    await click(generateButton());
    await wait(0);
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      prompt: 'hello',
      toolParams: { promptInfluence: 0.3, loop: false },
    });

    // 关掉 Auto → 露出滑杆、落点 5.0s;拖到 12 → 提交体带 duration 12。
    await click(switchByLabel('Auto duration'));
    expect(container!.textContent).toContain('5.0s');
    expect(durationRange()?.value).toBe('5');
    await slide(durationRange()!, '12');
    expect(container!.textContent).toContain('12.0s');

    // 整行可点翻 Loop(点在行上而不是开关上)。
    await click(
      container!.querySelector<HTMLDivElement>(
        'div.cursor-pointer[class*="rounded-[16px]"]'
      )
    );
    expect(
      switchByLabel('Loop the generated sound')?.getAttribute('aria-checked')
    ).toBe('true');

    await click(generateButton());
    await wait(0);
    expect(onSubmit.mock.calls[1]?.[0]).toEqual({
      prompt: 'hello',
      duration: 12,
      toolParams: { promptInfluence: 0.3, loop: true },
    });
  });

  it('keeps the panel open when the host rejects the submission, and greys the button while the host is working', async () => {
    let settle: ((ok: boolean) => void) | null = null;
    const onSubmit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          settle = resolve;
        })
    );
    render(
      <SoundEffectFormPanel
        mode="chat"
        tool={tool}
        model={MODEL}
        initialInput={{ prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );

    await click(generateButton());
    // 宿主还在 PATCH+confirm:主钮灰、文案 Generating…。
    expect(generateButton().textContent).toContain('Generating…');
    expect(generateButton().disabled).toBe(true);

    await act(async () => {
      settle!(false);
    });
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // 面板还在、主钮回到可点态(不是「Generating…」卡死),稿子没丢。
    expect(generateButton().disabled).toBe(false);
    expect(generateButton().textContent).toContain('Generate');
    expect(promptBox().value).toBe('hello');
  });

  it('disables Generate with an empty draft, and with no live model (data.ts price as the fallback label)', async () => {
    const onSubmit = submitSpy();
    render(
      <SoundEffectFormPanel
        mode="chat"
        tool={tool}
        model={null}
        initialInput={{ prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).toContain(String(tool.credits));
    expect(container!.textContent).toContain(
      'This tool is not available right now'
    );
    await click(generateButton());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("mounts the Expand editor on the panel itself when overlayHost is 'self', and into the host container for 'right'", async () => {
    render(
      <SoundEffectFormPanel
        mode="chat"
        tool={tool}
        model={MODEL}
        initialInput={{ prompt: 'hello' }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    await click(
      container!.querySelector<HTMLButtonElement>('button[aria-label="Expand"]')
    );
    const dialog = panelRoot().querySelector(
      '[role="dialog"][aria-label="Describe the sound"]'
    );
    expect(dialog).not.toBeNull();
    // 全屏编辑器双向绑定同一个 prompt。
    expect(
      dialog!.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Describe the sound"]'
      )?.value
    ).toBe('hello');
    await click(
      dialog!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')
    );
    expect(panelRoot().querySelector('[role="dialog"]')).toBeNull();

    act(() => {
      root?.unmount();
    });
    container?.remove();

    const host = document.createElement('div');
    document.body.appendChild(host);
    render(
      <SoundEffectFormPanel
        mode="chat"
        tool={tool}
        model={MODEL}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
        overlayHost="right"
        overlayContainer={host}
      />
    );
    await click(
      container!.querySelector<HTMLButtonElement>('button[aria-label="Expand"]')
    );
    expect(
      host.querySelector('[role="dialog"][aria-label="Describe the sound"]')
    ).not.toBeNull();
    expect(panelRoot().querySelector('[role="dialog"]')).toBeNull();
    host.remove();
  });
});

describe("SoundEffectFormPanel · mode 'workbench'", () => {
  it('renders the tool-page chrome, reflects host submitError / submitting, and hands generation.submit its old input', async () => {
    const onSubmit = submitSpy();
    const panelRef = createRef<{
      applyInput: (input: Record<string, unknown>) => void;
    }>();

    render(
      <SoundEffectFormPanel
        mode="workbench"
        tool={tool}
        model={MODEL}
        onSubmit={onSubmit}
        onClose={vi.fn()}
        panelRef={panelRef}
        submitError="Not enough credits — top up and try again."
      />
    );

    // 工具页形态:返回钮(指向域页)+ h1 + dock;没有聊天顶栏的 ✕。
    expect(container!.querySelector('h1')?.textContent).toBe(
      'Create Sound Effects'
    );
    expect(
      container!.querySelector('a[aria-label="Back"]')?.getAttribute('href')
    ).toBe('/suite/audio');
    expect(container!.querySelector('h2')).toBeNull();
    expect(container!.querySelector('button[aria-label="Close"]')).toBeNull();
    expect(
      container!.querySelector('[data-testid="stub-dock"]')
    ).not.toBeNull();
    expect(panelRoot().dataset.mode).toBe('workbench');
    // 宿主映射好的错误文案落在提交条上方。
    expect(container!.textContent).toContain('Not enough credits');

    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).toContain('Generate');
    expect(generateButton().textContent).toContain('7');

    // 句柄整体重灌 = 与 initialInput 同一条映射。
    await act(async () => {
      panelRef.current!.applyInput({
        prompt: 'Ocean waves breaking on a rocky shore.',
        duration: 40,
        toolParams: { promptInfluence: 1, loop: false },
      });
    });
    expect(promptBox().value).toBe('Ocean waves breaking on a rocky shore.');
    // 越界的 40 钳到滑杆上限 22(服务端 zod 同一条包络)。
    expect(durationRange()?.value).toBe('22');
    expect(container!.textContent).toContain('22.0s');
    expect(container!.textContent).toContain('1.00');

    await click(generateButton());
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      prompt: 'Ocean waves breaking on a rocky shore.',
      duration: 22,
      toolParams: { promptInfluence: 1, loop: false },
    });
    expect(onSubmit.mock.calls[0]?.[1]).toEqual({
      formId: 'create-sound-effect:eleven-sfx-v2',
      credits: 7,
    });
  });

  it("greys the button on the host's submitting flag alone (retry from a failed cell bypasses the panel)", async () => {
    render(
      <SoundEffectFormPanel
        mode="workbench"
        tool={tool}
        model={MODEL}
        initialInput={{ prompt: 'hello' }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
        submitting
      />
    );
    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).toContain('Generating…');
  });
});
