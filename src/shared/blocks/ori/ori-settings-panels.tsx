'use client';

/**
 * 「Change settings」按工具分发的表单面板注册表(批⑩)。
 *
 * 的完整表单面板**覆盖 —— 与该工具自己的 /suite 工作台左栏同一张表单(视频面
 * 就是 /suite/create-video 那张,音乐 = /suite/create-music,配音 =
 * /suite/create-voice-over,音效 = /suite/create-sound-effect)。批⑦只做了
 * create-image(`CreationFormPanel`),其余面 stashHandoff + 跳工具页;本批把
 * 「面板」扩到其它五面,链路(GET → PATCH → confirm → 回执气泡)不动。
 *
 * ## 这张表管什么
 *
 * `tool → { label, Panel }`,键同时是 `OriSettingsCatalogs` 的键(该面的模型供
 * 给),所以壳只问一句 `hasOriSettingsPanel(tool)`:有 → 盖层;没有(edit-image
 * 是画布式工作台,不走 field schema)→ 现有的跳页兜底。
 *
 * ## 为什么每张面板都是 `next/dynamic`
 *
 * 四个工作台的客户端 JS 合起来是 /suite/chat 首屏的好几倍(视频工作台一份就
 * 3.5k 行,还挂着 TipTap / 选择器 / 灯箱),而盖层只在用户点了钮之后才出现。
 * 全部懒到点开才装 —— 连原本静态 import 的 create-image 也一并懒掉,聊天页首屏
 * 比批⑦还轻。`ssr:false` 无所谓(盖层从不 SSR),写上是免得 Next 去给一个永远
 * 不会服务端渲染的块做预加载元数据。
 *
 * ## 模型供给为什么从 RSC 下传而不是面板自己取
 *
 * 各工作台是 client 组件,模型池 / 价签都由各自的 /suite 页 RSC 从 registry
 * 投影后注入(价签与内核实扣同源)。聊天里的面板要与工具页**一模一样**,唯一
 * 的办法是同一份取数 —— 两个 chat page.tsx 照各工具页的写法并行取齐,装成
 * `OriSettingsCatalogs` 下传;这里按 tool 键取出来喂给对应面板。
 *
 * ## 面板契约(spec §2)
 *
 * 每张面板都导出同形 props:`tool` + 该面的模型供给(形状照工作台原样)+
 * `initialModelSlug?` + `initialInput?`(提案的表单值 = 该工作台的提交体形状,
 * 面板据此水合)+ `onSubmit(input, { formId, credits })`(**面板不自己 POST**,
 * 宿主返回 false 表示失败、面板保持打开)+ `onClose` + `mode: 'chat' | 'workbench'`。
 * 这里一律 `mode="chat"`:不同步 URL、不写 creation-memory、不渲染 dock/返回钮,
 * 浮层盖在面板自身。
 */
import {
  createContext,
  useContext,
  useMemo,
  type ComponentType,
  type ReactElement,
} from 'react';
import dynamic from 'next/dynamic';
import { Loader2, X } from 'lucide-react';

import type { AudioToolModel } from '@/shared/blocks/audio-suite/tool-model';
import type { ImageModel } from '@/shared/blocks/image-suite/types';
import type { OriProposalDetail } from '@/shared/contracts/ori';
import type { VideoModel } from '@/shared/models/video-catalog';

/* ------------------------------------------------------------------ *
 * 契约:模型供给(chat page.tsx 在 RSC 里装,只做加法)
 * ------------------------------------------------------------------ */

/**
 * 六面的模型供给,**逐条照该工具 /suite 页自己的 RSC 取法**(同源才能保证聊天
 * 里的面板与工具页一模一样):
 *
 * - `create-image`:`fetchImageModelCatalog().createModels`
 *   (create-image/[model]/page.tsx);
 * - `create-video`:`fetchVideoModelCatalog('video.t2v')`
 *   (runtime-workbench/create-video-entry.tsx 的老面,LEGACY_CAPABILITY);
 * - `animate-video`:`fetchVideoModelCatalog()`(i2v 默认档,animate-video/page.tsx);
 * - `create-voice-over`:`loadAudioToolModelVariants('create-voice-over')`
 *   —— 四档,与 VOICE_OVER_VARIANTS 逐位对应,缺席档是 null;
 * - `create-music`:`loadAudioToolModelVariants('create-music')` —— `[Quick Clip,
 *   Full Song]`,某一档可以是 null(那一档的 tab 自己灰掉);
 * - `create-sound-effect`:`loadAudioToolModel('create-sound-effect')` —— 单条,
 *   null = 未上架(Generate 置灰)。
 *
 * 每条取数各自 `.catch(() => 空)`:目录取不到不许把聊天页打成 500,空供给时
 * 盖层照常打开、只是没有模型可选(与批⑦ create-image 的处理同款)。
 */
