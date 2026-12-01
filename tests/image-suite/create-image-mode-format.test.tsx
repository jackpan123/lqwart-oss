// @vitest-environment happy-dom
/**
 * Create Image 面的 Mode / Format 组合(LQW-56):Recraft V4 的 Mode(Fast /
 * Quality)× Format(Image / SVG)、Wan 2.7 的 Mode(Standard / Pro)。
 *
 * 断言的是「卡面 = 价签 = 提交」三处同源:每个组合的价签取对应影子条的
 * credits × 张数,提交的 formId 打对应影子 id,占位卡模型名仍是父条的;
 * Wan 的 4K 随 Mode / 参考图门控;多选态不出 Mode / Format;影子条没过闸
 * (目录里没挂)的组合整个不出现;Recreate 的 handoff 能恢复组合。
 *
 * 面板自己不打网络(fetch 桩一被调用就抛)。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImageModel } from '@/shared/blocks/image-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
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
const { toolBySlug, MULTI_MODEL_SLUG } = await import(
  '@/shared/blocks/image-suite/data'
);
const { stashHandoff } = await import('@/shared/blocks/image-suite/handoff');
const { ASSET_FLOWS, runAssetFlow } = await import(
  '@/shared/blocks/image-suite/asset-flows'
);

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
    ...overrides,
  };
}

const RECRAFT = model({
  slug: 'recraft-v4',
  routeSlug: 'recraft-v4',
  name: 'Recraft V4',
  badges: ['2K', 'SVG'] as ImageModel['badges'],
  featureTags: ['2K', 'SVG'],
  refImagesMax: 0,
  refImageMaxMb: 0,
  credits: 71,
  resolutionTiers: [],
  shadows: [
    { slug: 'recraft-v4-vector', credits: 124 },
    { slug: 'recraft-v4-pro', credits: 372 },
    { slug: 'recraft-v4-pro-vector', credits: 442 },
  ],
});
const WAN = model({
  slug: 'wan-2.7-image',
  routeSlug: 'wan2-7-image',
  name: 'Wan 2.7',
  refImagesMax: 9,
  credits: 89,
  resolutionTiers: ['2K'],
  i2i: true,
  shadows: [{ slug: 'wan-2.7-image-pro', credits: 124 }],
});
const NANO = model({
  slug: 'gemini-3.1-flash-image',
  routeSlug: 'nano-banana-2',
  name: 'Nano Banana 2',
  credits: 89,
  resolutionTiers: ['1K', '2K', '4K'],
  i2i: true,
});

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
const price = () => Number(generateButton().textContent!.replace(/\D/g, ''));
const buttons = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button'));
const cardButton = (title: string) =>
  Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) =>
      button.getAttribute('aria-expanded') !== null &&
      button.textContent?.startsWith(title)
  );
const formatButton = (label: string) =>
  Array.from(
    container!.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Format"] button'
    )
  ).find((button) => button.textContent === label);
const modeFace = () =>
  cardButton('Mode')?.textContent?.replace(/^Mode/, '') ?? null;
const outputFace = () =>
  cardButton('Output')?.textContent?.replace(/^Output/, '') ?? null;

async function pickMode(label: string) {
  await act(async () => {
    cardButton('Mode')!.click();
  });
  const option = Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      '[role="dialog"][aria-label="Mode"] [role="radio"]'
    )
  ).find((button) => button.textContent === label)!;
  await act(async () => {
    option.click();
  });
}
async function pickFormat(label: string) {
  await act(async () => {
    formatButton(label)!.click();
  });
}
async function setCount(n: number) {
  for (let i = 0; i < 8; i += 1) {
    const dec = buttons().find(
      (button) => button.getAttribute('aria-label') === 'Decrease image count'
    );
    if (!dec || dec.disabled) break;
    await act(async () => {
      dec.click();
    });
  }
  for (let i = 1; i < n; i += 1) {
    await act(async () => {
      buttons()
        .find(
          (button) =>
            button.getAttribute('aria-label') === 'Increase image count'
        )!
        .click();
    });
  }
}
async function submit(onSubmitBatch: ReturnType<typeof vi.fn>) {
  await act(async () => {
    generateButton().click();
  });
  await wait(0);
  const calls = onSubmitBatch.mock.calls;
  return calls[calls.length - 1] as unknown as [
    Array<{
      slug: string;
      modelName: string;
      formId: string;
      input: Record<string, unknown>;
    }>,
    { credits: number },
  ];
}

function renderPanel(
  models: ImageModel[],
  initialModelSlug: string,
  onSubmitBatch = vi.fn(async () => true)
) {
  render(
    <CreationFormPanel
      mode="workbench"
      tool={tool}
      models={models}
      initialModelSlug={initialModelSlug}
      onSubmit={vi.fn(async () => true)}
      onSubmitBatch={onSubmitBatch}
      onClose={vi.fn()}
    />
  );
  return onSubmitBatch;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/en/suite/create-image/recraft-v4');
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

describe('Recraft V4 · Mode × Format', () => {
  it('默认 Fast + Image;Output 之后是 Mode 卡与 Format 段,浮层恰好 Fast / Quality', async () => {
    renderPanel([NANO, RECRAFT, WAN], RECRAFT.slug);
    await setCount(1);

    // 设置区可见文本顺序:Auto Polish → Output → Mode → Format(Image | SVG)→ 步进器。
    const text = container!.textContent ?? '';
    let cursor = 0;
    for (const word of ['Auto Polish', 'Output4:3', 'ModeFast', 'Format', 'Image', 'SVG', '1/ 8']) {
      const at = text.indexOf(word, cursor);
      expect(at, word).toBeGreaterThanOrEqual(cursor);
      cursor = at + word.length;
    }
    expect(outputFace()).toBe('4:3');
    expect(modeFace()).toBe('Fast');
    expect(formatButton('Image')!.getAttribute('aria-pressed')).toBe('true');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      cardButton('Mode')!.click();
    });
    const dialog = document.querySelector('[role="dialog"][aria-label="Mode"]')!;
    expect(dialog.querySelector('p')?.textContent).toBe('Mode');
    expect(
      Array.from(dialog.querySelectorAll('[role="radio"]')).map(
        (node) => node.textContent
      )
    ).toEqual(['Fast', 'Quality']);
  });

  it.each([
    ['Fast', 'Image', 'recraft-v4', 71],
    ['Fast', 'SVG', 'recraft-v4-vector', 124],
    ['Quality', 'Image', 'recraft-v4-pro', 372],
    ['Quality', 'SVG', 'recraft-v4-pro-vector', 442],
  ] as const)(
    '%s + %s → 价签与 formId 打 %s(单价 %i,张数 2 翻倍)',
    async (mode, format, target, credits) => {
      const onSubmitBatch = renderPanel([RECRAFT, WAN], RECRAFT.slug);
      await setCount(1);
      if (mode !== 'Fast') await pickMode(mode);
      if (format !== 'Image') await pickFormat(format);
      expect(price()).toBe(credits);

      await setCount(2);
      expect(price()).toBe(credits * 2);

      const [submissions, meta] = await submit(onSubmitBatch);
      expect(submissions).toHaveLength(1);
      expect(submissions[0]).toMatchObject({
        slug: target,
        modelName: 'Recraft V4',
        formId: `create-image:${target}`,
      });
      expect(meta.credits).toBe(credits * 2);
      expect(submissions[0].input).not.toHaveProperty('canonicalModelId');
    }
  );

  it('切到别的模型再切回来:卡面仍是 Quality + SVG,价签跟着组合走', async () => {
    renderPanel([NANO, RECRAFT, WAN], RECRAFT.slug);
    await setCount(1);
    await pickMode('Quality');
    await pickFormat('SVG');
    expect(price()).toBe(442);

    const pick = async (slug: string) => {
      await act(async () => {
        Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
          .find((button) => button.textContent?.startsWith('Model'))!
          .click();
      });
      await act(async () => {
        document
          .querySelector<HTMLButtonElement>(`button[data-pick="${slug}"]`)!
          .click();
      });
    };
    await pick(WAN.slug);
    // Wan 上 quality 不合法 → 落 Wan 默认 Pro。
    expect(modeFace()).toBe('Pro');
    expect(container!.querySelector('[aria-label="Format"]')).toBeNull();

    await pick(RECRAFT.slug);
    await setCount(1);
    expect(modeFace()).toBe('Quality');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('true');
    expect(price()).toBe(442);
  });

  it('影子没过闸(目录里没挂)的组合整个不出现', async () => {
    const vectorOnly = { ...RECRAFT, shadows: [RECRAFT.shadows![0]] };
    renderPanel([vectorOnly], RECRAFT.slug);
    await setCount(1);
    // Quality 两个组合都不可达 → Mode 卡不出;Format 仍有 Image / SVG。
    expect(cardButton('Mode')).toBeUndefined();
    await pickFormat('SVG');
    expect(price()).toBe(124);

    act(() => {
      root?.unmount();
    });
    container?.remove();
    renderPanel([{ ...RECRAFT, shadows: undefined }], RECRAFT.slug);
    expect(cardButton('Mode')).toBeUndefined();
    expect(container!.querySelector('[aria-label="Format"]')).toBeNull();
  });

  it('Recreate handoff 带 mode / format → 落地恢复 Quality + SVG', async () => {
    stashHandoff({ tool: 'create-image', mode: 'quality', format: 'vector' });
    renderPanel([RECRAFT, WAN], RECRAFT.slug);
    expect(modeFace()).toBe('Quality');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('面板已挂载时同页 Recreate(LQW-210):事后 stash 也恢复 Quality + SVG', async () => {
    renderPanel([RECRAFT, WAN], RECRAFT.slug);
    expect(modeFace()).toBe('Fast');
    await act(async () => {
      stashHandoff({
        tool: 'create-image',
        canonicalModelId: RECRAFT.slug,
        mode: 'quality',
        format: 'vector',
      });
    });
    expect(modeFace()).toBe('Quality');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('当前面是别的模型时 Recreate(LQW-210):切到父条并恢复组合', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/wan2-7-image');
    renderPanel([RECRAFT, WAN], WAN.slug);
    expect(modeFace()).toBe('Pro');
    await act(async () => {
      stashHandoff({
        tool: 'create-image',
        canonicalModelId: RECRAFT.slug,
        mode: 'quality',
        format: 'vector',
      });
    });
    expect(modeFace()).toBe('Quality');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('整页加载后首次跨模型 Recreate(LQW-210 二次)', () => {

  const SHADOW_ITEM = {
    id: 'asset-shadow',
    createdAt: Date.now(),
    groupKey: '2026-09',
    kind: 'image' as const,
    contentType: 'image/svg+xml',
    url: 'https://media.test/gen/asset-shadow/o0.svg',
    thumbUrl: null,
    width: 1024,
    height: 1024,
    durationMs: null,
    resolutionLabel: null,
    prompt: 'a crane',
    title: null,
    modelSlug: 'recraft-v4-pro-vector',
    toolSlug: 'create-image',
    favorite: false,
    labelIds: [],
    folderId: null,
    jobId: 'job-shadow',
    source: 'kernel' as const,
  };

  function Host({ models }: { models: ImageModel[] }) {
    // 树里的路由段:整页加载落在 nano-banana-2;只有 router.push 才会改它。
    const [segment, setSegment] = React.useState('nano-banana-2');
    hostNavigate = (href: string) => setSegment(href.split('/').pop()!);
    const initial = models.find((m) => m.routeSlug === segment)!;
    return (
      <CreationFormPanel
        key={segment}
        mode="workbench"
        tool={tool}
        models={models}
        initialModelSlug={initial.slug}
        onSubmit={vi.fn(async () => true)}
        onSubmitBatch={vi.fn(async () => true)}
        onClose={vi.fn()}
      />
    );
  }
  let hostNavigate: (href: string) => void = () => {};

  it('就地收下包裹后不再导航,重挂不发生,Quality + SVG 保持', async () => {
    window.history.replaceState(null, '', '/en/suite/create-image/nano-banana-2');
    const localFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', localFetch);
    render(<Host models={[NANO, RECRAFT, WAN]} />);
    await setCount(1);
    expect(modeFace()).toBeNull(); // Nano 没有 Mode 卡

    const recreate = ASSET_FLOWS.find((f) => f.label === 'Recreate image')!;
    let navigated: string | null = 'unset';
    await act(async () => {
      const href = await runAssetFlow(SHADOW_ITEM, recreate);
      navigated = href;
      if (href) hostNavigate(href);
    });
    expect(navigated).toBeNull();
    // 晚到的回填 / 重挂(如果有)都要落在同一结果上:多等几拍再断言。
    await wait(50);
    expect(modeFace()).toBe('Quality');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('true');
    await setCount(1);
    expect(price()).toBe(442);
    expect(window.location.pathname).toBe('/en/suite/create-image/recraft-v4');
  });

  it('没有面板挂载(Media 库落地)时照旧返回 href,落地重挂后 mount 收包裹', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      })
    );
    const href = await runAssetFlow(
      SHADOW_ITEM,
      ASSET_FLOWS.find((f) => f.label === 'Recreate image')!
    );
    expect(href).toBe('/suite/create-image/recraft-v4');
    renderPanel([NANO, RECRAFT, WAN], RECRAFT.slug);
    expect(modeFace()).toBe('Quality');
    expect(formatButton('SVG')!.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Wan 2.7 · Mode 与 4K 门控', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/en/suite/create-image/wan2-7-image');
  });

  const chip = (tier: string) =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"][aria-label="Output"] [aria-label="Resolution"] button'
      )
    ).find((button) => button.textContent === tier)!;
  const openOutput = async () => {
    await act(async () => {
      cardButton('Output')!.click();
    });
  };

  it('默认 Pro、4:3 | 4K,价签 = wan-2.7-image-pro;悬停提示原文', async () => {
    const onSubmitBatch = renderPanel([RECRAFT, WAN], WAN.slug);
    await setCount(1);
    expect(outputFace()).toBe('4:3 | 4K');
    expect(modeFace()).toBe('Pro');
    expect(
      container!.querySelector('[data-testid="mode-card"]')!.getAttribute('title')
    ).toBe('Standard is faster. Pro supports 4K when no references attached.');
    expect(price()).toBe(124);

    const [submissions] = await submit(onSubmitBatch);
    expect(submissions[0]).toMatchObject({
      slug: 'wan-2.7-image-pro',
      modelName: 'Wan 2.7',
      formId: 'create-image:wan-2.7-image-pro',
    });
    expect(submissions[0].input.resolutionTier).toBe('4k');
  });

  it('Standard:4K 置灰、卡面落 2K、价签 = 父条;切回 Pro 4K 可选', async () => {
    const onSubmitBatch = renderPanel([RECRAFT, WAN], WAN.slug);
    await setCount(1);
    await pickMode('Standard');
    expect(price()).toBe(89);
    expect(outputFace()).toBe('4:3 | 2K');
    await openOutput();
    expect(chip('4K').disabled).toBe(true);
    expect(chip('2K').disabled).toBe(false);
    await openOutput();

    const [submissions] = await submit(onSubmitBatch);
    expect(submissions[0]).toMatchObject({
      slug: 'wan-2.7-image',
      formId: 'create-image:wan-2.7-image',
    });
    expect(submissions[0].input.resolutionTier).toBe('2k');

    await pickMode('Pro');
    expect(outputFace()).toBe('4:3 | 4K');
    await openOutput();
    expect(chip('4K').disabled).toBe(false);
  });

  it('Pro 带参考图:4K 置灰、落 2K,提交打 pro 影子 + 2k', async () => {
    stashHandoff({
      tool: 'create-image',
      refs: ['https://media.test/refs/cat.png'],
    });
    const onSubmitBatch = renderPanel([RECRAFT, WAN], WAN.slug);
    await setCount(1);
    expect(modeFace()).toBe('Pro');
    expect(outputFace()).toBe('4:3 | 2K');
    await openOutput();
    expect(chip('4K').disabled).toBe(true);
    await openOutput();

    const [submissions] = await submit(onSubmitBatch);
    expect(submissions[0].formId).toBe('create-image:wan-2.7-image-pro');
    expect(submissions[0].input.resolutionTier).toBe('2k');
    expect(submissions[0].input.imageUrls).toEqual([
      'https://media.test/refs/cat.png',
    ]);
  });
});

describe('多选态', () => {
  it('Select Multiple 选 Recraft + Wan:不出 Mode / Format,钮上是两条父条价之和', async () => {
    const onSubmitBatch = renderPanel([RECRAFT, WAN], MULTI_MODEL_SLUG);
    expect(cardButton('Mode')).toBeUndefined();
    expect(container!.querySelector('[aria-label="Format"]')).toBeNull();
    expect(price()).toBe(71 + 89);

    const [submissions] = await submit(onSubmitBatch);
    expect(submissions.map((submission) => submission.formId)).toEqual([
      'create-image:recraft-v4',
      'create-image:wan-2.7-image',
    ]);
  });
});
