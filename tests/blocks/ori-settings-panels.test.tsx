// @vitest-environment happy-dom
/**
 * 「Change settings」按工具分发(批⑩,车道 O):注册表 + 盖层宿主。
 *
 * - 注册表:六面有面板、edit-image 没有(走跳页兜底);顶栏文案与各域 data.ts
 *   面板挂上后由它自己按 data.ts 画 —— 两串漂了会在挂上那一帧跳字);
 * - `initialModelSlugOf` / `resolveInitialModel`:只在供给里找得到才水合(按 formId
 *   模型段或 detail.model),缺席档(null)跳过;Mode 高档影子模型(wan-3.0-prime /
 *   seedance-2.0-fast / ltx-2.5-pro = 某条的 `pro.slug`)映射回**父条** + proTier,
 *   视频面板由 `proTierInput` 把 `toolParams.videoMode = 'pro'` 落进 initialInput
 *   (面板的 Mode 卡水合读的正是它,提交 formId 与价签才回到影子条);
 * - 视频面板在聊天里**不摆数量步进器**(`tool.count` 去掉):一张提案 = 一单,
 *   步进器留着只会让钮上写 ✦N×单价而实扣单价;
 * - 盖层:GET 期间骨架(h2 工具名 + ✕ + 转圈)→ 按 `detail.tool` 取面板、把该面
 *   的供给与提案值原样喂给它(mode 'chat')→ 面板交出提交体后 PATCH `{formId,
 *   input}` 再按**新卡上的价** confirm → onSubmitted;PATCH 失败面板保持打开
 *   (onSubmit 回 false)、不 confirm;已提交过的卡直接说明,不摆表单。
 *
 * 五张面板本体各有自己的测试(creation-form-panel / *-form-panel.test.tsx),
 * 这里全换成记录 props 的桩:要证的是**分发接线**,不是表单。`next/dynamic`
 * 在 vitest 下要自己搭(与 runtime-workbench.test.tsx 同一只替身),保留
 * 「loader 只在真渲染时跑」与「装块期间画 loading」两条语义。
 *
 * ⚠️ 批⑩ 是五条车道并行:注册表里的 `import()` 指向的三张面板(video /
 * music / voice-over)可能还没落地,而 vite 的 import-analysis 在**转换**注册表
 * 那一刻就要求它们解析得到(`vi.mock` 工厂挡不住这一步)。所以整份用例按
 * 「面板文件是否都在」自动跳过:没齐时打一行 warn 跳过(不是假绿 —— 跳过在
 * 报告里可见),齐了就是真跑。车道 O 已用别名到空桩的临时配置把本文件跑绿
 * 过一遍(见 PR 说明)。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, lazy, Suspense, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OriProposalDetail } from '@/shared/contracts/ori';

const PANEL_FILES = [
  'src/shared/blocks/image-suite/creation-form-panel.tsx',
  'src/shared/blocks/video-suite/video-form-panel.tsx',
  'src/shared/blocks/audio-suite/voice-over-form-panel.tsx',
  'src/shared/blocks/audio-suite/music-form-panel.tsx',
  'src/shared/blocks/audio-suite/sound-effect-form-panel.tsx',
];
/* vitest 的 cwd = 仓库根(pnpm vitest run 从根跑;vitest.config 的 root 同)。 */
const missingPanels = PANEL_FILES.filter(
  (file) => !existsSync(join(process.cwd(), file))
);
/*
 * `ORI_SETTINGS_PANELS_TEST_FORCE=1`:车道 O 的临时跑法 —— 用一份把缺席面板
 * 别名到空桩的 vitest 配置强制真跑(vi.mock 工厂仍然生效)。仓库配置下不设。
 */
const panelsLanded =
  missingPanels.length === 0 ||
  process.env.ORI_SETTINGS_PANELS_TEST_FORCE === '1';
if (!panelsLanded) {
  console.warn(
    `[ori-settings-panels.test] skipped — panel files not landed yet: ${missingPanels.join(', ')}`
  );
}

