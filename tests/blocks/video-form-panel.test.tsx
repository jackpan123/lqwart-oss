// @vitest-environment jsdom
/**
 * `VideoFormPanel`(视频工作台左栏抽出来的表单面板,批⑩)的两个宿主契约:
 *
 * - mode 'chat':`initialInput`(工作台提交体形状)水合进字段 → 点主钮时
 *   `onSubmit` 收到**同形**的提交体;不碰 URL、不吃 handoff、不渲染 dock;
 *   顶栏是 h2 + ✕;主钮文案可换;**不摆数量步进器**(一张提案 = 一单,主钮
 *   ✦ 就是交给宿主那一单的价);Frame to Video(animate-video)是同一块面板,
 *   起止帧从 imageUrls 落位;`initialModelSlug` 可以是 Mode 卡第二档的影子 slug
 *   (wan-3.0-prime → 父条 + Prime,提交打影子 formId、价签按影子条);提案的
 *   模型不在池里时**不静默换成池首**,而是顶栏 + 一句 role=alert。
 * - mode 'workbench'(不接 initialInput):handoff 消费(prompt + 模型路由段
 *   同步 + 右栏视图请求)、返回钮 + h1 + dock、浮层 portal 回右栏、提交批交给
 *   `onSubmitBatch`(N 条 = N 单、幂等键槽位 = 批内下标)—— 与抽取前的
 *   VideoWorkbench 同一条路。
 *
 * 两种模式下面板自己都**不打网络**:这里的 fetch 是「一被调用就抛」的桩,并且
 * 每个用例结束核一次调用数为 0 —— 提交总线归宿主,面板里任何一次请求都可能是
 * 真扣积分的那一次。
 */
import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    children,
    ...rest
  }: {
    children: ReactNode;
    href?: string;
    'aria-label'?: string;
  }) => (
    <a aria-label={rest['aria-label']} href={rest.href}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'video-form-panel-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

// 浮层与弹层各有自己的测试;这里只管面板把它们**挂在了哪里**(见 overlay 用例)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ open }: { open: boolean }) =>
    open ? <div data-testid="stub-model-selector" /> : null,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav data-testid="stub-dock" />,
}));
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: ({
    open,
    onClose,
    onPick,
  }: {
    open: boolean;
    onClose: () => void;
    onPick: (src: string) => void;
  }) =>
    open ? (
      <div data-testid="stub-history">
        <button onClick={() => onPick('https://media.test/frames/start.png')}>
          Pick start image
        </button>
        <button onClick={() => onPick('https://media.test/frames/end.png')}>
          Pick end image
        </button>
        <button onClick={onClose}>Close frame picker</button>
      </div>
    ) : null,
}));
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));
/*
 * Brand Kit 弹框换成一颗假钮:点了就按「logo + 一张 asset + 色值开关」回报选择态
 * (弹框本体的用例在 tests/image-suite/brand-kit-panel.test.tsx)。
 */
vi.mock('@/shared/blocks/image-suite/brand-kit-panel', () => ({
  BrandKitPanel: ({
    open,
    modelLabel,
    onChange,
  }: {
    open: boolean;
    modelLabel?: string;
    onChange: (selection: unknown, kit: unknown) => void;
  }) =>
    open ? (
      <button
        type="button"
        data-testid="stub-brand-kit-pick"
        data-model-label={modelLabel}
        onClick={() =>
          onChange(
            {
              kitId: 'kit3',
              applyColors: true,
              applyRules: false,
              typographyId: null,
              logoId: 'l1',
              logoPosition: 'auto',
              assetIds: ['i1'],
              styleRefIds: [],
            },
            {
              id: 'kit3',
              name: 'Brand kit 3',
              description: null,
              coverUrl: null,
              items: [
                {
                  id: 'c1',
                  slot: 'color',
                  url: null,
                  value: '#FF3BCD',
                  label: null,
                  assetId: null,
                },
                {
                  id: 'l1',
                  slot: 'logo',
                  url: 'https://media.test/brand/logo.png',
                  value: null,
                  label: null,
                  assetId: 'a1',
                },
                {
                  id: 'i1',
                  slot: 'image',
                  url: 'https://media.test/brand/asset-1.png',
                  value: null,
                  label: null,
                  assetId: 'a2',
                },
              ],
            }
          )
        }
      >
        stub pick
      </button>
    ) : null,
}));
// TipTap 在 jsdom 里没有可靠的「打字」入口;提示词框换成一根 textarea,契约(value/onChange)不变。
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    ariaLabel,
    referenceMentions,
  }: {
    value: string;
    onChange: (next: string) => void;
    ariaLabel?: string;
    referenceMentions?: { options: { label: string; kind: string }[] };
  }) => (
    <textarea
      aria-label={ariaLabel ?? 'Prompt'}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      // `@` 候选:只看面板给了哪些标签,胶囊本体在 prompt-reference-mention 测试里
      data-mentions={
        referenceMentions
          ? referenceMentions.options.map((option) => option.label).join(',')
          : undefined
      }
    />
  ),
}));

// 宿主(VideoWorkbench)那组用例只看提交总线:外壳 / 资产库 / 在途格换成透明桩。
vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: ReactNode; right: ReactNode }) => (
    <div>
      <main>{left}</main>
      <aside>{right}</aside>
    </div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: ({ leadingCells }: { leadingCells?: ReactNode[] }) => (
    <div data-testid="asset-library">{leadingCells}</div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  LiveGenerationCell: ({ jobId }: { jobId: string }) => (
    <div data-testid="live-cell" data-job={jobId} />
  ),
  FailedGenerationCell: ({ onRetry }: { onRetry: () => void }) => (
    <button type="button" onClick={onRetry}>
      Recreate
    </button>
  ),
}));

/*
 * jsdom 在 node 26 下没有 window.localStorage(node 自带的 localStorage 实验
 * 实现把它顶掉了,值是 undefined):补一对内存 Storage(与 creation-form-panel
 * 测试同款),草稿 / 模型记忆 / handoff 的读写语义照原样走。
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

const { VideoFormPanel } = await import(
  '@/shared/blocks/video-suite/video-form-panel'
);
const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const REF_URL = 'https://media.test/refs/cat.png';
const START_URL = 'https://media.test/frames/start.png';
const END_URL = 'https://media.test/frames/end.png';
const HANDOFF_KEY = 'suite:handoff';

/** t2v 池的一条(unit='second':价签 = 每秒积分 × 所选时长)。 */
const SEEDANCE = {
  slug: 'seedance-2.5',
  name: 'Seedance 2.5',
  credits: 10,
  unit: 'second',
  routeSlug: 'byte-plus-seedance-2-5',
  tagline: 'x',
  durations: [5, 8],
  resolutions: ['720p', '1080p'],
  t2vAspectRatios: ['16:9', '9:16'],
  audio: true,
  order: 1,
};

/** 带 Mode 卡(Standard|Prime)的那条 —— fieldsByModel 变体,与真配置同名。 */
const WAN = {
  slug: 'wan-3.0',
  name: 'Wan 3.0',
  credits: 89,
  unit: 'second',
  routeSlug: 'wan3-0',
  tagline: 'x',
  durations: [5, 2, 3, 4],
  resolutions: ['480p', '720p', '1080p'],
  t2vAspectRatios: ['16:9', '9:16'],
  audio: true,
  order: 0,
  pro: { slug: 'wan-3.0-prime', credits: 107, unit: 'second' },
};

/**
 * Mode 卡影子档样本(LQW-302 起替代下架的 wan-3.0):主条 Fast 195 分/秒、
 * Pro 影子条 266 分/秒(0069)。
 */
const LTX = {
  slug: 'ltx-2.5',
  name: 'LTX 2.5',
  credits: 195,
  unit: 'second',
  routeSlug: 'ltx2-5',
  tagline: 'x',
  durations: [6, 8, 10],
  resolutions: ['1080p', '720p'],
  t2vAspectRatios: ['16:9', '9:16'],
  audio: false,
  order: 1,
  pro: { slug: 'ltx-2.5-pro', credits: 266, unit: 'second' },
};

