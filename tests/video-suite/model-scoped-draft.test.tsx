// @vitest-environment jsdom

/**
 * LQW-163:视频面板的 Output 类参数(时长 / 分辨率 / 比例 / 音轨开关)按模型各记
 * creation-store:formDataCache 按「模型:模式」存,sharedParams 跨模型)。
 *
 * 两条路径共用一套规则(modelScopedSlots):
 * ① 刷新 / 换 URL 时的草稿水合 —— 草稿是别的模型存的,先剥那几位,再铺
 *    `byModel[目标模型]`;同模型整份回灌;
 * ② 面内 Model 弹框切模型 —— 先存当前模型那几位,再铺目标模型记过的。
 *
 * 渲染的是**真实** VideoFormPanel(经 VideoWorkbench);只把模型弹框换成直切钮
 * (弹框交互不在本票范围),被测行为全在面板本体里。
 */
import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadVideoDraft,
  saveVideoDraft,
} from '@/shared/blocks/image-suite/creation-memory';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import {
  modelScopedSlots,
  resolveVideoFields,
  stripModelScopedInput,
} from '@/shared/blocks/video-suite/model-fields';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-163-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: ReactNode; right: ReactNode }) => (
    <div>
      <main>{left}</main>
      <aside>{right}</aside>
    </div>
  ),
}));

vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: () => <div data-testid="asset-library" />,
}));

// 模型弹框:每条要切的模型一颗直切钮(走面板真实的 onSelect → swap → switchModel)。
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({ onSelect }: { onSelect: (slug: string) => void }) => (
    <div>
      {['seedance-2.0', 'seedance-2.5', 'ltx-2.5'].map((slug) => (
        <button key={slug} type="button" onClick={() => onSelect(slug)}>
          {`mock-select-${slug}`}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));

vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const T2V = videoToolBySlug('create-video')!;
const I2V = videoToolBySlug('animate-video')!;
const REF = 'https://media.example.com/test/ref-cat.png';
const PROMPT = 'A cat walking on the moon';

const pool = (slug: string) => ({
  ...VIDEO_MODEL_DECOR[slug],
  slug,
  name: slug,
  credits: 100,
  unit: 'second',
});
const MODELS = [pool('seedance-2.0'), pool('seedance-2.5'), pool('ltx-2.5')];

/** 选择卡的值行(标题 span 的下一格)。 */
const cardValue = (title: string) =>
  screen.getByText(title, { selector: 'span' }).nextElementSibling
    ?.textContent ?? '';

/** 音轨开关(Auto Polish 之外的那颗)。 */
const audioSwitch = () =>
  screen
    .getAllByRole('switch')
    .find((node) => node.getAttribute('aria-label') !== 'Auto Polish');

function renderAt(
  tool: typeof T2V,
  slug: string
): ReturnType<typeof render> {
  const routeSlug = VIDEO_MODEL_DECOR[slug].routeSlug;
  window.history.pushState(null, '', `/suite/${tool.slug}/${routeSlug}`);
  return render(
    <VideoWorkbench tool={tool} models={MODELS as never} activeSlug={slug} />
  );
}

/** 新鲜渲染一条模型(无草稿)时 Output 卡的读数 = 它自己的默认。 */
function defaultOutputOf(tool: typeof T2V, slug: string): string {
  window.localStorage.clear();
  const view = renderAt(tool, slug);
  const value = cardValue('Output');
  view.unmount();
  window.localStorage.clear();
  return value;
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: {
      configurable: true,
      value: () => new DOMRect(),
    },
  });
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, json: async () => ({}) }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

/* ------------------------------------------------------------------ *
 * 判定(纯函数)
 * ------------------------------------------------------------------ */