/** 每张桩面板最近一次收到的 props(按面分槽)。 */
const seen = vi.hoisted(() => ({
  props: {} as Record<string, Record<string, unknown> | undefined>,
}));

vi.mock('next/dynamic', () => ({
  default: (
    loader: () => Promise<
      | ComponentType<Record<string, unknown>>
      | { default: ComponentType<Record<string, unknown>> }
    >,
    options?: { loading?: (props: Record<string, unknown>) => React.ReactNode }
  ) => {
    const Lazy = lazy(async () => {
      const loaded = await loader();
      return 'default' in loaded ? loaded : { default: loaded };
    });
    return function DynamicStub(props: Record<string, unknown>) {
      return createElement(
        Suspense,
        { fallback: options?.loading ? options.loading({}) : null },
        createElement(Lazy, props)
      );
    };
  },
}));

/** 桩面板:记 props,并把 onSubmit 挂到一颗钮上,让用例能替表单「点 Generate」。 */
function stubPanel(slot: string) {
  return function StubPanel(props: Record<string, unknown>) {
    seen.props[slot] = props;
    const tool = props.tool as { slug: string } | undefined;
    return (
      <div
        data-testid={`stub-${slot}`}
        data-mode={String(props.mode)}
        data-tool={tool?.slug}
      >
        <button
          type="button"
          data-testid={`stub-${slot}-submit`}
          onClick={() => {
            const onSubmit = props.onSubmit as (
              input: Record<string, unknown>,
              meta: { formId: string; credits: number }
            ) => Promise<boolean>;
            void onSubmit(
              { prompt: 'edited prompt', duration: 8 },
              { formId: 'create-video:seedance-2.5', credits: 42 }
            ).then((ok) => {
              seen.props[`${slot}-result`] = { ok };
            });
          }}
        >
          submit
        </button>
      </div>
    );
  };
}

vi.mock('@/shared/blocks/image-suite/creation-form-panel', () => ({
  CreationFormPanel: stubPanel('image'),
}));
vi.mock('@/shared/blocks/video-suite/video-form-panel', () => ({
  VideoFormPanel: stubPanel('video'),
}));
vi.mock('@/shared/blocks/audio-suite/voice-over-form-panel', () => ({
  VoiceOverFormPanel: stubPanel('voice-over'),
}));
vi.mock('@/shared/blocks/audio-suite/music-form-panel', () => ({
  MusicFormPanel: stubPanel('music'),
}));
vi.mock('@/shared/blocks/audio-suite/sound-effect-form-panel', () => ({
  SoundEffectFormPanel: stubPanel('sound-effect'),
}));

const refreshCredits = vi.fn(async () => {});
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: { id: 'u1' }, refreshCredits }),
}));
const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
    info: vi.fn(),
  }),
}));

/*
 * 注册表模块只在面板齐了才装(见文件头注):`import()` 的转换期解析就发生在
 * 这一句。没齐时下面的 describe 全部 skip,这几个绑定不会被读到。
 */
type PanelsModule = typeof import('@/shared/blocks/ori/ori-settings-panels');
type OverlayModule = typeof import('@/shared/blocks/ori/ori-settings-overlay');
/* 纯类型引用,TS 擦除,不触发 vite 对注册表模块的转换。 */
type OriSettingsCatalogs =
  import('@/shared/blocks/ori/ori-settings-panels').OriSettingsCatalogs;
/* 没齐时这些绑定是 undefined —— 两个 describe 都 skipIf 了,不会被读到。 */
const {
  hasOriSettingsPanel,
  initialModelSlugOf,
  ORI_SETTINGS_PANEL_TOOLS,
  oriSettingsPanelLabel,
  proTierInput,
  resolveInitialModel,
} = panelsLanded
  ? await import('@/shared/blocks/ori/ori-settings-panels')
  : ({} as PanelsModule);
const { OriSettingsOverlay } = panelsLanded
  ? await import('@/shared/blocks/ori/ori-settings-overlay')
  : ({} as OverlayModule);
const { toolBySlug } = await import('@/shared/blocks/image-suite/data');
const { videoToolBySlug } = await import('@/shared/blocks/video-suite/data');
const { audioToolBySlug } = await import('@/shared/blocks/audio-suite/data');