/** i2v 池的一条(起止帧双格;没登记 i2vAspectRatios → 不摆画幅节)。 */
const KLING = {
  slug: 'kling-3-omni',
  name: 'Kling 3.0 Omni',
  credits: 7,
  unit: 'second',
  routeSlug: 'kling-3-omni',
  tagline: 'x',
  durations: [5, 10],
  resolutions: ['720p', '1080p'],
  t2vAspectRatios: ['16:9'],
  audio: true,
  order: 0,
};

const CREATE_VIDEO = videoToolBySlug('create-video')!;
const ANIMATE_VIDEO = videoToolBySlug('animate-video')!;

const fetchMock = vi.fn(async () => {
  throw new Error('panel must not fetch');
});

/** 单提交钮:文案 `Generate`(或宿主换的 submitLabel)/ 在途 `Generating…`。 */
const generateButton = (label = 'Generate') =>
  screen
    .getAllByRole('button')
    .find((node) =>
      new RegExp(`^(${label}|Generating)`).test(node.textContent ?? '')
    ) as HTMLButtonElement;
/**
 * 提示词框的无障碍名:有参考区时是 `Prompt`;t2v 模型不声明 `referenceVideo`
 * 时参考区整块摘掉,标题「Describe your video」交给提示词框(#611 / LQW-67)。
 */
const PROMPT_NAME = /^(Prompt|Describe your video)$/;
const promptBox = () =>
  screen.getByRole('textbox', { name: PROMPT_NAME }) as HTMLTextAreaElement;
const modelCardButton = () =>
  screen
    .getAllByRole('button')
    .find((node) =>
      Array.from(node.querySelectorAll('span')).some(
        (span) => span.textContent === 'Model'
      )
    )!;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  window.sessionStorage.clear();
  // 草稿与模型记忆住 localStorage:用例之间清干净,免得上一条打的字冒进下一条。
  window.localStorage.clear();
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  cleanup();
  vi.unstubAllGlobals();
});

describe("VideoFormPanel · mode 'chat'", () => {
  /*
   * 带参考图的 t2v 单只有声明了 `referenceVideo` 的模型才收(#456 加的闸,与
   * video-forms 的提交契约同一条规则),所以这条桩要挂上支持声明;参考档的
   * 分辨率枚举是 720p/480p,输入也得落在里面,不然面板会把 1080p 掰回来、
   * 回传的 input 就不再等于 initialInput。
   */
  const SEEDANCE_WITH_REFS = {
    ...SEEDANCE,
    referenceVideo: { maxImages: 9, resolutions: ['720p', '480p'] },
  };
  const INITIAL_INPUT = {
    tool: 'create-video',
    prompt: 'a cat on a Lisbon rooftop at dusk',
    imageUrls: [REF_URL],
    duration: 8,
    resolution: '720p',
    aspectRatio: '9:16',
    generateAudio: false,
  };

  it('hydrates initialInput and hands the same-shaped input to onSubmit; no URL / handoff / dock side effects', async () => {
    const onSubmit = vi.fn(async () => true);
    const onClose = vi.fn();

    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_WITH_REFS, WAN] as never}
        initialModelSlug={SEEDANCE.slug}
        initialInput={INITIAL_INPUT}
        onSubmit={onSubmit}
        onClose={onClose}
        submitLabel="Create"
      />
    );

    // 顶栏是 h2 + ✕,没有工具页的返回钮与 dock。
    expect(container.querySelector('h2')?.textContent).toBe('Create Video');
    expect(container.querySelector('a[aria-label="Go back"]')).toBeNull();
    expect(screen.queryByTestId('stub-dock')).toBeNull();
    // Chat shares the current form, without page-level tool navigation.
    expect(screen.queryByText('Text with Reference')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Switch tool' })).toBeNull();

    // 字段水合:prompt、Output 卡三节(9:16 | 1080p | 8s)、主钮文案与报价
    // (10 分/秒 × 8s = 80,条数 1)。
    expect(promptBox().value).toBe(INITIAL_INPUT.prompt);
    expect(container.textContent).toContain('9:16 | 720p | 8s');
    expect(generateButton('Create').textContent).toContain('Create');
    expect(generateButton('Create').textContent).toContain('80');

    fireEvent.click(generateButton('Create'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number; slug: string; key: string },
    ];
    expect(input).toEqual(INITIAL_INPUT);
    expect(meta.formId).toBe('create-video:seedance-2.5');
    expect(meta.slug).toBe(SEEDANCE.slug);
    expect(meta.key).toBe('0');
    expect(meta.credits).toBe(80);

    await waitFor(() =>
      expect(generateButton('Create').textContent).toContain('Create')
    );
    expect(generateButton('Create').disabled).toBe(false);

    // 聊天模式:不碰 URL、不吃 sessionStorage 里的包裹。
    expect(window.history.replaceState).not.toHaveBeenCalled();

    // 右上 ✕ = onClose。
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('has no count stepper in chat mode: one proposal = one order, and the button quotes exactly that order', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        initialModelSlug={SEEDANCE.slug}
        initialInput={{ tool: 'create-video', prompt: 'hello', duration: 5 }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    /*
     * data.ts 的 create-video 面本身登记了步进器(count [1, 8]),但聊天宿主只能
     * PATCH 同一 proposalId 再 confirm **一次** —— 步进器在这里是假的:此前它照常
     * 渲染、主钮写 单价×N、实际只发首单(审查 medium)。现在聊天模式不摆它,
     * 主钮 ✦ = 5s × 10 = 50 = 交给宿主那一单的价。
     */
    expect(CREATE_VIDEO.count).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Increase video count' })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Decrease video count' })
    ).toBeNull();
    expect(generateButton().textContent).toContain('50');

    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { credits: number; key: string },
    ];
    expect(meta.credits).toBe(50);
    expect(meta.key).toBe('0');
    // 提交体不带条数(N 条 = N 个 job,视频端点不认 count)。
    expect(input).not.toHaveProperty('count');
  });

  it('opens on the parent model at the Pro tier when initialModelSlug is a pro shadow slug', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE, LTX] as never}
        // agent 的目录里 ltx-2.5-pro 是独立条目(影子表单),池里只有父条。
        initialModelSlug="ltx-2.5-pro"
        initialInput={{
          tool: 'create-video',
          prompt: 'x',
          duration: 6,
          resolution: '1080p',
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    // 认不出影子 slug 会回落池首 Seedance;这里必须落在 LTX 2.5 的 Pro 档。
    expect(modelCardButton().textContent).toContain('LTX 2.5');
    expect(screen.getByText('Mode')).toBeTruthy();
    expect(screen.getByText('Pro')).toBeTruthy();
    // 影子条 266 分/秒 × 6s = 1596(主条 Fast 是 195 × 6 = 1170)。
    expect(generateButton().textContent).toContain('1596');

    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number; slug: string },
    ];
    expect(meta.formId).toBe('create-video:ltx-2.5-pro');
    expect(meta.slug).toBe('ltx-2.5-pro');
    expect(meta.credits).toBe(1596);
    expect(input).toMatchObject({
      tool: 'create-video',
      prompt: 'x',
      duration: 6,
      resolution: '1080p',
      toolParams: { videoMode: 'pro' },
    });
  });

  it("lands on the same Pro tier when the host passes the parent slug + toolParams.videoMode = 'pro'", async () => {
    /*
     * ori-settings-panels 的 resolveInitialModel/proTierInput 把影子提案映射成
     * 「父条 slug + toolParams.videoMode='pro'」再喂进来 —— 与上一例殊途同归,
     * 两条路都必须落到影子 formId 与影子价。
     */
    const onSubmit = vi.fn(async () => true);
    render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE, LTX] as never}
        initialModelSlug="ltx-2.5"
        initialInput={{
          tool: 'create-video',
          prompt: 'x',
          duration: 6,
          toolParams: { videoMode: 'pro' },
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    expect(modelCardButton().textContent).toContain('LTX 2.5');
    expect(screen.getByText('Pro')).toBeTruthy();
    expect(generateButton().textContent).toContain('1596');
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(meta.formId).toBe('create-video:ltx-2.5-pro');
    expect(meta.credits).toBe(1596);
  });

  it("refuses to open on another model when the proposal's model is not in the pool", () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn(async () => true);
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE, WAN] as never}
        // 宿主认不出提案的模型(下架 / 没映射)→ 传 undefined。
        initialModelSlug={undefined}
        initialInput={{ tool: 'create-video', prompt: 'x', duration: 5 }}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );
    // 此前静默回落池首(Seedance 2.5 @ 50)并照常可提交 —— 卡上写 A 打出去是 B。
    expect(container.querySelector('h2')?.textContent).toBe('Create Video');
    expect(screen.getByRole('alert').textContent).toBe(
      "This generation's model isn't available here."
    );
    expect(screen.queryByRole('textbox', { name: PROMPT_NAME })).toBeNull();
    expect(generateButton()).toBeUndefined();
    expect(onSubmit).not.toHaveBeenCalled();
    // ✕ 仍可关。
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still opens the form on an empty pool (nothing to switch to; Generate stays gated)', () => {
    render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[]}
        initialModelSlug={undefined}
        initialInput={{ tool: 'create-video', prompt: 'x' }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    // 空供给 = 目录取不到:表照常摆(与图片面板同款),只是提交闸关着。
    expect(screen.queryByRole('alert')).toBeNull();
    expect(promptBox().value).toBe('x');
    expect(generateButton().disabled).toBe(true);
    expect(screen.getByText("This model isn't available yet.")).toBeTruthy();
  });

  it('is the same panel for Frame to Video: imageUrls hydrate the start/end frames and round-trip', async () => {
    const onSubmit = vi.fn(async () => true);
    const INPUT = {
      tool: 'animate-video',
      prompt: 'the cat stretches and yawns',
      imageUrls: [START_URL, END_URL],
      duration: 10,
      resolution: '720p',
      generateAudio: true,
    };
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[KLING] as never}
        initialModelSlug={KLING.slug}
        initialInput={INPUT}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    expect(container.querySelector('h2')?.textContent).toBe('Frame to Video');
    // 两帧都落进了双格(空态文案消失、两张图在)。
    expect(container.querySelector(`img[src="${START_URL}"]`)).not.toBeNull();
    expect(container.querySelector(`img[src="${END_URL}"]`)).not.toBeNull();
    // 7 分/秒 × 10s。
    expect(generateButton().textContent).toContain('70');

    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { formId: string; credits: number },
    ];
    expect(input).toEqual(INPUT);
    expect(meta.formId).toBe('animate-video:kling-3-omni');
    expect(meta.credits).toBe(70);
  });

  it('keeps the panel open when the host rejects the submission', async () => {
    const onSubmit = vi.fn(async () => false);
    render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        initialModelSlug={SEEDANCE.slug}
        initialInput={{ tool: 'create-video', prompt: 'hello' }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    // 面板还在、主钮回到可点态(不是「Generating…」卡死,也不进冷却)。
    await waitFor(() =>
      expect(generateButton().textContent).toContain('Generate')
    );
    expect(generateButton().disabled).toBe(false);
    expect(promptBox().value).toBe('hello');
  });

  it("mounts overlays on the panel itself when overlayHost is 'self'", () => {
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(modelCardButton());
    const panel = container.querySelector('[data-testid="video-form-panel"]')!;
    expect(
      panel.querySelector('[data-testid="stub-model-selector"]')
    ).not.toBeNull();
  });
});