describe('modelScopedSlots / stripModelScopedInput', () => {
  it('create-video 未声明 modelScopedParams:Output 三节 + 音轨开关恒定按模型记', () => {
    const fields = resolveVideoFields(T2V, '', {
      ...VIDEO_MODEL_DECOR['seedance-2.0'],
      slug: 'seedance-2.0',
    } as never);
    const params = modelScopedSlots(fields, T2V.modelScopedParams)
      .map((slot) => slot.param)
      .sort();
    expect(params).toEqual(
      ['aspectRatio', 'duration', 'generateAudio', 'resolution'].sort()
    );
  });

  it('剥值只动那几位:prompt / 参考图 / 其它 toolParams 原样', () => {
    const fields = resolveVideoFields(T2V, '', {
      ...VIDEO_MODEL_DECOR['seedance-2.0'],
      slug: 'seedance-2.0',
    } as never);
    const stripped = stripModelScopedInput(
      {
        prompt: PROMPT,
        imageUrls: [REF],
        duration: 10,
        resolution: '480p',
        aspectRatio: '9:16',
        generateAudio: false,
        generate_audio: false,
        toolParams: { videoMode: 'pro' },
      },
      modelScopedSlots(fields, T2V.modelScopedParams)
    );
    expect(stripped).toEqual({
      prompt: PROMPT,
      imageUrls: [REF],
      toolParams: { videoMode: 'pro' },
    });
  });

  it('modify-video 的 keepAudio(声明了 param 的 Audio 开关)只按 modelScopedParams 走', () => {
    const tool = videoToolBySlug('modify-video')!;
    const fields = resolveVideoFields(tool, '', null);
    const slots = modelScopedSlots(fields, tool.modelScopedParams);
    expect(slots.filter((slot) => slot.param === 'generateAudio')).toEqual([]);
    expect(slots.filter((slot) => slot.kind === 'switch')).toEqual([
      expect.objectContaining({ param: 'keepAudio' }),
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * ① 草稿水合
 * ------------------------------------------------------------------ */

describe('草稿水合:Output 类参数按模型', () => {
  it('旧草稿(无 byModel)是 2.5 存的 → 打开 2.0:提示词保留(参考图保留见剥值用例),分辨率 / 时长 / 比例 / 音轨回到 2.0 自己的默认', () => {
    const fresh = defaultOutputOf(T2V, 'seedance-2.0');
    expect(fresh).toContain('720p');
    saveVideoDraft('create-video', {
      modelSlug: 'seedance-2.5',
      input: {
        tool: 'create-video',
        prompt: PROMPT,
        imageUrls: [REF],
        duration: 12,
        resolution: '480p',
        aspectRatio: '9:16',
        generateAudio: false,
      },
    });
    renderAt(T2V, 'seedance-2.0');
    expect(cardValue('Output')).toBe(fresh);
    expect(audioSwitch()?.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(PROMPT)).toBeTruthy();
  });

  it('同模型草稿照旧整份回灌', () => {
    saveVideoDraft('create-video', {
      modelSlug: 'seedance-2.0',
      input: {
        tool: 'create-video',
        prompt: PROMPT,
        duration: 12,
        resolution: '480p',
        aspectRatio: '9:16',
        generateAudio: false,
      },
    });
    renderAt(T2V, 'seedance-2.0');
    const output = cardValue('Output');
    expect(output).toContain('480p');
    expect(output).toContain('12s');
    expect(output).toContain('9:16');
    expect(audioSwitch()?.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(PROMPT)).toBeTruthy();
  });

  it('别的模型存的草稿 + byModel[目标]:铺目标模型自己记过的那几位', () => {
    saveVideoDraft('create-video', {
      modelSlug: 'seedance-2.5',
      byModel: {
        'seedance-2.0': { resolution: '1080p', duration: 8 },
        'seedance-2.5': { resolution: '480p' },
      },
      input: {
        tool: 'create-video',
        prompt: PROMPT,
        duration: 12,
        resolution: '480p',
      },
    });
    renderAt(T2V, 'seedance-2.0');
    const output = cardValue('Output');
    expect(output).toContain('1080p');
    expect(output).toContain('8s');
    expect(screen.getByText(PROMPT)).toBeTruthy();
  });

  it('时长不串:2.0 存的 10s 不带到 LTX 2.5(它自己默认 6s)', () => {
    saveVideoDraft('create-video', {
      modelSlug: 'seedance-2.0',
      input: { tool: 'create-video', prompt: PROMPT, duration: 10 },
    });
    renderAt(T2V, 'ltx-2.5');
    const output = cardValue('Output');
    expect(output).toContain('6s');
    expect(output).not.toContain('10s');
  });

  it('i2v(animate-video)同一规则:2.5 存的 480p 不带到 2.0', () => {
    const fresh = defaultOutputOf(I2V, 'seedance-2.0');
    saveVideoDraft('animate-video', {
      modelSlug: 'seedance-2.5',
      input: {
        tool: 'animate-video',
        prompt: PROMPT,
        imageUrls: [REF],
        resolution: '480p',
        duration: 12,
      },
    });
    const { container } = renderAt(I2V, 'seedance-2.0');
    expect(cardValue('Output')).toBe(fresh);
    expect(screen.getByText(PROMPT)).toBeTruthy();
    // 起始帧(源素材)跨模型照旧。
    expect(container.querySelector(`img[src="${REF}"]`)).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * ② 面内切模型 + 落盘
 * ------------------------------------------------------------------ */

describe('面内 Model 弹框切模型:同一套规则', () => {
  it('2.0 → 2.5 显示 2.5 的默认;2.5 改 720p → 切 2.0 → 回 2.5 仍 720p;刷新后仍是', async () => {
    const fresh25 = defaultOutputOf(T2V, 'seedance-2.5');
    expect(fresh25).toContain('480p');
    const fresh20 = defaultOutputOf(T2V, 'seedance-2.0');

    const view = renderAt(T2V, 'seedance-2.0');
    expect(cardValue('Output')).toBe(fresh20);

    fireEvent.click(screen.getByText('mock-select-seedance-2.5'));
    await waitFor(() => expect(cardValue('Output')).toBe(fresh25));

    fireEvent.click(screen.getByText('Output', { selector: 'span' }));
    fireEvent.click(screen.getByRole('radio', { name: '720p' }));
    await waitFor(() => expect(cardValue('Output')).toContain('720p'));
    const edited25 = cardValue('Output');

    fireEvent.click(screen.getByText('mock-select-seedance-2.0'));
    await waitFor(() => expect(cardValue('Output')).toBe(fresh20));

    fireEvent.click(screen.getByText('mock-select-seedance-2.5'));
    await waitFor(() => expect(cardValue('Output')).toBe(edited25));

    // 落盘(300ms debounce)后 byModel 记着 2.5 的 720p。
    await waitFor(
      () =>
        expect(
          loadVideoDraft('create-video')?.byModel?.['seedance-2.5']
        ).toMatchObject({ resolution: '720p' }),
      { timeout: 2000 }
    );

    // 整页刷新:重挂同一条 URL,仍是 720p;换去 2.0 的 URL 是 2.0 的默认。
    view.unmount();
    const again = renderAt(T2V, 'seedance-2.5');
    expect(cardValue('Output')).toBe(edited25);
    again.unmount();
    renderAt(T2V, 'seedance-2.0');
    expect(cardValue('Output')).toBe(fresh20);
  });

  it('提示词跨模型照旧', async () => {
    saveVideoDraft('create-video', {
      modelSlug: 'seedance-2.0',
      input: { tool: 'create-video', prompt: PROMPT },
    });
    renderAt(T2V, 'seedance-2.0');
    fireEvent.click(screen.getByText('mock-select-seedance-2.5'));
    await waitFor(() => expect(window.location.pathname).toContain('-2-5'));
    expect(screen.getByText(PROMPT)).toBeTruthy();
  });
});
