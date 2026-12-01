// @vitest-environment happy-dom
/**
 * `MusicFormPanel`(Create Music 工作台左栏抽出来的表单面板,批⑩)的两个宿主契约:
 *
 * - mode 'chat':`initialInput`(工作台提交体形状:tool / prompt / duration /
 *   imageUrl)水合进字段 → 点主钮时 `onSubmit` 收到**同形**的提交体;顶栏是
 *   h2 + ✕,没有返回钮、没有 dock;主钮文案可换、报价随 Quick Clip / Full Song
 *   两档实时变;档位由模型段或 `duration` 键反推;我们自己追加在提示词尾部的
 * - mode 'workbench'(不接 initialInput):返回钮 + h1 + dock、宿主的 submitError /
 *   submitting 落在提交条上、浮层 portal 进右栏容器、切档回报 onModeChange ——
 *   与抽取前的 MusicWorkbench 同一条路。
 *
 * 两种模式下面板自己都**不打网络**:这里的 fetch 是「一被调用就抛」的桩,并且
 * 每个用例结束核一次调用数为 0 —— 提交总线归宿主,面板里任何一次请求都可能是
 * 真扣积分的那一次。
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MusicFormPanelHandle } from '@/shared/blocks/audio-suite/music-form-panel';
import type { AudioToolModel } from '@/shared/models/audio-catalog';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({
    children,
    ...rest
  }: {
    children: React.ReactNode;
    href?: string;
    'aria-label'?: string;
  }) => (
    <a aria-label={rest['aria-label']} href={rest.href}>
      {children}
    </a>
  ),
}));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- 测试桩,不走优化管线
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    info: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  }),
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
// 来源面板有自己的测试;这里只管面板把它**挂在了哪里**(见 overlay 用例)。
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-reference-picker" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav data-testid="stub-dock" />,
}));

const { MusicFormPanel, decomposeMusicPrompt, musicPromptFor } = await import(
  '@/shared/blocks/audio-suite/music-form-panel'
);
const { audioToolBySlug } = await import('@/shared/blocks/audio-suite/data');

const tool = audioToolBySlug('create-music')!;

/** Quick Clip 档。价故意与 data.ts 的兜底 25 不同,好分清价签来自哪一处。 */
const QUICK: AudioToolModel = {
  slug: 'lyria3',
  name: 'Lyria 3',
  credits: 30,
  unit: 'job',
};
/** Full Song 档。 */
const FULL: AudioToolModel = {
  slug: 'cassette-music-full',
  name: 'Cassette Music',
  credits: 40,
  unit: 'job',
};

const REF_URL = 'https://media.test/refs/cover.png';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const fetchMock = vi.fn(async () => {
  throw new Error('panel must not fetch');
});

/** 面板契约里的 onSubmit 形状;带签名的 mock 才能读回 `mock.calls[n][0]`。 */
type SubmitHandler = (
  input: Record<string, unknown>,
  meta: { formId: string; credits: number }
) => Promise<boolean>;
const submitMock = (accepted: boolean) =>
  vi.fn<SubmitHandler>(async () => accepted);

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

const click = (element: HTMLElement) =>
  act(async () => {
    element.click();
  });

const buttons = () =>
  Array.from(container!.querySelectorAll<HTMLButtonElement>('button'));
/** 粘底 Generate 条里那颗主钮(GenerateBar 是唯一的 sticky 盒)。 */
const generateButton = () =>
  container!.querySelector<HTMLButtonElement>('div.sticky button')!;
const promptBox = () =>
  container!.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Song description"]'
  )!;
/** 双模式 tab(`Quick Clip30s` / `Full Song~3 min`,hint 是同一颗钮里的 span)。 */
const modeTab = (label: string) =>
  buttons().find((button) => button.textContent?.startsWith(label))!;
const switchFor = (label: string) =>
  container!.querySelector<HTMLButtonElement>(
    `button[role="switch"][aria-label="${label}"]`
  );
const referenceCard = () =>
  buttons().find((button) =>
    button.textContent?.includes('Add visual references')
  )!;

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