/* ------------------------------------------------------------------ *
 * fixtures
 * ------------------------------------------------------------------ */

const audioModel = (slug: string) => ({
  slug,
  name: slug,
  credits: 5,
  unit: 'job',
});

/** 供给表:形状只要满足各面板的 props;桩面板不看内容。 */
const CATALOGS = {
  'create-image': [],
  'create-video': [
    { slug: 'seedance-2.5', name: 'Seedance 2.5' },
    {
      slug: 'wan-3.0',
      name: 'Wan 3.0',
      // Mode 卡第二档的影子条(video-catalog VideoModel.pro,0054)。
      pro: { slug: 'wan-3.0-prime', credits: 107, unit: 'second' },
    },
  ],
  'animate-video': [
    { slug: 'kling-3-omni', name: 'Kling 3.0 Omni' },
    {
      slug: 'wan-3.0',
      name: 'Wan 3.0',
      pro: { slug: 'wan-3.0-prime', credits: 107, unit: 'second' },
    },
  ],
  'create-voice-over': [audioModel('eleven_multilingual_v2'), null],
  'create-music': [audioModel('lyria-3'), audioModel('cassetteai-music')],
  'create-sound-effect': audioModel('eleven_text_to_sound_v2'),
} as unknown as OriSettingsCatalogs;

function detailOf(
  overrides: Partial<OriProposalDetail> & Pick<OriProposalDetail, 'tool'>
): OriProposalDetail {
  return {
    proposalId: 'p1',
    formId: `${overrides.tool}:model`,
    model: 'model',
    mediaType: 'video',
    input: { prompt: 'a slow dolly in', duration: 5 },
    credits: 30,
    state: 'proposed',
    ...overrides,
  };
}

const SESSION = 's1';
const PROPOSAL = 'p1';
const BASE = `/api/ori/sessions/${SESSION}/proposals/${PROPOSAL}`;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
}