export interface OriSettingsCatalogs {
  'create-image': ImageModel[];
  'create-video': VideoModel[];
  'animate-video': VideoModel[];
  'create-voice-over': (AudioToolModel | null)[];
  'create-music': (AudioToolModel | null)[];
  'create-sound-effect': AudioToolModel | null;
}

/** 有面板的面 = 供给表的键。 */
export type OriSettingsPanelTool = keyof OriSettingsCatalogs;

/**
 * 面板交出提交体后宿主接手(PATCH + confirm);返回 false = 失败、面板保持打开。
 * `meta.credits` 是面板自己估的价,宿主只用来对照 —— 真正扣的是服务端 PATCH
 * 后卡上的价。图片面板的 meta 还多带 slug/modelName/key,这里不看(参数收窄
 * 是合法的:宿主接受更宽的 meta)。
 */
export type OriSettingsPanelSubmit = (
  input: Record<string, unknown>,
  meta: { formId: string; credits: number }
) => Promise<boolean>;

/** 注册表里每张面板收的统一 props;面板内部再按 tool 取供给、拼各自的接线。 */
export interface OriSettingsPanelProps {
  /** GET 回来的提案(state 已校验为 proposed):formId / model / input。 */
  detail: OriProposalDetail;
  catalogs: OriSettingsCatalogs;
  onSubmit: OriSettingsPanelSubmit;
  onClose: () => void;
}

/* ------------------------------------------------------------------ *
 * 顶栏骨架:取数 / 装块期间先画着,面板挂上那一帧顶栏不跳
 * ------------------------------------------------------------------ */

/**
 * 36 见方圆 ✕),各新面板 mode 'chat' 的顶栏也按同一串画(spec §2)。GET 期间
 * 面板还没法挂(没有 initialInput)、块还没到(dynamic 在装)、取失败 —— 三种
 * 状态都用它,✕ 始终可用,免得用户点了钮面对一块空黑。
 */
export function OriSettingsFrame({
  label,
  onClose,
  error = null,
}: {
  label: string;
  onClose: () => void;
  /** 非空 = 取数 / 装块失败的文案(role=alert);空 = 转圈(role=status)。 */
  error?: string | null;
}): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between py-2 pr-2 pl-4">
        <h2 className="min-w-0 truncate text-[16px] leading-6 font-semibold text-white">
          {label}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
        >
          <X size={16} />
        </button>
      </header>
      <div
        role={error ? 'alert' : 'status'}
        className="flex flex-1 items-center justify-center px-6 text-[13px] text-[#8a9095]"
      >
        {error ? (
          <span className="text-[#ff7a8a]">{error}</span>
        ) : (
          <Loader2 size={18} className="animate-spin" />
        )}
      </div>
    </div>
  );
}

/**
 * `next/dynamic` 的 loading 件拿不到面板的 props,而装块期间的骨架要画工具名、
 * ✕ 要能关 —— 由分发器把这两样放进 context,骨架从 context 取。
 */
const FrameContext = createContext<{ label: string; onClose: () => void }>({
  label: '',
  onClose: () => {},
});

/** 装块期间的骨架(dynamic 的 `loading`);块取失败时把话说出来而不是一直转。 */
function OriSettingsLoading({ error }: { error?: Error | null }): ReactElement {
  const { label, onClose } = useContext(FrameContext);
  return (
    <OriSettingsFrame
      label={label}
      onClose={onClose}
      error={error ? "Couldn't load this form — try again." : null}
    />
  );
}

