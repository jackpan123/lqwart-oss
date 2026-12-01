// @vitest-environment jsdom

/**
 * LQW-180:LQW-163 的回归 —— 视频面经**裸路由**重新进入(页签切回、Recreate
 * 往返、从别的面导航回来)时,当前模型在草稿里记下的 Output 类参数
 * (`byModel[slug]`)被清成 `{}`,面板回到该模型的默认档。
 *
 * 裸路由进入要走三步:记住的模型恢复(loadToolModel → switchModel)、草稿
 * 水合、面内切模型的缓存交换。无论先后,当前模型都显示它在 byModel 里记过的
 * 值,落盘也不许拿空值把记过的值冲掉。
 *
 * 渲染**真实** VideoFormPanel(经 VideoWorkbench);只把模型弹框换成直切钮。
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
  loadToolModel,
  loadVideoDraft,
  saveToolModel,
  saveVideoDraft,
} from '@/shared/blocks/image-suite/creation-memory';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import { videoToolBySlug } from '@/shared/blocks/video-suite/data';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'lqw-180-test-user' },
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
      {['seedance-2.0', 'wan-2.2'].map((slug) => (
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
const MODELS = [
  pool('kling-3-omni-video'),
  pool('seedance-2.0'),
  pool('wan-2.2'),
];

/** 选择卡的值行(标题 span 的下一格)。 */
const cardValue = (title: string) =>
  screen.getByText(title, { selector: 'span' }).nextElementSibling
    ?.textContent ?? '';

/** 裸路由 `/suite/animate-video`:路由初始模型 = `defaultSlug`。 */
function renderBare(defaultSlug: string): ReturnType<typeof render> {
  window.history.pushState(null, '', `/suite/${I2V.slug}`);
  return render(
    <VideoWorkbench
      tool={I2V}
      models={MODELS as never}
      activeSlug={defaultSlug}
    />
  );
}

/**
 * 模型记忆有两份:creation-memory 的 modelByTool(slug,loadToolModel 读)与
 * 面板自己的 `video-suite:last-model:<tool>`(routeSlug,面内切过模型才有)。
 * 线上走过面内切模型的人两份都有 —— 后者那条恢复会先把地址改成带段的。
 */
function seedWanDraft({ lastModel }: { lastModel: boolean }) {
  saveToolModel('animate-video', 'wan-2.2');
  if (lastModel) {
    window.localStorage.setItem(
      'video-suite:last-model:animate-video',
      'wan2-2'
    );
  }
  saveVideoDraft('animate-video', {
    modelSlug: 'wan-2.2',
    byModel: { 'wan-2.2': { resolution: '480p', duration: 7 } },
    input: {
      tool: 'animate-video',
      prompt: PROMPT,
      imageUrls: [REF],
      resolution: '480p',
      duration: 7,
    },
  });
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

/** 等过落盘的 300ms debounce,再读草稿里 wan-2.2 那一格。 */
async function settledWanByModel() {
  await new Promise((resolve) => setTimeout(resolve, 600));
  return loadVideoDraft('animate-video')?.byModel?.['wan-2.2'];
}

async function expectWanRestored(defaultSlug: string) {
  const { container } = renderBare(defaultSlug);
  if (defaultSlug !== 'wan-2.2') {
    await waitFor(() => expect(window.location.pathname).toContain('wan2-2'));
  }
  await waitFor(() => {
    expect(cardValue('Output')).toContain('480p');
    expect(cardValue('Output')).toContain('7s');
  });
  // 提示词、起始帧跨模型照旧(LQW-163 口径)。
  expect(screen.getByText(PROMPT)).toBeTruthy();
  expect(container.querySelector(`img[src="${REF}"]`)).not.toBeNull();
  expect(await settledWanByModel()).toEqual({
    resolution: '480p',
    duration: 7,
  });
  expect(cardValue('Output')).toContain('480p');
  expect(cardValue('Output')).toContain('7s');
}

describe('裸路由重进:当前模型记过的 Output 不被清空', () => {
  it('路由初始模型就是 wan-2.2:显示 480p / 7s,落盘后 byModel 仍在', async () => {
    seedWanDraft({ lastModel: true });
    await expectWanRestored('wan-2.2');
  });

  it('路由初始模型不是 wan-2.2,只有 modelByTool(水合里 switchModel):结果相同', async () => {
    seedWanDraft({ lastModel: false });
    await expectWanRestored('kling-3-omni-video');
  });

  it('路由初始模型不是 wan-2.2,两份记忆都有(先 last-model 恢复改地址、再水合):结果相同', async () => {
    seedWanDraft({ lastModel: true });
    await expectWanRestored('kling-3-omni-video');
  });

  it('初始模型字段表不同(seedance-2.0 带 Mode 卡):结果相同', async () => {
    seedWanDraft({ lastModel: true });
    await expectWanRestored('seedance-2.0');
  });

  it('只有 last-model(modelByTool 没记):仍按 wan-2.2 水合', async () => {
    seedWanDraft({ lastModel: true });
    window.localStorage.removeItem('lqwart:creation-memory');
    await expectWanRestored('kling-3-omni-video');
  });
});

/**
 * LQW-181:模型记忆收敛成一条权威 —— `video-suite:last-model:<tool>`。
 * modelByTool 在视频面只在 last-model 缺席时读一次做老数据迁移,再不写回。
 */
describe('模型记忆单一权威(LQW-181)', () => {
  const LAST_MODEL_KEY = 'video-suite:last-model:animate-video';

  it('面内切模型:只写 last-model,modelByTool 不被写入', async () => {
    renderBare('kling-3-omni-video');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBeNull();
    fireEvent.click(screen.getByText('mock-select-wan-2.2'));
    await waitFor(() => expect(window.location.pathname).toContain('wan2-2'));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBe('wan2-2');
    expect(loadToolModel('animate-video')).toBeNull();
  });

  it('迁移:只有 modelByTool 时按它水合,并把 last-model 回填成同一个模型', async () => {
    saveToolModel('animate-video', 'wan-2.2');
    renderBare('kling-3-omni-video');
    await waitFor(() => expect(window.location.pathname).toContain('wan2-2'));
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBe('wan2-2');
  });

  it('迁移:modelByTool 记的就是路由初始模型:不改地址,last-model 照样回填', async () => {
    saveToolModel('animate-video', 'kling-3-omni-video');
    renderBare('kling-3-omni-video');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(window.location.pathname).toBe('/suite/animate-video');
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBe('kling-3-omni');
  });

  it('last-model 已有记录(即便等于路由初始模型):不被陈旧的 modelByTool 压过', async () => {
    saveToolModel('animate-video', 'wan-2.2');
    window.localStorage.setItem(LAST_MODEL_KEY, 'kling-3-omni');
    renderBare('kling-3-omni-video');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(window.location.pathname).toBe('/suite/animate-video');
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBe('kling-3-omni');
  });

  it('两键都空:落到路由初始模型,不改地址', async () => {
    renderBare('kling-3-omni-video');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(window.location.pathname).toBe('/suite/animate-video');
    expect(window.localStorage.getItem(LAST_MODEL_KEY)).toBeNull();
  });
});