describe("VideoFormPanel · mode 'workbench'", () => {
  it('consumes the handoff (prompt + model route segment + view), renders back link / h1 / dock, portals overlays to the right column and submits through onSubmitBatch', async () => {
    window.sessionStorage.setItem(
      HANDOFF_KEY,
      JSON.stringify({
        tool: 'create-video',
        prompt: 'remembered prompt',
        modelRouteSlug: 'wan3-0',
        view: 'templates',
        at: Date.now(),
      })
    );
    const onSubmitBatch = vi.fn(async () => ({ submittedAny: true }));
    const onSubmit = vi.fn(async () => true);
    const onRequestedView = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);

    const { container } = render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[SEEDANCE, WAN] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={onSubmit}
        onSubmitBatch={onSubmitBatch}
        onRequestedView={onRequestedView}
        onClose={vi.fn()}
        overlayHost="right"
        overlayContainer={host}
      />
    );

    // 工具页形态:返回钮 + h1 + dock。
    expect(screen.getByRole('button', { name: 'Switch tool' })).toBeTruthy();
    expect(container.querySelector('h1')?.textContent).toBe('Create Video');
    expect(screen.getByTestId('stub-dock')).toBeTruthy();

    // handoff 消费:prompt 回填、想要的模型在真池里 → 换段(不整页导航)、
    // 右栏视图请求上报。
    expect(promptBox().value).toBe('remembered prompt');
    // LQW-265:挂载期改址走 replaceUrlKeepingRouterState,defer 到 setTimeout(0) 之后,
    // 且第一参是保留原 state 的对象,不再是 null。
    await waitFor(() =>
      expect(window.history.replaceState).toHaveBeenCalledWith(
        expect.any(Object),
        '',
        '/suite/create-video/wan3-0'
      )
    );
    expect(modelCardButton().textContent).toContain('Wan 3.0');
    expect(onRequestedView).toHaveBeenCalledWith('templates');
    // 包裹取出即删。
    expect(window.sessionStorage.getItem(HANDOFF_KEY)).toBeNull();

    // 浮层 portal 进右栏容器,而不是面板自身。
    fireEvent.click(modelCardButton());
    expect(
      host.querySelector('[data-testid="stub-model-selector"]')
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="stub-model-selector"]')
    ).toBeNull();

    // 条数加到 2 → 两单同一份 input、幂等键槽位 = 批内下标;meta.credits 是总价
    // (wan-3.0 Standard:89 × 5s × 2 = 890)。
    fireEvent.click(
      screen.getByRole('button', { name: 'Increase video count' })
    );
    expect(generateButton().textContent).toContain('890');
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmitBatch).toHaveBeenCalledTimes(1));
    expect(onSubmit).not.toHaveBeenCalled();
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
    expect(submissions).toHaveLength(2);
    expect(submissions.map((item) => item.key)).toEqual(['0', '1']);
    expect(submissions[0]).toMatchObject({
      slug: 'wan-3.0',
      modelName: 'Wan 3.0',
      formId: 'create-video:wan-3.0',
    });
    expect(submissions[0].input).toMatchObject({
      tool: 'create-video',
      prompt: 'remembered prompt',
      duration: 5,
      generateAudio: true,
    });
    expect(submissions[1].input).toEqual(submissions[0].input);
    expect(meta.credits).toBe(890);

    // 受理后钮立即恢复(没有 Submitted 冷却态)。
    await waitFor(() =>
      expect(generateButton().textContent).toContain('Generate')
    );
    expect(generateButton().disabled).toBe(false);
    host.remove();
  });

  it('shows the batch error the host hands back and keeps the button clickable', async () => {
    const onSubmitBatch = vi.fn(async () => ({
      submittedAny: false,
      error: 'Not enough credits — top up to keep generating.',
    }));
    const { container } = render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={onSubmitBatch}
        onClose={vi.fn()}
      />
    );
    fireEvent.change(promptBox(), { target: { value: 'hello' } });
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmitBatch).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(container).getByRole('alert').textContent).toContain(
        'Not enough credits'
      )
    );
    expect(generateButton().textContent).toContain('Generate');
    expect(generateButton().disabled).toBe(false);
  });
});

