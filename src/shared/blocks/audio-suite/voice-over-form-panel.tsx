'use client';

/**
 * Create voice-over 的表单面板 —— 从 `voice-over-workbench.tsx` 的左栏抽出来
 * (2026-09-02 批⑩;做法照 image-suite/creation-form-panel.tsx 批⑦)。
 *
 * Prompt 卡 → 模板胶囊行 → Voice 卡(点开 Voice library 浮层)→ Voice Control
 * 搬家不是重绘。
 *
 * ## 两个宿主
 *
 * - `VoiceOverWorkbench`(mode 'workbench'):返回钮头部 + dock 照旧;提交由
 *   工作台传进来的 `onSubmit` 走 `useAudioGeneration().submit`(幂等键 / 错误
 *   映射照旧);浮层 portal 回右栏(`overlayHost='right'` + `overlayContainer`),
 *   切模型由宿主 `onModelChange` → router.push 到带段路由(URL 段即状态)。
 * - Ori 聊天列的「Change settings」(mode 'chat'):顶栏换成 h2 + ✕、不渲染
 *   dock、不碰 URL;`initialInput`(= 提交体 `{tool, prompt, toolParams}`)反向
 *   水合字段;切模型**原地**换档(没有可 push 的路由);浮层盖在面板自身的
 *   relative 根上(`overlayHost='self'`)。
 *
 * 面板自己**不打网络**:拼好提交体交给宿主的 `onSubmit(input, meta)`,宿主
 * 返回 false 表示失败、面板保持打开。
 *
 *   eleven_multilingual_v2  audio.tts               四滑杆(speed/stability/similarity/style)
 *   eleven_v3               audio.tts_eleven_v3     **无滑杆**(端点只有 text/voice)
 *   minimax-speech-2-8-hd   audio.tts_minimax_hd    六滑杆(speed/vol/pitch/tone/intensity/timbre)
 *   minimax-speech-2-8-turbo audio.tts_minimax_turbo 同上
 *
 * `models` 数组与 data.ts 的 `VOICE_OVER_VARIANTS` 逐位对应,null = 那一档
 * 未上架(模型面板里列出但禁用)。
 *
 * ## 音色体系按模型家族分道
 *
 * eleven 家族走 Eleven 库(40 条,voice-data.ts);minimax 家族走 Minimax 库
 * (332 条)+ My Voice(用户克隆/设计出的 custom_voice_id)。两库的 id 都直接
 * 是端点值,生产实证不需要映射(voice-data.ts 头注)。
 *
 * 标价与实扣同源(model_price 投影),表单状态全在本地 useState,刷新即弃。
 */
