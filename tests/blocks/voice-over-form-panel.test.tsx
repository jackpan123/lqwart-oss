// @vitest-environment happy-dom
/**
 * `VoiceOverFormPanel`(配音工作台左栏抽出来的表单面板,批⑩)的两个宿主契约:
 *
 * - mode 'chat':`initialInput`(工作台提交体 `{tool, prompt, toolParams}`)水合
 *   进字段 → 点主钮时 `onSubmit` 收到**同形**的提交体;不碰 URL、不渲染返回钮
 *   与 dock;顶栏是 h2 + ✕;切模型**原地**换档(滑杆回默认、换家族音色回默认、
 *   formId 与价签跟着走);浮层盖在面板自身。
 * - mode 'workbench':返回钮 + h1 + dock;宿主给的 submitting / submitError 照
 *   旧位置渲染;浮层 portal 进右栏容器;切模型交给 `onModelChange`(URL 段即
 *   状态),面板自己不换档 —— 与抽取前的 VoiceOverWorkbench 同一条路。
 *
 * 两种模式下面板自己都**不打网络**:这里的 fetch 是「一被调用就抛」的桩,并且
 * 每个用例结束核一次调用数为 0 —— 提交总线归宿主(工作台走 useAudioGeneration,
 * 聊天走 PATCH + confirm),面板里任何一次请求都可能是真扣积分的那一次。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AudioToolModel } from '@/shared/blocks/audio-suite/tool-model';

const pushMock = vi.fn();

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  Link: ({
    children,
    ...rest
  }: {
    children: React.ReactNode;
    'aria-label'?: string;
  }) => <a aria-label={rest['aria-label']}>{children}</a>,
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
// 两个浮层各有自己的形态;这里只管面板把它们**挂在了哪里**、选了之后面板怎么变。
vi.mock('@/shared/blocks/audio-suite/voice-library-overlay', () => ({
  VoiceLibraryOverlay: ({
    family,
    selectedId,
    onSelect,
    onClose,
  }: {
    family: string;
    selectedId: string;
    onSelect: (voice: {
      id: string;
      name: string;
      meta: string;
      gradient: string;
    }) => void;
    onClose: () => void;
  }) => (
    <div
      data-testid="stub-voice-library"
      data-family={family}
      data-selected={selectedId}
    >
      <button
        type="button"
        data-testid="stub-pick-voice"
        onClick={() =>
          onSelect({
            id: 'aN7cv9yXNrfIR87bDmyD',
            name: 'Ninh Đôn',
            meta: 'conversational · male · northern · young · vi · excited',
            gradient:
              'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 50%, #f9d976 100%)',
          })
        }
      />
      <button type="button" data-testid="stub-close-voice" onClick={onClose} />
    </div>
  ),
}));
vi.mock('@/shared/blocks/audio-suite/model-select-overlay', () => ({
  ModelSelectOverlay: ({
    choices,
    activeKey,
    onPick,
    onClose,
  }: {
    choices: { key: string; available: boolean }[];
    activeKey: string;
    onPick: (key: string) => void;
    onClose: () => void;
  }) => (
    <div data-testid="stub-model-select" data-active={activeKey}>
      {choices.map((choice) => (
        <button
          key={choice.key}
          type="button"
          data-model-key={choice.key}
          disabled={!choice.available}
          onClick={() => onPick(choice.key)}
        />
      ))}
      <button type="button" data-testid="stub-close-model" onClick={onClose} />
    </div>
  ),
}));

/*
 * happy-dom 在 node 26 下没有 window.localStorage(node 自带的 localStorage
 * 实验实现把它顶掉了):补一对内存 Storage —— 面板不该碰它,但 SuiteShell 之类
 * 的邻居会,补上免得哪次误挂进来时报的是无关的错。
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

const { VoiceOverFormPanel } = await import(
  '@/shared/blocks/audio-suite/voice-over-form-panel'
);
const { audioToolBySlug } = await import('@/shared/blocks/audio-suite/data');
const { DEFAULT_ELEVEN_VOICE, DEFAULT_MINIMAX_VOICE } = await import(
  '@/shared/blocks/audio-suite/voice-data'
);
/** 真音色库浮层(绕过上面的桩):只给「筛选菜单在窄宿主里的对齐」那组用例。 */
const { VoiceLibraryOverlay: RealVoiceLibraryOverlay } = await vi.importActual<
  typeof import('@/shared/blocks/audio-suite/voice-library-overlay')