describe('VideoWorkbench (host) · submit bus', () => {
  /*
   * 保留同键下次重试命中、成功即删并进在途格、服务端的话贴回提交条。这里的
   * fetch 换成宿主自己的桩(全局那根「一调就抛」的仍不许被碰)。
   */
  const hostFetch = vi.fn();
  const submitCalls = () =>
    hostFetch.mock.calls.filter(([url]) =>
      String(url).includes('/api/forms/creations/')
    ) as unknown as Array<
      [string, { headers: Record<string, string>; body: string }]
    >;
  const reconcile = { ok: false, json: async () => ({}) };

  beforeEach(() => {
    hostFetch.mockReset();
    vi.stubGlobal('fetch', hostFetch);
  });

  it('POSTs each order with a per-slot Idempotency-Key, reuses it on failure, drops it on success and seats the accepted job as an in-flight cell', async () => {
    hostFetch.mockImplementation(async (url: string) =>
      String(url).startsWith('/api/jobs/active')
        ? reconcile
        : {
            ok: false,
            json: async () => ({
              success: false,
              error: { code: 'provider_failed', message: 'Upstream is down' },
            }),
          }
    );
    render(
      <VideoWorkbench
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        activeSlug={SEEDANCE.slug}
      />
    );
    // 挂载补账走宿主(面板自己不打这一记)。
    await waitFor(() =>
      expect(
        hostFetch.mock.calls.some(([url]) =>
          String(url).startsWith('/api/jobs/active?media=video')
        )
      ).toBe(true)
    );

    fireEvent.change(promptBox(), { target: { value: 'hello' } });
    fireEvent.click(generateButton());
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'Upstream is down'
      )
    );
    expect(submitCalls()).toHaveLength(1);
    const [url1, init1] = submitCalls()[0];
    expect(url1).toBe(
      `/api/forms/creations/${encodeURIComponent('create-video:seedance-2.5')}`
    );
    const key1 = init1.headers['Idempotency-Key'];
    expect(key1).toBeTruthy();
    // 提交体 = 面板拼的那份(模型默认档 5s / 720p / 16:9,音轨默认开)。
    expect(JSON.parse(init1.body)).toEqual({
      input: {
        tool: 'create-video',
        prompt: 'hello',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        generateAudio: true,
      },
    });
    // 失败不进冷却,立刻可重试。
    expect(generateButton().disabled).toBe(false);
    expect(screen.queryByTestId('live-cell')).toBeNull();

    hostFetch.mockImplementation(async (url: string) =>
      String(url).startsWith('/api/jobs/active')
        ? reconcile
        : {
            ok: true,
            json: async () => ({
              success: true,
              data: { jobId: 'job-1', state: 'ACCEPTED' },
            }),
          }
    );
    fireEvent.click(generateButton());
    await waitFor(() => expect(submitCalls()).toHaveLength(2));
    // 重试复用同一把幂等键(「服务端已受理但响应丢了」的那单不会被收两次钱)。
    expect(submitCalls()[1][1].headers['Idempotency-Key']).toBe(key1);
    // 受理 → 在途格 + 短冷却;失败文案清掉。
    await waitFor(() =>
      expect(screen.getByTestId('live-cell').getAttribute('data-job')).toBe(
        'job-1'
      )
    );
    await waitFor(() =>
      expect(generateButton().textContent).toContain('Generate')
    );
    expect(generateButton().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/*
 * 草稿与模型记忆:工作台刷新 / 切模式
 */
describe("VideoFormPanel · mode 'workbench' · draft memory", () => {
  const DRAFT_KEY = 'lqwart:video-draft';
  const MEMORY_KEY = 'lqwart:creation-memory';
  const seedDraft = (toolSlug: string, draft: Record<string, unknown>) =>
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        v: 1,
        byTool: { [toolSlug]: { _v: 1, savedAt: Date.now(), ...draft } },
      })
    );
  const readDraft = (toolSlug: string) => {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    return raw
      ? (
          JSON.parse(raw) as {
            byTool: Record<
              string,
              { input: Record<string, unknown>; modelSlug?: string }
            >;
          }
        ).byTool[toolSlug]
      : undefined;
  };

  it('restores the remembered model on the bare route and the saved draft (prompt + frames) on mount', async () => {
    window.history.pushState({}, '', '/suite/animate-video');
    window.localStorage.setItem(
      MEMORY_KEY,
      JSON.stringify({
        v: 1,
        modelByTool: { 'animate-video': KLING.slug },
        formByTool: {},
      })
    );
    seedDraft('animate-video', {
      modelSlug: KLING.slug,
      input: {
        tool: 'animate-video',
        prompt: 'draft: the cat stretches',
        imageUrls: [START_URL, END_URL],
        duration: 10,
        resolution: '720p',
        generateAudio: false,
      },
    });
    const { container } = render(
      <VideoFormPanel
        mode="workbench"
        tool={ANIMATE_VIDEO}
        models={[SEEDANCE, KLING] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    // 裸路由 → 记忆模型(换段不整页导航)。
    await waitFor(() =>
      expect(window.history.replaceState).toHaveBeenCalledWith(
        expect.any(Object),
        '',
        '/suite/animate-video/kling-3-omni'
      )
    );
    expect(modelCardButton().textContent).toContain('Kling 3.0 Omni');
    // 草稿回灌:prompt 与起止帧都在(i2v 面的提示框标签是 Describe your video)。
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Describe your video',
        }) as HTMLTextAreaElement
      ).value
    ).toBe('draft: the cat stretches');
    expect(container.querySelector(`img[src="${START_URL}"]`)).not.toBeNull();
    expect(container.querySelector(`img[src="${END_URL}"]`)).not.toBeNull();
    // 10s × 7 分/秒:时长也回来了。
    expect(generateButton().textContent).toContain('70');
  });

  it('lets a handoff win over the draft, and never restores the remembered model when the URL carries a model segment', () => {
    window.history.pushState(
      {},
      '',
      '/suite/create-video/byte-plus-seedance-2-5'
    );
    window.localStorage.setItem(
      MEMORY_KEY,
      JSON.stringify({
        v: 1,
        modelByTool: { 'create-video': WAN.slug },
        formByTool: {},
      })
    );
    seedDraft('create-video', {
      modelSlug: SEEDANCE.slug,
      input: { tool: 'create-video', prompt: 'draft prompt' },
    });
    window.sessionStorage.setItem(
      HANDOFF_KEY,
      JSON.stringify({
        tool: 'create-video',
        prompt: 'handoff prompt',
        at: Date.now(),
      })
    );
    render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[SEEDANCE, WAN] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    expect(promptBox().value).toBe('handoff prompt');
    expect(modelCardButton().textContent).toContain('Seedance 2.5');
    expect(window.history.replaceState).not.toHaveBeenCalledWith(
      null,
      '',
      '/suite/create-video/wan3-0'
    );
  });

  it('saves the draft after edits (debounced) and no longer writes modelByTool (LQW-181)', async () => {
    window.history.pushState(
      {},
      '',
      '/suite/create-video/byte-plus-seedance-2-5'
    );
    render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[SEEDANCE, WAN] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    fireEvent.change(promptBox(), { target: { value: 'typed into the box' } });
    await waitFor(() => {
      expect(readDraft('create-video')?.input.prompt).toBe(
        'typed into the box'
      );
    });
    expect(readDraft('create-video')?.modelSlug).toBe(SEEDANCE.slug);
    expect(readDraft('create-video')?.input.tool).toBe('create-video');
    const memory = JSON.parse(
      window.localStorage.getItem(MEMORY_KEY) ?? '{}'
    ) as {
      modelByTool?: Record<string, string>;
    };
    expect(memory.modelByTool?.['create-video']).toBeUndefined();
  });

  it('does not read or write drafts in chat mode (a proposal is a one-off edit)', async () => {
    seedDraft('create-video', {
      input: { tool: 'create-video', prompt: 'draft prompt' },
    });
    render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        initialModelSlug={SEEDANCE.slug}
        initialInput={{ tool: 'create-video', prompt: 'proposal prompt' }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(promptBox().value).toBe('proposal prompt');
    fireEvent.change(promptBox(), { target: { value: 'edited in chat' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(readDraft('create-video')?.input.prompt).toBe('draft prompt');
  });
});

/*
 * Multi-shot 分镜:开关一开提示区换成
 * Shot 列表,总时长 = Σ 每镜秒数并回写价签,提交走 toolParams.multiPrompt
 */
describe('VideoFormPanel · 起止帧 hover 三动作(账本 frame-to-video 3-7)', () => {
  it('有图的帧槽 hover 出 Expand preview / Replace / Remove;放大镜开灯箱,Remove 清格', () => {
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[KLING] as never}
        initialModelSlug={KLING.slug}
        initialInput={{
          tool: 'animate-video',
          prompt: 'the cat stretches',
          imageUrls: [START_URL, END_URL],
          duration: 5,
          resolution: '720p',
        }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(
      screen.getAllByRole('button', { name: 'Expand preview' })
    ).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Replace' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Remove frame' })).toBeNull();

    // 结束帧的放大镜 → 灯箱开在第二张。
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Expand preview' })[1]
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector(`img[src="${END_URL}"]`)).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    // Remove 起始帧:该格回空态(Add a start frame),结束帧仍在。
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(container.querySelector(`img[src="${START_URL}"]`)).toBeNull();
    expect(container.querySelector(`img[src="${END_URL}"]`)).not.toBeNull();
  });
});