/** 词表里查不到工具配置(静态表,理论上不会):把话说出来,✕ 仍可关。 */
function MissingTool(): ReactElement {
  const { label, onClose } = useContext(FrameContext);
  return (
    <OriSettingsFrame
      label={label}
      onClose={onClose}
      error="This tool isn't available right now."
    />
  );
}

/* ------------------------------------------------------------------ *
 * 模型水合
 * ------------------------------------------------------------------ */

/**
 * formId 的模型段。我们的 formId 是 `{tool}:{model}`(config/tools/form-id.ts),
 * 模型 id 自己可能带点(gemini-3.1-…)但不带冒号,按第一个冒号切。
 */
function modelSegmentOf(formId: string): string | undefined {
  const at = formId.indexOf(':');
  return at >= 0 ? formId.slice(at + 1) : undefined;
}

/**
 * 供给里的一条(六面的供给条目都至少有 `slug`)。`pro` 是视频池 Mode 卡第二档
 * 的影子条(video-catalog 的 `VideoModel.pro`:wan-3.0 的 Prime / seedance-2.0
 * 的 Fast / ltx-2.5 的 Pro),图片 / 音频供给没有这一位。
 */
export interface OriSupplyEntry {
  slug: string;
  pro?: { slug: string } | null;
  /**
   * 多档 Mode 卡(LQW-74 Veo 3.1 `Lite | Fast | Quality`):decor 声明的各档
   * (`slug` 缺省 = 主条那档)与目录里闸过的影子档。
   */
  modeTiers?: readonly { value: string; slug?: string }[] | null;
  tiers?: readonly { value: string; slug: string }[] | null;
}

/** 水合结果:落到供给里的哪条 + 是否要把 Mode 卡拨到第二档(影子条)。 */
export interface OriInitialModel {
  /** 供给条目的 slug(影子条时是**父条**的 slug —— 面板的池里只有父条)。 */
  slug: string;
  /**
   * 提案打的是影子条(formId 段 / detail.model = 某条的 `pro.slug`)。视频面板
   * 的池里没有影子条这一项:它靠 Mode 卡的 `videoMode === 'pro'` 把提交与价签
   * 换到 `active.pro`(video-form-panel 的 proModel),所以这里只报「要拨到
   * 第二档」,拨的动作由 `proTierInput` 落进 initialInput.toolParams。
   */
  proTier: boolean;
  /**
   * 多档 Mode 卡要拨到的档(段钮值,LQW-74)。提案打影子档 → 那一档;提案直接打
   * 主条且主条不是默认档(Veo 3.1 默认 Lite、主条是 Quality)→ 主条那档 —— 不拨
   * 的话面板按默认 Lite 起手,「改设置」就静默把提案的引擎与价钱换成另一档。
   */
  tier?: string;
}

/**
 * 只在供给里找得到才水合模型:供给是 RSC 从 registry 投的,下架的模型段面板
 * 认不出,让它按自己的默认模型起手比塞一个不存在的 slug 强。缺
 * `initialModelSlug` 时面板按 formId 后缀 / input 里的模型字段自推(spec §2)。
 *
 * 认两种落点,按「formId 段先、detail.model 后」的顺序(服务端定价 / PATCH
 * 都按 formId,它才是权威;两者正常同值,只在老行上可能缺一边):
 * 1. 直接命中某条的 `slug`;
 * 2. 命中某条的 `pro.slug`(Mode 高档影子模型)→ 落到那条**父条** + proTier。
 *    Ori 的模型目录是 getCreationForms() 里 form.model 的并集,而
 *    buildVideoCreationForms 给每条带 pro 的模型多出一张影子表单(slug =
 *    pro.slug),所以 agent 可以合法提议 model='wan-3.0-prime';池里却只有
 *    'wan-3.0'(影子只挂在 pro 上)。不映射的话面板认不出、回落池首 ——
 *    「改设置」就静默把提案的引擎与价钱换成另一条模型的(审查 high)。
 */