describe("MusicFormPanel · mode 'chat'", () => {
  it('hydrates a Full Song proposal and hands the same-shaped body to onSubmit; no back link / dock; ✕ closes', async () => {
    const INITIAL_INPUT = {
      tool: 'create-music',
      prompt: 'a slow piano nocturne over rain',
      duration: 95,
      imageUrl: REF_URL,
    };
    const onSubmit = submitMock(true);
    const onClose = vi.fn();

    render(
      <MusicFormPanel
        mode="chat"
        tool={tool}
        model={QUICK}
        fullModel={FULL}
        initialModelSlug={FULL.slug}
        initialInput={INITIAL_INPUT}
        onSubmit={onSubmit}
        onClose={onClose}
        submitLabel="Create"
      />
    );

    // 顶栏是 h2 + ✕,没有工具页的返回钮、h1 与 dock。
    expect(container!.querySelector('h2')?.textContent).toBe('Create Music');
    expect(container!.querySelector('h1')).toBeNull();
    expect(container!.querySelector('a[aria-label="Back"]')).toBeNull();
    expect(container!.querySelector('[data-testid="stub-dock"]')).toBeNull();

    // 模型段 → Full Song 档;duration 95 → Duration 的 Auto 关掉、读数 1:35。
    expect(modeTab('Full Song').getAttribute('aria-pressed')).toBe('true');
    expect(modeTab('Quick Clip').getAttribute('aria-pressed')).toBe('false');
    expect(switchFor('Duration auto')?.getAttribute('aria-checked')).toBe(
      'false'
    );
    expect(container!.textContent).toContain('1:35');
    // prompt、参考图计数、主钮文案与报价(Full 档 40 分)。
    expect(promptBox().value).toBe(INITIAL_INPUT.prompt);
    expect(container!.textContent).toContain('1/10');
    expect(generateButton().textContent).toContain('Create');
    expect(generateButton().textContent).toContain('40');
    expect(generateButton().disabled).toBe(false);

    await click(generateButton());
    await wait(0);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [input, meta] = onSubmit.mock.calls[0]!;
    expect(input).toEqual(INITIAL_INPUT);
    expect(meta).toEqual({
      formId: 'create-music:cassette-music-full',
      credits: 40,
    });

    // Duration 的 Auto 重新打开 → 读数消失、提交送满档 180。
    await click(switchFor('Duration auto')!);
    expect(container!.textContent).not.toContain('1:35');
    await click(generateButton());
    await wait(0);
    expect(onSubmit.mock.calls[1]?.[0]).toEqual({
      ...INITIAL_INPUT,
      duration: 180,
    });

    // 右上 ✕ = onClose。
    await click(
      container!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lands on Quick Clip, omits duration for that tier and re-prices live when the tab changes', async () => {
    const onSubmit = submitMock(true);
    render(
      <MusicFormPanel
        mode="chat"
        tool={tool}
        model={QUICK}
        fullModel={FULL}
        initialModelSlug={QUICK.slug}
        initialInput={{ tool: 'create-music', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );

    expect(modeTab('Quick Clip').getAttribute('aria-pressed')).toBe('true');
    // Quick 档没有 Duration 行(Lyria 固定 30s)。
    expect(switchFor('Duration auto')).toBeNull();
    expect(generateButton().textContent).toContain('Generate');
    expect(generateButton().textContent).toContain('30');

    await click(generateButton());
    await wait(0);
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      tool: 'create-music',
      prompt: 'hello',
    });
    expect(onSubmit.mock.calls[0]?.[1]).toEqual({
      formId: 'create-music:lyria3',
      credits: 30,
    });

    // 切到 Full Song:报价实时换成 40、Duration 行(Auto 开)出现、提交带 180。
    await click(modeTab('Full Song'));
    expect(generateButton().textContent).toContain('40');
    expect(switchFor('Duration auto')?.getAttribute('aria-checked')).toBe(
      'true'
    );
    await click(generateButton());
    await wait(0);
    expect(onSubmit.mock.calls[1]?.[0]).toEqual({
      tool: 'create-music',
      prompt: 'hello',
      duration: 180,
    });
    expect(onSubmit.mock.calls[1]?.[1]).toEqual({
      formId: 'create-music:cassette-music-full',
      credits: 40,
    });
  });

  it('infers the tier from the duration key when no model slug is given and peels our own prompt suffixes back into the controls', async () => {
    const COMPOSED =
      'Mellow beat with brushed drums. Instrumental only, no vocals. Tempo around 90 BPM. Overall feel: high energy and intense. In the key of F# minor.';
    const onSubmit = submitMock(true);
    render(
      <MusicFormPanel
        mode="chat"
        tool={tool}
        model={QUICK}
        fullModel={FULL}
        initialInput={{ tool: 'create-music', prompt: COMPOSED, duration: 180 }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );

    // 带 duration 的提交体只可能来自 Full Song;满档 180 = Auto。
    expect(modeTab('Full Song').getAttribute('aria-pressed')).toBe('true');
    expect(switchFor('Duration auto')?.getAttribute('aria-checked')).toBe(
      'true'
    );

    // 输入框只剩用户的稿子;四个控件按尾句点亮。
    expect(promptBox().value).toBe('Mellow beat with brushed drums.');
    expect(switchFor('Instrumental')?.getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(switchFor('BPM auto')?.getAttribute('aria-checked')).toBe('false');
    expect(switchFor('Intensity auto')?.getAttribute('aria-checked')).toBe(
      'false'
    );
    expect(switchFor('Key auto')?.getAttribute('aria-checked')).toBe('false');
    expect(
      container!.querySelector<HTMLInputElement>(
        'input[type="range"][aria-label="BPM"]'
      )?.value
    ).toBe('90');
    expect(
      container!.querySelector<HTMLInputElement>(
        'input[type="range"][aria-label="Intensity"]'
      )?.value
    ).toBe('9');
    expect(
      buttons()
        .find((button) => button.textContent === 'F#')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      buttons()
        .find((button) => button.textContent === 'Minor')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    expect(container!.textContent).toContain('F# minor');

    await click(generateButton());
    await wait(0);
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      tool: 'create-music',
      prompt: COMPOSED,
      duration: 180,
    });
  });

  it('keeps the panel open when the host rejects the submission', async () => {
    const onSubmit = submitMock(false);
    render(
      <MusicFormPanel
        mode="chat"
        tool={tool}
        model={QUICK}
        fullModel={FULL}
        initialModelSlug={QUICK.slug}
        initialInput={{ tool: 'create-music', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    await click(generateButton());
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // 面板还在、主钮回到可点态(不是「Generating…」卡死)。
    expect(generateButton().disabled).toBe(false);
    expect(generateButton().textContent).toContain('Generate');
    expect(promptBox().value).toBe('hello');
  });

  it("mounts overlays on the panel itself when overlayHost is 'self'", async () => {
    render(
      <MusicFormPanel
        mode="chat"
        tool={tool}
        model={QUICK}
        fullModel={FULL}
        onSubmit={submitMock(true)}
        onClose={vi.fn()}
      />
    );
    await click(referenceCard());
    const panel = container!.querySelector('[data-testid="music-form-panel"]')!;
    expect(
      panel.querySelector('[data-testid="stub-reference-picker"]')
    ).not.toBeNull();
  });
});

describe('musicPromptFor ↔ decomposeMusicPrompt', () => {
  it('only peels our exact sentences and round-trips byte for byte', () => {
    // Ori 的自由句不是我们的句式,原样留在稿子里。
    const free = 'Lo-fi beat at 90 BPM, in the key of C';
    expect(decomposeMusicPrompt(free)).toEqual({ prompt: free });
    // 面上没有的音名(E#)不是我们拼的,同样不拆。
    const foreign = 'Warm pad. In the key of E# major.';
    expect(decomposeMusicPrompt(foreign)).toEqual({ prompt: foreign });

    const controls = {
      instrumental: true,
      auto: { bpm: false, intensity: false, key: false },
      bpm: 128,
      intensity: 3,
      songKey: 'A#',
      keyMode: 'Major' as const,
    };
    const composed = musicPromptFor({ prompt: 'x', ...controls });
    const parsed = decomposeMusicPrompt(composed);
    // Intensity 是三档有损翻译:3 → calm 档 → 拆回中点 2。
    expect(parsed).toEqual({
      prompt: 'x',
      instrumental: true,
      bpm: 128,
      intensity: 2,
      songKey: 'A#',
      keyMode: 'Major',
    });
    expect(
      musicPromptFor({
        prompt: parsed.prompt,
        instrumental: parsed.instrumental ?? false,
        auto: { bpm: false, intensity: false, key: false },
        bpm: parsed.bpm!,
        intensity: parsed.intensity!,
        songKey: parsed.songKey!,
        keyMode: parsed.keyMode ?? null,
      })
    ).toBe(composed);
  });
});

describe("MusicFormPanel · mode 'workbench'", () => {
  it('renders the tool-page chrome, reports the tier, mirrors host error state, submits through onSubmit and portals overlays into the right pane', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onSubmit = submitMock(true);
    const onModeChange = vi.fn();
    const panelRef = createRef<MusicFormPanelHandle>();

    render(
      <MusicFormPanel
        mode="workbench"
        tool={tool}
        model={QUICK}
        fullModel={FULL}
        onSubmit={onSubmit}
        onClose={vi.fn()}
        onModeChange={onModeChange}
        submitError="Not enough credits — top up and try again."
        overlayHost="right"
        overlayContainer={host}
        panelRef={panelRef}
      />
    );

    // 工具页形态:返回钮 + h1 + dock;没有 ✕;宿主给的错误文案在提交条上方。
    expect(container!.querySelector('a[aria-label="Back"]')).not.toBeNull();
    expect(container!.querySelector('h1')?.textContent).toBe('Create Music');
    expect(container!.querySelector('h2')).toBeNull();
    expect(container!.querySelector('button[aria-label="Close"]')).toBeNull();
    expect(
      container!.querySelector('[data-testid="stub-dock"]')
    ).not.toBeNull();
    expect(container!.textContent).toContain('Not enough credits');
    expect(onModeChange).toHaveBeenCalledWith('quick');

    // 空稿禁用;点风格胶囊整篇替换 → 可点 → 提交体是 Quick 档的形状(无 duration)。
    expect(generateButton().disabled).toBe(true);
    await click(
      container!.querySelector<HTMLButtonElement>('button[title="Pop"]')!
    );
    expect(generateButton().disabled).toBe(false);
    await click(generateButton());
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [input, meta] = onSubmit.mock.calls[0]!;
    expect(input).toEqual({
      tool: 'create-music',
      prompt: expect.stringContaining('Bright modern pop'),
    });
    expect(meta).toEqual({ formId: 'create-music:lyria3', credits: 30 });

    // 浮层 portal 进右栏容器,而不是面板自身。
    await click(referenceCard());
    expect(
      host.querySelector('[data-testid="stub-reference-picker"]')
    ).not.toBeNull();
    expect(
      container!.querySelector('[data-testid="stub-reference-picker"]')
    ).toBeNull();

    // 句柄:灌一份提交体 = 与 initialInput 同一套落位(含档位回报)。
    await act(async () => {
      panelRef.current!.applyInput({
        tool: 'create-music',
        prompt: 'from handle',
        duration: 60,
      });
    });
    expect(promptBox().value).toBe('from handle');
    expect(modeTab('Full Song').getAttribute('aria-pressed')).toBe('true');
    expect(onModeChange).toHaveBeenLastCalledWith('full');
    expect(container!.textContent).toContain('1:00');

    host.remove();
  });

  it('gates Generate while the host is in flight and when the tier has no live model', async () => {
    render(
      <MusicFormPanel
        mode="workbench"
        tool={tool}
        model={null}
        fullModel={FULL}
        onSubmit={submitMock(true)}
        onClose={vi.fn()}
        submitting
      />
    );
    // Quick 档未上架:它的 tab 自己灰掉,面上如实说一句,价签回落 data.ts 兜底 25。
    expect(modeTab('Quick Clip').disabled).toBe(true);
    expect(modeTab('Full Song').disabled).toBe(false);
    expect(container!.textContent).toContain(
      'This tool is not available right now'
    );
    expect(generateButton().textContent).toContain('25');
    // 宿主在途:主钮禁用且写 Generating…。
    expect(generateButton().disabled).toBe(true);
    expect(generateButton().textContent).toContain('Generating…');

    await click(modeTab('Full Song'));
    expect(container!.textContent).not.toContain(
      'This tool is not available right now'
    );
    expect(generateButton().textContent).toContain('40');
  });
});