describe('VideoFormPanel · Prompt from Image 常亮 + Image to Prompt 弹框(账本 frame-to-video 4-8)', () => {
  it('参考区没图时钮也亮着,点开 Image to Prompt 空态弹框;关掉不动提示词', () => {
    render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[KLING] as never}
        initialModelSlug={KLING.slug}
        initialInput={{
          tool: 'animate-video',
          prompt: 'the cat stretches',
          imageUrls: [],
          duration: 5,
          resolution: '720p',
        }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    const scan = screen.getByRole('button', { name: 'Prompt from Image' });
    expect(scan.hasAttribute('disabled')).toBe(false);
    fireEvent.click(scan);

    const dialog = screen.getByRole('dialog', { name: 'Image to Prompt' });
    expect(within(dialog).getByText('Upload an image')).toBeTruthy();
    expect(within(dialog).getByText('Upload or choose an image')).toBeTruthy();
    expect(
      within(dialog).getByText('Upload an image to generate a prompt')
    ).toBeTruthy();
    expect(
      within(dialog)
        .getByRole('button', {
          name: 'Use Prompt (upload an image first)',
        })
        .hasAttribute('disabled')
    ).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(
      screen.queryByRole('dialog', { name: 'Image to Prompt' })
    ).toBeNull();
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Describe your video',
        }) as HTMLTextAreaElement
      ).value
    ).toBe('the cat stretches');
  });
});

describe('VideoFormPanel · Expand 弹框底部的工具排(账本 frame-to-video 4-5)', () => {
  it('弹框里仍有 Camera / Prompt from Image / Enhance / Clear 四颗,Clear 清的是同一份提示词', () => {
    render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[KLING] as never}
        initialModelSlug={KLING.slug}
        initialInput={{
          tool: 'animate-video',
          prompt: 'the cat stretches',
          imageUrls: [START_URL],
          duration: 5,
          resolution: '720p',
        }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand prompt' }));
    const dialog = screen.getByRole('dialog', { name: 'Describe your video' });
    for (const name of [
      'Add camera movement',
      'Prompt from Image',
      'Enhance Prompt',
      'Clear Prompt',
    ]) {
      expect(within(dialog).getByRole('button', { name })).toBeTruthy();
    }
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Clear Prompt' })
    );
    expect(
      (
        within(dialog).getByRole('textbox', {
          name: 'Describe your video',
        }) as HTMLTextAreaElement
      ).value
    ).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Describe your video',
        }) as HTMLTextAreaElement
      ).value
    ).toBe('');
  });
});

describe('VideoFormPanel · 参考瓦片(账本 create-video 3-5 / 3-6)', () => {
  it('瓦片带 @imageN 标、角上 × 可删、放大镜开灯箱', () => {
    const SECOND = 'https://media.test/refs/dog.png';
    // 参考区只对声明了 `referenceVideo` 的模型渲染(#611 / LQW-67)。
    const SEEDANCE_REFS = {
      ...SEEDANCE,
      referenceVideo: { maxImages: 9, resolutions: ['720p', '480p'] },
    };
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_REFS] as never}
        initialModelSlug={SEEDANCE.slug}
        initialInput={{
          tool: 'create-video',
          prompt: 'two pets',
          visualReferences: [REF_URL, SECOND],
          duration: 5,
          resolution: '720p',
        }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    const tiles = screen.getAllByTestId('video-ref-thumb');
    expect(tiles).toHaveLength(2);
    expect(tiles[0].textContent).toContain('@image1');
    expect(tiles[1].textContent).toContain('@image2');
    expect(tiles[0].className).toContain('aspect-square');
    expect(
      screen.getAllByRole('button', { name: 'Remove reference' })[0].className
    ).toContain('-top-3');

    // 放大镜 → 灯箱(共用 ReferencePreviewLightbox),里面是第一张。
    fireEvent.click(
      screen.getByRole('button', { name: 'Preview reference 1' })
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector(`img[src="${REF_URL}"]`)).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    // Expand 弹框:标题是卡标题「Describe your video」,顶部也排同一份瓦片。
    fireEvent.click(screen.getByRole('button', { name: 'Expand prompt' }));
    const expanded = screen.getByRole('dialog', {
      name: 'Describe your video',
    });
    expect(within(expanded).getAllByTestId('video-ref-thumb')).toHaveLength(2);
    expect(within(expanded).getByText('@image2')).toBeTruthy();
    fireEvent.click(within(expanded).getByRole('button', { name: 'Close' }));

    // 删第一张:第二张顶上来成 @image1,计数从 2 变 1。
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Remove reference' })[0]
    );
    const left = screen.getAllByTestId('video-ref-thumb');
    expect(left).toHaveLength(1);
    expect(left[0].querySelector(`img[src="${SECOND}"]`)).not.toBeNull();
    expect(left[0].textContent).toContain('@image1');
    expect(screen.getAllByTestId('video-ref-thumb')).toHaveLength(1);
  });
});

describe('VideoFormPanel · Text to Video 提示词必填 + Auto Polish 位置(账本 4-3 / 4-5)', () => {
  it('空提示词时 Generate 禁用,打字后启用;Auto Polish 与 Camera 同一行', () => {
    render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[SEEDANCE] as never}
        initialModelSlug={SEEDANCE.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    expect(generateButton().disabled).toBe(true);
    fireEvent.change(promptBox(), { target: { value: 'a red fox at dawn' } });
    expect(generateButton().disabled).toBe(false);

    const polish = screen.getByRole('switch', { name: 'Auto Polish' });
    const camera = screen.getByRole('button', { name: 'Add camera movement' });
    // 同一个 flex 行里,而不是自己占一整行(basis-full)。
    const row = camera.parentElement!;
    expect(row.contains(polish)).toBe(true);
    expect(polish.closest('label')?.className).toContain('ml-auto');
    expect(polish.closest('label')?.className).not.toContain('basis-full');
  });
});