export function resolveInitialModel(
  detail: Pick<OriProposalDetail, 'formId' | 'model'>,
  supply: readonly (OriSupplyEntry | null | undefined)[]
): OriInitialModel | undefined {
  const segment = modelSegmentOf(detail.formId);
  const candidates = [segment, detail.model].filter(
    (id): id is string => typeof id === 'string' && id !== ''
  );
  for (const id of candidates) {
    const direct = supply.find((model) => model != null && model.slug === id);
    if (direct) {
      const mainTier = direct.modeTiers?.find((tier) => !tier.slug)?.value;
      return {
        slug: direct.slug,
        proTier: false,
        ...(mainTier ? { tier: mainTier } : {}),
      };
    }
    const parent = supply.find(
      (model) => model != null && model.pro != null && model.pro.slug === id
    );
    if (parent) return { slug: parent.slug, proTier: true };
    // 3. 多档 Mode 卡的影子档(LQW-74:veo-3.1-lite / veo-3.1-fast)→ 父条 + 那一档。
    for (const model of supply) {
      const tier = model?.tiers?.find((item) => item.slug === id);
      if (model && tier) {
        return { slug: model.slug, proTier: false, tier: tier.value };
      }
    }
  }
  return undefined;
}

/** `resolveInitialModel` 只取 slug(影子条 → 父条 slug)。 */
export function initialModelSlugOf(
  detail: Pick<OriProposalDetail, 'formId' | 'model'>,
  supply: readonly (OriSupplyEntry | null | undefined)[]
): string | undefined {
  return resolveInitialModel(detail, supply)?.slug;
}

/**
 * 把「提案打的是影子条」落进面板认得的键:视频面板的 Mode 卡是 data.ts 里
 * `param: { scope: 'tool', key: 'videoMode' }` 的 segmented 节,水合时读的正是
 * `initialInput.toolParams.videoMode`(三张 Mode 卡的第二档内部值都是 'pro',
 * seedance 的 Fast 也是 —— 'pro' 在那里的意思是「影子条」不是「更贵」)。
 * 提案体里本来没有 toolParams(ori-tools.ts 的 HIDDEN_FIELDS 不给模型),
 * 这里补上;已有的 toolParams 其它键原样保留。
 */
export function proTierInput(
  input: Record<string, unknown>,
  /** Mode 卡要拨到的段钮值:两档卡的第二档恒 'pro';多档卡(LQW-74)按档给。 */
  mode = 'pro'
): Record<string, unknown> {
  const params =
    input.toolParams &&
    typeof input.toolParams === 'object' &&
    !Array.isArray(input.toolParams)
      ? (input.toolParams as Record<string, unknown>)
      : {};
  return { ...input, toolParams: { ...params, videoMode: mode } };
}

/* ------------------------------------------------------------------ *
 * 六张面板(全部点开才装)
 * ------------------------------------------------------------------ */

/**
 * 的字段表(80KB 源码),为一个顶栏文案把它塞进聊天页首屏不划算 —— 顶栏文案
 * 由注册表的 `label` 先画着(tests/blocks/ori-settings-panels.test.tsx 钉住它与
 */
const ImagePanel = dynamic<OriSettingsPanelProps>(
  async () => {
    const [{ CreationFormPanel }, { toolBySlug }] = await Promise.all([
      import('@/shared/blocks/image-suite/creation-form-panel'),
      import('@/shared/blocks/image-suite/data'),
    ]);
    return function OriCreateImagePanel({
      detail,
      catalogs,
      onSubmit,
      onClose,
    }: OriSettingsPanelProps) {
      const tool = toolBySlug('create-image');
      if (!tool) return <MissingTool />;
      const models = catalogs['create-image'];
      return (
        <CreationFormPanel
          mode="chat"
          tool={tool}
          models={models}
          initialModelSlug={initialModelSlugOf(detail, models)}
          initialInput={detail.input}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      );
    };
  },
  { ssr: false, loading: OriSettingsLoading }
);

/**
 * Text to Video 与 Frame to Video 是 `VideoWorkbench` 同一套的两个 tool 配置
 * (video-suite/data.ts),所以是同一张 `VideoFormPanel` 换 tool —— 两条注册各
 */