>('@/shared/blocks/audio-suite/voice-library-overlay');

const tool = audioToolBySlug('create-voice-over')!;

/** 四档,与 VOICE_OVER_VARIANTS 逐位对应;slug 是 registry canonicalModelId(与 URL 段不同名)。 */
const V2: AudioToolModel = {
  slug: 'eleven-tts-multilingual-v2',
  name: 'Eleven Multilingual v2',
  credits: 13,
  unit: 'job',
};
const V3: AudioToolModel = {
  slug: 'eleven-v3',
  name: 'Eleven v3',
  credits: 21,
  unit: 'job',
};
const HD: AudioToolModel = {
  slug: 'minimax-speech-2-8-hd',
  name: 'MiniMax Speech 2.8 HD',
  credits: 89,
  unit: 'job',
};
const TURBO: AudioToolModel = {
  slug: 'minimax-speech-2-8-turbo',
  name: 'MiniMax Speech 2.8 Turbo',
  credits: 54,
  unit: 'job',
};
const MODELS: (AudioToolModel | null)[] = [V2, V3, HD, TURBO];

/** Eleven 库里的一条(voice-data.ts:Adam - Friendly & Mildly Canadian)。 */
const ADAM_ID = 'pNInz6obpgDQGcFmaJgB';
const ADAM_NAME = 'Adam';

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

const buttons = () =>
  Array.from(container!.querySelectorAll<HTMLButtonElement>('button'));
/** 粘底 Generate 条的主钮(`Generate` / `Generating…` / 宿主换的 `Create`)。 */
const generateButton = () =>
  buttons().find((button) =>
    /^(Generat|Create)/.test(button.textContent ?? '')
  )!;
const promptBox = () =>
  container!.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Voice-over prompt"]'
  )!;
const modelRowButton = () =>
  buttons().find((button) => button.textContent?.includes('Audio Model'))!;
/** Voice 卡里的音色行(按当前音色名找)。 */
const voiceRowButton = (name: string) =>
  buttons().find((button) => button.textContent?.includes(name))!;
const slider = (title: string) =>
  container!.querySelector<HTMLInputElement>(
    `input[type="range"][aria-label="${title}"]`
  );
const sliders = () =>
  Array.from(
    container!.querySelectorAll<HTMLInputElement>('input[type="range"]')
  );
const panelRoot = () =>
  container!.querySelector('[data-testid="voice-over-form-panel"]')!;