const flush = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** 一条「按 URL + method 应答」的 fetch 桩。 */
function fetchStub(routes: Record<string, (init?: RequestInit) => unknown>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected fetch: ${key}`);
    const payload = handler(init);
    return { ok: true, json: async () => payload };
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  seen.props = {};
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ *
 * 注册表
 * ------------------------------------------------------------------ */

describe.skipIf(!panelsLanded)('ori-settings-panels · registry', () => {
  it('has a panel for the six form-driven tools and none for edit-image', () => {
    expect(ORI_SETTINGS_PANEL_TOOLS).toEqual([
      'create-image',
      'create-video',
      'animate-video',
      'create-voice-over',
      'create-music',
      'create-sound-effect',
    ]);
    for (const tool of ORI_SETTINGS_PANEL_TOOLS) {
      expect(hasOriSettingsPanel(tool)).toBe(true);
    }
    // 画布式工作台,不走 field schema → 壳走 stashHandoff + 跳页兜底。
    expect(hasOriSettingsPanel('edit-image')).toBe(false);
    expect(hasOriSettingsPanel('vfx')).toBe(false);
    // 原型链上的名字不算(`in` 会把 toString 也算成有面板)。
    expect(hasOriSettingsPanel('toString')).toBe(false);
    expect(hasOriSettingsPanel('')).toBe(false);
  });

  it('keeps the skeleton labels identical to what each panel will draw (data.ts label / title)', () => {
    expect(oriSettingsPanelLabel('create-image')).toBe(
      toolBySlug('create-image')!.label
    );
    expect(oriSettingsPanelLabel('create-video')).toBe(
      videoToolBySlug('create-video')!.label
    );
    expect(oriSettingsPanelLabel('animate-video')).toBe(
      videoToolBySlug('animate-video')!.label
    );
    expect(oriSettingsPanelLabel('create-voice-over')).toBe(
      audioToolBySlug('create-voice-over')!.title
    );
    expect(oriSettingsPanelLabel('create-music')).toBe(
      audioToolBySlug('create-music')!.title
    );
    expect(oriSettingsPanelLabel('create-sound-effect')).toBe(
      audioToolBySlug('create-sound-effect')!.title
    );
  });

  it('hydrates the model only when the supply carries it (formId segment or detail.model), skipping absent tiers', () => {
    const supply = [{ slug: 'a' }, null, { slug: 'gemini-3.1-flash' }];
    expect(
      initialModelSlugOf({ formId: 'create-image:a', model: 'a' }, supply)
    ).toBe('a');
    // 模型 id 自己带点:按第一个冒号切。
    expect(
      initialModelSlugOf(
        { formId: 'create-image:gemini-3.1-flash', model: 'x' },
        supply
      )
    ).toBe('gemini-3.1-flash');
    // formId 段认不出、detail.model 认得出 → 用后者。
    expect(initialModelSlugOf({ formId: 'weird', model: 'a' }, supply)).toBe(
      'a'
    );
    // 都不在供给里(下架)→ undefined,面板按自己的默认起手。
    expect(
      initialModelSlugOf({ formId: 'create-image:gone', model: 'gone' }, supply)
    ).toBeUndefined();
    expect(
      initialModelSlugOf({ formId: 'create-image:a', model: 'a' }, [])
    ).toBeUndefined();
    expect(
      initialModelSlugOf({ formId: 'create-sound-effect:a', model: 'a' }, [
        null,
      ])
    ).toBeUndefined();
  });

  it('maps a Mode-tier shadow model (pro.slug) back to its parent entry and flags the tier', () => {
    const supply = [
      { slug: 'seedance-2.5' },
      { slug: 'wan-3.0', pro: { slug: 'wan-3.0-prime' } },
      { slug: 'seedance-2.0', pro: { slug: 'seedance-2.0-fast' } },
      null,
    ];
    // agent 可以合法提议 model='wan-3.0-prime'(影子表单),池里只有父条。
    expect(
      resolveInitialModel(
        { formId: 'create-video:wan-3.0-prime', model: 'wan-3.0-prime' },
        supply
      )
    ).toEqual({ slug: 'wan-3.0', proTier: true });
    expect(
      initialModelSlugOf(
        { formId: 'create-video:wan-3.0-prime', model: 'wan-3.0-prime' },
        supply
      )
    ).toBe('wan-3.0');
    // 父条自己 = Standard。
    expect(
      resolveInitialModel(
        { formId: 'create-video:wan-3.0', model: 'wan-3.0' },
        supply
      )
    ).toEqual({ slug: 'wan-3.0', proTier: false });
    // seedance 的 Fast 档同样是 'pro' 影子条(内部值不含贵贱)。
    expect(
      resolveInitialModel(
        {
          formId: 'animate-video:seedance-2.0-fast',
          model: 'seedance-2.0-fast',
        },
        supply
      )
    ).toEqual({ slug: 'seedance-2.0', proTier: true });
    // formId 段是权威(服务端按它定价 / PATCH),detail.model 只是兜底。
    expect(
      resolveInitialModel(
        { formId: 'create-video:wan-3.0-prime', model: 'wan-3.0' },
        supply
      )
    ).toEqual({ slug: 'wan-3.0', proTier: true });
    expect(
      resolveInitialModel({ formId: 'weird', model: 'wan-3.0-prime' }, supply)
    ).toEqual({ slug: 'wan-3.0', proTier: true });
    // 影子条下架(父条上没有 pro)→ 认不出,面板按自己的默认起手。
    expect(
      resolveInitialModel(
        { formId: 'create-video:wan-3.0-prime', model: 'wan-3.0-prime' },
        [{ slug: 'wan-3.0' }, { slug: 'x', pro: null }]
      )
    ).toBeUndefined();
  });

  it('proTierInput lands videoMode=pro in toolParams and keeps every other key', () => {
    expect(proTierInput({ prompt: 'p', duration: 5 })).toEqual({
      prompt: 'p',
      duration: 5,
      toolParams: { videoMode: 'pro' },
    });
    // 已有的 toolParams 其它键保留,videoMode 被拨到 pro。
    expect(
      proTierInput({
        prompt: 'p',
        toolParams: { upscaleFactor: 2, videoMode: 'standard' },
      })
    ).toEqual({
      prompt: 'p',
      toolParams: { upscaleFactor: 2, videoMode: 'pro' },
    });
    // 不是对象的 toolParams 整个换掉,不展开。
    expect(proTierInput({ toolParams: ['x'] })).toEqual({
      toolParams: { videoMode: 'pro' },
    });
    // 不改入参。
    const input = { prompt: 'p', toolParams: { a: 1 } };
    proTierInput(input);
    expect(input).toEqual({ prompt: 'p', toolParams: { a: 1 } });
  });
});

/* ------------------------------------------------------------------ *
 * 盖层宿主
 * ------------------------------------------------------------------ */

describe.skipIf(!panelsLanded)(
  'OriSettingsOverlay · dispatch by detail.tool',
  () => {
    it("draws the tool's skeleton while loading, then mounts that tool's panel with its own supply and the proposal values", async () => {
      const detail = detailOf({
        tool: 'create-video',
        formId: 'create-video:wan-3.0',
        model: 'wan-3.0',
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const fetchMock = vi.fn(async () => {
        await gate;
        return {
          ok: true,
          json: async () => ({ success: true, data: detail }),
        };
      });
      vi.stubGlobal('fetch', fetchMock);
      const onClose = vi.fn();

      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-video"
          catalogs={CATALOGS}
          onClose={onClose}
          onSubmitted={vi.fn()}
        />
      );

      // GET 期间:顶栏 h2 = 工具名、转圈(role=status)、✕ 可关。
      expect(container!.querySelector('h2')?.textContent).toBe('Create Video');
      expect(container!.querySelector('[role="status"]')).not.toBeNull();
      await act(async () => {
        container!
          .querySelector<HTMLButtonElement>('button[aria-label="Close"]')!
          .click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(BASE);

      release();
      await flush();
      await flush();

      const stub = container!.querySelector('[data-testid="stub-video"]')!;
      expect(stub).not.toBeNull();
      expect(stub.getAttribute('data-mode')).toBe('chat');
      expect(stub.getAttribute('data-tool')).toBe('create-video');
      // 别的面板一张都没挂。
      expect(container!.querySelector('[data-testid="stub-image"]')).toBeNull();
      expect(container!.querySelector('[data-testid="stub-music"]')).toBeNull();

      const props = seen.props.video!;
      // 供给 = 该面那一条(同一引用),模型按 formId 段水合,表单值原样。
      expect(props.models).toBe(CATALOGS['create-video']);
      expect(props.initialModelSlug).toBe('wan-3.0');
      // GET 回来的 input 过了一遍 zod(新对象),按值比。
      expect(props.initialInput).toEqual(detail.input);
      expect(props.onClose).toBe(onClose);
    });

    it('lands a shadow-model proposal on its parent entry with the Mode card on the pro tier, and never shows a count stepper in chat', async () => {
      const detail = detailOf({
        tool: 'create-video',
        formId: 'create-video:wan-3.0-prime',
        model: 'wan-3.0-prime',
        input: { prompt: 'a slow dolly in', duration: 5, resolution: '1080p' },
      });
      vi.stubGlobal(
        'fetch',
        fetchStub({ [`GET ${BASE}`]: () => ({ success: true, data: detail }) })
      );
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-video"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={vi.fn()}
        />
      );
      await flush();
      await flush();
      const props = seen.props.video!;
      // 池里只有父条:模型落 wan-3.0,Mode 卡拨到 pro(面板据此把提交 formId
      // 与价签换回 wan-3.0-prime —— 与卡上那单同一条引擎同一个价)。
      expect(props.models).toBe(CATALOGS['create-video']);
      expect(props.initialModelSlug).toBe('wan-3.0');
      expect(props.initialInput).toEqual({
        ...detail.input,
        toolParams: { videoMode: 'pro' },
      });
      // 聊天里一张提案 = 一单:工具配置去掉 count,步进器 / 价签乘数 / 批量
      // 三处同时按 1 走;其余配置与工作台那份同一引用。
      const tool = props.tool as {
        slug: string;
        count?: unknown;
        fields: unknown;
        capability?: string;
      };
      const workbenchTool = videoToolBySlug('create-video')!;
      expect(workbenchTool.count).toEqual([1, 8]);
      expect(tool.count).toBeUndefined();
      expect(tool.slug).toBe('create-video');
      expect(tool.fields).toBe(workbenchTool.fields);
      expect(tool.capability).toBe(workbenchTool.capability);
      act(() => {
        root?.unmount();
      });

      // Frame to Video 同一张面板换 tool:同样没有步进器。
      const i2v = detailOf({
        tool: 'animate-video',
        formId: 'animate-video:kling-3-omni',
        model: 'kling-3-omni',
        input: {
          prompt: 'wave',
          imageUrls: ['https://media.example.com/a.png'],
        },
      });
      vi.stubGlobal(
        'fetch',
        fetchStub({ [`GET ${BASE}`]: () => ({ success: true, data: i2v }) })
      );
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="animate-video"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={vi.fn()}
        />
      );
      await flush();
      await flush();
      const i2vProps = seen.props.video!;
      expect((i2vProps.tool as { slug: string }).slug).toBe('animate-video');
      expect((i2vProps.tool as { count?: unknown }).count).toBeUndefined();
      expect(i2vProps.models).toBe(CATALOGS['animate-video']);
      expect(i2vProps.initialModelSlug).toBe('kling-3-omni');
      // 非影子条的提案:表单值原样,不多出 toolParams。
      expect(i2vProps.initialInput).toEqual(i2v.input);
    });

    it('feeds the music panel both tiers and picks the tier the proposal was on', async () => {
      const detail = detailOf({
        tool: 'create-music',
        formId: 'create-music:cassetteai-music',
        model: 'cassetteai-music',
        mediaType: 'audio',
      });
      vi.stubGlobal(
        'fetch',
        fetchStub({ [`GET ${BASE}`]: () => ({ success: true, data: detail }) })
      );
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-music"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={vi.fn()}
        />
      );
      expect(container!.querySelector('h2')?.textContent).toBe('Create Music');
      await flush();
      await flush();
      const props = seen.props.music!;
      expect(props.mode).toBe('chat');
      expect((props.tool as { slug: string }).slug).toBe('create-music');
      const [quick, full] = CATALOGS['create-music'];
      expect(props.model).toBe(quick);
      expect(props.fullModel).toBe(full);
      expect(props.initialModelSlug).toBe('cassetteai-music');
    });

    it('feeds the sound-effect panel its single model and the voice-over panel its tier array', async () => {
      const sfx = detailOf({
        tool: 'create-sound-effect',
        formId: 'create-sound-effect:eleven_text_to_sound_v2',
        model: 'eleven_text_to_sound_v2',
        mediaType: 'audio',
      });
      vi.stubGlobal(
        'fetch',
        fetchStub({ [`GET ${BASE}`]: () => ({ success: true, data: sfx }) })
      );
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-sound-effect"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={vi.fn()}
        />
      );
      await flush();
      await flush();
      expect(seen.props['sound-effect']!.model).toBe(
        CATALOGS['create-sound-effect']
      );
      expect(seen.props['sound-effect']!.initialModelSlug).toBe(
        'eleven_text_to_sound_v2'
      );
      act(() => {
        root?.unmount();
      });

      const vo = detailOf({
        tool: 'create-voice-over',
        formId: 'create-voice-over:eleven_multilingual_v2',
        model: 'eleven_multilingual_v2',
        mediaType: 'audio',
      });
      vi.stubGlobal(
        'fetch',
        fetchStub({ [`GET ${BASE}`]: () => ({ success: true, data: vo }) })
      );
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-voice-over"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={vi.fn()}
        />
      );
      await flush();
      await flush();
      expect(seen.props['voice-over']!.models).toBe(
        CATALOGS['create-voice-over']
      );
      expect(seen.props['voice-over']!.initialModelSlug).toBe(
        'eleven_multilingual_v2'
      );
    });

    it('PATCHes {formId, input} then confirms at the re-priced card credits, and hands the job to the shell', async () => {
      const detail = detailOf({ tool: 'create-video' });
      const bodies: Record<string, unknown> = {};
      vi.stubGlobal(
        'fetch',
        fetchStub({
          [`GET ${BASE}`]: () => ({ success: true, data: detail }),
          [`PATCH ${BASE}`]: (init) => {
            bodies.patch = JSON.parse(String(init?.body));
            return {
              success: true,
              data: {
                block: {
                  blockType: 'generation_summary',
                  proposalId: PROPOSAL,
                  mediaType: 'video',
                  tool: 'create-video',
                  model: 'seedance-2.5',
                  title: 'Text to Video',
                  prompt: 'edited prompt',
                  credits: 77,
                  state: 'proposed',
                },
              },
            };
          },
          [`POST ${BASE}/confirm`]: (init) => {
            bodies.confirm = JSON.parse(String(init?.body));
            return { success: true, data: { jobId: 'job-9', credits: 77 } };
          },
        })
      );
      const onSubmitted = vi.fn();
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-video"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={onSubmitted}
        />
      );
      await flush();
      await flush();

      await act(async () => {
        container!
          .querySelector<HTMLButtonElement>(
            '[data-testid="stub-video-submit"]'
          )!
          .click();
      });
      await flush();

      expect(bodies.patch).toEqual({
        formId: 'create-video:seedance-2.5',
        input: { prompt: 'edited prompt', duration: 8 },
      });
      // 按新卡上的价(77)confirm,不是面板自估的 42。
      expect(bodies.confirm).toEqual({ quotedCredits: 77 });
      expect(onSubmitted).toHaveBeenCalledWith({
        proposalId: PROPOSAL,
        jobId: 'job-9',
        mediaType: 'video',
        resumeText: 'Create with changes',
      });
      expect(seen.props['video-result']).toEqual({ ok: true });
      expect(toastSuccess).toHaveBeenCalledWith(
        'Generation started in Creations'
      );
      expect(refreshCredits).toHaveBeenCalled();
    });

    it('keeps the panel open (onSubmit → false) and never confirms when the PATCH is rejected', async () => {
      const detail = detailOf({ tool: 'create-video' });
      const fetchMock = fetchStub({
        [`GET ${BASE}`]: () => ({ success: true, data: detail }),
        [`PATCH ${BASE}`]: () => ({
          success: false,
          error: { code: 'validation', message: 'duration must be 5 or 10' },
        }),
      });
      vi.stubGlobal('fetch', fetchMock);
      const onSubmitted = vi.fn();
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-video"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={onSubmitted}
        />
      );
      await flush();
      await flush();
      await act(async () => {
        container!
          .querySelector<HTMLButtonElement>(
            '[data-testid="stub-video-submit"]'
          )!
          .click();
      });
      await flush();

      expect(seen.props['video-result']).toEqual({ ok: false });
      expect(onSubmitted).not.toHaveBeenCalled();
      expect(toastError).toHaveBeenCalledWith('duration must be 5 or 10');
      // 没有 confirm 那一步。
      expect(
        fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')
      ).toBe(false);
      // 面板还挂着。
      expect(
        container!.querySelector('[data-testid="stub-video"]')
      ).not.toBeNull();
    });

    it('explains instead of mounting a form when the card was already submitted', async () => {
      const detail = detailOf({ tool: 'create-video', state: 'submitted' });
      vi.stubGlobal(
        'fetch',
        fetchStub({ [`GET ${BASE}`]: () => ({ success: true, data: detail }) })
      );
      render(
        <OriSettingsOverlay
          sessionId={SESSION}
          proposalId={PROPOSAL}
          tool="create-video"
          catalogs={CATALOGS}
          onClose={vi.fn()}
          onSubmitted={vi.fn()}
        />
      );
      await flush();
      expect(container!.querySelector('[role="alert"]')?.textContent).toBe(
        'This generation was already submitted.'
      );
      expect(container!.querySelector('h2')?.textContent).toBe('Create Video');
      expect(container!.querySelector('[data-testid="stub-video"]')).toBeNull();
    });
  }
);