function videoPanel(
  toolSlug: 'create-video' | 'animate-video'
): ComponentType<OriSettingsPanelProps> {
  return dynamic<OriSettingsPanelProps>(
    async () => {
      const [{ VideoFormPanel }, { videoToolBySlug }] = await Promise.all([
        import('@/shared/blocks/video-suite/video-form-panel'),
        import('@/shared/blocks/video-suite/data'),
      ]);
      const workbenchTool = videoToolBySlug(toolSlug);
      /*
       * 聊天里**不摆数量步进器**:一张提案 = 一单(PATCH 同一 proposalId 再
       * confirm,第 2 单起服务端必 409),面板在没有 onSubmitBatch 的宿主下也
       * 只交出首单 —— 可它的价签是 单价 × N、步进器照常渲染(count 是工具
       * 配置 data.ts 的 [1, 8],不分宿主),钮上写 ✦4p 实扣 p、4 条只出 1 条
       * (审查 medium)。去掉 `count` 后面板的步进器 / 价签乘数 / 批量三处
       * 同时按 1 走(它们都以 tool.count 为闸),面上数字 = 实扣数。
       * 在装块时算一次:面板按 `tool` 引用建字段表 memo,逐帧新建会白重算。
       */
      const chatTool = workbenchTool
        ? { ...workbenchTool, count: undefined }
        : undefined;
      return function OriVideoPanel({
        detail,
        catalogs,
        onSubmit,
        onClose,
      }: OriSettingsPanelProps) {
        const models = catalogs[toolSlug];
        /*
         * 影子模型(wan-3.0-prime / seedance-2.0-fast / ltx-2.5-pro)的提案:
         * 模型落父条、Mode 卡拨到第二档(toolParams.videoMode = 'pro'),面板
         * 的 proModel 才会把提交 formId 与价签换回影子条 —— 与卡上那单同一条
         * 引擎同一个价。initialInput 只在面板 mount 那帧读一次,这里 memo 是
         * 免得逐帧新建对象。
         */
        const initial = useMemo(() => {
          const resolved = resolveInitialModel(detail, models);
          return {
            slug: resolved?.slug,
            input: resolved?.proTier
              ? proTierInput(detail.input)
              : resolved?.tier
                ? proTierInput(detail.input, resolved.tier)
                : detail.input,
          };
        }, [detail, models]);
        if (!chatTool) return <MissingTool />;
        return (
          <VideoFormPanel
            mode="chat"
            tool={chatTool}
            models={models}
            startFrameModels={
              toolSlug === 'create-video'
                ? catalogs['animate-video']
                : undefined
            }
            initialModelSlug={initial.slug}
            initialInput={initial.input}
            onSubmit={onSubmit}
            onClose={onClose}
          />
        );
      };
    },
    { ssr: false, loading: OriSettingsLoading }
  );
}

const VoiceOverPanel = dynamic<OriSettingsPanelProps>(
  async () => {
    const [{ VoiceOverFormPanel }, { audioToolBySlug }] = await Promise.all([
      import('@/shared/blocks/audio-suite/voice-over-form-panel'),
      import('@/shared/blocks/audio-suite/data'),
    ]);
    return function OriVoiceOverPanel({
      detail,
      catalogs,
      onSubmit,
      onClose,
    }: OriSettingsPanelProps) {
      const tool = audioToolBySlug('create-voice-over');
      if (!tool) return <MissingTool />;
      /* 四档逐位对应 VOICE_OVER_VARIANTS(缺席档 null);面板按 initialModelSlug
         落到对应的模型段 / 音色家族。 */
      const models = catalogs['create-voice-over'];
      return (
        <VoiceOverFormPanel
          mode="chat"
          tool={tool}
          models={models}
          initialModelSlug={initialModelSlugOf(detail, models)}
          initialInput={detail.input}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      );
    };
  },
  { ssr: false, loading: OriSettingsLoading }
);

const MusicPanel = dynamic<OriSettingsPanelProps>(
  async () => {
    const [{ MusicFormPanel }, { audioToolBySlug }] = await Promise.all([
      import('@/shared/blocks/audio-suite/music-form-panel'),
      import('@/shared/blocks/audio-suite/data'),
    ]);
    return function OriMusicPanel({
      detail,
      catalogs,
      onSubmit,
      onClose,
    }: OriSettingsPanelProps) {
      const tool = audioToolBySlug('create-music');
      if (!tool) return <MissingTool />;
      /* 与 create-music/page.tsx 同一解构:[Quick Clip, Full Song],某档可缺席。 */
      const [quickModel, fullModel] = catalogs['create-music'];
      return (
        <MusicFormPanel
          mode="chat"
          tool={tool}
          model={quickModel ?? null}
          fullModel={fullModel ?? null}
          initialModelSlug={initialModelSlugOf(detail, [quickModel, fullModel])}
          initialInput={detail.input}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      );
    };
  },
  { ssr: false, loading: OriSettingsLoading }
);