import {
  useImperativeHandle,
  useMemo,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';

import { creationFormId } from '@/config/tools/form-id';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import {
  useFormDraftPublisher,
  type StudioFormDraft,
} from '@/shared/blocks/studio/use-form-draft-publisher';

import {
  AUDIO_SUITE_ROUTE,
  VOICE_OVER_VARIANTS,
  voiceOverVariantBySegment,
  type AudioToolConfig,
  type VoiceOverVariant,
} from './data';
import {
  GenerateBar,
  ModelRow,
  pickChipBatch,
  PromptTextarea,
  SectionCard,
  SliderRow,
  TemplateChips,
  VoicePickerRow,
  WorkbenchHeader,
} from './fields';
import { ElevenLabsMarkIcon, MinimaxHailuoIcon } from './icons';
import { ModelSelectOverlay } from './model-select-overlay';
import type { AudioToolModel } from './tool-model';
import {
  DEFAULT_ELEVEN_VOICE,
  DEFAULT_MINIMAX_VOICE,
  libraryVoiceById,
} from './voice-data';
import { VoiceLibraryOverlay, type PickedVoice } from './voice-library-overlay';

type SliderSpec = {
  key: string;
  title: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  precision?: number;
  minLabel: string;
  maxLabel: string;
};

/**
 * Eleven Multilingual v2 的四根滑杆(ElevenLabs 原生 voice_settings 默认值,
 * 这里不再复述)。
 */
const ELEVEN_CONTROLS: SliderSpec[] = [
  {
    key: 'speed',
    title: 'Speed',
    min: 0.7,
    max: 1.2,
    value: 1,
    minLabel: 'Slower',
    maxLabel: 'Faster',
  },
  {
    key: 'stability',
    title: 'Stability',
    min: 0,
    max: 1,
    value: 0.5,
    minLabel: 'More variable',
    maxLabel: 'More stable',
  },
  {
    key: 'similarity',
    title: 'Similarity Boost',
    min: 0,
    max: 1,
    value: 0.75,
    minLabel: 'Low',
    maxLabel: 'High',
  },
  {
    key: 'style',
    title: 'Style Exaggeration',
    min: 0,
    max: 1,
    value: 0,
    minLabel: 'None',
    maxLabel: 'Exaggerated',
  },
];

/**
 *   Speed / Volume / Pitch → voice_setting.{speed(0.5–2), vol(0.1–10),
 *   pitch(-12..12)};Tone / Intensity / Timbre → voice_modify 的三个
 *   extensions/ai/fal/audio.ts,这里只管中性语义名。
 */
const MINIMAX_CONTROLS: SliderSpec[] = [
  {
    key: 'speed',
    title: 'Speed',
    min: 0.5,
    max: 2,
    step: 0.1,
    value: 1,
    minLabel: 'Slower',
    maxLabel: 'Faster',
  },
  {
    key: 'volume',
    title: 'Volume',
    min: 0.1,
    max: 10,
    step: 0.1,
    value: 1,
    minLabel: 'Quieter',
    maxLabel: 'Louder',
  },
  {
    key: 'pitch',
    title: 'Pitch',
    min: -12,
    max: 12,
    step: 1,
    precision: 2,
    value: 0,
    minLabel: 'Lower',
    maxLabel: 'Higher',
  },
  {
    key: 'tone',
    title: 'Tone',
    min: -100,
    max: 100,
    step: 1,
    precision: 2,
    value: 0,
    minLabel: 'Deepen',
    maxLabel: 'Lighten',
  },
  {
    key: 'intensity',
    title: 'Intensity',
    min: -100,
    max: 100,
    step: 1,
    precision: 2,
    value: 0,
    minLabel: 'Softer',
    maxLabel: 'Stronger',
  },
  {
    key: 'timbre',
    title: 'Timbre',
    min: -100,
    max: 100,
    step: 1,
    precision: 2,
    value: 0,
    minLabel: 'Nasal',
    maxLabel: 'Crisp',
  },
];

/**
 * 模板胶囊池 —— **一个池子 13 颗,不是三批写死**。
 *
 *   Podcast Intro / Product Explainer / Ad Teaser / Brand Story / Comedy Skit /
 *   Skill Tutorial / Wellness Tip / Sci-Fi Glitch / Creator Talk / Dream Loop /
 *   Fairy Tale / Pitch Deck / Film Teaser
 * (`pickChipBatch`)。此前是三批写死轮播,后两批 8 颗(Audiobook Chapter /
 *
 * 要逐颗对得上),台词正文不是。
 */
const TEMPLATE_PRESETS: { label: string; sample: string }[] = [
  {
    label: 'Podcast Intro',
    sample:
      "Welcome back to the show. I'm your host, and today we're digging into the one habit that quietly changes everything.",
  },
  {
    label: 'Product Explainer',
    sample:
      'Here is how it works. Connect your account, pick a template, and your first draft is ready in under a minute.',
  },
  {
    label: 'Ad Teaser',
    sample:
      'Three days only. Everything you love, half the price, and it ships tomorrow.',
  },
  {
    label: 'Brand Story',
    sample:
      'We started in a garage with one stubborn idea: that good tools should feel invisible.',
  },
  {
    label: 'Comedy Skit',
    sample:
      'I tried to cook dinner to impress a date. The smoke alarm gave it four stars. She stayed anyway.',
  },
  {
    label: 'Skill Tutorial',
    sample:
      'Open the settings panel, then scroll to the bottom of the list. That is where the export button lives.',
  },
  {
    label: 'Wellness Tip',
    sample:
      'Let your shoulders drop. Breathe in for four counts, hold, and release everything you do not need.',
  },
  {
    label: 'Sci-Fi Glitch',
    sample:
      'Every morning at nine oh three, the sky stutters. Birds freeze. Shadows blink twice. Nobody else looks up.',
  },
  {
    label: 'Creator Talk',
    sample:
      'Seven years of building things for other people, and I still keep a sketchbook I refuse to show anyone.',
  },
  {
    label: 'Dream Loop',
    sample:
      'The same street every night. A cat on the same balcony. A letter in my pocket with no address on it.',
  },
  {
    label: 'Fairy Tale',
    sample:
      'In a kingdom hidden by fog there lived a girl who could speak to animals, but only when the moon was full.',
  },
  {
    label: 'Pitch Deck',
    sample:
      'Three new markets, twice the active users, forty percent growth. Here is where we go from here.',
  },
  {
    label: 'Film Teaser',
    sample:
      'In a world that stopped listening, one signal refused to go quiet.',
  },
];

/** My Voice(用户克隆/设计出的音色)行的头像渐变 —— 与 voice-library-overlay 同一条。 */
const MY_VOICE_GRADIENT =
  'linear-gradient(135deg, rgb(196, 129, 247) 0%, rgb(129, 160, 247) 50%, rgb(129, 232, 247) 100%)';

const asPicked = (voice: {
  id: string;
  name: string;
  meta: string;
  gradient: string;
}): PickedVoice => ({
  id: voice.id,
  name: voice.name,
  meta: voice.meta,
  gradient: voice.gradient,
});

const promptMaxFor = (variant: VoiceOverVariant) =>
  variant.segment === 'eleven_v3' ? 5_000 : 10_000;

const controlSpecsFor = (variant: VoiceOverVariant) =>
  variant.controls === 'minimax' ? MINIMAX_CONTROLS : ELEVEN_CONTROLS;

const defaultVoiceFor = (family: VoiceOverVariant['family']) =>
  asPicked(family === 'eleven' ? DEFAULT_ELEVEN_VOICE : DEFAULT_MINIMAX_VOICE);

/**
 * 初始音色:库里认得就用库音色;认不得的 id 只在 minimax 家族当 My Voice
 * 收下(它是用户克隆/设计出的 MiniMax id —— eleven 端点认不得它,收下就是
 * 必失败的一单);其余落家族默认音色。工作台 `?voice=`(+`voiceName=`)与聊天
 * `initialInput.toolParams.voice` 走同一条。
 */
function resolveVoice(
  family: VoiceOverVariant['family'],
  id: string | undefined,
  name: string | undefined
): PickedVoice {
  const fromLibrary = libraryVoiceById(id);
  if (fromLibrary) return asPicked(fromLibrary);
  if (id && family === 'minimax') {
    return {
      id,
      name: name || 'My voice',
      meta: 'saved voice',
      gradient: MY_VOICE_GRADIENT,
    };
  }
  return defaultVoiceFor(family);
}

/**
 * 起手落在哪一档。工作台给的是 URL 模型段(页面已校验);聊天宿主给的是提案
 * formId 的模型段 = registry canonicalModelId(`eleven-tts-multilingual-v2` 这种,
 * 与 URL 段不同名),按 `models[i].slug` 对。两边都认不出 → 主档
 * (与工作台 `voiceOverVariantBySegment(...) ?? VOICE_OVER_VARIANTS[0]` 同一回落)。
 */
function variantIndexFor(
  slug: string | undefined,
  models: (AudioToolModel | null)[]
): number {
  if (slug) {
    const bySegment = VOICE_OVER_VARIANTS.findIndex(
      (variant) => variant.segment === slug
    );
    if (bySegment >= 0) return bySegment;
    const byModel = models.findIndex((model) => model?.slug === slug);
    if (byModel >= 0) return byModel;
  }
  return 0;
}

const toolParamsOf = (
  input: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const raw = input?.toolParams;
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
};

/**
 * 滑杆初值:本档的默认值,再用 `toolParams` 里同名的数覆盖(夹到滑杆值域,
 * 免得读数显示一个滑块到不了的位置);认不出的键跳过。
 */
function hydrateControls(
  variant: VoiceOverVariant,
  params: Record<string, unknown>
): Record<string, number> {
  return Object.fromEntries(
    controlSpecsFor(variant).map((spec) => {
      const raw = params[spec.key];
      const value =
        typeof raw === 'number' && Number.isFinite(raw)
          ? Math.min(spec.max, Math.max(spec.min, raw))
          : spec.value;
      return [spec.key, value];
    })
  );
}

/** 右面板 / 面板自身上的浮层三态:无 / 音色库 / 模型选择。 */
export type VoiceOverOverlay = 'none' | 'voice' | 'model';

/** 宿主可拿到的面板句柄(今天没有宿主在用;形状照 CreationFormPanelHandle)。 */
export interface VoiceOverFormPanelHandle {
  /** 整篇替换台词(与模板胶囊同一条路,截到当前档的上限)。 */
  applyTemplate: (sample: string) => void;
}

export interface VoiceOverFormPanelProps {
  onDraftChange?: (draft: StudioFormDraft) => void;
  tool: AudioToolConfig; // audioToolBySlug('create-voice-over')
  /**
   * 与 VOICE_OVER_VARIANTS 逐位对应;null = 那一档未上架。与
   * /suite/create-voice-over 页 RSC 的 `loadAudioToolModelVariants` 同一份。
   */
  models: (AudioToolModel | null)[];
  /** 工作台:URL 模型段;聊天:提案 formId 的模型段(canonicalModelId),两种都认。 */
  initialModelSlug?: string;
  /** 提案的表单值(= 提交体 `{ tool, prompt, toolParams }`);面板据此水合字段。 */
  initialInput?: Record<string, unknown>;
  /**
   * 面板拼出提交体后交给宿主,**不自己 POST**;宿主返回 false 表示失败、面板
   * 保持打开。`input` = `{ tool, prompt, toolParams }`(与 useAudioGeneration
   * 打出去的 wire body 同形,`tool` 一并带上给聊天宿主的 PATCH 用)。
   */
  onSubmit: (
    input: Record<string, unknown>,
    meta: { formId: string; credits: number }
  ) => Promise<boolean>;
  onClose: () => void;
  /** 底部主钮文案(缺省 `Generate`);报价由面板自己算并渲染 `✦N`。 */
  submitLabel?: string;
  /** 'chat' = 不同步 URL、不渲染 dock/返回钮;'workbench' = 工作台原行为。 */
  mode: 'chat' | 'workbench';
  /**
   * 浮层(模型选择 / 音色库)的宿主:'right' = portal 进 `overlayContainer`
   * (工作台右栏,那块在浮层开着时整块换成容器,与抽取前「右面板整块替换」
   * 同一形态);'self'(缺省)= 盖在面板自身的 relative 根上。
   */
  overlayHost?: 'right' | 'self';
  overlayContainer?: HTMLElement | null;
  panelRef?: Ref<VoiceOverFormPanelHandle>;

  // —— 以下全是工作台宿主的加法(可选;聊天宿主一个都不必传)——

  /** `?voice=` 带进来的初始音色(Voice Library / My Voice 的落点)。 */
  initialVoiceId?: string;
  /** `?voiceName=` —— My Voice 的音色 id 不在静态库里,名字随 query 带过来。 */
  initialVoiceName?: string;
  /** 宿主侧的在途态(工作台 `generation.submitting`):主钮变 `Generating…` 并置灰。 */
  submitting?: boolean;
  /** 宿主映射好的提交错误文案(工作台 `generation.submitError`);null = 无错。 */
  submitError?: string | null;
  /**
   * 切模型。给了就交给宿主(工作台 router.push 到带段路由,URL 段即状态);
   * 不给(聊天)则面板原地换档:滑杆回本档默认、换家族时音色回家族默认。
   */
  onModelChange?: (segment: string) => void;
  /** 浮层开合的回报(工作台据此把右栏整块换成浮层容器 / 换回资产库)。 */
  onOverlayChange?: (overlay: VoiceOverOverlay) => void;
}

export function VoiceOverFormPanel({
  tool,
  models,
  initialModelSlug,
  initialInput,
  onDraftChange,
  onSubmit,
  onClose,
  submitLabel = 'Generate',
  mode,
  overlayHost = 'self',
  overlayContainer = null,
  panelRef,
  initialVoiceId,
  initialVoiceName,
  submitting: hostSubmitting = false,
  submitError = null,
  onModelChange,
  onOverlayChange,
}: VoiceOverFormPanelProps): ReactElement {
  const formCopy = useSharedFormCopy();
  const isWorkbench = mode === 'workbench';

  /*
   * 当前档是状态而不是 props 直通:聊天模式切模型没有可 push 的路由,只能原地
   * 换档;工作台模式切模型走 `onModelChange` → router.push,页面按段 `key` 重挂,
   * 这个状态在那条路上永远只被初始化一次。
   */
  const [segment, setSegment] = useState(
    () => VOICE_OVER_VARIANTS[variantIndexFor(initialModelSlug, models)].segment
  );
  const variant = voiceOverVariantBySegment(segment) ?? VOICE_OVER_VARIANTS[0];
  const variantIndex = VOICE_OVER_VARIANTS.indexOf(variant);
  const model = models[variantIndex] ?? null;

  const promptMax = promptMaxFor(variant);
  const controlSpecs = controlSpecsFor(variant);

  const [prompt, setPrompt] = useState(() => {
    const raw = initialInput?.prompt;
    return typeof raw === 'string' ? raw.slice(0, promptMax) : '';
  });
  const [chips, setChips] = useState(() => TEMPLATE_PRESETS.slice(0, 4));
  const [controls, setControls] = useState<Record<string, number>>(() =>
    hydrateControls(variant, toolParamsOf(initialInput))
  );
  const [voice, setVoice] = useState<PickedVoice>(() => {
    const seeded = toolParamsOf(initialInput).voice;
    return resolveVoice(
      variant.family,
      typeof seeded === 'string' ? seeded : initialVoiceId,
      initialVoiceName
    );
  });
  /** 浮层三态:无 / 音色库 / 模型选择(宿主经 onOverlayChange 同步)。 */
  const [overlay, setOverlay] = useState<VoiceOverOverlay>('none');
  const changeOverlay = (next: VoiceOverOverlay) => {
    setOverlay(next);
    onOverlayChange?.(next);
  };
  const toggleOverlay = (target: 'voice' | 'model') =>
    changeOverlay(overlay === target ? 'none' : target);

  const [localSubmitting, setLocalSubmitting] = useState(false);
  const submitting = localSubmitting || hostSubmitting;
  /** false = 这一档未上架(registry 投影 null),Generate 闸死。 */
  const ready = model !== null;
  const credits = model?.credits ?? tool.credits;

  const canGenerate = prompt.trim().length > 0 && ready && !submitting;

  /**
   * `R.find(p => p.script.trim() === prompt.trim())?.title`)。
   */
  const activeChip = TEMPLATE_PRESETS.find(
    (preset) => preset.sample.trim() === prompt.trim()
  )?.label;

  /**
   * 模板注入是**整篇替换**。
   *
   * 2026-08-31 更正:这里原先是「已有稿就空两行追加」,理由写成「用户点第二颗
   * 高亮永远点不亮。仍然截到 `promptMax`(v3 那档 5,000 比最长的模板短)。
   */
  const applyTemplate = (sample: string) =>
    setPrompt(sample.slice(0, promptMax));

  useImperativeHandle(panelRef, () => ({ applyTemplate }));

  const modelChoices = useMemo(
    () =>
      [...VOICE_OVER_VARIANTS]
        .map((item, index) => ({ item, index }))
        .sort((a, b) => a.item.panelOrder - b.item.panelOrder)
        .map(({ item, index }) => ({
          key: item.segment,
          name: models[index]?.name ?? item.segment,
          description: item.description,
          popular: item.popular,
          available: models[index] !== null,
          icon:
            item.family === 'eleven' ? (
              <ElevenLabsMarkIcon className="h-full w-full" />
            ) : (

              <MinimaxHailuoIcon className="h-full w-full" />
            ),
        })),
    [models]
  );

  /**
   * 聊天模式的原地换档 —— 与工作台「按段重挂、state 从头来」同一语义:滑杆回
   * 新档默认,换家族时音色回家族默认(残留旧家族的音色提交到新家族的端点就是
   * 必失败的一单);台词保留,只截到新档上限(v3 是 5,000)。
   */
  const switchVariant = (nextSegment: string) => {
    const next = voiceOverVariantBySegment(nextSegment);
    if (!next) return;
    setSegment(nextSegment);
    setControls(hydrateControls(next, {}));
    if (next.family !== variant.family) setVoice(defaultVoiceFor(next.family));
    setPrompt((prev) => prev.slice(0, promptMaxFor(next)));
  };

  const pickModel = (nextSegment: string) => {
    if (nextSegment !== variant.segment) {
      if (onModelChange) onModelChange(nextSegment);
      else switchVariant(nextSegment);
    }
    changeOverlay('none');
  };

  const submitToolParams = (): Record<string, unknown> => {
    if (variant.controls === 'eleven-v2') {
      return {
        voice: voice.id,
        speed: controls.speed,
        stability: controls.stability,
        similarity: controls.similarity,
        style: controls.style,
      };
    }
    if (variant.controls === 'minimax') {
      return {
        voice: voice.id,
        speed: controls.speed,
        volume: controls.volume,
        pitch: controls.pitch,
        tone: controls.tone,
        intensity: controls.intensity,
        timbre: controls.timbre,
      };
    }
    // eleven_v3:端点只有 text / voice(fal OpenAPI 实证),多送即 422。
    return { voice: voice.id };
  };

  /**
   * 提交本身交给宿主(面板不打提交总线):工作台把它送进
   * `useAudioGeneration().submit`(未登录跳登录、幂等键、错误映射都在那里);
   * 聊天宿主走 PATCH + confirm。宿主返回 false 面板原样留着。
   */
  useFormDraftPublisher(
    onDraftChange && model
      ? {
          formId: creationFormId(tool.slug, model.slug),
          values: { tool: tool.slug, prompt, toolParams: submitToolParams() },
        }
      : null,
    onDraftChange
  );

  const handleGenerate = async () => {
    if (!model || submitting) return;
    setLocalSubmitting(true);
    try {
      await onSubmit(
        { tool: tool.slug, prompt, toolParams: submitToolParams() },
        { formId: creationFormId(tool.slug, model.slug), credits }
      );
    } finally {
      setLocalSubmitting(false);
    }
  };

  /*
   * 浮层落点。工作台:portal 进右栏容器(浮层开着时宿主把右栏整块换成那个
   * 容器,与抽取前「右面板整块替换」同一形态;容器由 callback ref 在同一次
   * commit 里送到,中间那一帧什么都不画 —— 绝不落回面板自身,否则会在左栏
   * 闪一下)。聊天:盖在面板自己的 relative 根上。
   *
   * 聊天列的宿主缺省只有 480px 宽(SuiteShell 左栏,可拖 400–700),而这一层
   * 之上还有 ori-chat-shell 的盖层与 SuiteShell 左栏两层 overflow-hidden,都不归
   * 本面板管 —— 浮层里任何探出根的东西都会被安静裁掉。音色库的四枚筛选菜单
   * 在这么窄的宿主里会折行到行首,由 voice-library-overlay.tsx 的 FilterDropdown
   * 自己量「右对齐放不放得下」改对齐(2026-09-02 批⑩审查抓出的裁剪);别在
   * 这里加 overflow-visible,挡不住上面那两层。
   */
  const mountOverlays = (node: ReactElement): ReactElement | null => {
    if (overlayHost === 'right') {
      return overlayContainer ? createPortal(node, overlayContainer) : null;
    }
    return <div className="absolute inset-0 z-30 flex flex-col">{node}</div>;
  };

  const overlayNode =
    overlay === 'voice' ? (
      <VoiceLibraryOverlay
        family={variant.family}
        selectedId={voice.id}
        onSelect={(picked) => setVoice(picked)}
        onClose={() => changeOverlay('none')}
      />
    ) : overlay === 'model' ? (
      <ModelSelectOverlay
        choices={modelChoices}
        activeKey={variant.segment}
        onPick={pickModel}
        onClose={() => changeOverlay('none')}
      />
    ) : null;

  return (
    <div
      data-testid="voice-over-form-panel"
      data-mode={mode}
      className={`relative flex h-full min-h-0 flex-1 flex-col ${
        isWorkbench ? '' : 'overflow-hidden bg-[#121314]'
      }`}
    >
      {isWorkbench ? (

        <WorkbenchHeader
          title={formCopy(tool.title)}
          backHref={AUDIO_SUITE_ROUTE}
        />
      ) : (
        /*
         * 的圆形 ✕;没有返回钮(这不是一个页面)、没有 ⓘ。与 CreationFormPanel
         */
        <header className="flex h-14 shrink-0 items-center justify-between py-2 pr-2 pl-4">
          <h2 className="min-w-0 truncate text-[16px] leading-6 font-semibold text-white">
            {formCopy(tool.title)}
          </h2>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
          >
            <X size={16} />
          </button>
        </header>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <form
          onSubmit={(event) => event.preventDefault()}
          className="flex min-h-full flex-col px-2 pb-0"
        >
          <div className="flex flex-1 flex-col gap-[8px] px-[6px]">
            <ModelRow
              caption={formCopy('Audio Model')}
              value={model?.name ?? variant.segment}
              icon={
                variant.family === 'eleven' ? (
                  <ElevenLabsMarkIcon className="h-full w-full" />
                ) : (
                  <MinimaxHailuoIcon className="h-full w-full" />
                )
              }
              variant="nav"
              onClick={() => toggleOverlay('model')}
            />

            <SectionCard title={formCopy('Prompt')} bodyClassName="">
              <PromptTextarea
                value={prompt}
                onChange={setPrompt}
                placeholder={formCopy('Enter your voice-over prompt...')}
                maxLength={promptMax}
                ariaLabel={formCopy('Voice-over prompt')}
              />
            </SectionCard>

            <TemplateChips
              items={chips.map((chip) => ({ label: chip.label }))}
              activeLabel={activeChip}
              activeTone="neutral"
              onPick={(label) => {
                const picked = chips.find((chip) => chip.label === label);
                if (picked) applyTemplate(picked.sample);
              }}
              onShuffle={() => setChips(pickChipBatch(TEMPLATE_PRESETS))}
            />

            <SectionCard title={formCopy('Voice')}>
              <VoicePickerRow
                name={voice.name}
                meta={voice.meta}
                initial={voice.name.slice(0, 1)}
                avatarGradient={voice.gradient}
                onClick={() => toggleOverlay('voice')}
              />
            </SectionCard>

            {variant.controls === 'none' ? null : (
              <SectionCard
                title={formCopy('Voice Control')}
                bodyClassName="px-[12px] pb-[12px] flex flex-col gap-4"
              >
                {controlSpecs.map((spec) => (
                  <SliderRow
                    key={spec.key}
                    title={formCopy(spec.title)}
                    value={controls[spec.key] ?? spec.value}
                    min={spec.min}
                    max={spec.max}
                    step={spec.step}
                    precision={spec.precision}
                    minLabel={spec.minLabel}
                    maxLabel={spec.maxLabel}
                    variant="inset"
                    onChange={(next) =>
                      setControls((prev) => ({ ...prev, [spec.key]: next }))
                    }
                  />
                ))}
              </SectionCard>
            )}
          </div>

          {submitError ? (
            <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#ff6b6b]">
              {submitError}
            </p>
          ) : null}
          {!ready ? (
            <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#696e77]">
              {formCopy(
                'This model is not available right now — pick another one.'
              )}
            </p>
          ) : null}
          <GenerateBar
            credits={credits}
            disabled={!canGenerate}
            label={formCopy(submitting ? 'Generating…' : submitLabel)}
            onClick={() => {
              void handleGenerate();
            }}
          />
        </form>
      </div>

      {/* 域 dock 只属于工具页;聊天列里这块面板是覆盖层,底下已经是聊天的壳。 */}
      {isWorkbench && <SuiteDock active="audio" />}

      {overlayNode ? mountOverlays(overlayNode) : null}
    </div>
  );
}