describe('VideoFormPanel · 品牌套件(账本 create-video 3-7)', () => {
  const SEEDANCE_BK = {
    ...SEEDANCE,
    slug: 'seedance-2.0',
    name: 'Seedance 2.0',
    brandKit: true,
    referenceVideo: { maxImages: 9, resolutions: ['480p', '720p'] },
  };
  const IMG = 'https://media.test/refs/cat.png';

  it('选了品牌套件:面板出「Brand kit 3 Brand kit」行,logo / 资产落成带角标的 @logo / @imageN 瓦片,提交体带 brandKit', async () => {
    const onSubmit = vi.fn(async () => true);
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_BK] as never}
        initialModelSlug={SEEDANCE_BK.slug}
        initialInput={{
          tool: 'create-video',
          prompt: 'A short brand teaser',
          visualReferences: [IMG],
          duration: 5,
          resolution: '720p',
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    // hover 露出的来源钮 → From Brand Kit → 假弹框
    fireEvent.click(screen.getByRole('button', { name: 'Brandkit' }));
    const stub = screen.getByTestId('stub-brand-kit-pick');
    expect(stub.getAttribute('data-model-label')).toBe('Seedance 2.0');
    fireEvent.click(stub);

    expect(screen.getByTestId('brand-kit-row').textContent).toContain(
      'Brand kit 3 Brand kit'
    );
    const tiles = [
      ...container.querySelectorAll('[data-testid="video-ref-thumb"]'),
    ];
    expect(tiles.map((tile) => tile.textContent?.trim())).toEqual([
      '@image1',
      '@logo',
      '@image2',
    ]);
    expect(tiles.map((tile) => tile.getAttribute('data-brand'))).toEqual([
      null,
      'true',
      'true',
    ]);
    expect(
      container.querySelectorAll('[data-testid="video-ref-brand-badge"]')
    ).toHaveLength(2);
    // 编辑器的 `@` 候选与瓦片同一套标签
    expect(promptBox().getAttribute('data-mentions')).toBe(
      'image1,logo,image2'
    );

    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const input = (onSubmit.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(input.imageUrls).toEqual([
      IMG,
      'https://media.test/brand/logo.png',
      'https://media.test/brand/asset-1.png',
    ]);
    expect(input.brandKit).toMatchObject({
      kitId: 'kit3',
      name: 'Brand kit 3',
      resolved: {
        colors: ['#FF3BCD'],
        logoUrl: 'https://media.test/brand/logo.png',
        brandAssetUrls: ['https://media.test/brand/asset-1.png'],
      },
      selection: { logoId: 'l1', assetIds: ['i1'] },
    });
  });

  it('点掉一张品牌瓦片 → 该项撤勾;🗑 整套撤掉 → 行消失、品牌图全拿掉、散图不动', async () => {
    const onSubmit = vi.fn(async () => true);
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_BK] as never}
        initialModelSlug={SEEDANCE_BK.slug}
        initialInput={{
          tool: 'create-video',
          prompt: 'x',
          visualReferences: [IMG],
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Brandkit' }));
    fireEvent.click(screen.getByTestId('stub-brand-kit-pick'));
    const tiles = () => [
      ...container.querySelectorAll('[data-testid="video-ref-thumb"]'),
    ];
    expect(tiles()).toHaveLength(3);

    // 第三张(@image2 = 品牌 asset)点 ×
    fireEvent.click(
      within(tiles()[2] as HTMLElement).getByRole('button', {
        name: 'Remove reference',
      })
    );
    expect(tiles().map((tile) => tile.textContent?.trim())).toEqual([
      '@image1',
      '@logo',
    ]);
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const first = (onSubmit.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(
      (first.brandKit as { selection: { assetIds: string[] } }).selection
        .assetIds
    ).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove brand kit' }));
    expect(screen.queryByTestId('brand-kit-row')).toBeNull();
    expect(tiles().map((tile) => tile.textContent?.trim())).toEqual([
      '@image1',
    ]);
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    const second = (onSubmit.mock.calls[1] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(second.brandKit).toBeUndefined();
    expect(second.imageUrls).toEqual([IMG]);
  });

  it('草稿 / 提案里的 brandKit 回灌:行与角标都还原', () => {
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_BK] as never}
        initialModelSlug={SEEDANCE_BK.slug}
        initialInput={{
          tool: 'create-video',
          prompt: 'x',
          imageUrls: ['https://media.test/brand/logo.png'],
          brandKit: {
            kitId: 'kit3',
            name: 'Brand kit 3',
            resolved: {
              colors: [],
              font: null,
              logoUrl: 'https://media.test/brand/logo.png',
              logoPlacement: 'integrated',
              brandAssetUrls: [],
              styleRefUrls: [],
              rules: [],
            },
            selection: {
              kitId: 'kit3',
              applyColors: false,
              applyRules: false,
              typographyId: null,
              logoId: 'l1',
              logoPosition: 'auto',
              assetIds: [],
              styleRefIds: [],
            },
          },
        }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByTestId('brand-kit-row').textContent).toContain(
      'Brand kit 3 Brand kit'
    );
    const tiles = [
      ...container.querySelectorAll('[data-testid="video-ref-thumb"]'),
    ];
    expect(tiles.map((tile) => tile.textContent?.trim())).toEqual(['@logo']);
    expect(tiles[0].getAttribute('data-brand')).toBe('true');
  });
});

describe('VideoFormPanel · 视频 / 音频参考(账本 create-video 3-3 / 3-8)', () => {
  it('参考瓦片按类型编号(@image1 / @video1 / @audio1),提交体带 videoReferences / audioReferences,图片数组不混媒体', async () => {
    const IMG = 'https://media.test/refs/cat.png';
    const CLIP = 'https://media.test/refs/clip.mp4';
    const VOICE = 'https://media.test/refs/voice.mp3';
    const onSubmit = vi.fn(async () => true);
    const SEEDANCE_REF = {
      ...SEEDANCE,
      referenceVideo: {
        maxImages: 9,
        resolutions: ['480p', '720p'],
        maxVideos: 3,
        maxAudios: 3,
        maxTotal: 12,
      },
    };
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_REF] as never}
        initialModelSlug={SEEDANCE_REF.slug}
        initialInput={{
          tool: 'create-video',
          prompt: 'a dance cover',
          visualReferences: [IMG],
          videoReferences: [CLIP],
          audioReferences: [VOICE],
          duration: 5,
          resolution: '720p',
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    const tiles = [
      ...container.querySelectorAll('[data-testid="video-ref-thumb"]'),
    ];
    expect(tiles.map((tile) => tile.getAttribute('data-kind'))).toEqual([
      'image',
      'video',
      'audio',
    ]);
    expect(tiles.map((tile) => tile.textContent?.trim())).toEqual([
      '@image1',
      '@video1',
      '@audio1',
    ]);
    expect(tiles[1].querySelector('video')?.getAttribute('src')).toBe(CLIP);

    expect(generateButton().disabled).toBe(false);
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const input = (onSubmit.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(input.imageUrls).toEqual([IMG]);
    expect(input.videoReferences).toEqual([CLIP]);
    expect(input.audioReferences).toEqual([VOICE]);
  });
});

describe('VideoFormPanel · Output 默认档与首项解耦(账本 create-video 5-3)', () => {
  it('升序档位表 + resolutionDefault / t2vAspectDefault:卡面默认写 16:9 | 720p | 5s,价签按 720p 档算', () => {
    const SEEDANCE_LIKE = {
      ...SEEDANCE,
      resolutions: ['480p', '720p', '1080p'],
      resolutionDefault: '720p',
      t2vAspectRatios: ['auto', '9:16', '16:9'],
      t2vAspectDefault: '16:9',
      creditsByVariant: { '480p': 213, '720p': 460, '1080p': 1008 },
    };
    render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[SEEDANCE_LIKE] as never}
        initialModelSlug={SEEDANCE_LIKE.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    const output = screen
      .getAllByRole('button')
      .find((b) => /^Output/.test(b.textContent ?? ''))!;
    expect(output.textContent).toContain('16:9 | 720p | 5s');
    fireEvent.change(promptBox(), { target: { value: 'a red fox at dawn' } });
    // 默认档 720p(460/s)× 默认 5s,不是首项 480p 的 213/s。
    expect(generateButton().textContent).toContain('2300');
  });
});

describe('VideoFormPanel · LTX 2.5 Audio-to-Video(账本 create-video 2-1,0085)', () => {
  /** 音频输入形:主输入是音频,秒数 = 音频秒数,首帧可选,prompt 与首帧二选一。 */
  const A2V = {
    slug: 'ltx-2.5-a2v',
    name: 'LTX 2.5 Audio-to-Video',
    credits: 195,
    unit: 'second',
    routeSlug: 'ltx2-5-a2v',
    tagline: 'Generate video from audio with LTX 2.5',
    durations: [],
    resolutions: [],
    t2vAspectRatios: ['auto', '16:9', '9:16'],
    audio: false,
    audioInput: true,
    audioSeconds: { min: 2, max: 20, proMax: 10 },
    promptOrStartFrame: true,
    videoCountMax: 4,
    order: 4.7,
    pro: { slug: 'ltx-2.5-a2v-pro', credits: 266, unit: 'second' },
  };

  it('表单 = Add Audio 投放区 + Set start frame(Optional)+ Mode + Output;没音频 Generate 灰,价签按音频秒数', () => {
    render(
      <VideoFormPanel
        mode="workbench"
        tool={CREATE_VIDEO}
        models={[A2V] as never}
        initialModelSlug={A2V.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('Add Audio')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Upload or choose an audio file' })
    ).toBeTruthy();
    expect(screen.getByText('Set start frame')).toBeTruthy();
    // 没有参考图区(supportsReferences 缺省 true 但这张表另起)、没有 Audio 开关行。
    expect(screen.queryByText('Add visual references')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Audio' })).toBeNull();
    // Output 卡面 = 画幅 + 写死的 1080p;Mode 卡默认 Fast。
    expect(
      screen
        .getAllByRole('button')
        .some((b) => /Output.*Auto \| 1080p/.test(b.textContent ?? ''))
    ).toBe(true);
    expect(
      screen
        .getAllByRole('button')
        .some((b) => /^Mode.*Fast/.test(b.textContent ?? ''))
    ).toBe(true);
    expect(
      screen.getByText(
        /The video is generated from this audio: 2–20 seconds/
      )
    ).toBeTruthy();
    expect(generateButton().textContent).not.toMatch(/\d/);
    // 主输入(音频)没放:Generate 灰。有了提示词也灰 —— 缺的是音频。
    expect(generateButton().disabled).toBe(true);
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Describe your video' }),
      { target: { value: 'a singer on stage' } }
    );
    expect(generateButton().disabled).toBe(true);
  });
});

describe('VideoFormPanel · 分辨率字面量的显示大小写', () => {
  const H3MAX = {
    ...KLING,
    slug: 'minimax-h3-max',
    name: 'MiniMax H3 Max',
    routeSlug: 'fal-h3-max',
    credits: 89,
    resolutions: ['480P', '768P'],
    audio: false,
  };

  it('Output 卡面与段钮显示 480p,提交体仍是端点字面量 480P', async () => {
    const onSubmit = vi.fn(async () => true);
    const { container } = render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[H3MAX] as never}
        initialModelSlug={H3MAX.slug}
        initialInput={{
          tool: 'animate-video',
          prompt: 'a walk',
          imageUrls: [START_URL],
          duration: 5,
          resolution: '480P',
        }}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    expect(container.textContent).toContain('480p | 5s');
    expect(container.textContent).not.toContain('480P');
    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(input.resolution).toBe('480P');
  });
});

describe('VideoFormPanel · 分档 + 音轨价签(0082)', () => {
  /** kling o3 形态:三档 × 音轨六行(creditsByVariant 来自目录投影),credits = fail-closed 上界。 */
  const KLING_TIERED = {
    ...KLING,
    credits: 619,
    resolutions: ['720p', '1080p', '4k'],
    creditsByVariant: {
      '720p': 124,
      '720p+audio': 177,
      '1080p': 177,
      '1080p+audio': 248,
      '4k': 619,
      '4k+audio': 619,
    },
  };

  it('价签按「分辨率 + 音轨」取档,关掉 Audio 立刻换价;提交 meta.credits 同数', async () => {
    const onSubmit = vi.fn(async () => true);
    const INPUT = {
      tool: 'animate-video',
      prompt: 'the cat stretches and yawns',
      imageUrls: [START_URL],
      duration: 5,
      resolution: '1080p',
      generateAudio: true,
    };
    render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[KLING_TIERED] as never}
        initialModelSlug={KLING_TIERED.slug}
        initialInput={INPUT}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    );
    // 1080p + 音轨开 = 248 分/秒 × 5s。
    expect(generateButton().textContent).toContain('1240');

    fireEvent.click(screen.getByRole('switch', { name: 'Audio' }));
    // 音轨关 → 1080p 档 177 × 5。
    expect(generateButton().textContent).toContain('885');

    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [input, meta] = onSubmit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { credits: number },
    ];
    expect(input).toEqual({ ...INPUT, generateAudio: false });
    expect(meta.credits).toBe(885);
  });

  it('默认态 = 首档 720p + 音轨开:177 × 5,而不是模型行上 fail-closed 的 619', () => {
    render(
      <VideoFormPanel
        mode="chat"
        tool={ANIMATE_VIDEO}
        models={[KLING_TIERED] as never}
        initialModelSlug={KLING_TIERED.slug}
        initialInput={{ tool: 'animate-video', imageUrls: [START_URL] }}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
    expect(generateButton().textContent).toContain('885');
    expect(generateButton().textContent).not.toContain('3095');
  });
});