const SoundEffectPanel = dynamic<OriSettingsPanelProps>(
  async () => {
    const [{ SoundEffectFormPanel }, { audioToolBySlug }] = await Promise.all([
      import('@/shared/blocks/audio-suite/sound-effect-form-panel'),
      import('@/shared/blocks/audio-suite/data'),
    ]);
    return function OriSoundEffectPanel({
      detail,
      catalogs,
      onSubmit,
      onClose,
    }: OriSettingsPanelProps) {
      const tool = audioToolBySlug('create-sound-effect');
      if (!tool) return <MissingTool />;
      const model = catalogs['create-sound-effect'];
      return (
        <SoundEffectFormPanel
          mode="chat"
          tool={tool}
          model={model}
          initialModelSlug={initialModelSlugOf(detail, [model])}
          initialInput={detail.input}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      );
    };
  },
  { ssr: false, loading: OriSettingsLoading }
);

/* ------------------------------------------------------------------ *
 * 注册表
 * ------------------------------------------------------------------ */

interface OriSettingsPanelEntry {
  /**
   * 顶栏 h2 的工具名 = 该面板 mode 'chat' 自己会画的那一串(图片 / 视频面是
   * data.ts 的 `label`,音频面是 `title`,与各工作台头部 h1 同源)。取数 / 装块
   * 期间由骨架先画着,面板挂上那一帧不跳字。
   */
  label: string;
  Panel: ComponentType<OriSettingsPanelProps>;
}

/**
 * `Record` 写全:供给表(`OriSettingsCatalogs`)加一面而这里没登记,编译期红,
 * 不会线上安静地走回跳页兜底。
 */
const ORI_SETTINGS_PANELS: Record<OriSettingsPanelTool, OriSettingsPanelEntry> =
  {
    'create-image': { label: 'Create Image', Panel: ImagePanel },
    'create-video': {
      label: 'Create Video',
      Panel: videoPanel('create-video'),
    },
    'animate-video': {
      label: 'Frame to Video',
      Panel: videoPanel('animate-video'),
    },
    'create-voice-over': { label: 'Create voice-over', Panel: VoiceOverPanel },
    'create-music': { label: 'Create Music', Panel: MusicPanel },
    'create-sound-effect': {
      label: 'Create Sound Effects',
      Panel: SoundEffectPanel,
    },
  };

/** 有面板的面(声明序)。 */
export const ORI_SETTINGS_PANEL_TOOLS = Object.keys(
  ORI_SETTINGS_PANELS
) as OriSettingsPanelTool[];

const PANEL_TOOL_SET: ReadonlySet<string> = new Set(ORI_SETTINGS_PANEL_TOOLS);

/**
 * 壳的分流判据:有面板 → 聊天列上盖层;没有(edit-image:画布式工作台,不走
 * field schema)→ stashHandoff + 跳工具页兜底。
 */
export function hasOriSettingsPanel(
  tool: string
): tool is OriSettingsPanelTool {
  return PANEL_TOOL_SET.has(tool);
}

/** 顶栏文案(GET 期间盖层还没有 detail,按卡上报的 tool 先画)。 */
export function oriSettingsPanelLabel(tool: OriSettingsPanelTool): string {
  return ORI_SETTINGS_PANELS[tool].label;
}

/**
 * 分发器:按 tool 取面板,把 label / onClose 放进 context 给装块骨架用。
 * 面板本体点开才装(见文件头注),装好后由它自己接管顶栏(它带 onClose)。
 */
export function OriSettingsPanel({
  tool,
  detail,
  catalogs,
  onSubmit,
  onClose,
}: OriSettingsPanelProps & { tool: OriSettingsPanelTool }): ReactElement {
  const { label, Panel } = ORI_SETTINGS_PANELS[tool];
  const frame = useMemo(() => ({ label, onClose }), [label, onClose]);
  return (
    <FrameContext.Provider value={frame}>
      <Panel
        detail={detail}
        catalogs={catalogs}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    </FrameContext.Provider>
  );
}