/** 绕过 React 的 value tracker 写原生值,再派 input —— 与真人拖动 / 打字同一条事件路。 */
function typeInto(
  element: HTMLTextAreaElement | HTMLInputElement,
  value: string
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/en/suite/chat/s1');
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

describe("VoiceOverFormPanel · mode 'chat'", () => {
  const INITIAL_INPUT = {
    tool: 'create-voice-over',
    prompt: 'Welcome back to the show.',
    toolParams: {
      voice: ADAM_ID,
      speed: 0.9,
      stability: 0.3,
      similarity: 0.75,
      style: 0,
      // 认不出的键跳过(不进滑杆、不进提交体)。
      bogus: 'nope',
    },
  };

  it('hydrates initialInput and hands the same-shaped input to onSubmit; no back link / dock / URL side effects', async () => {
    const onSubmit = vi.fn(async () => true);
    const onClose = vi.fn();
    const replaceState = vi.spyOn(window.history, 'replaceState');

    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={V2.slug}
        initialInput={INITIAL_INPUT}
        onSubmit={onSubmit}
        onClose={onClose}
        submitLabel="Create"
      />
    );

    // 顶栏是 h2 + ✕,没有工具页的返回钮与 dock。
    expect(container!.querySelector('h2')?.textContent).toBe(
      'Create voice-over'
    );
    expect(container!.querySelector('h1')).toBeNull();
    expect(container!.querySelector('a[aria-label="Back"]')).toBeNull();
    expect(container!.querySelector('[data-testid="stub-dock"]')).toBeNull();

    // 字段水合:台词、音色行、四根滑杆的值与读数、主钮文案与报价(v2 那档的价)。
    expect(promptBox().value).toBe(INITIAL_INPUT.prompt);
    expect(voiceRowButton(ADAM_NAME)).toBeDefined();
    expect(slider('Speed')?.value).toBe('0.9');
    expect(slider('Stability')?.value).toBe('0.3');
    expect(slider('Similarity Boost')?.value).toBe('0.75');
    expect(slider('Style Exaggeration')?.value).toBe('0');
    expect(container!.textContent).toContain('0.90');
    expect(container!.textContent).toContain('0.30');
    expect(sliders()).toHaveLength(4);
    expect(generateButton().textContent).toContain('Create');
    expect(generateButton().textContent).toContain('13');
    expect(generateButton().disabled).toBe(false);

    await act(async () => {
      generateButton().click();
    });
    await wait(0);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(input).toEqual({
      tool: 'create-voice-over',
      prompt: INITIAL_INPUT.prompt,
      toolParams: {
        voice: ADAM_ID,
        speed: 0.9,
        stability: 0.3,
        similarity: 0.75,
        style: 0,
      },
    });
    expect(meta).toEqual({
      formId: 'create-voice-over:eleven-tts-multilingual-v2',
      credits: 13,
    });

    // 拖一根滑杆 → 下一次提交体跟着变(读数也变)。
    await act(async () => {
      typeInto(slider('Speed')!, '1.1');
    });
    expect(container!.textContent).toContain('1.10');
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(2);
    const [second] = onSubmit.mock.calls[1] as unknown as [
      Record<string, unknown>,
    ];
    expect((second.toolParams as Record<string, unknown>).speed).toBeCloseTo(
      1.1
    );

    // 聊天模式:不碰 URL。
    expect(replaceState).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();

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
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={V2.slug}
        initialInput={{ tool: 'create-voice-over', prompt: 'hello' }}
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

  it('falls back to the default voice and sliders when the proposal carries no toolParams', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={V2.slug}
        initialInput={{ tool: 'create-voice-over', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    expect(voiceRowButton(DEFAULT_ELEVEN_VOICE.name)).toBeDefined();
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [input] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(input.toolParams).toEqual({
      voice: DEFAULT_ELEVEN_VOICE.id,
      speed: 1,
      stability: 0.5,
      similarity: 0.75,
      style: 0,
    });
  });

  it('switches models in place: sliders reset, a family change resets the voice, formId and price follow, no navigation', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={V2.slug}
        initialInput={INITIAL_INPUT}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );

    // Audio Model 行 → 模型选择浮层盖在面板自身。
    await act(async () => {
      modelRowButton().click();
    });
    expect(
      panelRoot().querySelector('[data-testid="stub-model-select"]')
    ).not.toBeNull();
    expect(
      panelRoot()
        .querySelector('[data-testid="stub-model-select"]')
        ?.getAttribute('data-active')
    ).toBe('eleven_multilingual_v2');

    // 选 MiniMax HD:浮层关、家族换 → 音色回 MiniMax 默认、六根滑杆回默认、价签换。
    await act(async () => {
      panelRoot()
        .querySelector<HTMLButtonElement>(
          'button[data-model-key="minimax-speech-2-8-hd"]'
        )!
        .click();
    });
    expect(
      panelRoot().querySelector('[data-testid="stub-model-select"]')
    ).toBeNull();
    expect(voiceRowButton(DEFAULT_MINIMAX_VOICE.name)).toBeDefined();
    expect(sliders()).toHaveLength(6);
    expect(slider('Speed')?.value).toBe('1');
    expect(slider('Volume')?.value).toBe('1');
    expect(slider('Pitch')?.value).toBe('0');
    expect(slider('Tone')?.value).toBe('0');
    expect(slider('Intensity')?.value).toBe('0');
    expect(slider('Timbre')?.value).toBe('0');
    expect(generateButton().textContent).toContain('89');
    // 台词原样保留。
    expect(promptBox().value).toBe(INITIAL_INPUT.prompt);
    expect(pushMock).not.toHaveBeenCalled();

    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(meta).toEqual({
      formId: 'create-voice-over:minimax-speech-2-8-hd',
      credits: 89,
    });
    expect(input.toolParams).toEqual({
      voice: DEFAULT_MINIMAX_VOICE.id,
      speed: 1,
      volume: 1,
      pitch: 0,
      tone: 0,
      intensity: 0,
      timbre: 0,
    });

    // 再切 Eleven v3:没有 Voice Control 区,提交体只带 voice(端点只有 text/voice)。
    await act(async () => {
      modelRowButton().click();
    });
    await act(async () => {
      panelRoot()
        .querySelector<HTMLButtonElement>('button[data-model-key="eleven_v3"]')!
        .click();
    });
    expect(sliders()).toHaveLength(0);
    expect(container!.textContent).not.toContain('Voice Control');
    expect(voiceRowButton(DEFAULT_ELEVEN_VOICE.name)).toBeDefined();
    expect(generateButton().textContent).toContain('21');
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [thirdInput, thirdMeta] = onSubmit.mock.calls[1] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(thirdMeta.formId).toBe('create-voice-over:eleven-v3');
    expect(thirdInput.toolParams).toEqual({ voice: DEFAULT_ELEVEN_VOICE.id });
  });

  it('mounts the voice library on the panel itself and applies the picked voice', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={V2.slug}
        initialInput={{ tool: 'create-voice-over', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      voiceRowButton(DEFAULT_ELEVEN_VOICE.name).click();
    });
    const overlay = panelRoot().querySelector(
      '[data-testid="stub-voice-library"]'
    );
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute('data-family')).toBe('eleven');
    expect(overlay?.getAttribute('data-selected')).toBe(
      DEFAULT_ELEVEN_VOICE.id
    );

    // 选一条:音色行换名,浮层**不关**(与工作台同一行为)。
    await act(async () => {
      panelRoot()
        .querySelector<HTMLButtonElement>('[data-testid="stub-pick-voice"]')!
        .click();
    });
    expect(voiceRowButton('Ninh Đôn')).toBeDefined();
    expect(
      panelRoot().querySelector('[data-testid="stub-voice-library"]')
    ).not.toBeNull();

    await act(async () => {
      panelRoot()
        .querySelector<HTMLButtonElement>('[data-testid="stub-close-voice"]')!
        .click();
    });
    expect(
      panelRoot().querySelector('[data-testid="stub-voice-library"]')
    ).toBeNull();

    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [input] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect((input.toolParams as Record<string, unknown>).voice).toBe(
      'aN7cv9yXNrfIR87bDmyD'
    );
  });

  it('accepts an unknown voice id as a saved MiniMax voice on the MiniMax family only', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={HD.slug}
        initialInput={{
          tool: 'create-voice-over',
          prompt: 'hello',
          toolParams: { voice: 'custom-voice-abc' },
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    const row = voiceRowButton('My voice');
    expect(row).toBeDefined();
    expect(row.textContent).toContain('saved voice');
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    const [input] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect((input.toolParams as Record<string, unknown>).voice).toBe(
      'custom-voice-abc'
    );
  });

  it('drops an unknown voice id on the Eleven family (falls back to the default voice)', async () => {
    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={MODELS}
        initialModelSlug={V2.slug}
        initialInput={{
          tool: 'create-voice-over',
          prompt: 'hello',
          toolParams: { voice: 'custom-voice-abc' },
        }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(voiceRowButton(DEFAULT_ELEVEN_VOICE.name)).toBeDefined();
    expect(container!.textContent).not.toContain('My voice');
  });

  it('gates Generate when the proposed model is not on the catalogue (price falls back to the tool figure)', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VoiceOverFormPanel
        mode="chat"
        tool={tool}
        models={[null, V3, HD, TURBO]}
        initialModelSlug="eleven_multilingual_v2"
        initialInput={{ tool: 'create-voice-over', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    expect(container!.textContent).toContain(
      'This model is not available right now — pick another one.'
    );
    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).toContain(String(tool.credits));
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("VoiceOverFormPanel · mode 'workbench'", () => {
  it('keeps the tool-page shape, portals overlays into the right pane and routes model picks through onModelChange', async () => {
    const onSubmit = vi.fn(async () => true);
    const onModelChange = vi.fn();
    const onOverlayChange = vi.fn();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const host = document.createElement('div');
    document.body.appendChild(host);

    const view = (submitting: boolean) => (
      <VoiceOverFormPanel
        mode="workbench"
        tool={tool}
        models={MODELS}
        initialModelSlug="eleven_multilingual_v2"
        initialVoiceId={ADAM_ID}
        submitting={submitting}
        submitError="Not enough credits — top up and try again."
        onSubmit={onSubmit}
        onClose={vi.fn()}
        onModelChange={onModelChange}
        onOverlayChange={onOverlayChange}
        overlayHost="right"
        overlayContainer={host}
      />
    );
    render(view(false));

    // 工具页形态:返回钮 + h1 + dock;宿主给的错误文案在提交条上方;`?voice=` 落到音色行。
    expect(container!.querySelector('a[aria-label="Back"]')).not.toBeNull();
    expect(container!.querySelector('h1')?.textContent).toBe(
      'Create voice-over'
    );
    expect(container!.querySelector('h2')).toBeNull();
    expect(
      container!.querySelector('[data-testid="stub-dock"]')
    ).not.toBeNull();
    expect(container!.textContent).toContain('Not enough credits');
    expect(voiceRowButton(ADAM_NAME)).toBeDefined();
    expect(sliders()).toHaveLength(4);

    // 空稿主钮禁用;打字后可点;提交体 = 工作台送进 useAudioGeneration 的那一份。
    expect(generateButton().disabled).toBe(true);
    await act(async () => {
      typeInto(promptBox(), 'hello');
    });
    expect(generateButton().disabled).toBe(false);
    await act(async () => {
      generateButton().click();
    });
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(input).toEqual({
      tool: 'create-voice-over',
      prompt: 'hello',
      toolParams: {
        voice: ADAM_ID,
        speed: 1,
        stability: 0.5,
        similarity: 0.75,
        style: 0,
      },
    });
    expect(meta).toEqual({
      formId: 'create-voice-over:eleven-tts-multilingual-v2',
      credits: 13,
    });

    // 浮层 portal 进右栏容器,而不是面板自身;开合回报宿主。
    await act(async () => {
      modelRowButton().click();
    });
    expect(onOverlayChange).toHaveBeenLastCalledWith('model');
    expect(
      host.querySelector('[data-testid="stub-model-select"]')
    ).not.toBeNull();
    expect(
      panelRoot().querySelector('[data-testid="stub-model-select"]')
    ).toBeNull();

    // 选另一档:交给宿主 router.push(URL 段即状态),面板自己**不**原地换档。
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('button[data-model-key="eleven_v3"]')!
        .click();
    });
    expect(onModelChange).toHaveBeenCalledWith('eleven_v3');
    expect(onOverlayChange).toHaveBeenLastCalledWith('none');
    expect(host.querySelector('[data-testid="stub-model-select"]')).toBeNull();
    expect(sliders()).toHaveLength(4);
    expect(generateButton().textContent).toContain('13');

    // 选当前档:不导航,只关浮层。
    await act(async () => {
      modelRowButton().click();
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          'button[data-model-key="eleven_multilingual_v2"]'
        )!
        .click();
    });
    expect(onModelChange).toHaveBeenCalledTimes(1);

    // 音色库同样落右栏。
    await act(async () => {
      voiceRowButton(ADAM_NAME).click();
    });
    expect(onOverlayChange).toHaveBeenLastCalledWith('voice');
    expect(
      host.querySelector('[data-testid="stub-voice-library"]')
    ).not.toBeNull();
    expect(
      panelRoot().querySelector('[data-testid="stub-voice-library"]')
    ).toBeNull();

    // 宿主在途态:主钮变 Generating… 并置灰。
    act(() => {
      root!.render(view(true));
    });
    expect(generateButton().textContent).toContain('Generating…');
    expect(generateButton().disabled).toBe(true);

    // 工作台模式的 URL 同步归页面(router.push),面板自己不写 history。
    expect(replaceState).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
    host.remove();
  });

  it('lands a My Voice query (?voice=&voiceName=) only on the MiniMax family', async () => {
    render(
      <VoiceOverFormPanel
        mode="workbench"
        tool={tool}
        models={MODELS}
        initialModelSlug="minimax-speech-2-8-turbo"
        initialVoiceId="custom-1"
        initialVoiceName="Studio Jack"
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    const row = voiceRowButton('Studio Jack');
    expect(row).toBeDefined();
    expect(row.textContent).toContain('saved voice');
    expect(sliders()).toHaveLength(6);
    expect(generateButton().textContent).toContain('54');
  });

  it('ignores a My Voice query on the Eleven family', async () => {
    render(
      <VoiceOverFormPanel
        mode="workbench"
        tool={tool}
        models={MODELS}
        initialModelSlug="eleven_v3"
        initialVoiceId="custom-1"
        initialVoiceName="Studio Jack"
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(container!.textContent).not.toContain('Studio Jack');
    expect(voiceRowButton(DEFAULT_ELEVEN_VOICE.name)).toBeDefined();
    expect(sliders()).toHaveLength(0);
    expect(generateButton().textContent).toContain('21');
  });
});

/**
 * 批⑩修复轮 —— 审查抓出的中危:聊天列的宿主缺省只有 480px 宽,音色库浮层的
 * tab 行折行、四枚筛选下拉落到第二行**行首**,「All Accent」右对齐的菜单
 * (min-w 150)左沿探出浮层根(overflow-hidden)~50px,被浮层根 + ori-chat-shell
 * 盖层 + SuiteShell 左栏三层 overflow-hidden 安静裁掉,「American」只剩「rican」。
 *
 * happy-dom 不排版,几何全靠桩:浮层根与 All Accent 钮各打一份 rect(数字取自
 * 480px 列的实测:内容宽 454、钮在 x 13..97),菜单还没挂上量不到,宽走原型桩
 * (150 = min-w)。这里渲染的是**真浮层**(不是上面给面板用的桩)。
 */
describe('VoiceLibraryOverlay · filter menus inside a narrow (chat-column) host', () => {
  const rect = (left: number, right: number): DOMRect =>
    ({
      left,
      right,
      top: 0,
      bottom: 32,
      width: right - left,
      height: 32,
      x: left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  const pinRect = (element: Element, value: DOMRect) =>
    Object.defineProperty(element, 'getBoundingClientRect', {
      value: () => value,
      configurable: true,
    });
  const backdrop = () =>
    container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Close filter"]'
    );
  /** 菜单 = 透明背板的下一个兄弟(与审查员的复现表达式同一条)。 */
  const menu = () => backdrop()!.nextElementSibling as HTMLElement;

  it('flips the All Accent menu to the left edge only when right-aligning it would be clipped, re-measuring on every open', async () => {
    const proto = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(() => rect(0, 150));
    try {
      render(
        <RealVoiceLibraryOverlay
          family="eleven"
          selectedId={DEFAULT_ELEVEN_VOICE.id}
          onSelect={vi.fn()}
          onClose={vi.fn()}
        />
      );
      const rootEl = container!.firstElementChild as HTMLElement;
      const accentButton = buttons().find(
        (button) => button.textContent?.trim() === 'All Accent'
      )!;
      expect(accentButton).toBeDefined();

      // 480px 列:浮层根内容宽 454,筛选组折到第二行行首,All Accent 钮在 x 13..97。
      // 右对齐 → 菜单左沿 97 − 150 = −53 < 0,会被裁 → 改左对齐。
      pinRect(rootEl, rect(0, 454));
      pinRect(accentButton, rect(13, 97));
      await act(async () => {
        accentButton.click();
      });
      expect(backdrop()).not.toBeNull();
      expect(menu().classList.contains('left-0')).toBe(true);
      expect(menu().classList.contains('right-0')).toBe(false);
      // 选项完整列出:第一项是「All Accent」本身,后面是库里去重后的口音。
      const optionLabels = Array.from(menu().querySelectorAll('button')).map(
        (option) => option.textContent
      );
      expect(optionLabels[0]).toBe('All Accent');
      expect(optionLabels).toContain('american');

      // 点透明背板关掉;拖宽到工作台那种右栏(800):同一颗钮落在行右端,
      await act(async () => {
        backdrop()!.click();
      });
      expect(backdrop()).toBeNull();
      pinRect(rootEl, rect(0, 800));
      pinRect(accentButton, rect(442, 526));
      await act(async () => {
        accentButton.click();
      });
      expect(menu().classList.contains('right-0')).toBe(true);
      expect(menu().classList.contains('left-0')).toBe(false);

      // 选一项:钮上换成该值、菜单关(抽取前的行为不变)。
      await act(async () => {
        Array.from(menu().querySelectorAll<HTMLButtonElement>('button'))
          .find((option) => option.textContent === 'american')!
          .click();
      });
      expect(backdrop()).toBeNull();
      expect(accentButton.textContent).toContain('american');

      // 再开一次(窄列几何):按当下几何重判,又翻到左对齐 —— 不是记住上一次。
      pinRect(rootEl, rect(0, 454));
      pinRect(accentButton, rect(13, 97));
      await act(async () => {
        accentButton.click();
      });
      expect(menu().classList.contains('left-0')).toBe(true);
    } finally {
      proto.mockRestore();
    }
  });

  it('keeps a menu that fits right-aligned (All Use Case at the right end of the wrapped row)', async () => {
    const proto = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(() => rect(0, 150));
    try {
      render(
        <RealVoiceLibraryOverlay
          family="minimax"
          selectedId={DEFAULT_MINIMAX_VOICE.id}
          onSelect={vi.fn()}
          onClose={vi.fn()}
        />
      );
      const rootEl = container!.firstElementChild as HTMLElement;
      pinRect(rootEl, rect(0, 800));
      // 第四枚 All Use Case 在折行后的位置(x 263..359)也放得下:359 − 150 = 209 ≥ 0。
      const useCaseButton = buttons().find(
        (button) => button.textContent?.trim() === 'All Use Case'
      )!;
      pinRect(useCaseButton, rect(263, 359));
      await act(async () => {
        useCaseButton.click();
      });
      expect(menu().classList.contains('right-0')).toBe(true);
      expect(menu().classList.contains('left-0')).toBe(false);
    } finally {
      proto.mockRestore();
    }
  });
});