describe("VideoFormPanel · mode 'workbench' · multi-shot", () => {
  /** kling o3 形态:decor.multiShot + 3..15 每秒档。 */
  const KLING_MS = {
    ...KLING,
    multiShot: true,
    durations: [5, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  };
  const shotBox = (n: number) =>
    screen.getByRole('textbox', { name: `Shot ${n}` }) as HTMLTextAreaElement;

  it('turns the prompt area into a shot list, sums the shot seconds into the price and submits multiPrompt', async () => {
    // 起始帧走草稿灌进来(工作台没有 initialInput);只有起始帧,Multi-shot 才露出来。
    window.history.pushState({}, '', '/suite/animate-video/kling-3-omni');
    window.localStorage.setItem(
      'lqwart:video-draft',
      JSON.stringify({
        v: 1,
        byTool: {
          'animate-video': {
            _v: 1,
            savedAt: Date.now(),
            input: { tool: 'animate-video', imageUrls: [START_URL] },
          },
        },
      })
    );
    const onSubmitBatch = vi.fn(async () => ({ submittedAny: true }));
    render(
      <VideoFormPanel
        mode="workbench"
        tool={ANIMATE_VIDEO}
        models={[KLING_MS] as never}
        initialModelSlug={KLING_MS.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={onSubmitBatch}
        onClose={vi.fn()}
      />
    );
    // 关着:单编辑器,价签 = 7 分/秒 × 默认 5s。
    expect(screen.queryByTestId('multi-shot-list')).toBeNull();
    expect(generateButton().textContent).toContain('35');

    fireEvent.click(screen.getByRole('switch', { name: 'Multi-shot' }));
    // 开了:Shot 1 + Add shot,默认 3s → 价签 21;工具排(Camera…)收起。
    expect(screen.getByTestId('multi-shot-list')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Camera movement' })
    ).toBeNull();
    expect(generateButton().textContent).toContain('21');
    fireEvent.change(shotBox(1), { target: { value: 'the cat wakes up' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add shot' }));
    fireEvent.change(shotBox(2), {
      target: { value: 'the cat jumps off the sill' },
    });
    // 3s + 3s = 6s → 42。
    expect(generateButton().textContent).toContain('42');

    // 第二镜拉到 5s:总 8s → 56。
    fireEvent.click(screen.getByRole('button', { name: 'Shot 2 duration' }));
    fireEvent.change(screen.getByRole('slider', { name: 'Shot 2 seconds' }), {
      target: { value: '5' },
    });
    expect(generateButton().textContent).toContain('56');
    const outputCard = screen
      .getAllByRole('button')
      .find((node) => node.textContent?.startsWith('Output'))!;
    expect(outputCard.textContent).toContain('8s');

    fireEvent.click(generateButton());
    await waitFor(() => expect(onSubmitBatch).toHaveBeenCalledTimes(1));
    const [submissions] = onSubmitBatch.mock.calls[0] as unknown as [
      { input: Record<string, unknown>; formId: string }[],
    ];
    const input = submissions[0].input;
    expect(submissions[0].formId).toBe('animate-video:kling-3-omni');
    expect(input.duration).toBe(8);
    expect(input.imageUrls).toEqual([START_URL]);
    expect(input.toolParams).toMatchObject({
      multiShot: true,
      shotType: 'customize',
      multiPrompt: [
        { index: 1, prompt: 'the cat wakes up', duration: 3 },
        { index: 2, prompt: 'the cat jumps off the sill', duration: 5 },
      ],
    });
    // 顶层 prompt 是各镜正文的拼接(端点收 multi_prompt 时适配器会剥掉它)。
    expect(input.prompt).toBe('the cat wakes up\n\nthe cat jumps off the sill');
  });

  it('removes a shot, and hides the switch (dropping the shots from the submission) once an end frame is set', () => {
    window.history.pushState({}, '', '/suite/animate-video/kling-3-omni');
    window.localStorage.setItem(
      'lqwart:video-draft',
      JSON.stringify({
        v: 1,
        byTool: {
          'animate-video': {
            _v: 1,
            savedAt: Date.now(),
            input: {
              tool: 'animate-video',
              imageUrls: [START_URL],
              toolParams: {
                multiShot: true,
                shotType: 'customize',
                multiPrompt: [
                  { index: 1, prompt: 'one', duration: 4 },
                  { index: 2, prompt: 'two', duration: 4 },
                ],
              },
            },
          },
        },
      })
    );
    render(
      <VideoFormPanel
        mode="workbench"
        tool={ANIMATE_VIDEO}
        models={[KLING_MS] as never}
        initialModelSlug={KLING_MS.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => ({ submittedAny: true }))}
        onClose={vi.fn()}
      />
    );
    // 草稿回灌了分镜:两镜 4s+4s → 56。
    expect(shotBox(1).value).toBe('one');
    expect(shotBox(2).value).toBe('two');
    expect(generateButton().textContent).toContain('56');
    fireEvent.click(screen.getByRole('button', { name: 'Remove shot 2' }));
    expect(screen.queryByRole('textbox', { name: 'Shot 2' })).toBeNull();
    expect(generateButton().textContent).toContain('28');
  });
});

describe('Create Video · inline start/end frame execution', () => {
  const textModel = {
    ...SEEDANCE,
    referenceVideo: { maxImages: 9, resolutions: ['720p'] },
  };
  const frameModel = {
    ...SEEDANCE,
    credits: 13,
    i2vAspectRatios: ['auto', '16:9'],
  };
  const props = {
    tool: CREATE_VIDEO,
    models: [textModel] as never,
    startFrameModels: [frameModel] as never,
    initialModelSlug: SEEDANCE.slug,
    initialInput: {
      tool: 'create-video',
      prompt: 'retain this prompt',
      imageUrls: [REF_URL],
      duration: 5,
      resolution: '720p',
    },
    onClose: vi.fn(),
  };
  const begin = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Image' }));
    fireEvent.click(
      screen.getByRole('button', { name: /Set a starting frame/ })
    );
  };

  it('empty picker cancel restores references and prompt without changing the URL or draft', async () => {
    window.history.replaceState(
      null,
      '',
      '/suite/create-video/byte-plus-seedance-2-5'
    );
    const submit = vi.fn(
      async (_input: Record<string, unknown>, _meta: unknown) => true
    );
    render(<VideoFormPanel {...props} mode="workbench" onSubmit={submit} />);
    const before = window.location.href;
    begin();
    expect(screen.getByText('Add start frame')).toBeTruthy();
    expect(
      (screen.getByLabelText('Describe your video') as HTMLTextAreaElement)
        .value
    ).toBe('retain this prompt');
    fireEvent.click(screen.getByRole('button', { name: 'Close frame picker' }));
    expect(screen.queryByText('Add start frame')).toBeNull();
    expect(screen.getAllByTestId('video-ref-thumb')).toHaveLength(1);
    expect(
      (screen.getByLabelText('Describe your video') as HTMLTextAreaElement)
        .value
    ).toBe('retain this prompt');
    expect(window.location.href).toBe(before);
    fireEvent.click(generateButton());
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tool: 'create-video', imageUrls: [REF_URL] }),
      ])
    );
  });

  it.each(['chat', 'workbench'] as const)(
    '%s submits ordered frames with the real i2v form and price',
    async (mode) => {
      const submit = vi.fn(
        async (_input: Record<string, unknown>, _meta: unknown) => true
      );
      render(<VideoFormPanel {...props} mode={mode} onSubmit={submit} />);
      begin();
      fireEvent.click(screen.getByRole('button', { name: 'Pick start image' }));
      fireEvent.click(screen.getByRole('button', { name: 'Pick end image' }));
      fireEvent.click(
        screen.getByRole('button', { name: 'Close frame picker' })
      );
      fireEvent.click(generateButton());
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
      expect(submit.mock.calls[0][0]).toMatchObject({
        tool: 'animate-video',
        prompt: 'retain this prompt',
        imageUrls: [START_URL, END_URL],
      });
      expect(submit.mock.calls[0][1]).toMatchObject({
        formId: 'animate-video:seedance-2.5',
        credits: 65,
      });
    }
  );

  it('cancel restores output settings when the frame projection has different value ranges', () => {
    render(
      <VideoFormPanel
        {...props}
        mode="chat"
        initialInput={{
          ...props.initialInput,
          aspectRatio: '9:16',
          generateAudio: false,
        }}
        startFrameModels={
          [
            {
              ...frameModel,
              resolutions: ['1080p'],
              i2vAspectRatios: ['auto'],
            },
          ] as never
        }
        onSubmit={vi.fn(async () => true)}
      />
    );
    const originalOutput = screen.getByRole('button', {
      name: /^Output/,
    }).textContent;
    begin();
    expect(
      screen.getByRole('button', { name: /^Output/ }).textContent
    ).not.toBe(originalOutput);
    fireEvent.click(screen.getByRole('button', { name: 'Close frame picker' }));
    expect(screen.getByRole('button', { name: /^Output/ }).textContent).toBe(
      originalOutput
    );
    expect(
      screen.getByRole('switch', { name: 'Audio' }).getAttribute('aria-checked')
    ).toBe('false');
  });

  it('restores a persisted frame draft after hydration and keeps an unavailable frame model disabled', async () => {
    const { saveVideoDraft } = await import(
      '@/shared/blocks/image-suite/creation-memory'
    );
    saveVideoDraft('create-video', {
      modelSlug: SEEDANCE.slug,
      input: {
        tool: 'animate-video',
        prompt: 'persisted frames',
        imageUrls: [START_URL, END_URL],
      },
    });
    window.history.replaceState(
      null,
      '',
      '/suite/create-video/byte-plus-seedance-2-5'
    );
    const first = render(
      <VideoFormPanel
        {...props}
        mode="workbench"
        initialInput={undefined}
        onSubmit={vi.fn(async () => true)}
      />
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'Expand preview' })
      ).toHaveLength(2)
    );
    expect(
      (screen.getByLabelText('Describe your video') as HTMLTextAreaElement)
        .value
    ).toBe('persisted frames');
    first.unmount();
    render(
      <VideoFormPanel
        {...props}
        mode="workbench"
        initialInput={undefined}
        startFrameModels={[]}
        onSubmit={vi.fn(async () => true)}
      />
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'Expand preview' })
      ).toHaveLength(2)
    );
    expect((generateButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('video-ref-thumb')).toBeNull();
  });

  it('does not persist an uncommitted frame-mode preview over the reference draft', async () => {
    const { saveVideoDraft, loadVideoDraft } = await import(
      '@/shared/blocks/image-suite/creation-memory'
    );
    saveVideoDraft('create-video', {
      modelSlug: SEEDANCE.slug,
      input: props.initialInput,
    });
    render(
      <VideoFormPanel
        {...props}
        mode="workbench"
        onSubmit={vi.fn(async () => true)}
      />
    );
    begin();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(loadVideoDraft('create-video')?.input.tool).toBe('create-video');
    fireEvent.click(screen.getByRole('button', { name: 'Close frame picker' }));
    expect(screen.getAllByTestId('video-ref-thumb')).toHaveLength(1);
  });

  it('an unavailable i2v model cannot silently submit against another model', () => {
    render(
      <VideoFormPanel
        {...props}
        startFrameModels={[KLING] as never}
        mode="chat"
        onSubmit={vi.fn(async () => true)}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Image' }));
    const choice = screen.getByRole('button', {
      name: /Set a starting frame/,
    }) as HTMLButtonElement;
    expect(choice.disabled).toBe(true);
    fireEvent.click(choice);
    expect(screen.queryByTestId('stub-history')).toBeNull();
  });

  it('restores a committed frame draft on the original create-video route', () => {
    render(
      <VideoFormPanel
        {...props}
        mode="chat"
        initialInput={{
          tool: 'animate-video',
          prompt: 'restore frames',
          imageUrls: [START_URL, END_URL],
        }}
        onSubmit={vi.fn(async () => true)}
      />
    );
    expect(screen.queryByTestId('video-ref-thumb')).toBeNull();
    expect(
      screen.getAllByRole('button', { name: 'Expand preview' })
    ).toHaveLength(2);
    expect(
      (screen.getByLabelText('Describe your video') as HTMLTextAreaElement)
        .value
    ).toBe('restore frames');
  });
});
