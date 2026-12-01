'use client';

/**
 * Video Suite 的表单面板 —— 14 个工具面共用的**唯一**左栏渲染路径(2026-09-02
 * 批⑩从 `workbench.tsx` 抽出;那边只剩宿主:右栏资产库、在途占位卡与提交总线)。
 *
 * 两个宿主:
 * - `VideoWorkbench`(mode 'workbench'):URL 段同步 / handoff / Templates
 *   Recreate / dock 照旧,浮层 portal 回右栏,提交批交给 `onSubmitBatch`
 * - Ori 聊天列的 `OriSettingsOverlay`(mode 'chat'):`initialInput` 水合、
 *   提交体交给宿主走 PATCH+confirm,上面那几样全关,顶栏换成 h2 + ✕。
 *   一张提案 = 一单:不摆数量步进器、价签不乘条数(宿主只能 PATCH 同一
 *   proposalId 再 confirm 一次);提案的模型认不出(不在池里、影子条没映射)
 *   时不静默换成池首,而是把话说出来(见 chatModelMissing)。
 * 面板自己**不打提交总线**;提示词工具 / 上传落桶 / 探时长这些表单内交互仍在
 * 面板里(与 image-suite/creation-form-panel 同一分工)。
 *
 * ## 纪律(自 workbench.tsx 原样继承)
 *
 * 1. **渲染器里不出现 `if (tool.slug === …)`**。面与面的差异全部落在 data.ts
 *    的 `VideoToolConfig` 里,这里只认 `field.kind`。真要按面分叉时,分叉点
 *    是数据字段(`tool.panelLayout` / `tool.submitPair` / `tool.capability`),
 *    不是 slug —— 一旦按 slug 分叉,第 15 个面就得回来改这个文件。
 * 2. **提交闸**:`tool.capability` 没登记的面,Generate 恒 disabled,按钮下方
 *    一行灰字说明,**绝不发起请求**。纪律来源:face-swap 曾因落到无该能力的
 *    模型「点了必失败」,用户付过钱才发现。宁可按钮不能点,也不做假提交。
 *    (2026-08-17 起 14 面里 13 面有能力;Smart Shot 是两段式复合功能,
 *    没有单一端点可接,仍关着闸。)
 * 3. **共用件一概复用图像域**:域 dock、数量步进器、History 弹层、Brand Kit
 *    面板、模型选择器。视频域自己只写「视频面独有的那部分」,也就是 fields.tsx
 *    与本文件。
 * 4. **色板不发明**:面板底 #121314、卡面 #1a1a1a、次级底 rgba(221,234,248,.08)、
 *    强调粉 #fb23c2 —— 与 image-suite 同源。
 *
 * ## 媒体直传
 *
 * 图片走 `/api/storage/upload-image`(落桶 + 计入上传历史),视频/音频走
 * `/api/storage/upload-media`。后者是 2026-08-17 随那批 video-to-video 面
 * 一起加的:供应商要能自己拉到 `video_url`,本地 blob URL 不行。
 *
 * ## 三种主输入
 *
 * `sourceImages` 是「参考图数组」(首图即起始帧,i2v 面的约定);
 * `sourceSlots` 是按**槽位**归位的三个具名单值(video / image / audio),
 * 工具面提交时送的是它。两条并存不是重复 —— 合并会让「首图即起始帧」
 * 这条约定失去落点。
 */
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { PROMPT_ASSISTANCE_AVAILABLE } from '@/platform/registry/provider-policy';
import { Info, MonitorPlay, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { Link, useRouter } from '@/core/i18n/navigation';
import { creationFormId } from '@/config/tools/form-id';
import type { VideoReferenceSupport } from '@/config/tools/video-references';
import { AssetAnchoredPopover } from '@/shared/blocks/image-suite/asset-anchored-popover';
import {
  assetUrl,
  corsSafeUrl,
  videoFrameUrl,
} from '@/shared/blocks/image-suite/asset-url';
import { BrandKitPanel } from '@/shared/blocks/image-suite/brand-kit-panel';
import {
  CharacterMentionChips,
  visibleMentions,
  type CharacterMention,
} from '@/shared/blocks/image-suite/character-mention-chips';
import {
  loadToolModel,
  loadVideoDraft,
  saveVideoDraft,
} from '@/shared/blocks/image-suite/creation-memory';
import { CountStepper } from '@/shared/blocks/image-suite/fields';
import {
  stashHandoff,
  takeHandoff,
  type SuiteHandoff,
} from '@/shared/blocks/image-suite/handoff';
import {
  ImageHistoryDialog,
  type HistoryKind,
} from '@/shared/blocks/image-suite/image-history-dialog';
import { ModelSelector } from '@/shared/blocks/image-suite/model-selector';
import type { PromptCameraPresetConfig } from '@/shared/blocks/image-suite/prompt-camera-preset';
import { PromptEditor } from '@/shared/blocks/image-suite/prompt-editor';
import {
  ReferencePickerPanel,
  type ReferencePickerTab,
} from '@/shared/blocks/image-suite/reference-picker-panel';
import { ReferencePreviewLightbox } from '@/shared/blocks/image-suite/reference-preview-lightbox';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { EnhanceIcon } from '@/shared/blocks/image-suite/suite-icons';
import { SuiteToolHeader } from '@/shared/blocks/image-suite/suite-tool-header';
import { SuiteQuestionMark } from '@/shared/blocks/image-suite/suite-tool-icons';
import { SuiteToolSwitcher } from '@/shared/blocks/image-suite/suite-tool-switcher';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';
import type {
  AnimateVideoModel,
  VideoModeTierModel,
} from '@/shared/blocks/image-suite/video-decor';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import {
  useFormDraftPublisher,
  type StudioFormDraft,
} from '@/shared/blocks/studio/use-form-draft-publisher';
import { useAppContext } from '@/shared/contexts/app';
import type { BrandKitView } from '@/shared/contracts/asset-actions';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import {
  PromptTextResult,
  ShotPlanResult,
} from '@/shared/contracts/prompt-tools';
import { useGenerationJob } from '@/shared/hooks/use-generation-job';
import { useIsMobile } from '@/shared/hooks/use-mobile';
import { replaceUrlKeepingRouterState } from '@/shared/lib/history-replace';
import { mediaTransformUrl } from '@/shared/lib/media-transform';
import {
  MEDIA_UPLOAD_MAX_MB,
  mediaUploadSizeRejection,
} from '@/shared/lib/upload-limits';
import { sniffVideoMeta } from '@/shared/lib/video-duration';
import {
  brandKitFromSubmission,
  brandKitImageRefs,
  brandKitSelectionActive,
  BrandKitSubmission,
  resolveBrandKitSubmission,
  type BrandKitSelection,
} from '@/shared/models/brand-kit-selection';
import {
  composeVariant,
  creditsForVariant,
} from '@/shared/models/price-variant';
import { defaultResolutionOf } from '@/shared/models/video-resolution';

import {
  clearCameraMove,
  composeCameraPrompt,
  replaceCameraMove,
  VIDEO_CAMERA_MOVES,
} from './camera-movement';
import { CameraMovementPopover } from './camera-movement-popover';
import {
  Block,
  CardSettingsPanel,
  ENHANCE_NEEDS_START_FRAME_COPY,
  FrameSlotsField,
  GalleryPickerModal,
  LanguagePickerField,
  LanguagePickerPanel,
  MaskEditorOverlay,
  MaskPickerField,
  ModelCard,
  ModeTabs,
  MULTI_SHOT_DEFAULT_SECONDS,
  orderLanguagePicks,
  PickerUploadField,
  PromptField,
  PromptMultiShotSwitch,
  ReferenceField,
  referenceMentionOptions,
  ReferenceTiles,
  RefPairField,
  SampleStrip,
  SectionHeading,
  SelectCard,
  SwitchRow,
  TargetLookField,
  VideoUploadField,
  type MultiShot,
  type ResolvedPanelSection,
} from './fields';
import { ArrowLeftIcon, MaximizeIcon } from './icons';
import { ImageToPromptDialog } from './image-to-prompt-dialog';
import {
  modelScopedSlots,
  resolveVideoFields,
  stripModelScopedInput,
  videoUploadHasGate,
  videoUploadRejection,
  type ModelScopedSlot,
} from './model-fields';
import { videoSelectorState } from './model-selector-data';
import {
  AudioTrimDialog,
  RecordVoiceoverDialog,
  VideoRecordDialog,
} from './record-dialogs';
import {
  defaultRetakeRange,
  normalizeRetakeRange,
  RetakeRangeField,
  retakeSubmission,
  type RetakeRange,
} from './retake-range';
import { SceneRefDialog, type SceneRefModel } from './scene-ref-dialog';
import { inlineStartFrameTool, remapVideoFieldState } from './start-frame-mode';
import {
  resolveVideoTemplateTarget,
  videoHandoffFromPreset,
} from './template-recreate';
import type {
  VideoCardGalleryItem,
  VideoCardPanel,
  VideoField,
  VideoPanelSection,
  VideoSlot,
  VideoToolConfig,
} from './types';

/** prompt 那一种字段的配置形状(promptProps 的入参)。 */
type VideoPromptField = Extract<VideoField, { kind: 'prompt' }>;

const PromptTextEnvelope = itemEnvelope(PromptTextResult);
const ShotPlanEnvelope = itemEnvelope(ShotPlanResult);

/**
 * 没接内核能力的面,Generate 下方那一行灰字。
 *
 * 它是本轮**唯一**允许出现的「功能未就绪」文案 —— 与其让用户点一颗必然
 * 失败(且已经扣过费)的按钮,不如把话说在前面。
 */
const UNAVAILABLE_NOTE = "This model isn't available yet.";

/**
 * 按秒计费的秒数上限,镜像内核 accept.ts 的 MAX_BILLABLE_SECONDS(_BY_CAPABILITY)
 * 与 video-forms.ts 的同名表(三处同值;客户端不能 import 那两处 —— 一个挂 db,
 * 一个是 server-only)。缺省 30;lip-sync 300(0086);dub 180(0099);
 * upscale 60(LQW-45,vCube 上传闸 60 s)。
 */
const MAX_BILLABLE_SECONDS_DEFAULT = 30;
const MAX_BILLABLE_SECONDS_BY_CAPABILITY: Record<string, number> = {
  'video.lipsync': 300,
  'video.dub': 180,
  'video.upscale': 60,
};

/**
 * 聊天列里带着提案却认不出它的模型时,顶栏下那一句(role=alert)。与
 * ori-settings-panels 的 OriSettingsFrame 错误态同一形态、同一口吻。
 */
const MODEL_MISSING_NOTE = "This generation's model isn't available here.";

/**
 * 缺件提示。「还差什么」比「不可用」有用得多 —— 后者会让一个只是忘了传视频
 * 的用户以为整面坏了。
 */
const SLOT_COPY: Record<VideoSlot, string> = {
  video: 'a video',
  image: 'an image',
  audio: 'an audio track',
};
/**
 * `modelMode` 这一节的 key。它写的不是端点参数,是**当前模型** —— 浮层的
 * onChange 认这个键、改 selectedSlug,而不是往 panelValues 里塞一条谁也不
 * 消费的值。
 *
 * 双下划线前缀不是装饰:这个键与 data.ts 里 `param.key` 的命名空间**同住
 * 一个 onChange**,撞名就是静默吞掉那一节。第一版取了 'videoMode',正好
 * 是 wan-3.0 那张 Mode 卡的参数名 —— 于是 Prime 档切不动、价签停在
 * Standard,而按钮照样能点(tests/video-suite/wan-mode-card 当场抓到)。
 * 任何端点参数都不会叫 `__…`,这里靠这一点保证不再撞。
 */
const MODE_SECTION_KEY = '__modelMode';

/** 裸路由落到上次用的模型:localStorage 键前缀(值 = routeSlug,按工具分)。 */
const LAST_MODEL_STORAGE_PREFIX = 'video-suite:last-model:';

const missingCopy = (missing: readonly VideoSlot[]): string =>
  `Add ${missing.map((slot) => SLOT_COPY[slot]).join(' and ')} to continue.`;

/** 参考区里按扩展名认视频(r2Key 的扩展名恒在,media-transform 同一判据)。 */
const VIDEO_URL_RE = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;
/** 参考区里的音频参考,与 asset-url 的同源。 */
const AUDIO_URL_RE = /\.(mp3|wav|m4a|aac|flac|ogg|weba|oga)(\?|#|$)/i;

/** 图片与视频/音频共用,所以不写死「图片」。 */
const UPLOAD_ERROR_COPY = 'Upload failed. Try another file.';

/** History 弹层的落点:哪个字段、哪一格(起止帧的 slot / 双参考卡的 card)。 */
interface HistoryTarget {
  index: number;
  pair?: boolean;
  slot?: 'start' | 'end';
  card?: string;
  /** Image to Prompt 弹框里的那颗 History:选的图落进弹框,不落任何输入槽。 */
  i2p?: boolean;
  /**
   * 弹层这一次收哪几类资产。源视频槽收 `['video']`、配音槽收 `['audio']`,
   * 其余(参考图 / 起止帧 / 主体图)沿用弹层缺省的图片档。
   */
  kinds?: readonly HistoryKind[];
}

/** 共享隐藏 file input 的当前落点(pickerUpload 那几个入口钮用)。 */
interface FilePickTarget {
  index: number;
  /**
   * `image` 走真直传(落桶,可提交);`media` 只做本地预览(见头注);
   * `gallery` 是预设画廊的 Upload 磁贴 —— 直传后作为该画廊的选中项
   * (自定义背景),不落任何主输入槽。
   */
  kind: 'image' | 'media' | 'gallery';
}

/**
 * 页面 RSC 注入的模型池条目:`AnimateVideoModel`(decor + 名字/价/计价单位)+
 * Mode 卡的高档影子条 `pro`(0047 Motion Sync 的 Video Mode;0054 起主池
 * wan-3.0 的 Standard|Prime 同机制):两档在 fal 侧是两个端点两个价,切到高档
 * 时提交与价签都换到这条(见 video-catalog 的 VideoModel.pro)。
 */
export type VideoPoolModel = AnimateVideoModel & {
  referenceVideo?: VideoReferenceSupport;
  pro?: {
    referenceVideo?: VideoReferenceSupport;
    slug: string;
    credits: number;
    unit: string;
    /** 两档值域不同时才有(0064 seedance fast:480p|720p)。 */
    resolutions?: readonly string[];
  };
  /**
   * 多档 Mode 卡的影子档(decor.modeTiers 过闸后的解析,LQW-74 Veo 3.1 的 Lite /
   * Fast;见 video-catalog 的 VideoModel.tiers)。选中某档时提交与价签换到那条。
   */
  tiers?: VideoModeTierModel[];
};

/**
 * 提交批里的一单。数量步进器的 N 条 = N 单**同一份** input(视频端点一单出一条,
 * 后端不认 count)—— 每单独立 formId / 幂等键槽位 / 受理 / 计费(内核语义不变),
 * 宿主逐单打提交总线。
 */
export interface VideoFormSubmission {
  /** 提交打给哪条 canonicalModelId(Mode 高档时是 pro 影子条)。 */
  slug: string;
  /** 在途占位卡上显示的模型名。 */
  modelName: string;
  formId: string;
  /**
   * 幂等键槽位名(批内下标 `'0'`…):失败重试逐槽复用同键,成功即删 ——
   */
  key: string;
  input: Record<string, unknown>;
}

/**
 * 整批提交的结果。`submittedAny` = 至少一单受理(宿主总线的事实,面板今天不再
 * 右栏的在途格,不是钮上的 `Submitted ✓`);`error` 是要贴回提交条的那句人话
 * (k 单成功后第 k+1 单失败时两者同时为真)。
 */
export interface VideoFormBatchResult {
  submittedAny: boolean;
  error?: string | null;
}

/**
 * mount 那一帧解析一次的首选池条目。
 *
 * `slug` 可以是池里某条的主 slug,也可以是某条 Mode 卡第二档的**影子 slug**
 * (wan-3.0-prime / seedance-2.0-fast / ltx-2.5-pro):Ori 的模型目录来自
 * getCreationForms(),而 buildVideoCreationForms 给每条带 pro 的模型多出一张
 * 影子表单,所以 agent 可以直接提 `create-video:wan-3.0-prime`;池里却只有父条
 * (影子只挂在 `.pro` 上)。影子落到**父条** + `proTier`(Mode 卡拨到 'pro',
 * proModel 据此把提交 formId 与价签换回影子条)。都不是时按提案体里的
 * canonicalModelId 推(同样认影子)。null = 首选模型不在这个池里 / 没给。
 */
function resolveInitialPoolModel(
  models: readonly VideoPoolModel[],
  slug: string | undefined,
  input: Record<string, unknown> | undefined
): { slug: string; proTier: boolean; tier?: string } | null {
  const fromInput = input?.canonicalModelId;
  const candidates = [
    slug,
    typeof fromInput === 'string' ? fromInput : undefined,
  ];
  for (const id of candidates) {
    if (!id) continue;
    const direct = models.find((model) => model.slug === id);
    if (direct) return { slug: direct.slug, proTier: false };
    const parent = models.find((model) => model.pro?.slug === id);
    if (parent) return { slug: parent.slug, proTier: true };
    /*
     * 多档 Mode 卡的影子档(LQW-74:veo-3.1-lite / veo-3.1-fast)同理:落父条,
     * Mode 卡拨到那一档(tier = 段钮值)。
     */
    for (const model of models) {
      const tier = model.tiers?.find((item) => item.slug === id);
      if (tier) return { slug: model.slug, proTier: false, tier: tier.value };
    }
  }
  return null;
}

/** 宿主可拿到的面板句柄:右栏 Templates 的 Recreate 直灌左面板;失败格的 Recreate 再走一遍提交。 */
export interface VideoFormPanelHandle {
  applyTemplate: (preset: TemplatePreset) => void;
  /** = 点一次 Generate(失败格 `Recreate`:表单还原样摆在左边,再走一遍即可)。 */
  generate: () => void;
}

export interface VideoFormPanelProps {
  onDraftChange?: (draft: StudioFormDraft) => void;
  /** Optional ownership-aware upload used by project hosts. */
  onUploadFile?: (file: File) => Promise<string>;
  /** Registry-backed i2v projection; never reuse a t2v price or capability. */
  startFrameModels?: VideoPoolModel[];
  tool: VideoToolConfig;
  /**
   * 有模型**池**的面(Frame to Video / Text to Video / Motion Sync)才注入,与该
   * 工具 /suite 页 RSC 注入的是同一份(fetchVideoModelCatalog 投影)。
   */
  models?: VideoPoolModel[];
  /**
   * 视频工具面背后那条**唯一**模型(2026-08-17 上架的 10 条)。
   *
   * 与 `models` 是两种形状,不是一种的退化:池是「可切换 + 有时长/分辨率档」,
   * 这个是「一面一条、没有档位」。两者都缺 = 这一面这一轮没有供给,Generate
   * 恒灰。
   */
  toolModel?: {
    slug: string;
    name: string;
    credits: number;
    /** model_price.unit;'second' = 每秒积分 × 源视频秒数(0087 起 Replace Character 的 dreamactor)。 */
    unit?: string;
  } | null;
  /**
   * Smart Shot 的 sheet 预览图用哪条图像模型出(2026-08-18)。只有
   * `tool.shotPlan` 的面注入;价签(左钮 ✦)与提交 formId 都从它取 ——
   * 价签与实扣同源的纪律在这一位上同样成立。
   */
  sheetModel?: { slug: string; name: string; credits: number } | null;
  /**
   * VFX 的 Create with AI(场景参考对话框)可选的生图模型(LQW-105):
   * slug = 规范 id(生图表单键的模型段),credits = 现行价,refImagesMax =
   * 目录参考图总上限(LQW-142)。只有 VFX 页
   * 注入;没传时对话框照开但 Generate 灰、不出数字。
   */
  sceneRefModels?: SceneRefModel[] | null;
  /**
   * 首选模型(canonicalModelId;工作台 = 路由段解析出来的那条,聊天 = 提案 formId
   * 的模型段)。也认池里某条 Mode 卡第二档的**影子 slug**(wan-3.0-prime /
   * seedance-2.0-fast / ltx-2.5-pro):落到父条并把 Mode 卡拨到那一档,提交与
   * 价签随之换到影子条(见 resolveInitialPoolModel)。缺省时按
   * `initialInput.canonicalModelId` 推(同样认影子)。工作台里不在池里时回落
   * 池首;聊天里带着提案(initialInput)却认不出 → 不摆表单、报错
   * (chatModelMissing),绝不静默换成另一条模型。
   */
  initialModelSlug?: string;
  /** 提案的表单值(= 本面 generate() 拼出的提交体形状);面板据此水合字段。 */
  initialInput?: Record<string, unknown>;
  /**
   * 面板拼出提交体后交给宿主,**不自己 POST**;宿主返回 false 表示失败、面板保持打开。
   * meta 除 formId/credits 外还带本单的 slug/modelName/key(加法,聊天宿主可不看)。
   * `credits` 是**这一单**的价(按秒模型已乘时长);批的总价见 onSubmitBatch 的 meta。
   */
  onSubmit: (
    input: Record<string, unknown>,
    meta: {
      formId: string;
      credits: number;
      slug: string;
      modelName: string;
      key: string;
    }
  ) => Promise<boolean>;
  onClose: () => void;
  /** 单提交钮的文案(缺省 `Generate`);报价由面板自己算并渲染 `✦N`。双钮面不看它。 */
  submitLabel?: string;
  /** 'chat' = 不同步 URL、不吃/不写 handoff、不渲染 dock/返回钮;'workbench' = 工作台原行为。 */
  mode: 'chat' | 'workbench';
  /**
   * 浮层(模型选择器 / History / 参考图 picker / brand kit / 录音录像 / 裁剪)的宿主:
   * 'right' = portal 进 `overlayContainer`(工作台右栏的 relative 容器,DOM 位置
   * 与抽取前一致);'self'(缺省)= 盖在面板自身的 relative 根上。
   */
  overlayHost?: 'right' | 'self';
  overlayContainer?: HTMLElement | null;
  panelRef?: Ref<VideoFormPanelHandle>;

  // —— 以下全是工作台宿主的加法(可选;聊天宿主一个都不必传)——

  /**
   * 整批提交(给了就替代逐单 onSubmit):N 条 = N 单,宿主逐单打总线、逐槽管
   * 幂等键、把受理的单报进在途格,并把失败那单的人话带回来(见 VideoFormBatchResult)。
   */
  onSubmitBatch?: (
    submissions: VideoFormSubmission[],
    meta: { credits: number }
  ) => Promise<VideoFormBatchResult>;
  /**
   * Smart Shot 的 sheet 预览图那一单(`create-image:{sheetModel}`,2026-08-18):
   * LLM 那步免积分,图那步按 sheetModel 现行价实扣。返回失败文案;null = 受理。
   * 没给(聊天)= 只出导演词,不出那张图。
   */
  onSubmitSheet?: (submission: VideoFormSubmission) => Promise<string | null>;
  /** handoff / Recreate 要求右栏停在的视图(Templates 保持打开,spec §5.4)。 */
  onRequestedView?: (view: 'templates') => void;
}

export function VideoFormPanel({
  tool: baseTool,
  models: baseModels = [],
  startFrameModels = [],
  toolModel,
  sheetModel,
  sceneRefModels,
  initialModelSlug,
  initialInput,
  onDraftChange,
  onSubmit,
  onClose,
  submitLabel,
  mode: panelMode,
  overlayHost = 'self',
  overlayContainer = null,
  panelRef,
  onSubmitBatch,
  onSubmitSheet,
  onRequestedView,
  onUploadFile,
}: VideoFormPanelProps): ReactElement {
  const formCopy = useSharedFormCopy();
  const [frameMode, setFrameMode] = useState(
    () =>
      baseTool.capability === 'video.t2v' &&
      initialInput?.tool === 'animate-video'
  );
  const frameTool = useMemo(() => inlineStartFrameTool(baseTool), [baseTool]);
  const tool = frameMode ? frameTool : baseTool;
  const isMobile = useIsMobile();
  const mobileForm =
    isMobile && panelMode === 'workbench' && Boolean(baseTool.toolHeader);
  const frameModels = useMemo(
    () =>
      startFrameModels.filter((model) =>
        baseModels.some((entry) => entry.slug === model.slug)
      ),
    [startFrameModels, baseModels]
  );
  const models = frameMode ? frameModels : baseModels;
  const pendingFrameMode = useRef(false);
  const rollbackFramePreview = useRef<(() => void) | null>(null);
  const appContext = useAppContext();
  const { user, setIsShowSignModal } = appContext;
  // 与视频工作台同做法(LQW-66):受理 / 结单各刷新一次页头积分,自吞错误不挡主链。
  const refreshCredits = useCallback(() => {
    try {
      const pending = (
        appContext as typeof appContext & {
          refreshCredits?: () => void | Promise<unknown>;
        }
      ).refreshCredits?.();
      void Promise.resolve(pending).catch(() => {});
    } catch {
      // 页头积分刷新失败不影响生成主链
    }
  }, [appContext]);
  /*
   * 一切「页面级副作用」(URL 段、handoff 消费/stash、跨面跳转、dock)只在
   * 工作台模式下发生:聊天列里这块面板是覆盖层,它改 URL 会把聊天页地址写成
   * 工具页,吃 sessionStorage 里的包裹会把别的面的 Recreate 吞掉。
   */
  const isWorkbench = panelMode === 'workbench';
  /*
   * 右栏视图请求走 ref 取最新回调:宿主多半传的是逐帧新建的箭头函数,
   * 直接入 consumeHandoff 的依赖会让它每帧都变。
   */
  const onRequestedViewRef = useRef(onRequestedView);
  onRequestedViewRef.current = onRequestedView;
  /** 面板根(聊天模式下浮层与运镜浮层的锚)。 */
  const rootRef = useRef<HTMLDivElement | null>(null);

  /* ---------------------------------------------------------------- *
   * 模型
   * ---------------------------------------------------------------- */

  /**
   * 当前模型。首值来自路由段(SSR 已解析),之后由面内切换驱动 —— 切模型走
   * `replaceState` 同步 URL 而**不整页导航**:导航会把已经填好的源图与 prompt
   * 全部丢掉,而用户点的只是「换个模型再来一次」。
   */
  /**
   * mount 那一帧解析一次的首选池条目(主条 / 影子条的父条 + 是否拨到第二档);
   * null = 首选模型不在这个池里(或根本没给)。
   */
  const [initialPoolModel] = useState(() =>
    resolveInitialPoolModel(models, initialModelSlug, initialInput)
  );
  const [selectedSlug, setSelectedSlug] = useState(
    // 认不出时仍保留传进来的段(工作台旧行为:active 回落池首)。
    () => initialPoolModel?.slug ?? initialModelSlug ?? ''
  );
  const active =
    models.find((model) => model.slug === selectedSlug) ??
    (!frameMode ? models[0] : null) ??
    null;
  /**
   * 模型卡上显示什么:有真池就显示**真在用的**那条(提交打的就是它);没池的
   * 形态而不是承诺。
   */
  const modelName = active?.name ?? toolModel?.name ?? tool.modelName ?? '';
  /**
   * 1/15、2.5 是 1/50 —— 同一个工具面,上限随模型走),没声明才回落到工具面
   * 字段里的静态值。
   */
  const refMaxOf = (fieldMax: number) =>
    tool.capability === 'video.t2v' && active?.referenceVideo
      ? active.referenceVideo.maxImages
      : (active?.refImagesMax ?? fieldMax);
  /**
   * 当前面的画幅档:i2v 面读 `i2vAspectRatios`,其余面读 `t2vAspectRatios`
   * (同一条模型两面的枚举不一样 —— seedance-2.0 的 i2v 多一档 auto,
   */
  const aspectRatiosOf = (model: AnimateVideoModel): string[] =>
    tool.capability === 'video.i2v'
      ? (model.i2vAspectRatios ?? [])
      : model.t2vAspectRatios;
  /**
   * 一次只出一条),缺省用工具面的上限。价签与提交批量都跟着它走。
   */
  const videoCountMax =
    active?.videoCountMax !== undefined
      ? active.videoCountMax
      : (tool.count?.[1] ?? null);
  /** 提交打给哪条 canonicalModelId(池优先,其次单模型)。 */
  const submitModelSlug = active?.slug ?? toolModel?.slug ?? null;
  const [modelPanelOpen, setModelPanelOpen] = useState(false);

  /**
   * 导航** —— 表单里可能已经有图和一段文字了。模型选择器与 handoff 消费共用。
   *
   * 改地址走 replaceUrlKeepingRouterState(LQW-265,同 LQW-257):此前传
   * `replaceState(null, …)` 冲掉 history.state 的 __NA,挂载期又早于 Next 的
   * history 补丁,路由器 canonicalUrl 停在旧地址,之后任何一次路由提交都写回。
   * 挂载期调用方传 `defer: true`(推到补丁装好之后);用户操作同步改。
   * 同一轮挂载里多处 defer(last-model 恢复 → 草稿迁移 → handoff)只落最后
   * 一条:pendingRouteModelRef 记最新目标,先跑到的那个定时器取走,其余空转。
   */
  const pendingRouteModelRef = useRef<string | null>(null);
  const switchModel = useCallback(
    (
      model: { slug: string; routeSlug: string },
      options: { defer?: boolean } = {}
    ) => {
      // 聊天列里这块面板是覆盖层:换模型不许把聊天页地址写成工具页。
      if (isWorkbench) {
        const routeSlug = model.routeSlug;
        pendingRouteModelRef.current = options.defer ? routeSlug : null;
        replaceUrlKeepingRouterState(
          () => {
            const next = options.defer
              ? pendingRouteModelRef.current
              : routeSlug;
            if (options.defer) pendingRouteModelRef.current = null;
            // 定时器跑到前用户已同步切过(或已被先跑的定时器取走):不改。
            if (!next) return null;
            return `/suite/${tool.slug}/${next}${window.location.search}`;
          },
          { defer: options.defer }
        );
        try {
          window.localStorage.setItem(
            `${LAST_MODEL_STORAGE_PREFIX}${tool.slug}`,
            model.routeSlug
          );
        } catch {
          // 隐私窗口 / 禁存储:记不住就记不住,不影响切换。
        }
      }
      setSelectedSlug(model.slug);
    },
    [tool.slug, isWorkbench]
  );

  /*
   * 裸路由(`/suite/<tool>`,没带模型段)落到**上次用的**模型(Lip-Sync 账本
   * 只在工作台、只在没带段时;记的是 routeSlug,池里已没有那条就按缺省。
   *
   * 切中的那条记进 lastModelRestoreRef(LQW-180):草稿水合得从这里知道模型
   * 已经换了(LQW-265 起挂载期改地址延后,水合时地址仍是裸路由;不论地址
   * 何时改,都以这个 ref 为准),否则按初始模型剥掉草稿的 Output 类参数,落盘再把
   * `byModel[当前模型]` 写成 `{}`。
   */
  const lastModelRestoreRef = useRef<(typeof models)[number] | null>(null);
  /**
   * last-model 是否已给出一条池里还在的模型(LQW-181:它是唯一权威)。给出了
   * 就算与路由初始模型相同、没触发切换,也不许再拿 modelByTool 压过它。
   */
  const lastModelKnownRef = useRef(false);
  useEffect(() => {
    if (!isWorkbench) return;
    const segments = window.location.pathname.split('/').filter(Boolean);
    if (segments.length !== 2 || segments[0] !== 'suite') return;
    let remembered: string | null = null;
    try {
      remembered = window.localStorage.getItem(
        `${LAST_MODEL_STORAGE_PREFIX}${tool.slug}`
      );
    } catch {
      return;
    }
    if (!remembered) return;
    const model = models.find((entry) => entry.routeSlug === remembered);
    if (model) lastModelKnownRef.current = true;
    if (model && model.slug !== selectedSlug) {
      switchModel(model, { defer: true });
      lastModelRestoreRef.current = model;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only
  }, []);

  /*
   * 小池 simple、单模型面列当前那一条。
   */
  const selector = useMemo(
    () => videoSelectorState(models, toolModel),
    [models, toolModel]
  );

  const router = useRouter();

  /* ---------------------------------------------------------------- *
   * 模式 tab 与当前字段表
   * ---------------------------------------------------------------- */

  const [mode, setMode] = useState(() => {
    const tabs = tool.fields.find((field) => field.kind === 'modeTabs');
    return tabs?.kind === 'modeTabs' ? tabs.active : '';
  });

  /**
   * 当前生效的字段表:`fieldsByMode` 命中即整表替换,查不到回落 `tool.fields`。
   *
   * ⚠️ 凡是按下标索引表单状态的地方一律读这个 `fields`,不读 `tool.fields` ——
   * tab,填过的东西还在),所以状态记录按下标存活。
   * consumeHandoff 不能读这个 memo(它切模型的 setState 尚未生效),按同一
   * 优先级就地解析目标模型的表 —— 见它头注。
   */
  const fields = useMemo<VideoField[]>(
    // 逐模型字段表(0047,Motion Sync)+ 逐模型装饰变形(2026-08-31,
    // model-fields.ts:结束帧/音轨行/Output 节序/参考图区/prompt 那几位)。
    () => resolveVideoFields(tool, mode, active),
    [tool, mode, active]
  );

  /* ---------------------------------------------------------------- *
   * 表单状态(一律按 field 下标索引)
   * ---------------------------------------------------------------- */

  /** 单值素材槽:videoUpload / pickerUpload / targetLook。 */
  const [uploads, setUploads] = useState<Record<number, string | null>>({});
  /** 起止帧双格(frameSlots)。 */
  const [frames, setFrames] = useState<
    Record<number, { start: string | null; end: string | null }>
  >({});
  const [prompts, setPrompts] = useState<Record<number, string>>({});
  /** selectCard 当前值 —— 存的是**卡面文案**,卡上显示的就是它。 */
  const [selects, setSelects] = useState<Record<number, string>>({});
  /**
   * 设置浮层里各参数的当前值(2026-08-18 通电)。键 = `${字段下标}:${参数键}`。
   * 没动过的参数不落键 —— 读取端按「模型档位/声明默认」兜底,切模型后
   * 越界的旧值自动失效(resolvePanelSections 的 includes 检查)。
   */
  const [panelValues, setPanelValues] = useState<
    Record<string, string | number | boolean>
  >(() => {
    /*
     * 首选模型是影子条(initialModelSlug = 某条的 pro.slug):Mode 卡从第一帧
     * 就拨到第二档 —— proModel 据此把提交 formId 与价签换到影子条,与卡上那
     * 单同一条引擎同一个价。下标按首帧 fields 找(selectedSlug 首值已是父条,
     * 首帧表就是父条的变体表)。三张 Mode 卡的第二档内部值都是 'pro'(data.ts
     * WAN/SEEDANCE/LTX_MODE_FIELD),这里只认声明了 'pro' 档的那一节。
     */
    /*
     * 多档 Mode 卡的影子档(LQW-74)同一条路:拨到该档的段钮值(lite / fast)。
     */
    const wanted = initialPoolModel?.proTier ? 'pro' : initialPoolModel?.tier;
    if (!wanted) return {};
    const at = fields.findIndex(
      (field) =>
        field.kind === 'selectCard' &&
        field.panel !== undefined &&
        field.panel.sections.some(
          (section) =>
            section.kind === 'segmented' &&
            section.param.scope === 'tool' &&
            section.param.key === 'videoMode' &&
            section.options.some((option) => option.value === wanted)
        )
    );
    return at >= 0 ? { [`${at}:videoMode`]: wanted } : {};
  });
  /**
   * 预设画廊的选中项(2026-08-18)。键 = 字段下标;`imageUrl` 只有 Upload
   * 磁贴传上来的自定义图才有(预设走 imageKey → assetUrl)。没选过 = 用
   */
  const [galleryPicks, setGalleryPicks] = useState<
    Record<number, VideoCardGalleryItem & { imageUrl?: string }>
  >({});
  const [openGallery, setOpenGallery] = useState<number | null>(null);
  /**
   * Smart Shot 的导演词(2026-08-18)。Preview 成功后落这里,显示成提交条
   * 上方的可编辑块;Create 用它提交(用户改过就用改过的)。
   */
  const [shotPlanText, setShotPlanText] = useState<string | null>(null);

  /** ⓘ 那层的演示片(我们 R2 的键;媒体域没配时不摆视频位)。 */
  const tipDemoUrl = tool.tutorialTip?.demoKey
    ? assetUrl(tool.tutorialTip.demoKey)
    : null;
  const [planBusy, setPlanBusy] = useState(false);
  /** VFX 遮罩:maskPicker 下标 → 已上传的 mask URL(白=重绘、黑=保留)。 */
  const [maskUrls, setMaskUrls] = useState<Record<number, string | null>>({});
  const [maskEditorIndex, setMaskEditorIndex] = useState<number | null>(null);
  const [maskUploading, setMaskUploading] = useState(false);
  /** VFX 的场景参考生成器开在哪个 targetLook 字段(null = 关)。 */
  const [sceneRefIndex, setSceneRefIndex] = useState<number | null>(null);
  /**
   * 场景参考生成中的单(LQW-142):对话框提交即关,跟单挪到宿主,
   * 完成回填,失败清空并 toast。
   */
  const [sceneRefJob, setSceneRefJob] = useState<{
    index: number;
    jobId: string;
    startedAt: number;
  } | null>(null);
  useGenerationJob(sceneRefJob?.jobId ?? null, {
    onSettled: (view) => {
      refreshCredits();
      const pending = sceneRefJob;
      setSceneRefJob(null);
      if (!pending) return;
      const url =
        view.status === 'completed' && view.assetRefs[0]
          ? assetUrl(view.assetRefs[0])
          : null;
      if (url) {
        setUploads((prev) => ({ ...prev, [pending.index]: url }));
      } else {
        toast.error('Failed to generate scene reference');
      }
    },
  });
  /** Camera movement 模板选择器开在哪条 prompt 上。 */
  const [cameraPanelIndex, setCameraPanelIndex] = useState<number | null>(null);
  /** 每条带 Camera 工具的 prompt 各有一个独立的单值运镜。 */
  const [cameraMoves, setCameraMoves] = useState<Record<number, string | null>>(
    {}
  );
  const setCameraMove = useCallback((index: number, nextId: string | null) => {
    setCameraMoves((previous) => ({
      ...previous,
      [index]:
        nextId !== null
          ? replaceCameraMove(previous[index] ?? null, nextId)
          : clearCameraMove(previous[index] ?? null),
    }));
  }, []);
  const [switches, setSwitches] = useState<Record<number, boolean>>({});
  /**
   * 多选语言(languagePicker,LQW-110):键 = 字段下标,值 = 选中码(恒按
   * options 顺序,见 orderLanguagePicks);openLanguage = 侧板开在哪一格。
   */
  const [languagePicks, setLanguagePicks] = useState<Record<number, string[]>>(
    {}
  );
  const [openLanguage, setOpenLanguage] = useState<number | null>(null);
  const [multiShots, setMultiShots] = useState<Record<number, boolean>>({});
  /** Multi-shot 的分镜草稿(键 = prompt 字段下标);没动过 = 一镜、默认 3s。 */
  const [shots, setShots] = useState<Record<number, MultiShot[]>>({});
  const shotsOf = (index: number): MultiShot[] =>
    shots[index] ?? [{ prompt: '', duration: MULTI_SHOT_DEFAULT_SECONDS }];
  const [polishes, setPolishes] = useState<Record<number, boolean>>({});
  /** 多图槽(reference / refPair);键 = `${下标}:${格子}`。 */
  const [refLists, setRefLists] = useState<Record<string, string[]>>({});
  const [mentions, setMentions] = useState<CharacterMention[]>([]);
  const [samples, setSamples] = useState<Record<number, number | null>>({});
  /**
   * 内联选段(retakeRange,LQW-38)。键 = 字段下标;`url` 记这段选区属于哪支
   */
  const [retakeRanges, setRetakeRanges] = useState<
    Record<number, { url: string; range: RetakeRange }>
  >({});
  const [count, setCount] = useState(tool.count?.[0] ?? 1);

  /** 正在直传的槽位键(`3` / `3:start`);同时用于把该格置为 Uploading。 */
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<
    Record<string, string | null>
  >({});
  /**
   * 落进 pickerUpload 槽的媒体元数据(下标 → 秒数/边长),landing 时浏览器
   * 侧探出来(P6 上传口同款做法)。三个消费方:音频超限判定(caption 换
   * (unit='second' 且模型无时长档时,计费秒数就是它)。
   */
  const [mediaMeta, setMediaMeta] = useState<
    Record<number, { seconds: number; width?: number; height?: number }>
  >({});
  /*
   * 图片主体切到 Kling Lipsync V1 被清空、视频主体切到任一图片模型被清空,
   * 音频都在)。按**新模型的表**找主体槽:表前五位同构,下标不变;
   * 自动切换那条路(setPickerUploadChecked)落的素材类型与新模型匹配,
   * 这里不会误清。只在声明了 subjectSwitch 的面生效。
   */
  useEffect(() => {
    if (!tool.subjectSwitch) return;
    const index = fields.findIndex(
      (field) => field.kind === 'pickerUpload' && Boolean(field.slot)
    );
    if (index < 0) return;
    const field = fields[index];
    const url = uploads[index];
    if (!url || field.kind !== 'pickerUpload' || !field.slot) return;
    const isVideo = VIDEO_URL_RE.test(url);
    if ((isVideo ? 'video' : 'image') === field.slot) return;
    setUploads((prev) => ({ ...prev, [index]: null }));
    setMediaMeta((prev) => {
      const next = { ...prev };
      delete next[index];
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.slug]);
  /*
   * videoUpload 槽换片 / 清空时丢掉旧片的元数据(LQW-38):此前这一槽的
   * mediaMeta 只在首次探测时写入,换一支片后秒数仍是上一支的 —— 按秒计价与
   * 内联选段的片长都读它。清掉后下面的统一探测(probeState 键带 url)会重探。
   */
  const videoMetaUrlRef = useRef<Record<number, string | null>>({});
  useEffect(() => {
    const stale: number[] = [];
    fields.forEach((field, index) => {
      if (field.kind !== 'videoUpload') return;
      const url = uploads[index] ?? null;
      const seen = videoMetaUrlRef.current[index];
      videoMetaUrlRef.current[index] = url;
      if (seen !== undefined && seen !== url) stale.push(index);
    });
    if (stale.length === 0) return;
    setMediaMeta((prev) => {
      const next = { ...prev };
      for (const index of stale) delete next[index];
      return next;
    });
  }, [fields, uploads]);
  /** 录音/录像弹框开在哪个槽(min/max 取自字段声明的时长区间)。 */
  const [recordTarget, setRecordTarget] = useState<{
    index: number;
    kind: 'audio' | 'video';
    min: number;
    max: number;
  } | null>(null);
  const [trimTarget, setTrimTarget] = useState<{
    index: number;
    url: string;
    min: number;
    max: number;
  } | null>(null);

  /*
   * 资产卡 `Use ⌄` 带过来的包裹(`Modify Video` / `Upscale video` 那两项)。
   *
   * mount 时消费一次:`source` 落到这一面的第一个视频槽(videoUpload 或
   * art='video' 的 pickerUpload),`prompt` 落到第一个 prompt。takeHandoff
   * 取出即删,StrictMode 双跑幂等。
   *
   * 没有这一步的话,菜单跳过来的是一张**空表单** —— 用户还得自己再选一遍
   * 刚才那段视频,那正是 asset-flows 头注里批评的「裸跳转」。
   *
   * 第二个消费方是同面 Templates Recreate(见 `applyTemplate`)。
   */
  /**
   * 把一个 handoff 包裹落进表单。两处调用:mount 时消费 sessionStorage 里的
   * 包裹(跨面跳转),以及同面 Templates Recreate(原地回填,不跳转)。
   *
   * 下标按**目标模型的生效字段表**找(fieldsByMode/fieldsByModel 与 fields
   * memo 同序解析)。此前按基表 tool.fields 找,在只有 motion-sync 用
   * fieldsByModel(三张表前 4 位同构)时够用;wan-3.0 的 Mode 卡(0054)把
   * Output 卡整体后移一位 —— 按基表找到的 `5:duration` 在覆盖表上是没人读
   * 的键,参数会安静丢失。
   */
  const consumeHandoff = useCallback(
    (handoff: SuiteHandoff, options: { defer?: boolean } = {}) => {
      let target = active;
      if (handoff.modelRouteSlug) {
        // 想要的模型在**这一面的真池**里才切;不在(t2v/i2v 车道不同、已下架)
        // 静默留默认模型 —— 跨面跳的是裸路由,404 在结构上不可能。
        const model = models.find(
          (entry) => entry.routeSlug === handoff.modelRouteSlug
        );
        if (model) {
          // 挂载期消费(跨面跳转)由调用方传 defer;同面 Recreate 同步改。
          switchModel(model, { defer: options.defer });
          target = model;
        }
      }
      // mode tab 在消费时刻还是初始值(handoff 不切 tab),取值序与 fields
      // memo 一致 —— 这里不能读 fields:switchModel 的 setState 还没生效。
      const targetFields = resolveVideoFields(tool, mode, target);
      if (handoff.source) {
        const slot = targetFields.findIndex(
          (field) =>
            field.kind === 'videoUpload' ||
            (field.kind === 'pickerUpload' &&
              (field.slot === 'video' || field.art === 'video'))
        );
        if (slot >= 0)
          setUploads((prev) => ({ ...prev, [slot]: handoff.source! }));
      }
      if (handoff.subject) {
        // 角色主图 → 角色槽(lip-sync「Who is speaking」/ motion-sync
        // 「Character to animate」)。与 source 分流:source 的匹配序里 video 槽
        // 优先,而 lip-sync 的角色槽恰好也标了 slot='video'(端点方言),把
        // 主图当 source 发会在 motion-sync 这类「角色槽不带 slot」的面上落空。
        const slot = targetFields.findIndex(
          (field) => field.kind === 'pickerUpload' && field.art === 'character'
        );
        if (slot >= 0)
          setUploads((prev) => ({ ...prev, [slot]: handoff.subject! }));
      }
      if (handoff.refs?.length) {
        // Character 的参考图组 → 第一个 reference 区(create-video 的
        // 「Add visual references」)。按 field.max 截断,与面板选实体同规则。
        const at = targetFields.findIndex(
          (field) => field.kind === 'reference'
        );
        const refField = at >= 0 ? targetFields[at] : null;
        if (refField?.kind === 'reference') {
          // 上限按**目标模型**的声明取(refMaxOf 读的是切换前的 active)。
          const taken = handoff.refs.slice(
            0,
            target?.refImagesMax ?? refField.max ?? 4
          );
          setRefLists((prev) => ({ ...prev, [`${at}:refs`]: taken }));
          if (handoff.characterName) {
            setMentions([
              {
                name: handoff.characterName,
                thumb: taken[0] ?? null,
                refs: taken,
              },
            ]);
          }
        }
      }
      if (handoff.prompt) {
        const at = targetFields.findIndex((field) => field.kind === 'prompt');
        if (at >= 0) setPrompts((prev) => ({ ...prev, [at]: handoff.prompt! }));
      }

      // —— 以下为视频模板 Recreate 的回填段(2026-08-21,spec §5.4)——
      if (handoff.frames) {
        const at = targetFields.findIndex(
          (field) => field.kind === 'frameSlots'
        );
        if (at >= 0) {
          const frames = handoff.frames;
          setFrames((prev) => ({
            ...prev,
            [at]: {
              start: frames.start ?? prev[at]?.start ?? null,
              end: frames.end ?? prev[at]?.end ?? null,
            },
          }));
        }
      }
      const video = handoff.video;
      if (video) {
        // 模型驱动三节 + motion-sync 的 Video Mode:找到声明了该节的选择卡下标,
        // 键 = `${下标}:${参数}`。值不在当前模型档位里时 resolvePanelSections
        // 自己会回落默认档 —— 这里不夹、不校验。
        const next: Record<string, string | number | boolean> = {};
        targetFields.forEach((field, index) => {
          if (field.kind !== 'selectCard' || !field.panel) return;
          for (const section of field.panel.sections) {
            if (
              section.kind === 'modelDuration' &&
              video.duration !== undefined
            ) {
              next[`${index}:duration`] = video.duration;
            } else if (section.kind === 'modelResolution' && video.resolution) {
              next[`${index}:resolution`] = video.resolution;
            } else if (section.kind === 'modelAspect' && video.aspectRatio) {
              next[`${index}:aspectRatio`] = video.aspectRatio;
            } else if (
              section.kind === 'segmented' &&
              section.param.scope === 'tool' &&
              section.param.key === 'videoMode' &&
              video.mode &&
              section.options.some((option) => option.value === video.mode)
            ) {
              next[`${index}:videoMode`] = video.mode;
            }
          }
        });
        if (Object.keys(next).length > 0) {
          setPanelValues((prev) => ({ ...prev, ...next }));
        }
        if (typeof video.generateAudio === 'boolean') {
          // 与提交时取音轨开关同一规则:第一条标题带 Audio 的开关行。
          const at = targetFields.findIndex(
            (field) => field.kind === 'switchRow' && /audio/i.test(field.label)
          );
          if (at >= 0) {
            const on = video.generateAudio;
            setSwitches((prev) => ({ ...prev, [at]: on }));
          }
        }
        if (video.presetId) {
          // relight / replace-background 的画廊预设(id 与 video-presets 同词表)。
          targetFields.forEach((field, index) => {
            if (field.kind !== 'selectCard' || !field.gallery) return;
            const item = field.gallery.groups
              .flatMap((group) => group.items)
              .find((entry) => entry.id === video.presetId);
            if (item) setGalleryPicks((prev) => ({ ...prev, [index]: item }));
          });
        }
        if (video.maskUrl) {
          const at = targetFields.findIndex(
            (field) => field.kind === 'maskPicker'
          );
          if (at >= 0) {
            const url = video.maskUrl;
            setMaskUrls((prev) => ({ ...prev, [at]: url }));
          }
        }
        if (video.targetLook) {
          const at = targetFields.findIndex(
            (field) => field.kind === 'targetLook'
          );
          if (at >= 0) {
            const url = video.targetLook;
            setUploads((prev) => ({ ...prev, [at]: url }));
          }
        }
      }
      if (handoff.view === 'templates')
        onRequestedViewRef.current?.('templates');
    },
    [tool, models, switchModel, active, mode]
  );

  /*
   * 提交体形状 → 字段状态的回灌(聊天模式的 initialInput、工作台的草稿都走这里)。形状 = 本面的提交体
   * (generate() 拼出来的那个对象;服务端 ori_generation.form_values 存的就是
   * 出的键跳过。落位与 consumeHandoff 同一套规则(起止帧 / 参考区 / 三种主输入
   * 槽 / Output 三节 / 音轨行 / 开关行 / Multi-shot / 遮罩 / 画廊参考图),只是
   * 键名按提交体而不是 handoff 包裹。resolve 后的别名(generate_audio /
   * visualReferences / imageUrl)顺手认下,免得哪天 form_values 改存 resolve
   * 结果就整面空表。
   *
   * 下标按 mount 那一帧的 `fields` 找:selectedSlug 首值就是 initialModelSlug
   * (影子 slug 时是父条),首帧 fields 已经是目标模型的表(与 consumeHandoff
   * 「按目标模型的表找」同义)。toolParams.videoMode 照常经 segmented 节水合 ——
   * 聊天宿主把影子提案映射成「父条 + toolParams.videoMode='pro'」传进来时走的
   * 就是这一步,与 initialModelSlug 直接给影子 slug 殊途同归。
   * 声明在 handoff 之后:同帧按声明序执行,真给了 initialInput 就以它为准。
   */
  const applyInput = (
    input: Record<string, unknown>,
    fields: VideoField[]
  ): void => {
    const str = (value: unknown): string | undefined =>
      typeof value === 'string' && value !== '' ? value : undefined;
    const num = (value: unknown): number | undefined =>
      typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    const bool = (value: unknown): boolean | undefined =>
      typeof value === 'boolean' ? value : undefined;
    const urls = (value: unknown): string[] | undefined =>
      Array.isArray(value)
        ? value.filter(
            (item): item is string => typeof item === 'string' && item !== ''
          )
        : undefined;
    const params: Record<string, unknown> =
      input.toolParams &&
      typeof input.toolParams === 'object' &&
      !Array.isArray(input.toolParams)
        ? (input.toolParams as Record<string, unknown>)
        : {};

    // prompt → 第一条 prompt。运镜句已经拼在正文里,原样回填;再提交时
    // composeCameraPrompt 对 null 运镜就是原文,提交体不变。
    const prompt = str(input.prompt);
    if (prompt) {
      const at = fields.findIndex((field) => field.kind === 'prompt');
      if (at >= 0) setPrompts((prev) => ({ ...prev, [at]: prompt }));
    }

    /*
     * 图片:i2v 面的 imageUrls = [起始帧, 结束帧](sourceImages 的收集序,
     * 服务端只读首图当 imageUrl);结束帧只在这条模型收结束帧时落
     * (decor.endFrame === false 的面 endLabel 为 null,那一格根本不渲染,
     * 落进去就是一张用户看不见也删不掉的图)。
     * 其余面 = 参考区:create-video 的 visualReferences / imageUrls,
     * refsParam 面走 toolParams 里声明的那个键;acceptVideo 参考区的视频参考
     * 走 videoRefsParam。上限与 History/实体面板同一道 refMaxOf。
     */
    const imageUrls = urls(input.imageUrls) ?? [];
    const frameAt = fields.findIndex((field) => field.kind === 'frameSlots');
    const frameField = frameAt >= 0 ? fields[frameAt] : undefined;
    if (frameField?.kind === 'frameSlots') {
      const start = imageUrls[0] ?? str(input.imageUrl);
      const end = frameField.endLabel !== null ? imageUrls[1] : undefined;
      if (start || end) {
        setFrames((prev) => ({
          ...prev,
          [frameAt]: { start: start ?? null, end: end ?? null },
        }));
      }
    } else {
      const refs = [
        ...(urls(input.visualReferences) ??
          (tool.refsParam ? urls(params[tool.refsParam]) : undefined) ??
          urls(params.referenceImageUrls) ??
          imageUrls),
        ...((tool.videoRefsParam && urls(params[tool.videoRefsParam])) || []),
        // 视频 / 音频参考随草稿 / 模板回来,进同一份列表。
        ...(urls(input.videoReferences) ?? []),
        ...(urls(input.audioReferences) ?? []),
      ];
      const refAt = fields.findIndex((field) => field.kind === 'reference');
      const refField = refAt >= 0 ? fields[refAt] : undefined;
      if (refField?.kind === 'reference' && refs.length > 0) {
        setRefLists((prev) => ({
          ...prev,
          [`${refAt}:refs`]: refs.slice(0, refMaxOf(refField.max)),
        }));
      }
    }

    // 品牌套件:提交体里的 brandKit 反推选择态 + 最小 kit 视图;
    // 它的图已经在 imageUrls 里随上面那步进了参考列表,这里只还原角标与那一行。
    const savedBrandKit = BrandKitSubmission.safeParse(input.brandKit);
    if (savedBrandKit.success) {
      setBrandKit(brandKitFromSubmission(savedBrandKit.data));
    }

    // 三种主输入按槽位归位(与 sourceSlots 同一判据:slot 优先,其次 art)。
    const slotUploads: Record<number, string> = {};
    (
      [
        ['videoUrl', 'video'],
        ['imageUrl', 'image'],
        ['audioUrl', 'audio'],
      ] as const
    ).forEach(([key, slot]) => {
      const url = str(input[key]);
      if (!url) return;
      const at = fields.findIndex((field) =>
        field.kind === 'videoUpload'
          ? slot === 'video'
          : field.kind === 'pickerUpload' &&
            (field.slot ??
              (field.art === 'video'
                ? 'video'
                : field.art === 'audio'
                  ? 'audio'
                  : 'image')) === slot
      );
      if (at >= 0 && slotUploads[at] === undefined) slotUploads[at] = url;
    });
    if (Object.keys(slotUploads).length > 0) {
      setUploads((prev) => ({ ...prev, ...slotUploads }));
    }

    /*
     * Output 三节 + 浮层参数 → panelValues(键 = `${下标}:${参数}`)。值不在
     * 当前模型档位里时 resolvePanelSections 自己夹到最近合法档,这里不夹、
     * 不校验(与 consumeHandoff 同一纪律)。静态声明节按落点读:core 三键读
     * 一等字段,tool 键读 toolParams(videoMode / upscaleFactor …)。
     */
    const duration = num(input.duration);
    const resolution = str(input.resolution);
    const aspectRatio = str(input.aspectRatio);
    const panelNext: Record<string, string | number | boolean> = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'selectCard' || !field.panel) return;
      for (const section of field.panel.sections) {
        if (section.kind === 'modelDuration') {
          if (duration !== undefined) panelNext[`${index}:duration`] = duration;
        } else if (section.kind === 'modelResolution') {
          if (resolution) panelNext[`${index}:resolution`] = resolution;
        } else if (section.kind === 'modelAspect') {
          if (aspectRatio) panelNext[`${index}:aspectRatio`] = aspectRatio;
        } else if (section.kind === 'segmented' || section.kind === 'slider') {
          const raw =
            section.param.scope === 'core'
              ? input[section.param.key]
              : params[section.param.key];
          if (raw === undefined) continue;
          if (section.kind === 'slider') {
            const value = num(raw);
            if (value !== undefined) {
              panelNext[`${index}:${section.param.key}`] = value;
            }
          } else if (section.options.some((option) => option.value === raw)) {
            panelNext[`${index}:${section.param.key}`] = raw as
              | string
              | number
              | boolean;
          }
        }
      }
    });
    if (Object.keys(panelNext).length > 0) {
      setPanelValues((prev) => ({ ...prev, ...panelNext }));
    }

    // 内联选段(LQW-38,LTX 2.3 Retake):起点 + 精确选段 → 该片的选段。
    // 片长探出后 retakeState 会按真片长再规整一次。
    const retakeNext: Record<number, { url: string; range: RetakeRange }> = {};
    const retakeVideo = str(input.videoUrl);
    fields.forEach((field, index) => {
      if (field.kind !== 'retakeRange' || !retakeVideo) return;
      const start = num(params[field.startParam]);
      const span = num(params[field.spanParam]);
      if (start === undefined || span === undefined) return;
      retakeNext[index] = {
        url: retakeVideo,
        range: { start, end: start + span },
      };
    });
    if (Object.keys(retakeNext).length > 0) {
      setRetakeRanges((prev) => ({ ...prev, ...retakeNext }));
    }

    // 音轨行(提交体键 generateAudio;resolve 后是 generate_audio,两个都认)
    // + 声明了 param 的开关行(keepOriginalSound / trimTransition …)。
    const switchNext: Record<number, boolean> = {};
    const audio = bool(input.generateAudio) ?? bool(input.generate_audio);
    const audioAt = fields.findIndex(
      (field) => field.kind === 'switchRow' && /audio/i.test(field.label)
    );
    if (audio !== undefined && audioAt >= 0) switchNext[audioAt] = audio;
    fields.forEach((field, index) => {
      if (field.kind !== 'switchRow' || !field.param) return;
      const value = bool(params[field.param]);
      if (value !== undefined) switchNext[index] = value;
    });
    if (Object.keys(switchNext).length > 0) {
      setSwitches((prev) => ({ ...prev, ...switchNext }));
    }

    // 多选语言(LQW-110):草稿里是选中码数组,单单提交体里是一个码 —— 两种都认,
    // 只留 options 里有的码、按 options 顺序排。
    const languageNext: Record<number, string[]> = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'languagePicker') return;
      const raw = params[field.param];
      const codes = Array.isArray(raw)
        ? raw.filter((item): item is string => typeof item === 'string')
        : typeof raw === 'string'
          ? [raw]
          : null;
      if (codes) languageNext[index] = orderLanguagePicks(field.options, codes);
    });
    if (Object.keys(languageNext).length > 0) {
      setLanguagePicks((prev) => ({ ...prev, ...languageNext }));
    }

    // Multi-shot(toolParams.multiShot → 声明了 multiShot 的那条 prompt);
    const multiShot = bool(params.multiShot);
    const multiShotAt = fields.findIndex(
      (field) => field.kind === 'prompt' && field.multiShot
    );
    if (multiShot !== undefined && multiShotAt >= 0) {
      setMultiShots((prev) => ({ ...prev, [multiShotAt]: multiShot }));
    }
    if (multiShotAt >= 0 && Array.isArray(params.multiPrompt)) {
      const list = params.multiPrompt.map((item) => {
        const row =
          item && typeof item === 'object'
            ? (item as Record<string, unknown>)
            : {};
        const seconds = num(row.duration) ?? Number(row.duration);
        return {
          prompt: str(row.prompt) ?? '',
          duration:
            Number.isFinite(seconds) && seconds >= 1
              ? Math.round(seconds)
              : MULTI_SHOT_DEFAULT_SECONDS,
        };
      });
      if (list.length > 0) {
        setShots((prev) => ({ ...prev, [multiShotAt]: list }));
      }
    }

    // VFX 遮罩(toolParams.maskImageUrl → maskPicker)。
    const maskUrl = str(params.maskImageUrl);
    if (maskUrl) {
      const at = fields.findIndex((field) => field.kind === 'maskPicker');
      if (at >= 0) setMaskUrls((prev) => ({ ...prev, [at]: maskUrl }));
    }

    // 画廊参考图(toolParams.referenceImageUrl → feedsReferenceImage 的画廊):
    // 对得上预设原件就选那条预设,对不上按 Upload 磁贴的自定义项落。
    const referenceImageUrl = str(params.referenceImageUrl);
    if (referenceImageUrl) {
      fields.forEach((field, index) => {
        if (field.kind !== 'selectCard' || !field.gallery?.feedsReferenceImage)
          return;
        const preset = field.gallery.groups
          .flatMap((group) => group.items)
          .find(
            (item) =>
              item.imageKey !== undefined &&
              assetUrl(item.imageKey) === referenceImageUrl
          );
        setGalleryPicks((prev) => ({
          ...prev,
          [index]: preset ?? {
            id: `custom-${index}`,
            label: 'Custom reference',
            prompt: '',
            imageUrl: referenceImageUrl,
          },
        }));
      });
    }
  };

  /*
   * 草稿与模型记忆(2026-09-08:此前这块面板一刷新
   *
   * 顺序:模型记忆 → 草稿 → handoff → initialInput(三个 mount effect 同帧按
   * 声明序执行;后者是用户显式的「带参跳转」意图,压过草稿)。
   * - 模型记忆只在**裸路由**恢复(URL 没带模型段):带段进来就是用户/链接
   *   指定的模型,不许被记忆顶掉。
   * - 草稿按目标模型的字段表回灌(与 consumeHandoff 同一纪律),字段表由
   *   resolveVideoFields 就地解析 —— fields memo 在同一帧里还是旧模型的表。
   * - 聊天列不读不写:那是一单提案的临时改动。
   * hydratedRef 闸住草稿落盘,免得首帧空值把已存草稿冲掉。
   */
  const hydratedRef = useRef(false);
  /**
   * 按模型记的参数缓存(模型 slug → 参数名 → 值)。草稿水合灌入、面内切模型
   * 先存后取、草稿落盘写回 byModel —— 三处同一份。
   */
  const modelScopedCacheRef = useRef<
    Record<string, Record<string, string | number | boolean>>
  >({});
  useEffect(() => {
    if (!isWorkbench) {
      hydratedRef.current = true;
      return;
    }
    /*
     * 目标模型 = 这几个 mount effect 跑完后最终选中的那条,与执行先后无关
     * (LQW-180):上面的 last-model 恢复已经切过模型,就从它那条起算,且仍按
     * 裸路由处理。裸路由判定不依赖「地址已经改好」(LQW-265):挂载期改地址
     * 已延后到本轮 effect 全部跑完之后,这里读到的 pathname 就是进场地址;
     * last-model 恢复过的以 lastModelRestoreRef 为准。
     */
    const restored = lastModelRestoreRef.current;
    let target = restored ?? active;
    const bareRoute =
      restored !== null ||
      new RegExp(`/suite/${tool.slug}/?$`).test(window.location.pathname);
    /*
     * modelByTool 只做老数据迁移(LQW-181):last-model 没给出模型时读一次;
     * 切过去由 switchModel 回填 last-model,此后不再读写它。
     */
    if (bareRoute && !lastModelKnownRef.current) {
      const remembered = loadToolModel(tool.slug);
      const model = remembered
        ? models.find((entry) => entry.slug === remembered)
        : undefined;
      if (model && model.slug !== target?.slug) {
        switchModel(model, { defer: true });
        target = model;
      } else if (model) {
        // 记的就是当前这条:不改地址,只把 last-model 补上。
        try {
          window.localStorage.setItem(
            `${LAST_MODEL_STORAGE_PREFIX}${tool.slug}`,
            model.routeSlug
          );
        } catch {
          // 禁存储:下次进面再迁。
        }
      }
    }
    const draft = initialInput ? null : loadVideoDraft(tool.slug);
    if (draft) {
      const draftMode = typeof draft.mode === 'string' ? draft.mode : mode;
      if (draftMode !== mode) setMode(draftMode);
      const restoreFrames =
        baseTool.capability === 'video.t2v' &&
        draft.input.tool === 'animate-video';
      const frameTarget = restoreFrames
        ? (frameModels.find((model) => model.slug === target?.slug) ?? null)
        : null;
      if (restoreFrames) setFrameMode(true);
      const targetFields = resolveVideoFields(
        restoreFrames ? frameTool : tool,
        draftMode,
        restoreFrames ? frameTarget : target
      );
      /*
       * Output 类参数按模型各记一份(LQW-163,规则与面内切模型同一份,见
       * swapModelScopedParams):草稿是**别的模型**存的,先剥掉那几位,再铺
       * 目标模型自己记过的(byModel);没记过就不铺,由字段声明给默认 ——
       * 没用过的模型看到的是它自己的默认档与默认价。同模型整份回灌。
       */
      modelScopedCacheRef.current = { ...(draft.byModel ?? {}) };
      const sameModel = (draft.modelSlug ?? '') === (target?.slug ?? '');
      const scopedSlots = modelScopedSlots(
        targetFields,
        tool.modelScopedParams
      );
      applyInput(
        sameModel
          ? draft.input
          : stripModelScopedInput(draft.input, scopedSlots),
        targetFields
      );
      const remembered = target ? draft.byModel?.[target.slug] : undefined;
      if (!sameModel && remembered) {
        writeModelScoped([], scopedSlots, remembered);
      }
      if (typeof draft.count === 'number' && tool.count) {
        setCount(Math.max(1, Math.round(draft.count)));
      }
      if (draft.cameraMove !== undefined) {
        const at = targetFields.findIndex((field) => field.kind === 'prompt');
        const move = draft.cameraMove;
        if (at >= 0) setCameraMoves((prev) => ({ ...prev, [at]: move }));
      }
    }
    hydratedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only 恢复
  }, []);

  useEffect(() => {
    // 聊天列不吃包裹:sessionStorage 里那份是给工具页的,吞了就丢了。
    if (!isWorkbench) return;
    const handoff = takeHandoff(tool.slug);
    // 挂载期:改地址等 Next 的 history 补丁装好(LQW-265)。
    if (handoff) consumeHandoff(handoff, { defer: true });
    // tool.slug 决定这一面吃哪个包裹;换面时重新消费一次。
  }, [tool.slug, consumeHandoff, isWorkbench]);

  /*
   * 提案表单值水合(聊天模式的进场包裹;工作台不传)—— 形状说明见 applyInput
   * 头注。声明在 handoff 之后:同帧按声明序执行,真给了 initialInput 就以它为准。
   */
  useEffect(() => {
    if (!initialInput) return;
    applyInput(initialInput, fields);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only 水合(与 CreationFormPanel 同款)
  }, []);

  /**
   * Templates 的 Recreate(spec §5.4)。
   * - 跨面(如 create-video 面上点了一条 image-to-video 模板):stash 包裹 +
   *   同 tab 跳**裸工具路由**,目标面 mount 时由 consumeHandoff 回填,想要的
   *   模型由它在自己的真池里查(客户端不猜车道与上下架,见 template-recreate)。
   * - 同面:**不跳转**(`router.push` 同 URL 不会重挂组件,包裹没人消费),
   *   直接回填 —— 换模型也走同一条 consumeHandoff 路径。
   */
  const applyTemplate = (preset: TemplatePreset) => {
    const target = resolveVideoTemplateTarget(preset);
    const handoff = videoHandoffFromPreset(preset, target);
    if (target.tool !== tool.slug) {
      // 聊天列没有右栏 Templates,这条路到不了;真到了也不许把聊天页跳走。
      if (!isWorkbench) return;
      stashHandoff(handoff);
      router.push(target.href);
      return;
    }
    consumeHandoff(handoff);
  };

  /**
   * Characters 面板(2026-08-18):参考区第二颗钮,接 Characters&Worlds
   * 实体选择(image-suite 的 ReferencePickerPanel 原件复用)。值 = 目标
   * reference 字段的下标。
   */
  const [entityPickerTarget, setEntityPickerTarget] = useState<{
    index: number;
    /** refPair 的哪张卡(`characters` / `environment`);单参考区不给。 */
    card?: string;
  } | null>(null);
  const [toolSwitcherOpen, setToolSwitcherOpen] = useState(false);
  const [toolSwitcherView, setToolSwitcherView] = useState<'list' | 'grid'>(
    'list'
  );
  const [entityPickerTab, setEntityPickerTab] =
    useState<ReferencePickerTab>('entities');
  /**
   * 参考图面板落哪个槽。两种字段共用这一个面板:
   * - `reference`(单参考区)→ `${index}:refs`,上限走 refMaxOf;
   * - `refPair`(Smart Shot 的两张卡)→ `${index}:${card}`,上限逐卡登记。
   * 目标字段对不上(数据改过、下标越界)时返回 null → 面板不开。
   */
  const entityPickerSlot = useMemo<{
    key: string;
    max: number;
    /**
     * 单值槽(pickerUpload 的 Pick a Character,2026-08-31 批④):选中项
     */
    single?: number;
  } | null>(() => {
    if (!entityPickerTarget) return null;
    const { index, card } = entityPickerTarget;
    const field = fields[index];
    if (!field) return null;
    if (field.kind === 'reference' && !card) {
      return { key: `${index}:refs`, max: refMaxOf(field.max) };
    }
    if (field.kind === 'refPair' && card) {
      const def = field.cards.find((item) => item.value === card);
      if (!def) return null;
      return { key: `${index}:${card}`, max: def.max };
    }
    if (field.kind === 'pickerUpload' && !card) {
      return { key: `${index}:pick`, max: 1, single: index };
    }
    return null;
    // refMaxOf 只读 active.refImagesMax —— 依赖挂那一位即可。
  }, [entityPickerTarget, fields, active?.refImagesMax]);
  /**
   * `From Brand Kit` 面板开在哪个参考区(值 = 字段下标;null = 没开)。与
   * 实体面板互斥 —— 两个都是左区覆盖层,同时开会叠在一起。
   */
  const [brandKitIndex, setBrandKitIndex] = useState<number | null>(null);
  /**
   * 品牌套件的选择态:弹框里勾的东西 + 那个 kit 的
   * 数据快照。图片类条目同时进参考列表(与散图同一份 refLists,计数 / 上限 /
   * 灯箱都不用另写),这里只多记「哪些 URL 是品牌套件带进来的、哪张是 logo」,
   * 瓦片据此打角标;提交时展开成 `brandKit`(色值 / 字体 / 规则折进提示词)。
   */
  const [brandKit, setBrandKit] = useState<{
    selection: BrandKitSelection;
    kit: BrandKitView;
  } | null>(null);
  const brandKitRefs = useMemo(
    () => brandKitImageRefs(brandKit?.selection, brandKit?.kit),
    [brandKit]
  );
  const brandUrls = useMemo(
    () => brandKitRefs.map((entry) => entry.url),
    [brandKitRefs]
  );
  const logoUrl =
    brandKitRefs.find((entry) => entry.label === 'logo')?.url ?? null;
  const brandKitSubmission = useMemo(
    () =>
      brandKit && brandKitSelectionActive(brandKit.selection)
        ? resolveBrandKitSubmission(brandKit.selection, brandKit.kit)
        : null,
    [brandKit]
  );
  /**
   * 放大镜 → 灯箱(共用 Ori 那只 ReferencePreviewLightbox):参考瓦片按 refKey 取当前
   * 那一组;起止帧直接给一组 [起始帧, 结束帧]。
   */
  const [refPreview, setRefPreview] = useState<
    { refKey: string; index: number } | { list: string[]; index: number } | null
  >(null);
  const refPreviewList = refPreview
    ? 'list' in refPreview
      ? refPreview.list
      : (refLists[refPreview.refKey] ?? [])
    : [];
  /** 切到不带 Brand Kit 的模型时,那个面板不能继续开着(入口都没了)。 */
  useEffect(() => {
    if (!active?.brandKit) setBrandKitIndex(null);
  }, [active?.brandKit]);
  useEffect(() => {
    if (active?.brandKit === true || !brandKit) return;
    const drop = new Set(
      brandKitImageRefs(brandKit.selection, brandKit.kit).map(
        (entry) => entry.url
      )
    );
    setBrandKit(null);
    if (drop.size === 0) return;
    setRefLists((prev) => {
      const next: Record<string, string[]> = {};
      for (const [key, list] of Object.entries(prev)) {
        next[key] = list.filter((url) => !drop.has(url));
      }
      return next;
    });
  }, [active?.brandKit, brandKit]);

  const [historyTarget, setHistoryTarget] = useState<HistoryTarget | null>(
    null
  );
  const remapModeState = (from: VideoField[], to: VideoField[]) => {
    setPrompts((values) => remapVideoFieldState(values, from, to));
    setSwitches((values) => remapVideoFieldState(values, from, to));
    setPanelValues((values) => remapVideoFieldState(values, from, to));
    setSelects((values) => remapVideoFieldState(values, from, to));
    setCameraMoves((values) => remapVideoFieldState(values, from, to));
    setMultiShots((values) => remapVideoFieldState(values, from, to));
    setShots((values) => remapVideoFieldState(values, from, to));
    setPolishes((values) => remapVideoFieldState(values, from, to));
  };
  const closeHistory = () => {
    if (pendingFrameMode.current) {
      const pair = historyTarget ? frames[historyTarget.index] : undefined;
      pendingFrameMode.current = false;
      if (!pair?.start) {
        rollbackFramePreview.current?.();
        setFrameMode(false);
      }
      rollbackFramePreview.current = null;
    }
    setHistoryTarget(null);
  };
  const beginStartFrames = () => {
    const model = startFrameModels.find(
      (candidate) => candidate.slug === selectedSlug
    );
    if (!model) return;
    const next = resolveVideoFields(frameTool, mode, model);
    const index = next.findIndex((field) => field.kind === 'frameSlots');
    if (index < 0) return;
    // Rollback restores the original values, even if the i2v projection has
    // different defaults or temporarily removes a reference/brand field.
    rollbackFramePreview.current = () => {
      setPrompts(prompts);
      setSwitches(switches);
      setPanelValues(panelValues);
      setSelects(selects);
      setCameraMoves(cameraMoves);
      setMultiShots(multiShots);
      setShots(shots);
      setPolishes(polishes);
      setFrames(frames);
      setRefLists(refLists);
      setBrandKit(brandKit);
      setMentions(mentions);
    };
    remapModeState(fields, next);
    pendingFrameMode.current = true;
    setBrandKitIndex(null);
    setEntityPickerTarget(null);
    setFrameMode(true);
    setHistoryTarget({ index, pair: true });
  };
  const [expandIndex, setExpandIndex] = useState<number | null>(null);
  const [openSelect, setOpenSelect] = useState<number | null>(null);
  const [tipOpen, setTipOpen] = useState(false);
  const tipButtonRef = useRef<HTMLButtonElement>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const filePickRef = useRef<FilePickTarget | null>(null);
  /** 设置浮层的定位锚(选择卡外框;fixed 浮层从它量位置)。 */
  const cardAnchorsRef = useRef<Record<number, HTMLDivElement | null>>({});
  /**
   * 左面板滚动列的根 —— 画廊侧板(GalleryPickerModal)拿它的右缘定位
   */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** 本地预览用的 blob URL;卸载时统一回收,不留悬挂对象。 */
  const objectUrlsRef = useRef<string[]>([]);
  useEffect(
    () => () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    []
  );

  const [submitError, setSubmitError] = useState<string | null>(null);
  /*
   * 提交后钮立即恢复(2026-09-,owner 拍板去掉 2026-08-19 加的
   * 落下来的在途格。#295 那次「连交三单」是在途格还没有的年代;现在工作台
   * 每受理一单右栏立刻多一格,聊天宿主则整张提案卡换状态。
   */
  const [submitting, setSubmitting] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  /**
   * Image to Prompt 弹框:`index` = 反推结果要回填的
   * 结果认得出自己是不是当前那张图(换图 / 移除后旧请求作废)。
   */
  const [i2p, setI2p] = useState<{
    index: number;
    image: string | null;
    prompt: string | null;
    generating: boolean;
    error: string | null;
    token: number;
  } | null>(null);
  const i2pTokenRef = useRef(0);
  /** enhance 后端答复「未配置」后置真:魔法棒与 Auto Polish 一起置灰。 */
  const [promptToolsUnavailable, setPromptToolsUnavailable] = useState(
    !PROMPT_ASSISTANCE_AVAILABLE
  );

  /* ---------------------------------------------------------------- *
   * 派生量
   * ---------------------------------------------------------------- */

  const promptIndex = fields.findIndex((field) => field.kind === 'prompt');
  const promptField = fields[promptIndex];
  /*
   * 换模型 / 换 tab 会整表替换字段,prompt 的下标随之变;状态按下标存,旧下标
   * 上那段话就从新表的 prompt 框里「消失」了(09-02 生产实测:聊天盖层里
   * Seedance 换 LTX,提示词框空了)。把上一张表的 prompt 带到新下标上 ——
   * 只在新下标还没写过东西时带,别盖掉用户在新表里已经打的字。
   */
  const promptCarryRef = useRef<{ index: number; text: string }>({
    index: -1,
    text: '',
  });
  useEffect(() => {
    const prev = promptCarryRef.current;
    const current = promptIndex >= 0 ? (prompts[promptIndex] ?? '') : '';
    if (
      prev.index >= 0 &&
      promptIndex >= 0 &&
      prev.index !== promptIndex &&
      !current &&
      prev.text
    ) {
      setPrompts((all) => ({ ...all, [promptIndex]: prev.text }));
      promptCarryRef.current = { index: promptIndex, text: prev.text };
      return;
    }
    promptCarryRef.current = {
      index: promptIndex,
      text: prev.index === promptIndex ? current : current || prev.text,
    };
  }, [promptIndex, prompts]);
  /**
   * 这一面**没有** prompt 字段时,退回标了 `feedsPrompt` 的那张选择卡的值 ——
   * 三张卡、没有任何文字输入,而端点把 prompt 标成必填。样式名(`Blocky LEGO
   * design`)本来就是那句 prompt。
   */
  const feedsPromptIndex = fields.findIndex(
    (field) => field.kind === 'selectCard' && field.feedsPrompt
  );
  const feedsPromptField = fields[feedsPromptIndex];
  const promptValue =
    promptIndex >= 0 && promptField?.kind === 'prompt'
      ? (prompts[promptIndex] ?? promptField.preset ?? '')
      : feedsPromptIndex >= 0 && feedsPromptField?.kind === 'selectCard'
        ? /*
           * 2026-08-18 画廊接入后的纠真:接了画廊的 feedsPrompt 卡提交的是
           * 选中风格的**真句子**(item.prompt,如 `Turn it into the LEGO
           * style.`),不再是卡面展示名 —— 此前两者是同一个串,恰好也能出图,
           */
          (galleryPicks[feedsPromptIndex]?.prompt ??
          feedsPromptField.gallery?.groups[0]?.items[0]?.prompt ??
          selects[feedsPromptIndex] ??
          feedsPromptField.value)
        : '';

  /** 已传的视频(maskPicker 的前置条件:先有视频才谈得上圈保护区)。 */
  const hasVideoSource = fields.some(
    (field, index) => field.kind === 'videoUpload' && Boolean(uploads[index])
  );

  /**
   * 可提交的源图,按字段顺序收集 —— **首图即起始帧**(与 animate-video 表单
   * 的约定一致:表单层决定取哪一张,lane 与适配器都不必知道有数组这回事)。
   * 视频/音频槽不在其中:它们是本地预览,没有可提交的 URL(见头注)。
   */
  const sourceImages = useMemo(() => {
    const out: string[] = [];
    fields.forEach((field, index) => {
      switch (field.kind) {
        case 'frameSlots': {
          const pair = frames[index];
          if (pair?.start) out.push(pair.start);
          if (pair?.end) out.push(pair.end);
          return;
        }
        case 'reference':
          // 参考区里混着视频 / 音频 URL —— 它们走 videoRefsParam 或
          // videoReferences / audioReferences(见 sourceVideoRefs /
          // referenceMedia),不能混进图片数组(i2v 首帧语义会把一段 mp4 当
          // 起始帧送出去)。
          out.push(
            ...(refLists[`${index}:refs`] ?? []).filter(
              (url) => !VIDEO_URL_RE.test(url) && !AUDIO_URL_RE.test(url)
            )
          );
          return;
        case 'refPair':
          field.cards.forEach((card) =>
            out.push(...(refLists[`${index}:${card.value}`] ?? []))
          );
          return;
        case 'targetLook': {
          const value = uploads[index];
          if (value) out.push(value);
          return;
        }
        case 'pickerUpload': {
          if (field.art === 'video' || field.art === 'audio') return;
          const value = uploads[index];
          if (value) out.push(value);
          return;
        }
        default:
          return;
      }
    });
    return out;
  }, [fields, frames, refLists, uploads]);

  /** 参考区里的**视频**参考(acceptVideo 字段;按扩展名认,与收集端同源)。 */
  const sourceVideoRefs = useMemo(() => {
    const out: string[] = [];
    fields.forEach((field, index) => {
      if (field.kind !== 'reference' || !field.acceptVideo) return;
      out.push(
        ...(refLists[`${index}:refs`] ?? []).filter((url) =>
          VIDEO_URL_RE.test(url)
        )
      );
    });
    return out;
  }, [fields, refLists]);

  /**
   * 参考区里的视频 / 音频参考:seedance-2.0
   * 的 ref2v 端点收 video_urls / audio_urls,提交体以 videoReferences /
   * audioReferences 送出,表单层翻成 toolParams。acceptVideo 的老路(reference-video
   * 工具的 videoRefsParam)不走这里。
   */
  const referenceMedia = useMemo(() => {
    const videos: string[] = [];
    const audios: string[] = [];
    fields.forEach((field, index) => {
      if (field.kind !== 'reference' || field.acceptVideo) return;
      for (const url of refLists[`${index}:refs`] ?? []) {
        if (VIDEO_URL_RE.test(url)) videos.push(url);
        else if (AUDIO_URL_RE.test(url)) audios.push(url);
      }
    });
    return { videos, audios };
  }, [fields, refLists]);

  /**
   * 三种主输入按**槽位**归位(video / image / audio)。
   *
   * 归位依据是 `field.slot`,不是 `field.art` —— art 是空态插画(长相),
   * slot 是这一槽喂给提交体的哪个键。Lip-Sync 那一槽画的是人像、收的是
   * 视频,两者刻意分开(见 types.ts 的 VideoSlot)。没标 slot 的槽按 art 猜,
   * 猜不出算图片(视频域里图片是少数派,猜错的代价最小)。
   */
  const sourceSlots = useMemo(() => {
    const out: Record<VideoSlot, string | null> = {
      video: null,
      image: null,
      audio: null,
    };
    fields.forEach((field, index) => {
      const value = uploads[index];
      if (!value) return;
      if (field.kind === 'videoUpload') {
        out.video ??= value;
        return;
      }
      if (field.kind === 'pickerUpload') {
        const slot: VideoSlot =
          field.slot ??
          (field.art === 'video'
            ? 'video'
            : field.art === 'audio'
              ? 'audio'
              : 'image');
        out[slot] ??= value;
      }
    });
    return out;
  }, [fields, uploads]);

  /**
   * 时长与分辨率从 Output/Resolution **卡面值**里解析(`5s | 720p`、
   * `16:9 | 720p | 5s`)。
   *
   * 按面写一张 slug→参数表(那正是本文件禁止的东西),不如从卡面值解析,再用
   * 模型档位夹一次。解析失败只会落到模型默认档,而服务端(cappedParams)还会
   * 再夹一次 —— 两道闸都在,端点枚举外的值传不出去。
   */
  const parsedOutput = useMemo(() => {
    let seconds: number | undefined;
    let resolution: string | undefined;
    fields.forEach((field, index) => {
      if (field.kind !== 'selectCard') return;
      const text = selects[index] ?? field.value;
      const duration = /(\d+)\s*s\b/i.exec(text);
      if (duration && seconds === undefined) seconds = Number(duration[1]);
      const size = /\b(\d{3,4}p)\b/i.exec(text);
      if (size && resolution === undefined) resolution = size[1].toLowerCase();
    });
    return { seconds, resolution };
  }, [fields, selects]);

  /* ---------------------------------------------------------------- *
   * Video Mode(2026-08-31,Smart Shot)
   *
   * 两档 = 池里**两条真模型**(见 types.ts modePair 注)。两条都投影进来了
   * 才摆这一节;缺一条就整节不摆、面回落成单模型面 —— 不摆一个选了必 400
   * 的档(与 modelResolution 空档位同一纪律)。
   * ---------------------------------------------------------------- */

  const modeModels = useMemo(() => {
    const pair = tool.modePair;
    if (!pair) return null;
    const standard = models.find((item) => item.slug === pair.standard.slug);
    const pro = models.find((item) => item.slug === pair.pro.slug);
    if (!standard || !pro) return null;
    return {
      standard: { ...pair.standard, model: standard },
      pro: { ...pair.pro, model: pro },
    };
  }, [tool.modePair, models]);

  /** 高档那条的最大时长 —— 说明行里的秒数取它,不写死。 */
  const proMaxDuration = modeModels
    ? Math.max(...modeModels.pro.model.durations)
    : null;

  /* ---------------------------------------------------------------- *
   * 多档 Mode 卡(decor.modeTiers,LQW-74 Veo 3.1 `Lite | Fast | Quality`)
   *
   * 当前档 = Mode 卡那一节(`param: videoMode`)的值:用户动过读 panelValues,
   * 没动过读字段声明的默认档。某档的影子条闸不过(目录里没有这一档)就不算可用,
   * 回落主条那一档 —— 不摆一档提交必 400 的选项。`model` = 当前档的影子条
   * (主条那档为 null,提交与价签用主条自己的)。两档卡(proSlug)不走这里。
   * 就地读 panelValues 而不是 panelParams.toolValues:后者由 resolvePanelSections
   * 聚合,反过来依赖它就是循环(同 modelResolution 节的注)。
   * ---------------------------------------------------------------- */
  const modeTierState = useMemo(() => {
    const declared = active?.modeTiers;
    if (!active || !declared || declared.length === 0) return null;
    let index = -1;
    let raw: unknown;
    let declaredDefault: unknown;
    fields.forEach((field, at) => {
      if (index >= 0 || field.kind !== 'selectCard' || !field.panel) return;
      const section = field.panel.sections.find(
        (item) =>
          item.kind === 'segmented' &&
          item.param.scope === 'tool' &&
          item.param.key === 'videoMode'
      );
      if (section?.kind !== 'segmented') return;
      index = at;
      raw = panelValues[`${at}:videoMode`];
      declaredDefault = section.defaultValue ?? section.options[0]?.value;
    });
    if (index < 0) return null;
    const available = declared
      .filter(
        (tier) =>
          !tier.slug || active.tiers?.some((item) => item.value === tier.value)
      )
      .map((tier) => tier.value);
    const pick = (value: unknown): string | undefined =>
      typeof value === 'string' && available.includes(value)
        ? value
        : undefined;
    const value =
      pick(raw) ??
      pick(declaredDefault) ??
      declared.find((tier) => !tier.slug)?.value ??
      available[0];
    return {
      index,
      value,
      available,
      model: active.tiers?.find((tier) => tier.value === value) ?? null,
    };
  }, [active, fields, panelValues]);

  /*
   * rememberedMode 语义):停在没有参考图通道的档(Lite)时放进参考图 → 切到
   * 有通道的档(Fast)并记下「是自动切的」;参考图清空时若仍停在那一档就回退。
   * 用户手动换过档(当前值不再是自动切去的那档)就不回退;一开始手动选的
   * Quality 放图删图也不动。只作用于 Text to Video 面(参考区在这一面)。
   */
  const autoModeSwitchRef = useRef<{ index: number; to: string } | null>(null);
  const referenceModeSwitch = active?.referenceModeSwitch;
  const modeTierIndex = modeTierState?.index;
  const modeTierValue = modeTierState?.value;
  const modeTierAvailable = modeTierState?.available;
  useEffect(() => {
    if (
      !referenceModeSwitch ||
      modeTierIndex === undefined ||
      tool.capability !== 'video.t2v'
    ) {
      autoModeSwitchRef.current = null;
      return;
    }
    const key = `${modeTierIndex}:videoMode`;
    if (sourceImages.length > 0) {
      if (
        modeTierValue === referenceModeSwitch.from &&
        modeTierAvailable?.includes(referenceModeSwitch.to)
      ) {
        autoModeSwitchRef.current = {
          index: modeTierIndex,
          to: referenceModeSwitch.to,
        };
        setPanelValues((prev) => ({
          ...prev,
          [key]: referenceModeSwitch.to,
        }));
      }
      return;
    }
    const auto = autoModeSwitchRef.current;
    if (!auto) return;
    autoModeSwitchRef.current = null;
    if (auto.index === modeTierIndex && modeTierValue === auto.to) {
      setPanelValues((prev) => ({
        ...prev,
        [key]: referenceModeSwitch.from,
      }));
    }
  }, [
    referenceModeSwitch,
    modeTierIndex,
    modeTierValue,
    modeTierAvailable,
    sourceImages.length,
    tool.capability,
  ]);

  /* ---------------------------------------------------------------- *
   * 设置浮层(2026-08-18 通电)
   *
   * data.ts 里 `panel` 声明的卡在这里解析成铺平的节 + 当前值:
   * `model*` 三种节的值域来自**当前模型的真实档位**(video-decor 逐模型登记、
   * fal OpenAPI 实证),静态声明节(segmented/slider/static)原样铺平。
   * ---------------------------------------------------------------- */

  const resolvePanelSections = useMemo(() => {
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    return (panel: VideoCardPanel, index: number): ResolvedPanelSection[] => {
      const out: ResolvedPanelSection[] = [];
      /*
       * Mode 第二档(pro 影子条)的值域收窄是否生效:与 modelResolution 那节
       * 同一判据(就地扫 panelValues 找 `:videoMode`,理由见那边的注)。
       * LTX 2.5 的 pro 档时长只有 6|8|10(decor.proDurations,0068),不收窄
       * 的话切到 Pro 还能拖到 20s,提交到 fal 是 422。
       */
      const proTierOn = Object.entries(panelValues).some(
        ([key, value]) => key.endsWith(':videoMode') && value === 'pro'
      );
      /*
       * 多档 Mode 卡(LQW-74)的当前档影子条(主条那档 = null),以及「实际要提交的
       */
      const tierModel = modeTierState?.model ?? null;
      const referenceSupport = modeTierState
        ? tierModel
          ? tierModel.referenceVideo
          : active?.referenceVideo
        : proTierOn
          ? active?.pro?.referenceVideo
          : active?.referenceVideo;
      const referencesOn =
        tool.capability === 'video.t2v' &&
        sourceImages.length > 0 &&
        referenceSupport !== undefined;
      /**
       * Resolution 节的值域与当前值。抽成函数是因为 Duration 节也要读当前分辨率
       * (decor.durationsByResolution:Veo 3.1 的 4K 只能 8s)。null = 这一节不摆。
       */
      const resolutionState = (
        section: Extract<VideoPanelSection, { kind: 'modelResolution' }>,
        at: number
      ): { resolutions: readonly string[]; value: string } | null => {
        // 空档位表 = 端点没有 resolution 字段(kling 全系 / hailuo-2.3 /
        // gemini,0046 批)—— 这一节整个不摆。
        if (!active || active.resolutions.length === 0) return null;
        /*
         * 值域跟**实际要提交的那条**走:Mode 切到第二档且那条的值域更窄时
         * 用它的(seedance-2.0-fast 只吃 480p|720p,0064;多档卡按当前档,
         * Veo Lite 没有 4K)。用主档的四档摆出来,用户在 Fast 上选得到 4k,
         * 提交到 fal 就是 422。
         *
         * 这里就地扫 `panelValues` 而不是读 panelParams.toolValues:后者是
         * **本函数的输出**聚合出来的,反过来依赖它就是循环。Mode 卡与
         * Output 卡是两个 index,所以按键名后缀找 —— 一个面只有一张 Mode 卡。
         * 没这个键 = 用户没动过档 = 默认主档,正是 Normal。
         */
        const proResolutions = active.pro?.resolutions;
        const modelResolutions: readonly string[] =
          referencesOn && referenceSupport
            ? referenceSupport.resolutions
            : (tierModel?.resolutions ??
              (proResolutions !== undefined && proTierOn
                ? proResolutions
                : active.resolutions));
        /*
         * 是固定枚举、不随 Video Mode 切模型而增减。取 `options ∩ 模型真
         * 档位`(交集防「选得到但提交 422」),交集为空回落模型档位。
         */
        const fixed = section.options?.filter((item) =>
          modelResolutions.includes(item)
        );
        const resolutions =
          fixed !== undefined && fixed.length > 0 ? fixed : modelResolutions;
        const raw = panelValues[`${at}:resolution`];
        const fallback =
          section.defaultValue !== undefined &&
          resolutions.includes(section.defaultValue)
            ? section.defaultValue
            : (defaultResolutionOf(resolutions, active.resolutionDefault) ??
              resolutions[0]);
        return {
          resolutions,
          value:
            typeof raw === 'string' && resolutions.includes(raw)
              ? raw
              : fallback,
        };
      };
      for (const section of panel.sections) {
        if (section.kind === 'modelDuration') {
          if (!active) continue;
          const durations =
            tierModel?.durations ??
            (proTierOn && active.proDurations !== undefined
              ? active.proDurations
              : active.durations);
          /*
           * 可选档再收窄两道(LQW-74,服务端 cappedParams 同一份声明):带参考图
           * 走参考图通道登记的时长(Veo 3.1 只收 8s);当前分辨率有时长限制的按它
           * (Veo 3.1 的 4K 只能 8s)。滑杆的起止仍按全档摆,拖到不许的档吸附回
           */
          const resolutionSection = panel.sections.find(
            (item) => item.kind === 'modelResolution'
          );
          const currentResolution =
            resolutionSection?.kind === 'modelResolution'
              ? resolutionState(resolutionSection, index)?.value
              : undefined;
          const byResolution = currentResolution
            ? active.durationsByResolution?.[currentResolution.toLowerCase()]
            : undefined;
          const narrowed = (
            referencesOn && referenceSupport?.durations
              ? referenceSupport.durations
              : durations
          ).filter((item) => !byResolution || byResolution.includes(item));
          const allowed = narrowed.length > 0 ? narrowed : durations;
          const sorted = [...durations].sort((a, b) => a - b);
          const min = sorted[0];
          const max = sorted[sorted.length - 1];
          // 步长 = 相邻档差的最大公约数(veo 的 4/6/8 → 2;连续整数 → 1)。
          const step = sorted
            .slice(1)
            .reduce((acc, item, i) => gcd(acc, item - sorted[i]), 0);
          const raw = panelValues[`${index}:duration`];
          /*
           * 想要的秒数:用户拖过就是他拖的,没拖过是声明的默认档,都没有
           * 就是端点默认(durations 首项)。
           */
          const desired =
            typeof raw === 'number'
              ? raw
              : (section.defaultValue ?? durations[0]);
          /*
           * 不在当前模型档位里时**夹**到最近的合法档,而不是弹回首项。
           *
           * Video Mode 从 Pro 切 Standard 会把上限从 30 掉到 15。此前
           * 「不合法 → 回落 defaultValue → 20 在 Standard 也不合法 → 回落
           * 首项」会把面上的 20 秒变成 **5 秒**(seedance-2.0 的端点默认),
           * clampSmartShotVideoDuration 就是 Math.min)。
           */
          const clamped = allowed.includes(desired)
            ? desired
            : allowed.reduce((best, item) =>
                Math.abs(item - desired) < Math.abs(best - desired)
                  ? item
                  : best
              );
          out.push({
            key: 'duration',
            kind: 'slider',
            title: section.title ?? 'Duration',
            min,
            max,
            step: Math.max(1, step),
            unit: 's',
            allowed,
            value: clamped,
            /*
             * 上限说明行:秒数取**高档那条模型的真实最大时长**。已经在高档
             * 时只留陈述句;在低档时后面跟一颗 `Switch to Pro` 直接切档
             */
            note:
              section.proNote && modeModels && proMaxDuration
                ? active.slug === modeModels.pro.model.slug
                  ? {
                      text: `${modeModels.pro.label} allows up to ${proMaxDuration}s.`,
                    }
                  : {
                      text: `Need more time? ${modeModels.pro.label} allows up to ${proMaxDuration}s.`,
                      action: {
                        label: `Switch to ${modeModels.pro.label}`,
                        onClick: () =>
                          setSelectedSlug(modeModels.pro.model.slug),
                      },
                    }
                : undefined,
          });
          continue;
        }
        if (section.kind === 'modelMode') {
          // 两条真模型都在才摆(见 modeModels 注)。
          if (!active || !modeModels) continue;
          out.push({
            key: MODE_SECTION_KEY,
            kind: 'segmented',
            title: section.title ?? 'Video Mode',
            options: [
              {
                label: modeModels.standard.label,
                value: modeModels.standard.model.slug,
              },
              { label: modeModels.pro.label, value: modeModels.pro.model.slug },
            ],
            value: active.slug,
          });
          continue;
        }
        if (section.kind === 'modelResolution') {
          // 值域与当前值的判定在 resolutionState(Duration 节同读)。
          const state = resolutionState(section, index);
          if (!state) continue;
          const { resolutions } = state;
          out.push({
            key: 'resolution',
            kind: 'segmented',
            title: section.title ?? 'Resolution',
            options: resolutions.map((item) => ({
              // (LTX 2.5 的 rX 映射;卡面摘要走同一个 label)。MiniMax 家族的
              label:
                item === '2160p' || item === '4k'
                  ? '4K'
                  : /^\d+P$/.test(item)
                    ? item.toLowerCase()
                    : item,
              value: item,
            })),
            value: state.value,
          });
          continue;
        }
        if (section.kind === 'modelAspect') {
          /*
           * 值域按**面**取:i2v 面读 i2vAspectRatios(2026-08-31 通电,此前
           * 这一面根本不摆画幅),其余面读 t2vAspectRatios。两边都空 = 端点
           */
          if (!active) continue;
          const modelRatios = aspectRatiosOf(active);
          if (modelRatios.length === 0) continue;
          // 工具级固定档覆盖(语义同上面 modelResolution 的同名位)。
          const fixedRatios = section.options?.filter((item) =>
            modelRatios.includes(item)
          );
          const ratios =
            fixedRatios !== undefined && fixedRatios.length > 0
              ? fixedRatios
              : modelRatios;
          const raw = panelValues[`${index}:aspectRatio`];
          // t2v 面的默认画幅可与首项不同。
          const decorAspectDefault =
            tool.capability !== 'video.i2v'
              ? active.t2vAspectDefault
              : undefined;
          const ratioFallback =
            section.defaultValue !== undefined &&
            ratios.includes(section.defaultValue)
              ? section.defaultValue
              : decorAspectDefault !== undefined &&
                  ratios.includes(decorAspectDefault)
                ? decorAspectDefault
                : ratios[0];
          out.push({
            key: 'aspectRatio',
            kind: 'segmented',
            title: section.title ?? 'Aspect ratio',
            ratioIcons: true,
            options: ratios.map((item) => ({
              label: item === 'auto' ? 'Auto' : item,
              value: item,
            })),
            value:
              typeof raw === 'string' && ratios.includes(raw)
                ? raw
                : ratioFallback,
          });
          continue;
        }
        if (section.kind === 'static') {
          out.push({
            key: '',
            kind: 'static',
            title: section.title,
            value: section.value,
          });
          continue;
        }
        if (section.kind === 'slider') {
          const raw = panelValues[`${index}:${section.param.key}`];
          out.push({
            key: section.param.key,
            kind: 'slider',
            title: section.title,
            min: section.min,
            max: section.max,
            step: section.step ?? 1,
            unit: section.unit ?? '',
            value:
              typeof raw === 'number' &&
              raw >= section.min &&
              raw <= section.max
                ? raw
                : section.defaultValue,
          });
          continue;
        }
        const raw = panelValues[`${index}:${section.param.key}`];
        /*
         * 多档 Mode 卡那一节(LQW-74):只摆目录里闸过的档,当前值 = modeTierState
         * 的解析结果(闸不过的档回落主条那档)。其余节原样。
         */
        const tierSection =
          modeTierState !== null &&
          modeTierState.index === index &&
          section.param.scope === 'tool' &&
          section.param.key === 'videoMode';
        out.push({
          key: section.param.key,
          kind: 'segmented',
          title: section.title,
          options: tierSection
            ? section.options.filter((option) =>
                modeTierState.available.includes(String(option.value))
              )
            : section.options,
          cols: section.cols,
          ratioIcons: section.ratioIcons,
          value: tierSection
            ? modeTierState.value
            : raw !== undefined &&
                section.options.some((option) => option.value === raw)
              ? raw
              : (section.defaultValue ?? section.options[0]?.value),
        });
      }
      return out;
    };
    // aspectRatiosOf 只读 tool.capability 与传进来的 model,不必进依赖。
  }, [
    active,
    panelValues,
    modeModels,
    proMaxDuration,
    modeTierState,
    tool.capability,
    sourceImages.length,
  ]);

  /**
   * 一节的卡面显示值(分段钮 → 选中项的卡面短名 / label;滑杆 → `8s`;
   * 静态 → 原文)。
   */
  const sectionDisplay = (section: ResolvedPanelSection): string => {
    if (section.kind === 'slider') return `${section.value}${section.unit}`;
    if (section.kind === 'static') return section.value;
    const picked = section.options.find(
      (option) => option.value === section.value
    );
    return picked?.faceLabel ?? picked?.label ?? String(section.value);
  };

  /**
   * 内联选段的当前态(LQW-38):片长 = 本面第一个 videoUpload 槽里源片的
   * 元数据;选段属于别的片(换过片)或没动过 → 默认选段;再按真片长规整一次
   * (草稿恢复回来的选段可能越界)。
   */
  const retakeState = useMemo(() => {
    const out: Record<
      number,
      {
        enabled: boolean;
        duration: number | null;
        url: string | null;
        range: RetakeRange;
      }
    > = {};
    const videoAt = fields.findIndex((field) => field.kind === 'videoUpload');
    const url = videoAt >= 0 ? (uploads[videoAt] ?? null) : null;
    const seconds = url ? (mediaMeta[videoAt]?.seconds ?? null) : null;
    fields.forEach((field, index) => {
      if (field.kind !== 'retakeRange') return;
      const enabled = Boolean(url) && seconds !== null && seconds > 0;
      if (!enabled || seconds === null) {
        out[index] = {
          enabled: false,
          duration: null,
          url,
          range: { start: 0, end: 0 },
        };
        return;
      }
      const stored = retakeRanges[index];
      const limits = { minSpan: field.minSpan, maxSpan: field.maxSpan };
      const range =
        stored && stored.url === url
          ? normalizeRetakeRange(
              normalizeRetakeRange(stored.range, seconds, limits, 'start'),
              seconds,
              limits,
              'end'
            )
          : defaultRetakeRange(seconds, field.maxSpan);
      out[index] = { enabled: true, duration: seconds, url, range };
    });
    return out;
  }, [fields, uploads, mediaMeta, retakeRanges]);

  /**
   * 浮层参数按落点归集。core 三键(duration / resolution / aspectRatio)
   * 是提交体一等字段;其余进 toolParams(方言翻译在适配器)。落点按键名
   * 区分而不是再带一份 scope —— core 三个键名是保留字,工具参数
   * (`upscaleFactor` / `adaptMotion` …)与它们天然不撞。
   */
  const panelParams = useMemo(() => {
    const core: {
      duration?: number;
      resolution?: string;
      aspectRatio?: string;
    } = {};
    const toolValues: Record<string, unknown> = {};
    /*
     * 内联选段(retakeRange,LQW-38)接同一个出口:核心 duration = ceil(选段)
     * (提交体一等字段,也是价签的 billedSeconds —— 内核 billableSeconds 仍是
     * Math.round,整数进去不变),起点与精确选段进 toolParams。槽空 / 片长没探
     * 出时不落键(Generate 本来就灰)。
     */
    for (const [key, state] of Object.entries(retakeState)) {
      const field = fields[Number(key)];
      if (field?.kind !== 'retakeRange' || !state.enabled) continue;
      const submission = retakeSubmission(state.range);
      core.duration = submission.duration;
      toolValues[field.startParam] = submission.startTime;
      toolValues[field.spanParam] = submission.seconds;
    }
    fields.forEach((field, index) => {
      if (field.kind !== 'selectCard' || !field.panel) return;
      for (const section of resolvePanelSections(field.panel, index)) {
        if (section.kind === 'static' || !section.key) continue;
        /*
         * `modelMode` 那一节的 key 不是端点参数,是「当前是哪条模型」的
         * 显示态(见 MODE_SECTION_KEY 注)—— 模型本身已经由 selectedSlug
         * 决定了提交打哪条 canonical,再往 toolParams 里塞一条 `__modelMode`
         * 就是往 job.input 里存一个谁也不消费的脏字段(2026-08-31 生产抓包
         * 抓到)。服务端 toolParams 是 `z.record(z.unknown())`,不会拦。
         */
        if (section.key === MODE_SECTION_KEY) continue;
        if (section.key === 'duration' && section.kind === 'slider') {
          core.duration = section.value;
        } else if (
          section.key === 'resolution' &&
          typeof section.value === 'string'
        ) {
          core.resolution = section.value;
        } else if (
          section.key === 'aspectRatio' &&
          typeof section.value === 'string'
        ) {
          core.aspectRatio = section.value;
        } else {
          toolValues[section.key] = section.value;
        }
      }
    });
    return { core, toolValues };
  }, [fields, resolvePanelSections, retakeState]);

  /*
   * 多档 Mode 卡切档后的分辨率回写(LQW-214)。resolutionState 只在**读出**时把
   * 越界的旧值夹回合法档(Lite 没有 4K → 显示 1080p),panelValues 里仍留着旧的
   * 4k;切回有 4K 的档它就重新生效,冒出用户早已离开的 4K·8s。多档卡把夹出来的
   * 值写回 panelValues,回落才是真的。只作用于 modeTiers 卡(两档 Mode 卡的
   * 「切回原值」是既有行为,不动);时长不回写 —— 4K 钉 8s 是分辨率的派生态,
   * 4K 一走用户原来的秒数(4s)就该回来。
   */
  useEffect(() => {
    if (!modeTierState) return;
    const stale: Record<string, string> = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'selectCard' || !field.panel) return;
      for (const section of resolvePanelSections(field.panel, index)) {
        if (section.key !== 'resolution' || typeof section.value !== 'string') {
          continue;
        }
        const key = `${index}:resolution`;
        const raw = panelValues[key];
        if (typeof raw === 'string' && raw !== section.value) {
          stale[key] = section.value;
        }
      }
    });
    if (Object.keys(stale).length === 0) return;
    setPanelValues((prev) => ({ ...prev, ...stale }));
  }, [modeTierState, fields, resolvePanelSections, panelValues]);

  /*
   * 时长/分辨率:浮层值优先(它已经按模型档位/声明值域收口),没有浮层的
   * 面回落「卡面值解析 + 模型档位夹一次」的旧路径。
   */
  /**
   * 且填上结束帧时把已开的 multiShot 关掉)——「结尾钉死在一张图上」和
   * 「模型自己分镜」语义相斥。i2v 面填了结束帧就藏开关、参数按关送;
   * t2v 面没有起止帧格,这一位恒 false,不受影响。
   */
  const endFrameSet = useMemo(
    () => Object.values(frames).some((pair) => Boolean(pair?.end)),
    [frames]
  );
  /** 起始帧就位(Enhance 门 enhanceNeedsStartFrame 用,LQW-66 /)。 */
  const startFrameSet = useMemo(
    () => Object.values(frames).some((pair) => Boolean(pair?.start)),
    [frames]
  );

  /**
   * kling o3/v3 的 `shot_type`(customize|intelligent),方言翻译在
   * fal/videos.ts —— 这里只送中性语义名,和 switchRow 的 `param` 同口径。
   */
  /** 声明了 multiShot 的那条 prompt 的下标(kling o3 / v3 两面);-1 = 本面没有。 */
  const multiShotAt = useMemo(
    () =>
      fields.findIndex((field) => field.kind === 'prompt' && field.multiShot),
    [fields]
  );
  /** Multi-shot 生效 = 面上有这一位、开关开着、且没放结束帧(互斥,见 endFrameSet 注)。 */
  const multiShotActive =
    multiShotAt >= 0 && !endFrameSet && (multiShots[multiShotAt] ?? false);
  const activeShots = useMemo(
    () => (multiShotActive ? shotsOf(multiShotAt) : []),
    // shotsOf 读 shots,以 shots 表达依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [multiShotActive, multiShotAt, shots]
  );
  /** 分镜总秒数(生效时);Output 卡与价签都读它,不读浮层里的时长。 */
  const multiShotTotal = multiShotActive
    ? activeShots.reduce((sum, shot) => sum + shot.duration, 0)
    : null;
  const multiShotParam = useMemo<Record<string, unknown>>(() => {
    if (multiShotAt < 0) return {};
    if (!multiShotActive) return { multiShot: false };
    /*
     * [{index, prompt, duration}];fal 方言里翻成 multi_prompt(见 fal/videos.ts),
     * 那时顶层 prompt 不再下发(端点:二选一)。
     */
    return {
      multiShot: true,
      shotType: 'customize',
      multiPrompt: activeShots.map((shot, index) => ({
        index: index + 1,
        prompt: shot.prompt,
        duration: shot.duration,
      })),
    };
  }, [multiShotAt, multiShotActive, activeShots]);

  const panelDuration =
    panelParams.core.duration ??
    (active &&
    parsedOutput.seconds &&
    active.durations.includes(parsedOutput.seconds)
      ? parsedOutput.seconds
      : active?.durations[0]);
  /*
   * 价签也按它算)。夹到模型档位里最近的一档 —— 服务端 cappedParams 只认档位
   * 内的值,档位外会被静默夹回默认,那就是「价签一个数、扣费另一个数」。
   */
  const duration =
    multiShotTotal !== null && active && active.durations.length > 0
      ? active.durations.reduce((best, value) =>
          Math.abs(value - multiShotTotal) < Math.abs(best - multiShotTotal)
            ? value
            : best
        )
      : panelDuration;
  /*
   * 浮层里的滑杆也停在 6)。卡面摘要读的是 panelValues 里那一节的值,不是上面
   * 的派生 duration —— 不回写就是「价签按 6s 算、卡上还写 5s」(09-08 线上验收
   */
  useEffect(() => {
    if (multiShotTotal === null || !active || duration === undefined) return;
    const at = fields.findIndex(
      (field) =>
        field.kind === 'selectCard' &&
        field.panel !== undefined &&
        field.panel.sections.some((section) => section.kind === 'modelDuration')
    );
    if (at < 0) return;
    const key = `${at}:duration`;
    setPanelValues((prev) =>
      prev[key] === duration ? prev : { ...prev, [key]: duration }
    );
  }, [multiShotTotal, duration, fields, active]);
  const resolution =
    panelParams.core.resolution ??
    (active &&
    parsedOutput.resolution &&
    (active.resolutions as readonly string[]).includes(parsedOutput.resolution)
      ? parsedOutput.resolution
      : active
        ? defaultResolutionOf(active.resolutions, active.resolutionDefault)
        : undefined);

  /**
   * 音轨开关:取第一条标题里带 `Audio` 的开关行。按**标题**认而不是按面认,
   * 没必要在渲染器里再记一遍面名。
   */
  const audioIndex = fields.findIndex(
    (field) => field.kind === 'switchRow' && /audio/i.test(field.label)
  );
  const audioField = fields[audioIndex];
  const audioOn =
    audioField?.kind === 'switchRow'
      ? (switches[audioIndex] ?? audioField.value)
      : true;

  /** Auto Polish 开关(挂在 prompt 工具条右端)。 */
  const polishOn =
    promptIndex >= 0 && promptField?.kind === 'prompt' && promptField.autoPolish
      ? (polishes[promptIndex] ?? false)
      : false;

  /** 提交总闸:没能力 / 没模型 = 这一面这一轮不接单。 */
  const capabilityReady = Boolean(tool.capability) && submitModelSlug !== null;

  const activeCameraMoveId =
    promptIndex >= 0 &&
    promptField?.kind === 'prompt' &&
    promptField.promptTools
      ? (cameraMoves[promptIndex] ?? null)
      : null;
  const submittedPromptValue = multiShotActive
    ? activeShots
        .map((shot) => shot.prompt.trim())
        .filter(Boolean)
        .join('\n\n')
    : composeCameraPrompt(promptValue, activeCameraMoveId);

  /**
   * prompt 必填闸(2026-08-18):端点把 prompt 标成 required 的面
   * (data.ts 的 promptRequired,与服务端 VIDEO_TOOL_SPECS 同一份判断),
   * 空提交会被服务端 422 挡回 —— 但那时按钮是亮的,用户不知道缺什么。
   * 与缺源视频同一待遇:按钮置灰 + 按钮下一行说清缺哪样。
   */
  const missingPrompt =
    (Boolean(tool.promptRequired) || Boolean(active?.promptRequired)) &&
    !submittedPromptValue.trim() &&
    // 音频形(0085):给了起始帧 prompt 可空(fal a2v:image_url 缺省时才要 prompt)。
    !(active?.promptOrStartFrame && sourceImages.length > 0) &&
    /*
     * 字段声明的「某参数取某值时可空」(LQW-38:LTX 2.3 Retake 的 Replace
     * Mode = Audio only;服务端同规则在 video-forms 的 buildEditVideoForms)。
     */
    !(
      promptField?.kind === 'prompt' &&
      promptField.optionalWhen !== undefined &&
      panelParams.toolValues[promptField.optionalWhen.param] ===
        promptField.optionalWhen.value
    );

  /**
   * 还缺哪几样主输入。
   *
   * i2v 那面的源图走 `sourceImages`(它是「参考图数组」的首项语义);工具面
   * 的三种主输入按**槽位**归位(见 sourceSlots)。两条并存不是重复:前者要
   * 的是一个数组,后者要的是三个具名单值,硬合并会让「首图即起始帧」这条
   * 约定失去落点。
   */
  const missingNeeds = useMemo(() => {
    const out: VideoSlot[] = [];
    // 逐模型主输入覆盖(0048,Lip-Sync 池 image 组 vs video 组)。
    const needs =
      (active ? tool.needsByModel?.[active.slug] : undefined) ?? tool.needs;
    for (const need of needs ?? []) {
      if (!sourceSlots[need]) out.push(need);
    }
    if (tool.capability === 'video.i2v' && sourceImages.length === 0) {
      out.push('image');
    }
    // 只有尾帧、没有起始帧:sourceImages 首项会把尾帧当起始帧送去图生视频端点
    // (LQW-191),所以起始帧缺失时同样算缺主输入(Generate 置灰;交换钮可挪位)。
    if (
      !out.includes('image') &&
      fields.some((field, index) => {
        if (field.kind !== 'frameSlots') return false;
        const pair = frames[index];
        return Boolean(pair?.end) && !pair?.start;
      })
    ) {
      out.push('image');
    }
    return out;
  }, [
    tool.needs,
    tool.needsByModel,
    tool.capability,
    active,
    sourceSlots,
    sourceImages.length,
    frames,
    fields,
  ]);
  const missingSource = missingNeeds.length > 0;

  /**
   * 原话,这里是同一份判定的**资金闸** —— 超限的音频提交出去是供应商 422
   * 而钱已扣。上限随 Resolution 卡收窄(omnihuman 1080p 档 <30s)。
   */
  const audioOverCapMessage = useMemo(() => {
    for (const [index, field] of fields.entries()) {
      if (field.kind !== 'pickerUpload' || field.art !== 'audio') continue;
      if (!field.audioConstraints || !uploads[index]) continue;
      const meta = mediaMeta[index];
      if (!meta) continue;
      const cap =
        (resolution
          ? field.audioConstraints.maxByResolution?.[resolution]
          : undefined) ??
        field.audioConstraints.maxByMode?.[
          String(panelParams.toolValues.videoMode ?? 'standard')
        ] ??
        field.audioConstraints.max;
      if (meta.seconds > cap) {
        return `Audio is ${Math.round(meta.seconds)}s, over this model's ${cap}s limit.`;
      }
    }
    return null;
  }, [
    fields,
    uploads,
    mediaMeta,
    resolution,
    panelParams.toolValues.videoMode,
  ]);

  /**
   * 价签与内核实扣同源。
   *
   * (Seedance 2.0 / Kling 3.0 Omni),而扣的是我们池里 veo-3.1-lite 的
   * `model_price` 现行价。服务端按 formId 里的 canonicalModelId 取价
   * (accept.ts),与工具无关,所以只要有池就必须报池里那条的价。
   *
   * 图像域早踩过同一个坑并修好了(image-suite/workbench.tsx 的 `credits`
   * memo:「此前 8 个非 create-image 工具显示 data.ts 写死的 tool.credits,
   * 与实扣对不上」)——这里是同一条纪律的视频域落点。
   *
   * ×count:视频端点一单出一条,N 张 = N 个 job = N 份钱(见 generate()
   * 本来就提交不出去,数字只是形态的一部分。
   */
  /**
   * 面级固定参数(见 VideoToolConfig.toolParams)+ 浮层选出来的工具参数。
   * 浮层值在后:同键时用户的选择压过面级缺省。方言翻译在适配器。
   */
  /**
   * 画廊参数(2026-08-18):`feedsReferenceImage` 的画廊(Replace Background)
   * 把选中项的图下发为 referenceImageUrl —— 没选过用画廊首项(默认预设),
   * 这保证「不动设置直接 Generate」也有参考图('bg' 档条件必填)。
   */
  const galleryParams = useMemo(() => {
    const out: Record<string, unknown> = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'selectCard' || !field.gallery) return;
      if (!field.gallery.feedsReferenceImage) return;
      const pick = galleryPicks[index] ?? field.gallery.groups[0]?.items[0];
      const url =
        pick && 'imageUrl' in pick && pick.imageUrl
          ? pick.imageUrl
          : pick?.imageKey
            ? assetUrl(pick.imageKey)
            : null;
      if (url) {
        out.referenceImageUrl = url;
        /*
         * Relight 的档位随图走(2026-09-01 批④):lightx/relight 的
         * `relit_cond_type` 枚举 ic|ref|hdr|bg(OpenAPI 重拉实证),ref 档
         * 吃 relit_cond_img_url —— 面级默认 'ic' 只是「纯 prompt 重打光」,
         * 光」同语义。只动 'ic' 的面:replace-background 的 'bg' 本来就带图,
         * 不碰。
         */
        if (tool.toolParams?.relightMode === 'ic') out.relightMode = 'ref';
      }
    });
    return out;
  }, [fields, galleryPicks, tool.toolParams]);

  /**
   * 开关行的 toolParams 落点(0047):声明了 `param` 的 switchRow 把当前值
   * 以中性语义名进提交体(keepOriginalSound / trimTransition),方言表翻译。
   * 没动过的开关送声明默认值 —— 这一位与端点默认一致(数据侧保证),
   * 送与不送同义,送出去只是让 job 留档更完整。
   */
  const switchParams = useMemo<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'switchRow' || !field.param) return;
      out[field.param] = switches[index] ?? field.value;
    });
    return out;
  }, [fields, switches]);

  /**
   * 多选语言的落点(LQW-110):声明了 param 的 languagePicker 把选中码(按
   * options 顺序)以数组进 toolParams —— 这是草稿形状;fanOut 的字段在
   * generate() 里按码扇出,每单的 toolParams[param] 换成单个码。
   */
  const languageParams = useMemo<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'languagePicker') return;
      out[field.param] = orderLanguagePicks(
        field.options,
        languagePicks[index] ?? []
      );
    });
    return out;
  }, [fields, languagePicks]);

  /**
   * 扇出字段(fanOut 的 languagePicker):条数 = 选中数,每单一个码。选中数为 0
   * 视同缺主输入 —— 钮灰;quietUntilReady 的面不出数字、钮下无字。
   */
  const fanOut = useMemo(() => {
    const index = fields.findIndex(
      (field) => field.kind === 'languagePicker' && field.fanOut === true
    );
    const field = index >= 0 ? fields[index] : undefined;
    if (field?.kind !== 'languagePicker') return null;
    const picks = orderLanguagePicks(field.options, languagePicks[index] ?? []);
    return {
      param: field.param,
      picks: picks.map((value) => ({
        value,
        label:
          field.options.find((option) => option.value === value)?.label ??
          value,
      })),
    };
  }, [fields, languagePicks]);
  const missingFanOut = fanOut !== null && fanOut.picks.length === 0;

  const toolParams = useMemo<Record<string, unknown>>(
    () => ({
      ...(tool.toolParams ?? {}),
      ...switchParams,
      ...languageParams,
      ...multiShotParam,
      ...panelParams.toolValues,
      ...galleryParams,
      /*
       * refsParam(2026-08-18,Reference Video):参考图数组以声明的键进
       * toolParams(ref2v 端点要 reference_image_urls 数组),此时 generate()
       * **不再**送 imageUrls 一等字段 —— 那个键的语义是「首图即起始帧」。
       */
      ...(tool.refsParam && sourceImages.length > 0
        ? { [tool.refsParam]: sourceImages }
        : {}),
      ...(tool.videoRefsParam && sourceVideoRefs.length > 0
        ? { [tool.videoRefsParam]: sourceVideoRefs }
        : {}),
      // VFX 遮罩(2026-08-18):画过才带;方言翻成 mask_image_url。
      ...(Object.values(maskUrls).find(Boolean)
        ? { maskImageUrl: Object.values(maskUrls).find(Boolean) }
        : {}),
    }),
    [
      tool.toolParams,
      tool.refsParam,
      tool.videoRefsParam,
      switchParams,
      languageParams,
      multiShotParam,
      panelParams.toolValues,
      galleryParams,
      sourceImages,
      sourceVideoRefs,
      maskUrls,
    ]
  );

  /**
   * Mode 高档(motion-sync/lip-sync 的 Pro,0047/0048;主池 wan-3.0 的
   * Prime,0054)时:提交与价签都换到 pro 影子条。池里没解析出 pro(影子条
   * 被下架/没价)就当没有这档 —— 回落 Standard,而不是让用户点一张提交必
   * 400 的表。
   */
  const proModel =
    active?.pro && panelParams.toolValues.videoMode === 'pro'
      ? active.pro
      : // 多档 Mode 卡(LQW-74):当前档是影子条时同理换过去;主条那档为 null。
        (modeTierState?.model ?? null);
  /** 当前模型(或 Pro 影子)的参考媒体上限;没登记 = 面板不摆 Video / Audio 页签。 */
  const referenceMediaSupport = (proModel ?? active)?.referenceVideo;
  const referenceMediaTabs = Boolean(
    referenceMediaSupport?.maxVideos && referenceMediaSupport.maxAudios
  );

  /**
   * 无时长档的按秒模型(motion 池,0071 把它们从一口价改成每秒计价):
   * `Math.ceil(duration)` 同式,也与 fal 按输出秒计费的口径一致。
   */
  const probedSeconds = useMemo(() => {
    let found: number | null = null;
    fields.forEach((field, index) => {
      if (found !== null) return;
      if (!uploads[index]) return;
      /*
       * videoUpload 槽(Replace Character 的源视频等)也是按秒池的秒数来源
       * (0087 起 dreamactor-v2 按秒,它兼任 Replace Character 与 Motion Sync
       * 两面);pickerUpload 按 slot / art 分,图片槽不算。
       */
      if (field.kind === 'videoUpload') {
        const meta = mediaMeta[index];
        if (meta) found = Math.ceil(meta.seconds);
        return;
      }
      if (field.kind !== 'pickerUpload') return;
      const slot =
        field.slot ??
        (field.art === 'video'
          ? 'video'
          : field.art === 'audio'
            ? 'audio'
            : 'image');
      if (slot === 'image') return;
      const meta = mediaMeta[index];
      if (meta) found = Math.ceil(meta.seconds);
    });
    return found;
  }, [fields, uploads, mediaMeta]);

  /**
   * unit='second'(迁移 0049,时长档模型)按秒计价:价签 = 每秒积分 × 当前
   * 所选时长(与服务端 estimateCredits / 内核 billableSeconds 同一公式)。
   * 计价单位跟**实际提交的那条**走:wan-3.0 的 Prime 影子条同为按秒
   * (107 分/秒,0054);motion 池自 0071 起 unit='second'(时长档为空,
   * 秒数 = probedSeconds)。参考视频在槽而元数据探不出时,提交不带
   * duration、内核按 fail-closed 的 30s 收(accept.ts)—— 价签显示同一个
   * 数,账实一致;槽还空着时按 1 报(此时 Generate 灰着,提交不出去)。
   */
  /**
   * 无时长档的按秒池(motion / lip-sync)的秒数**只能**来自槽里素材的元数据。
   * 素材落槽的路不止一条(弹框、样例、拖放、草稿恢复、handoff),各条路各探
   * 一次总有漏的 —— 2026-09-10 生产实锤:草稿恢复回来的音频没探,价签按 1s
   * 报 ✦89,而提交不带 duration、内核按 300s 兜底收 26,700,面上 < 实扣。
   * 这里统一兜底:凡非图片槽有素材而没元数据的,都探一遍;探测中 Generate
   * 灰着不出数字,探不出(坏文件 / 超时)按该能力的计费上限报价并放行 ——
   * 与内核 fail-closed 同一个数,面上永远 ≥ 实扣。键带 url:同一槽换素材要重探。
   */
  const [probeState, setProbeState] = useState<
    Record<string, 'pending' | 'failed'>
  >({});
  const secondSlotIndexes = useMemo(() => {
    const out: { index: number; slot: 'video' | 'audio' }[] = [];
    fields.forEach((field, index) => {
      if (field.kind === 'videoUpload') {
        out.push({ index, slot: 'video' });
        return;
      }
      if (field.kind !== 'pickerUpload') return;
      const slot =
        field.slot ??
        (field.art === 'video'
          ? 'video'
          : field.art === 'audio'
            ? 'audio'
            : 'image');
      if (slot === 'image') return;
      out.push({ index, slot });
    });
    return out;
  }, [fields]);
  useEffect(() => {
    secondSlotIndexes.forEach(({ index, slot }) => {
      const url = uploads[index];
      if (!url || mediaMeta[index]) return;
      const key = `${index}:${url}`;
      if (probeState[key]) return;
      setProbeState((prev) => ({ ...prev, [key]: 'pending' }));
      const settle = (
        meta: { seconds: number; width?: number; height?: number } | null
      ) => {
        if (meta) {
          setMediaMeta((prev) => ({ ...prev, [index]: meta }));
          setProbeState((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        } else {
          setProbeState((prev) => ({ ...prev, [key]: 'failed' }));
        }
      };
      if (slot === 'audio') {
        void probeAudioDuration(url).then((seconds) =>
          settle(seconds === null ? null : { seconds })
        );
      } else {
        void probeVideoMetaRemote(url).then(settle);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondSlotIndexes, uploads, mediaMeta]);

  /**
   * 当前计价单位:池模型按(pro 影子或主条),单模型面(Replace Character 等
   * 只喂 toolModel 的面)按 toolModel —— 0087 起 dreamactor-v2 按秒,而它兼任
   * Replace Character,那面没有 active,此前一律按 1 报、提交不带 duration,
   * 内核就会按 30 s 兜底收(面上 107 实扣 3,210)。
   */
  const billingUnit = active ? (proModel ?? active).unit : toolModel?.unit;
  const perSecondNoChips =
    billingUnit === 'second' &&
    !duration &&
    (active?.durations[0] ?? undefined) === undefined;
  /** 有素材在槽、秒数还在探:价签不出数字、Generate 灰。 */
  const secondsPending =
    perSecondNoChips &&
    secondSlotIndexes.some(({ index }) => {
      const url = uploads[index];
      return Boolean(url) && probeState[`${index}:${url}`] === 'pending';
    });
  /** 有素材在槽、探不出秒数:按该能力的计费上限报(镜像内核 accept.ts)。 */
  const secondsFailed =
    perSecondNoChips &&
    !secondsPending &&
    probedSeconds === null &&
    secondSlotIndexes.some(({ index }) => Boolean(uploads[index]));
  const billableCap =
    (tool.capability && MAX_BILLABLE_SECONDS_BY_CAPABILITY[tool.capability]) ||
    MAX_BILLABLE_SECONDS_DEFAULT;
  /**
   * getSoniloBilledSeconds 同式)。价签与提交体 duration 用同一个数,服务端
   * video-forms 的 minBillableSeconds 同值再抬一次 —— 面上 = 估价 = 实扣。
   */
  const probedBilledSeconds =
    probedSeconds !== null && tool.minBillableSeconds
      ? Math.max(probedSeconds, tool.minBillableSeconds)
      : probedSeconds;
  /**
   * 秒数必须探出才许提交的面(requireProbedSeconds):探不出时不按上限报价、
   */
  const durationRequired = Boolean(tool.requireProbedSeconds) && secondsFailed;

  const billedSeconds =
    billingUnit === 'second'
      ? (duration ??
        active?.durations[0] ??
        probedBilledSeconds ??
        (secondsFailed ? billableCap : sourceSlots.video ? 30 : 1))
      : 1;

  /**
   * **一单**的价:池模型按(pro 影子条或主条的)现行价 × 计费秒数;工具面
   * 数字(那些面本来就提交不出去)。`?? 0`:极少数纯展示面(data.ts 未标
   * credits 且无模型)价签显示 0,好过 NaN。聊天宿主的 onSubmit.meta.credits
   * 报的就是它(一张提案 = 一单)。
   *
   * **每秒积分按当前选中的分辨率取**(0074 的分档价):`creditsForVariant` 与
   * 内核实扣共用 shared/models/price-variant 的同一份规则,不在这里另写一遍。
   *
   * 取的是**提交体里那一个** `resolution`(浮层值优先、回落卡面解析),不是
   * `parsedOutput.resolution` —— 后者的正则是 `\d{3,4}p`,`4k` 这种档名根本
   * 匹配不到,拿它报价就会与实扣分叉(今天只是恰好因为 4K 也是最贵那档才对上)。
   * 解析不出时回落 `credits`,那是 fail-closed 的上界,所以「面上写的」永远
   * ≥「实扣的」,不会反过来。
   */
  const unitCredits = active
    ? creditsForVariant(
        proModel ?? active,
        // 音轨维度(0082)、帧率维度(LQW-45,Frame Rate 卡落 toolParams.frameRate,
        // 与提交体同一个值):与内核 billingVariant 同一只 composeVariant 拼键。
        composeVariant(
          resolution,
          active.audio ? audioOn : undefined,
          panelParams.toolValues.frameRate
        )
      )
    : null;
  const orderCredits =
    unitCredits !== null
      ? unitCredits * billedSeconds
      : (toolModel?.credits ?? tool.credits ?? 0) *
        (toolModel?.unit === 'second' ? billedSeconds : 1);
  /*
   * 价签 = 一单的价 × 条数。没有加减器的模型(videoCountMax=null)一次只出
   * 一条,价签也按 1 算。
   *
   * ×条数(2026-09-01 批④资金修复):无池回落分支此前**不乘 count**,
   * 而 generate() 的 batch 循环是真按 count 发 N 单、服务端按单扣钱 ——
   * Relight/Replace Background/VFX 把数量加到 8 时面上仍写 1185,实扣
   * 9480(1185×8)。乘数与 batch 用同一个式子(Math.min 同一处夹),
   * 面上数字 = 实扣总数。
   */
  /*
   * 条数只在工作台生效(2026-09-02 审查 medium):聊天列里一张提案 = 一单
   * (宿主 PATCH 同一 proposalId 再 confirm,第 2 单起服务端必 409),此前步进器
   * 照常渲染、主钮写 单价×N、实际只发首单 —— 面上 ✦ 与实扣不同源。聊天模式
   * 不摆步进器、条数钉 1:价签乘数与 generate() 的批量是同一个 orderCount。
   */
  const orderCount = fanOut
    ? // 扇出面(Dub Video):条数 = 选中语言数,不走步进器(LQW-110)。
      fanOut.picks.length
    : isWorkbench && tool.count && videoCountMax !== null
      ? Math.min(count, videoCountMax)
      : 1;
  const priceTag = orderCredits * orderCount;
  /**
   * 空态价签:主输入没齐、且当前模型在
   * `emptyPriceSeconds` 里声明了秒数时,钮上出「当前档每秒价 × 声明秒数」
   * (0 也照出;缺件时档就是该模型的默认档)。钮照旧灰、钮下仍无字;没声明
   * 的模型 / 面 = undefined,走 quietUntilReady 的现行为。
   */
  const emptyPriceSeconds =
    missingSource && active ? tool.emptyPriceSeconds?.[active.slug] : undefined;
  const emptyPriceTag =
    emptyPriceSeconds !== undefined && unitCredits !== null
      ? unitCredits * emptyPriceSeconds * orderCount
      : undefined;

  /*
   * 草稿落盘(300ms debounce;与图片面 saveToolForm 同款节奏)。存的是提交体
   * 形状(与 generate() 拼的同一套键,少了 Auto Polish / 相机句的拼接),回灌
   * 走 applyInput。hydratedRef 挡掉水合完成前的首帧。
   */
  useEffect(() => {
    if (!isWorkbench || !hydratedRef.current || pendingFrameMode.current)
      return;
    const timer = window.setTimeout(() => {
      // 当前模型那几位写进 byModel(其余模型沿用缓存里记过的)。
      // 一位都没读到、而缓存里这条模型记过值:那是状态还没铺好的一帧,
      // 不拿 `{}` 冲掉记过的(LQW-180)。
      const scoped = active
        ? readModelScoped(modelScopedSlots(fields, tool.modelScopedParams))
        : {};
      const kept = active
        ? modelScopedCacheRef.current[active.slug]
        : undefined;
      const byModel = active
        ? {
            ...modelScopedCacheRef.current,
            [active.slug]:
              Object.keys(scoped).length === 0 && kept ? kept : scoped,
          }
        : undefined;
      saveVideoDraft(tool.slug, {
        modelSlug: selectedSlug || undefined,
        byModel,
        mode: mode || undefined,
        count,
        cameraMove: activeCameraMoveId,
        input: {
          tool: tool.formTool ?? tool.slug,
          prompt: promptValue,
          ...(!tool.refsParam && sourceImages.length > 0
            ? { imageUrls: sourceImages }
            : {}),
          ...(!tool.refsParam && referenceMedia.videos.length > 0
            ? { videoReferences: referenceMedia.videos }
            : {}),
          ...(!tool.refsParam && referenceMedia.audios.length > 0
            ? { audioReferences: referenceMedia.audios }
            : {}),
          ...(sourceSlots.video ? { videoUrl: sourceSlots.video } : {}),
          ...(sourceSlots.image ? { imageUrl: sourceSlots.image } : {}),
          ...(sourceSlots.audio ? { audioUrl: sourceSlots.audio } : {}),
          ...(Object.keys(toolParams).length > 0 ? { toolParams } : {}),
          ...(duration ? { duration } : {}),
          ...(resolution ? { resolution } : {}),
          ...(panelParams.core.aspectRatio
            ? { aspectRatio: panelParams.core.aspectRatio }
            : {}),
          ...(active?.audio ? { generateAudio: audioOn } : {}),
          ...(brandKitSubmission && !frameMode
            ? { brandKit: brandKitSubmission }
            : {}),
        },
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // 派生值(sourceImages/toolParams/duration…)已经把各状态表达进来了。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isWorkbench,
    frameMode,
    historyTarget,
    tool.slug,
    selectedSlug,
    mode,
    count,
    activeCameraMoveId,
    promptValue,
    sourceImages,
    sourceSlots,
    toolParams,
    duration,
    resolution,
    panelParams,
    audioOn,
    active,
    brandKitSubmission,
  ]);

  /**
   * Output / Resolution 这类卡的**显示值**同样要跟真模型走。
   *
   * `durations: [8,6,4]` 里,服务端 `cappedParams` 把它夹到了首项。写死的是
   *
   * 就地替换静态串里的时长/分辨率片段,而不是让 data.ts 去写死第二套值:
   * 卡面格式逐面不同(`5s | 720p` vs `16:9 | 720p | 5s`),替换片段能同时
   * 没池(active=null)时原样返回 —— 那些面的档位本来就只是形态。
   */
  const cardValueWithModelTruth = (raw: string): string => {
    if (!active) return raw;
    const withDuration = raw.replace(/\b\d+s\b/, `${active.durations[0]}s`);
    // 静态串更糟。
    return active.resolutions.length > 0
      ? withDuration.replace(
          /\b\d{3,4}p\b/,
          defaultResolutionOf(active.resolutions, active.resolutionDefault) ??
            active.resolutions[0]
        )
      : withDuration;
  };

  /* ---------------------------------------------------------------- *
   * 素材落位
   * ---------------------------------------------------------------- */

  /** 图片直传:落桶(计入上传历史)后交给调用方装进目标槽。 */
  const uploadImage = async (
    key: string,
    // File[]:refPair 拖放直接给 File(凑不出 FileList;uploadMedia 同款)。
    files: FileList | readonly File[] | null
  ): Promise<string | null> => {
    if (!files || files.length === 0) return null;
    if (!user) {
      setIsShowSignModal(true);
      return null;
    }
    setUploadingKey(key);
    setUploadErrors((prev) => ({ ...prev, [key]: null }));
    try {
      if (onUploadFile) return await onUploadFile(files[0]);
      const form = new FormData();
      form.append('files', files[0]);
      form.append('history', '1');
      const res = await fetch('/api/storage/upload-image', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as { data?: { urls?: string[] } };
      const url = payload.data?.urls?.[0];
      if (!url) {
        setUploadErrors((prev) => ({ ...prev, [key]: UPLOAD_ERROR_COPY }));
        return null;
      }
      return url;
    } catch {
      setUploadErrors((prev) => ({ ...prev, [key]: UPLOAD_ERROR_COPY }));
      return null;
    } finally {
      setUploadingKey(null);
    }
  };

  /**
   * 视频/音频直传。
   *
   * 2026-08-17 之前这里只做 `URL.createObjectURL` 本地预览 —— 那时仓库唯一的
   * 直传端点是 `/api/storage/upload-image`,它显式拒收非图片,而需要视频的那
   * 些面也还没有 capability,本地 URL 不可能被提交出去。现在那 11 个面接了真
   * 端点,`video_url` 必须是供应商能拉到的公网地址,所以这里换成真直传
   * (`/api/storage/upload-media`,见那条路由的头注)。
   */
  const uploadMedia = async (
    key: string,
    // File[]:录音/录像弹框直接给 File(没有 input,凑不出 FileList)。
    files: FileList | readonly File[] | null
  ): Promise<string | null> => {
    const file = files?.[0];
    if (!file) return null;
    if (!user) {
      setIsShowSignModal(true);
      return null;
    }
    setUploadingKey(key);
    setUploadErrors((prev) => ({ ...prev, [key]: null }));
    try {
      if (onUploadFile) return await onUploadFile(file);
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/storage/upload-media', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as {
        data?: { url?: string };
        message?: string;
      };
      const url = payload.data?.url;
      if (!url) {
        // 体积/类型被拒时后端给的是人话,直接透出去比一句通用文案有用。
        setUploadErrors((prev) => ({
          ...prev,
          [key]: payload.message || UPLOAD_ERROR_COPY,
        }));
        return null;
      }
      return url;
    } catch {
      setUploadErrors((prev) => ({ ...prev, [key]: UPLOAD_ERROR_COPY }));
      return null;
    } finally {
      setUploadingKey(null);
    }
  };

  const setUpload = (index: number, url: string | null) =>
    setUploads((prev) => ({ ...prev, [index]: url }));

  /**
   * videoUpload 槽位的落值闸:字段声明了 maxDurationSeconds 时先探时长,
   * 超限拒收并原地报人话(此前只有供应商那道 422:15s 成片提交 Extend,
   * 用户白等一轮才知道超限)。探测失败放行 —— 闸是辅助,不误杀好片。
   */
  const setVideoUploadChecked = (index: number, url: string | null) => {
    const field = fields[index];
    /*
     * 四道闸(时长上下限 2026-09-01 批④;边长上限 switchx 三面同批;最短边
     * LQW-38 /:Kling O1 / 3.0 Omni 720、HappyHorse 320)。判定与
     * 拒收句在 model-fields 的 videoUploadRejection(纯函数,单测直喂元数据)。
     */
    if (!url || field?.kind !== 'videoUpload' || !videoUploadHasGate(field)) {
      setUpload(index, url);
      return;
    }
    void probeVideoMetaRemote(url).then((meta) => {
      const rejection = videoUploadRejection(field, meta);
      if (rejection) {
        setUpload(index, null);
        setUploadErrors((prev) => ({ ...prev, [String(index)]: rejection }));
        return;
      }
      setUploadErrors((prev) => ({ ...prev, [String(index)]: null }));
      setUpload(index, url);
    });
  };

  const probeAudioDuration = async (url: string): Promise<number | null> => {
    const viaElement = await new Promise<number | null>((resolve) => {
      let settled = false;
      const audio = document.createElement('audio');
      const done = (value: number | null) => {
        if (settled) return;
        settled = true;
        audio.removeAttribute('src');
        resolve(value);
      };
      audio.preload = 'metadata';
      audio.onloadedmetadata = () =>
        done(Number.isFinite(audio.duration) ? audio.duration : null);
      audio.onerror = () => done(null);
      setTimeout(() => done(null), 5000);
      audio.src = url;
    });
    if (viaElement !== null) return viaElement;
    /*
     * 兜底:后台标签页里 Chrome 推迟 <audio> 的元数据加载(2026-09-10 生产实测
     * 5s 一直探不出),但 fetch + decodeAudioData 照常 —— 音频瓦片的波形就是
     * 这么算出来的。走 corsSafeUrl 绕开 <img>/<audio> 留下的无 ACAO 缓存。
     */
    try {
      const buffer = await fetch(corsSafeUrl(url), { cache: 'no-store' }).then(
        (res) => {
          if (!res.ok) throw new Error(`fetch ${res.status}`);
          return res.arrayBuffer();
        }
      );
      type AudioContextCtor = new () => AudioContext;
      const Ctor: AudioContextCtor | undefined =
        window.AudioContext ??
        (window as { webkitAudioContext?: AudioContextCtor })
          .webkitAudioContext;
      if (!Ctor) return null;
      const context = new Ctor();
      try {
        const decoded = await context.decodeAudioData(buffer);
        return Number.isFinite(decoded.duration) ? decoded.duration : null;
      } finally {
        void context.close();
      }
    } catch {
      return null;
    }
  };

  /** `<video preload=metadata>` 那条探法;探不出 / 8 s 没回回 null。 */
  const probeVideoMetaByElement = (
    url: string
  ): Promise<{ seconds: number; width: number; height: number } | null> =>
    new Promise((resolve) => {
      let settled = false;
      const video = document.createElement('video');
      const done = (
        value: { seconds: number; width: number; height: number } | null
      ) => {
        if (settled) return;
        settled = true;
        video.removeAttribute('src');
        resolve(value);
      };
      video.preload = 'metadata';
      video.onloadedmetadata = () =>
        done(
          Number.isFinite(video.duration)
            ? {
                seconds: video.duration,
                width: video.videoWidth,
                height: video.videoHeight,
              }
            : null
        );
      video.onerror = () => done(null);
      setTimeout(() => done(null), 8000);
      video.src = url;
    });

  /**
   * 读视频时长 + 宽高(按秒计价的秒数、motion 参考槽的边长闸都靠它);探不出回 null。
   *
   * 两条路并行、谁先拿到用谁:`<video>` 元素那条在**后台标签页**里被 Chrome 推迟
   * 媒体加载,8 s 后回 null → 面上价签按 30 s 上限报、提交也按 30 s 扣(2026-09-10
   * Edit Video 验收实测 6 s 片报 5850 = 195 × 30);字节那条(`sniffVideoMeta`,
   * Range 请求读 MP4 `moov/mvhd`)不依赖媒体管线,后台也能探出。与 lip-sync 音频
   * 的 decodeAudioData 兜底(#520 / #522)同一哲学。两条都 null 才回 null。
   */
  const probeVideoMeta = (
    url: string
  ): Promise<{ seconds: number; width: number; height: number } | null> =>
    new Promise((resolve) => {
      let settled = false;
      let pending = 2;
      const take = (
        value: { seconds: number; width: number; height: number } | null
      ) => {
        if (settled) return;
        if (value) {
          settled = true;
          resolve(value);
          return;
        }
        pending -= 1;
        if (pending === 0) resolve(null);
      };
      void probeVideoMetaByElement(url).then(take);
      void sniffVideoMeta(url)
        .catch(() => null)
        .then(take);
    });

  /** 本地 blob URL 先判(选中文件之后、直传之前)的整体硬超时。 */
  const LOCAL_PROBE_TIMEOUT_MS = 5000;
  /**
   * 远端地址探测(直传之后的兜底拒收)的预算。它不能跟着本地那道缩到 5s——
   * 否则本地探不出的超限片(退回「先传后探」那条路)会在远端探测还没来得及
   * 判定前就被当成「探不出」放行,超限片就这么漏进槽里(LQW-171)。
   */
  const REMOTE_PROBE_TIMEOUT_MS = 20000;

  /**
   * 给一次 `probeVideoMeta` 设墙钟上限,到点当探不出(resolve null)—— 底下的
   * 探测本身不取消(两条路各自还有自己的超时/单请求超时收尾),只是调用方不
   * 再等它,与「探不出就放行」同一条纪律(不猜、不误杀)。
   */
  const withProbeDeadline = (
    probe: Promise<{ seconds: number; width: number; height: number } | null>,
    ms: number
  ): Promise<{ seconds: number; width: number; height: number } | null> =>
    new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(null);
      }, ms);
      probe.then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      });
    });

  /** 本地 blob URL 先判专用:整体硬超时 ~5s,到点按「探不出」处理,放行走现状。 */
  const probeVideoMetaLocal = (url: string) =>
    withProbeDeadline(probeVideoMeta(url), LOCAL_PROBE_TIMEOUT_MS);

  /** 远端地址探测专用(超限片的兜底拒收):预算 ~20s。 */
  const probeVideoMetaRemote = (url: string) =>
    withProbeDeadline(probeVideoMeta(url), REMOTE_PROBE_TIMEOUT_MS);

  /**
   * 当前 Character Orientation 档下,一个 pickerUpload 视频槽的时长上限
   */
  const videoMaxSecondsOf = (field: {
    videoConstraints?: {
      maxSeconds: number;
      partialMaxSeconds?: number;
    };
  }): number | null => {
    const constraints = field.videoConstraints;
    if (!constraints) return null;
    return panelParams.toolValues.characterOrientation === 'image' &&
      constraints.partialMaxSeconds
      ? constraints.partialMaxSeconds
      : constraints.maxSeconds;
  };

  /**
   * pickerUpload 视频参考槽(field.videoConstraints)的时长/边长越界判定——
   * 纯函数,量得出 meta 时才调用,量不出的放行判断留给调用方(LQW-166 抽出
   * 共用:setPickerUploadChecked 对**远端地址**的二次确认与主入口
   * onUploadFiles 的**本地 blob 先判**要用同一份判据,不能各写一份、两处
   * 拒收句悄悄走岔)。
   */
  const pickerVideoConstraintRejection = (
    constraints: {
      minSeconds: number;
      maxSeconds: number;
      minSide?: number;
      maxSide?: number;
    },
    max: number,
    meta: { seconds: number; width: number; height: number }
  ): string | null => {
    if (meta.seconds > max + 0.001) {
      return `Video too long. Maximum: ${max}s, your video: ${Math.round(meta.seconds)}s.`;
    }
    if (meta.seconds + 0.001 < constraints.minSeconds) {
      return `Video too short. Minimum: ${constraints.minSeconds}s.`;
    }
    const sides = [meta.width, meta.height].filter((side) => side > 0);
    const minSide = constraints.minSide ?? 0;
    const maxSide = constraints.maxSide ?? Number.POSITIVE_INFINITY;
    if (
      sides.length === 2 &&
      sides.some((side) => side < minSide || side > maxSide)
    ) {
      return `Video resolution out of range. Each side must be ${minSide}–${maxSide}px.`;
    }
    return null;
  };

  /**
   * pickerUpload 槽的落值闸(2026-08-31,批④):
   * - 视频槽声明了 videoConstraints 时,先探 metadata,时长/边长越界按
   * - 探测结果进 mediaMeta,按秒计价与超限判定共用。探测失败放行。
   */
  const setPickerUploadChecked = (index: number, url: string | null) => {
    const field = fields[index];
    if (!url || field?.kind !== 'pickerUpload') {
      setUpload(index, url);
      setMediaMeta((prev) => {
        const next = { ...prev };
        delete next[index];
        return next;
      });
      return;
    }
    /*
     * 主体类型 ↔ 模型:槽声明了
     * `slot` 而素材类型对不上时,声明了 subjectSwitch 的面**换模型**再落 ——
     * 素材原样保留。目标模型的表与当前表前五位同构(data.ts),下标不变;
     * 视频主体顺带探秒数(按秒计费,0086)。目标就是当前模型时走下面的常规路。
     */
    if (field.slot && tool.subjectSwitch) {
      const isVideo = VIDEO_URL_RE.test(url);
      const wanted = isVideo ? 'video' : 'image';
      if (wanted !== field.slot) {
        const targetSlug = tool.subjectSwitch[wanted];
        const target = models.find((entry) => entry.slug === targetSlug);
        if (target && target.slug !== active?.slug) {
          switchModel(target);
          setUpload(index, url);
          if (isVideo) {
            void probeVideoMetaRemote(url).then((meta) => {
              if (meta) setMediaMeta((prev) => ({ ...prev, [index]: meta }));
            });
          } else {
            setMediaMeta((prev) => {
              const next = { ...prev };
              delete next[index];
              return next;
            });
          }
          return;
        }
      }
    }
    if (field.art === 'audio') {
      setUpload(index, url);
      void probeAudioDuration(url).then((seconds) => {
        if (seconds !== null)
          setMediaMeta((prev) => ({ ...prev, [index]: { seconds } }));
      });
      return;
    }
    if (field.art === 'video' && field.videoConstraints) {
      const constraints = field.videoConstraints;
      const max = videoMaxSecondsOf(field) ?? constraints.maxSeconds;
      void probeVideoMetaRemote(url).then((meta) => {
        if (!meta) {
          // 探不出就放行 —— 闸是辅助,不误杀好片;供应商侧仍有兜底。
          setUpload(index, url);
          return;
        }
        const rejection = pickerVideoConstraintRejection(
          constraints,
          max,
          meta
        );
        if (rejection) {
          setUpload(index, null);
          setUploadErrors((prev) => ({ ...prev, [String(index)]: rejection }));
          return;
        }
        setUploadErrors((prev) => ({ ...prev, [String(index)]: null }));
        setUpload(index, url);
        setMediaMeta((prev) => ({ ...prev, [index]: meta }));
      });
      return;
    }
    if (field.slot === 'video' && VIDEO_URL_RE.test(url)) {
      /*
       * 没声明 videoConstraints 的视频主体槽(lip-sync 白牌 / kling-lipsync-v1,
       * 0086 起按秒计费):只探不拦,秒数进 mediaMeta 喂 probedSeconds ——
       * 主体槽排在音频槽前面,探到了就按它算,探不出回落音频秒数。
       */
      setUpload(index, url);
      void probeVideoMetaRemote(url).then((meta) => {
        if (meta) setMediaMeta((prev) => ({ ...prev, [index]: meta }));
      });
      return;
    }
    setUpload(index, url);
  };

  /**
   * History 弹层「Upload Videos」磁贴的本地先判(LQW-167,续 LQW-166):此前
   * 弹层里选完文件整份直传拿到 R2 地址,回槽后才由下面 onPick 里的
   * setVideoUploadChecked / setPickerUploadChecked 对远端地址探测拒收 ——
   * 与槽内 Upload / Replace 入口(onUploadFiles)此前同一个坑。判据与那两个
   * 入口共用同一份纯函数(videoUploadRejection / pickerVideoConstraintRejection),
   * 不写第二份拒收句。量得出且越界就地拒收(零次 /api/assets/upload);量不出
   * 返回 null 放行,交给 onPick 里现成的远端二次判。
   */
  const historyFilePreflight = async (
    field: VideoField,
    file: File
  ): Promise<string | null> => {
    if (field.kind === 'videoUpload') {
      const tooLarge = mediaUploadSizeRejection(file.size, field.maxFileBytes);
      if (tooLarge) return tooLarge;
      if (!videoUploadHasGate(field)) return null;
      const blobUrl = URL.createObjectURL(file);
      const meta = await probeVideoMetaLocal(blobUrl);
      URL.revokeObjectURL(blobUrl);
      return meta ? videoUploadRejection(field, meta) : null;
    }
    if (field.kind === 'pickerUpload' && field.art === 'video') {
      const tooLarge = mediaUploadSizeRejection(file.size, field.maxFileBytes);
      if (tooLarge) return tooLarge;
      const constraints = field.videoConstraints;
      if (!constraints) return null;
      const max = videoMaxSecondsOf(field) ?? constraints.maxSeconds;
      const blobUrl = URL.createObjectURL(file);
      const meta = await probeVideoMetaLocal(blobUrl);
      URL.revokeObjectURL(blobUrl);
      return meta
        ? pickerVideoConstraintRejection(constraints, max, meta)
        : null;
    }
    return null;
  };

  /** 共享隐藏 input:pickerUpload 的入口钮没有自己的 input,统一走这一个。 */
  const openFilePicker = (
    index: number,
    accept: string,
    kind: FilePickTarget['kind']
  ) => {
    const input = fileInputRef.current;
    if (!input) return;
    filePickRef.current = { index, kind };
    input.accept = accept;
    input.click();
  };

  const pushRefs = (key: string, url: string, max: number) =>
    setRefLists((prev) => {
      const current = prev[key] ?? [];
      if (current.includes(url) || current.length >= max) return prev;
      return { ...prev, [key]: [...current, url] };
    });

  /** 整套撤掉品牌套件:那一行消失,它带进来的图从参考列表里一并拿掉。 */
  const clearBrandKit = () => {
    if (!brandKit) return;
    const drop = new Set(
      brandKitImageRefs(brandKit.selection, brandKit.kit).map(
        (entry) => entry.url
      )
    );
    setBrandKit(null);
    setBrandKitIndex(null);
    setRefLists((prev) => {
      const next: Record<string, string[]> = {};
      for (const [key, list] of Object.entries(prev)) {
        next[key] = list.filter((url) => !drop.has(url));
      }
      return next;
    });
  };

  /** 用户点掉一张品牌图的瓦片:弹框里对应的勾同步落下(logo / asset / style 三处找)。 */
  const dropBrandKitUrl = (url: string) => {
    if (!brandKit) return;
    const hit = brandKitImageRefs(brandKit.selection, brandKit.kit).find(
      (entry) => entry.url === url
    );
    if (!hit) return;
    const { selection } = brandKit;
    setBrandKit({
      kit: brandKit.kit,
      selection: {
        ...selection,
        logoId: selection.logoId === hit.itemId ? null : selection.logoId,
        assetIds: selection.assetIds.filter((id) => id !== hit.itemId),
        styleRefIds: selection.styleRefIds.filter((id) => id !== hit.itemId),
      },
    });
  };

  /* ---------------------------------------------------------------- *
   * 提示词工具
   * ---------------------------------------------------------------- */

  /** 调 /api/prompt/enhance;失败返回 null,并把「未配置」记账(置灰入口)。 */
  const callEnhance = async (text: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/prompt/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          ...(sourceImages.length > 0
            ? { imageUrls: sourceImages.slice(0, 4) }
            : {}),
        }),
      });
      const payload: unknown = await res.json();
      const ok = PromptTextEnvelope.safeParse(payload);
      if (ok.success) return ok.data.data.text;
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success) {
        if (err.data.error.code === 'unauthenticated') setIsShowSignModal(true);
        const details = err.data.error.details as
          | { reason?: string }
          | undefined;
        if (details?.reason === 'unconfigured') setPromptToolsUnavailable(true);
      }
      return null;
    } catch {
      return null;
    }
  };

  const runEnhance = async () => {
    const current = promptValue.trim();
    if (!current || enhancing || promptIndex < 0) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setEnhancing(true);
    const text = await callEnhance(current);
    setEnhancing(false);
    if (text) setPrompts((prev) => ({ ...prev, [promptIndex]: text }));
  };

  /**
   * **常亮**,点开 Image to Prompt 弹框;弹框里选了图(直传 / History)才把
   * 那张图交给 /api/prompt/from-image,反推结果先落在弹框右栏,「Use Prompt」
   * 才整段替换提示词框并关弹框。参考区有没有图与这颗钮无关。
   */
  const openImageToPrompt = (index: number) => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setI2p({
      index,
      image: null,
      prompt: null,
      generating: false,
      error: null,
      token: ++i2pTokenRef.current,
    });
  };

  const generateFromImage = async (image: string) => {
    const token = ++i2pTokenRef.current;
    setI2p((prev) =>
      prev
        ? { ...prev, image, prompt: null, generating: true, error: null, token }
        : prev
    );
    // 晚到的结果只认当前那张图:换图 / 移除 / 关弹框后旧请求整个作废。
    const settle = (
      patch: Partial<{ prompt: string | null; error: string | null }>
    ) =>
      setI2p((prev) =>
        prev && prev.token === token
          ? { ...prev, ...patch, generating: false }
          : prev
      );
    try {
      const res = await fetch('/api/prompt/from-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: image }),
      });
      const payload: unknown = await res.json();
      const ok = PromptTextEnvelope.safeParse(payload);
      if (ok.success) {
        settle({ prompt: ok.data.data.text });
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success) {
        if (err.data.error.code === 'unauthenticated') setIsShowSignModal(true);
        const details = err.data.error.details as
          | { reason?: string }
          | undefined;
        if (details?.reason === 'unconfigured') setPromptToolsUnavailable(true);
      }
      settle({ error: 'Could not generate a prompt. Try another image.' });
    } catch {
      settle({ error: 'Could not generate a prompt. Try again.' });
    }
  };

  /* ---------------------------------------------------------------- *
   * 提交
   * ---------------------------------------------------------------- */

  /**
   * `/api/forms/creations`(总线归宿主:幂等键表、错误映射、在途格都在那边)。
   *
   * - 工作台宿主给了 `onSubmitBatch`:数量步进器的 N 条 = N 单同一份 input,
   *   幂等键槽位 = 批内下标(与此前 `idempotencyKeysRef[slot]` 同一口径);
   *   结果里的 `error` 就是此前 setSubmitError 的那句。
   * - 只有逐单 `onSubmit`(聊天宿主):一张提案 = 一单 —— 第 2 单起服务端对
   *   同一 proposalId 必 409,所以聊天模式的 orderCount 钉 1(步进器也不摆),
   *   批里只有一单;`meta.credits` 是**这一单**的价 = 主钮上的数。
   */
  const buildDraftInput = (prompt: string): Record<string, unknown> => {
    const formTool = tool.formTool ?? tool.slug;
    return {
      tool: formTool,
      prompt,
      // refsParam 面的参考图走 toolParams(见 toolParams memo 注)。
      ...(!tool.refsParam && sourceImages.length > 0
        ? { imageUrls: sourceImages }
        : {}),
      // 视频 / 音频参考:表单层翻成 toolParams 的 referenceVideoUrls / referenceAudioUrls。
      ...(!tool.refsParam && referenceMedia.videos.length > 0
        ? { videoReferences: referenceMedia.videos }
        : {}),
      ...(!tool.refsParam && referenceMedia.audios.length > 0
        ? { audioReferences: referenceMedia.audios }
        : {}),
      /*
       * 三种主输入按槽位具名送出(video/image/audio)。工具面的
       * 服务端表单按 `needs` 逐个兜底,少一样就是 422 —— 但那道闸
       * 是给直接打 API 的请求准备的,正常路径在上面就拦住了。
       */
      ...(sourceSlots.video ? { videoUrl: sourceSlots.video } : {}),
      ...(sourceSlots.image ? { imageUrl: sourceSlots.image } : {}),
      ...(sourceSlots.audio ? { audioUrl: sourceSlots.audio } : {}),
      ...(Object.keys(toolParams).length > 0 ? { toolParams } : {}),
      /*
       * 按秒计价的池(0071 motion)没有时长选择器 —— 秒数来自
       * 参考视频元数据(probedSeconds):estimateCredits 与内核
       * billableSeconds 读的都是这个键,不送就按 fail-closed 30s
       * 收(价签同数,见 billedSeconds 注)。
       */
      ...(duration
        ? { duration }
        : billingUnit === 'second' && probedBilledSeconds
          ? { duration: probedBilledSeconds }
          : {}),
      ...(resolution ? { resolution } : {}),
      /*
       * 宽高比只有 t2v 面声明(modelAspect 节);i2v 的画幅由起始帧
       * 决定,服务端表单(video-forms)会再按模型枚举夹一次。
       */
      ...(panelParams.core.aspectRatio
        ? { aspectRatio: panelParams.core.aspectRatio }
        : {}),
      // 端点没有音轨字段的模型绝不下发该键(未知字段 422)。
      ...(active?.audio ? { generateAudio: audioOn } : {}),
      // 表单层把色值 / 字体 / 规则折进提示词,图片已在 imageUrls 里。
      ...(brandKitSubmission && !frameMode
        ? { brandKit: brandKitSubmission }
        : {}),
    };
  };

  useFormDraftPublisher(
    onDraftChange && (proModel?.slug ?? submitModelSlug)
      ? {
          formId: creationFormId(
            tool.formTool ?? tool.slug,
            (proModel?.slug ?? submitModelSlug)!
          ),
          values: buildDraftInput(
            composeCameraPrompt(
              multiShotActive ? submittedPromptValue : promptValue,
              activeCameraMoveId
            )
          ),
        }
      : null,
    onDraftChange
  );

  const generate = async (promptOverride?: string) => {
    /*
     * 闸门在最前:没登记 capability 的面在这里就掉头,连一个 fetch 都不发。
     * UI 上按钮也是灰的 —— 两道保险,因为「点了必失败」的代价是用户已经付过
     * 的钱(face-swap 那次)。
     */
    if (!tool.capability || !submitModelSlug || submitting) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    if (missingNeeds.length > 0) {
      setSubmitError(missingCopy(missingNeeds));
      return;
    }
    if (missingPrompt) {
      setSubmitError('Add a prompt to continue.');
      return;
    }
    // 扇出面没选任何一项:钮本来就灰,这里是第二道保险。
    if (missingFanOut) return;
    // 秒数必须探出的面:探不出不提交(不按上限收)。
    if (durationRequired && tool.requireProbedSeconds) {
      setSubmitError(tool.requireProbedSeconds.message);
      return;
    }
    if (tool.capability === 'video.t2v' && sourceImages.length > 0) {
      const support = (proModel ?? active)?.referenceVideo;
      if (!support || sourceImages.length > support.maxImages) {
        setSubmitError(
          support
            ? `Use up to ${support.maxImages} reference images for this model.`
            : 'Choose a model with reference video support to use these images.'
        );
        return;
      }
    }
    // 超限音频不放行(caption 已在面上说明;供应商 422 时钱已扣)。
    if (audioOverCapMessage) {
      setSubmitError(audioOverCapMessage);
      return;
    }

    const formTool = tool.formTool ?? tool.slug;
    setSubmitting(true);
    setSubmitError(null);

    try {
      // —— 用户提交的与看到的必须是同一句)。后端未配置时它已经是灰的,进不来。
      let prose =
        promptOverride ??
        (multiShotActive ? submittedPromptValue : promptValue);
      if (
        PROMPT_ASSISTANCE_AVAILABLE &&
        polishOn &&
        !multiShotActive &&
        prose.trim()
      ) {
        const polished = await callEnhance(prose);
        if (polished) {
          prose = polished;
          if (promptIndex >= 0) {
            setPrompts((prev) => ({ ...prev, [promptIndex]: polished }));
          }
        }
      }
      const prompt = multiShotActive
        ? prose
        : composeCameraPrompt(prose, activeCameraMoveId);

      // 数量步进器的 N 张 = N 个 job:视频端点一单出一条,后端不认 count。
      // 与价签同一个乘数(聊天模式恒 1,见 orderCount 注)。
      const batch = orderCount;
      // Pro 档打 pro 影子条的表(0047,Motion Sync Video Mode)。
      const submitSlug = proModel?.slug ?? submitModelSlug;
      const formId = creationFormId(formTool, submitSlug);
      const input = buildDraftInput(prompt);
      /*
       * 扇出面(LQW-110 Dub Video):每个选中项一单,toolParams[param] 换成该项
       * 的码,幂等键槽位 = 码(宿主逐单用各自的 input 与键);在途卡的模型名
       * 带上语言名以便区分。其余面:N 条 = N 单同一份 input。
       */
      const submissions: VideoFormSubmission[] = fanOut
        ? fanOut.picks.map((pick) => ({
            slug: submitSlug,
            modelName: modelName ? `${modelName} · ${pick.label}` : pick.label,
            formId,
            key: pick.value,
            input: {
              ...input,
              toolParams: { ...toolParams, [fanOut.param]: pick.value },
            },
          }))
        : Array.from({ length: batch }, (_, slot) => ({
            slug: submitSlug,
            modelName,
            formId,
            key: String(slot),
            input,
          }));

      if (onSubmitBatch) {
        const result = await onSubmitBatch(submissions, { credits: priceTag });
        if (result.error) setSubmitError(result.error);
      } else {
        // 逐单 onSubmit(聊天宿主:orderCount 恒 1,一张提案 = 一单)。
        for (const order of submissions) {
          const ok = await onSubmit(order.input, {
            formId: order.formId,
            credits: orderCredits,
            slug: order.slug,
            modelName: order.modelName,
            key: order.key,
          });
          if (!ok) break;
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  /* ---------------------------------------------------------------- *
   * 字段渲染
   * ---------------------------------------------------------------- */

  /**
   * - `reference` + 紧邻的 prompt(Text to Video 的 `Describe your video`);
   * - `pickerUpload` + 紧邻的**无标题** prompt(Motion Sync 的 `Add Motion
   *   prompt 没有自己的卡;Lip-Sync 的主体槽同规则,只是那条 prompt 标了
   *   requiresHostValue —— 选完素材才渲染,2026-08-31)。
   *
   * 判据用「prompt 的 title 是空串」而不是面的 slug:无标题本来就是「我不
   * 独立成卡」的意思,Replace Character 那面的 prompt 有标题(`Prompt`),
   *
   * 不改数据结构,因为「同卡」是呈现决定 —— fields.tsx 的 `bare` 参数就是
   * 为这一步留的。
   */
  const mergedPromptIndexes = useMemo(() => {
    const set = new Set<number>();
    fields.forEach((field, index) => {
      const next = fields[index + 1];
      if (next?.kind !== 'prompt') return;
      if (field.kind === 'reference' && field.layout !== 'tiles')
        set.add(index + 1);
      if (field.kind === 'pickerUpload' && next.title === '')
        set.add(index + 1);
    });
    return set;
  }, [fields]);

  /**
   * Strength‖Resolution、Sheet Quality‖Output 都是这个形态)。分组按数据里的
   * `half` 标记走,渲染器不认工具。
   */
  const groups = useMemo(() => {
    const out: { indexes: number[]; row: boolean }[] = [];
    fields.forEach((field, index) => {
      const half =
        (field.kind === 'selectCard' || field.kind === 'switchRow') &&
        field.half === true;
      const last = out[out.length - 1];
      if (half && last?.row) {
        last.indexes.push(index);
        return;
      }
      out.push({ indexes: [index], row: half });
    });
    return out;
  }, [fields]);

  /**
   * 设置卡外壳分段(tool.settingsShell,motion-sync):**连续**的
   * 每组自成一段、不包壳 —— 行为与此前逐组渲染完全一致。
   */
  const groupPlan = useMemo(() => {
    const plan: {
      shell: boolean;
      groups: { indexes: number[]; row: boolean }[];
    }[] = [];
    for (const group of groups) {
      const settings =
        Boolean(tool.settingsShell) &&
        group.indexes.every((index) => {
          const field = fields[index];
          return field?.kind === 'selectCard' || field?.kind === 'switchRow';
        });
      const last = plan[plan.length - 1];
      if (settings && last?.shell) {
        last.groups.push(group);
        continue;
      }
      plan.push({ shell: settings, groups: [group] });
    }
    return plan;
  }, [groups, fields, tool.settingsShell]);

  /**
   * prompt 那一种字段的整套受控接线。抽成函数是因为它有**两个**调用点:独立的
   * prompt 卡,以及与参考图并成一卡的那一份(Text to Video)—— 两处必须一字
   * 不差地同款,分开写迟早分叉。
   */
  const mentionConfigs = useMemo(() => {
    const out: Record<
      number,
      { options: ReturnType<typeof referenceMentionOptions> } | undefined
    > = {};
    fields.forEach((field, index) => {
      if (field.kind !== 'prompt') return;
      const prev = fields[index - 1];
      if (prev?.kind !== 'reference') return;
      out[index] = {
        options: referenceMentionOptions(
          refLists[`${index - 1}:refs`] ?? [],
          logoUrl
        ),
      };
    });
    return out;
  }, [fields, refLists, logoUrl]);

  const promptProps = (index: number, field: VideoPromptField) => {
    return {
      title: field.title,
      // 标题下那行灰字(LQW-38:Grok / LTX 2.3 Retake;缺省不摆)。
      caption: field.caption,
      placeholder: field.placeholder,
      value: prompts[index] ?? field.preset ?? '',
      onChange: (value: string) =>
        setPrompts((prev) => ({ ...prev, [index]: value })),
      onClear: () => setPrompts((prev) => ({ ...prev, [index]: '' })),
      optional: field.optional,
      maximizable: field.maximizable,
      onMaximize: () => setExpandIndex(index),
      multiShot: field.multiShot && !endFrameSet,
      multiShotOn: multiShots[index] ?? false,
      onMultiShotChange: (on: boolean) =>
        setMultiShots((prev) => ({ ...prev, [index]: on })),
      shots: shotsOf(index),
      onShotsChange: (next: MultiShot[]) =>
        setShots((prev) => ({ ...prev, [index]: next })),
      shotMaxTotal: active ? Math.max(...active.durations) : 15,
      promptTools: field.promptTools,
      cameraTool: field.cameraTool,
      compactTools: field.compactTools,
      brandKitOn: Boolean(
        brandKit && brandKitSelectionActive(brandKit.selection)
      ),
      onBrandKit:
        field.compactTools &&
        active?.brandKit &&
        tool.capability === 'video.t2v'
          ? () => {
              const referenceIndex = fields.findIndex(
                (item) => item.kind === 'reference'
              );
              if (referenceIndex >= 0) {
                setEntityPickerTarget(null);
                setBrandKitIndex(referenceIndex);
              }
            }
          : undefined,
      // `false` = 不摆 Enhance(LQW-38:Grok / LTX 2.3 Retake)。
      enhanceTool: PROMPT_ASSISTANCE_AVAILABLE && field.enhanceTool,
      // 声明了 enhanceNeedsStartFrame 的 prompt 在起始帧没就位时挡住 Enhance
      enhanceBlockedReason:
        field.enhanceNeedsStartFrame && !startFrameSet
          ? ENHANCE_NEEDS_START_FRAME_COPY
          : undefined,
      cameraPreset:
        field.promptTools && field.cameraTool !== false
          ? {
              moveId: cameraMoves[index] ?? null,
              moves: VIDEO_CAMERA_MOVES,
              onChange: (id: string | null) => setCameraMove(index, id),
            }
          : undefined,
      /*
       * `@` 引用候选:与 prompt 并成一卡的那个参考区
       * (紧邻的上一个字段)里的东西,标签与瓦片同一套编号;没有参考区的面不装
       * 扩展,`@` 就是普通字符。
       */
      referenceMentions: mentionConfigs[index],
      /*
       * Camera 接真面板:13 个运镜模板受控为独立单值 atom,不混进正文。
       * 魔法棒走 /api/prompt/enhance;
       * Scan 开 Image to Prompt 弹框(常亮;图在弹框里选,不看参考区)。
       */
      onCamera: () => setCameraPanelIndex(index),
      onEnhance: promptToolsUnavailable ? undefined : runEnhance,
      enhancing,
      onScan: promptToolsUnavailable
        ? undefined
        : () => openImageToPrompt(index),
      scanning: false,
      autoPolish: PROMPT_ASSISTANCE_AVAILABLE && field.autoPolish,
      autoPolishOn: polishes[index] ?? false,
      autoPolishDisabled: promptToolsUnavailable,
      onAutoPolishChange: (on: boolean) =>
        setPolishes((prev) => ({ ...prev, [index]: on })),
      counterMax: field.counterMax,
      // Prompt Examples 模板(Edit Video;缺省不摆钮)。
      examples: field.examples,
      // 独立输入面(Smart Shot;缺省裸文本区)。
      inset: field.inset,
      // 纯输入框(lip-sync 主体卡;缺省带工具条)。
      plain: field.plain,
      // 可写区尺寸档(Replace Character Body 面;缺省 100、13 / 20)。
      inputSize: field.inputSize,
    };
  };

  /* ---------------------------------------------------------------- *
   * Smart Shot 两段式(2026-08-18;只有 tool.shotPlan 的面走这三段)
   * ---------------------------------------------------------------- */

  /** 调 /api/prompt/shot-plan;失败把服务端的话贴出来并回 null。 */
  const requestShotPlan = async (): Promise<{
    videoPrompt: string;
    sheetPrompt: string;
  } | null> => {
    const scene = promptValue.trim();
    if (!scene) return null;
    if (!user) {
      setIsShowSignModal(true);
      return null;
    }
    const quality =
      typeof toolParams.sheetQuality === 'string'
        ? toolParams.sheetQuality
        : 'medium';
    try {
      const res = await fetch('/api/prompt/shot-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene,
          quality,
          durationSeconds: duration ?? 15,
          // refPair 收集的角色/环境参考(2026-08-18 接线):分镜与 sheet
          // 都要贴着参考画,不是只在最终视频里才用上。
          ...(sourceImages.length > 0
            ? { imageUrls: sourceImages.slice(0, 4) }
            : {}),
        }),
      });
      const payload: unknown = await res.json();
      const ok = ShotPlanEnvelope.safeParse(payload);
      if (ok.success) return ok.data.data;
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success && err.data.error.code === 'unauthenticated') {
        setIsShowSignModal(true);
      }
      setSubmitError(
        err.success ? err.data.error.message : 'Shot plan failed. Try again.'
      );
      return null;
    } catch {
      setSubmitError('Shot plan failed. Try again.');
      return null;
    }
  };

  /**
   * Preview Shot Plan:导演词落面板可编辑块,sheet 预览图走一张
   * create-image job(占位卡照常进网格)。LLM 那步免积分,图那步按
   * sheetModel 现行价实扣 —— 左钮价签显示的就是它。那一单由宿主打总线
   * (`onSubmitSheet`,幂等键每次新拿、失败文案照旧);聊天宿主没给它 =
   * 只出导演词。
   */
  const runShotPlan = async () => {
    if (planBusy || submitting) return;
    setPlanBusy(true);
    setSubmitError(null);
    try {
      const plan = await requestShotPlan();
      if (!plan) return;
      setShotPlanText(plan.videoPrompt);
      if (!sheetModel || !onSubmitSheet) return;
      const error = await onSubmitSheet({
        slug: sheetModel.slug,
        modelName: sheetModel.name,
        formId: creationFormId('create-image', sheetModel.slug),
        key: 'sheet',
        input: {
          tool: 'create-image',
          prompt: plan.sheetPrompt,
          imageCount: 1,
          aspectRatio: '16:9',
        },
      });
      if (error) setSubmitError(error);
    } finally {
      setPlanBusy(false);
    }
  };

  /**
   * Create Video:有导演词用导演词(用户改过就用改过的),没有就先预约一次
   * sheet 图(用户没点 Preview 就没买那张图)。
   */
  const generateSmartShot = async () => {
    if (submitting || planBusy) return;
    let planText = shotPlanText?.trim() || null;
    if (!planText) {
      setPlanBusy(true);
      try {
        const plan = await requestShotPlan();
        if (!plan) return;
        planText = plan.videoPrompt;
        setShotPlanText(planText);
      } finally {
        setPlanBusy(false);
      }
    }
    await generate(planText);
  };

  // 右栏 Templates 的 Recreate 与失败格的 Recreate 住在宿主那边,靠句柄直灌
  // (不经 props 绕一圈状态)。
  useImperativeHandle(panelRef, () => ({
    applyTemplate,
    generate: () => void generate(),
  }));

  /**
   * 按模型各记一份的参数:Output 卡的时长 / 分辨率 / 比例三节 + 音轨开关恒定按模型记,
   * 再加工具声明的 `modelScopedParams`(判定见 modelScopedSlots)。池内切模型
   * 时,把当前模型那几位存进缓存,再把目标模型的缓存铺回去;目标模型第一次进 =
   * 清掉这几位,由字段声明给默认(开关按声明值、Output 取模型默认档)。prompt /
   * 同款)。缓存由草稿水合从 `draft.byModel` 灌入、由草稿落盘写回 —— 刷新水合
   * 与面内切换同一份缓存、同一套状态位。
   */
  const readModelScoped = (
    slots: readonly ModelScopedSlot[]
  ): Record<string, string | number | boolean> => {
    const saved: Record<string, string | number | boolean> = {};
    for (const slot of slots) {
      const value =
        slot.kind === 'switch' ? switches[slot.index] : panelValues[slot.key];
      if (value !== undefined) saved[slot.param] = value;
    }
    return saved;
  };
  /** 清掉 `clear` 那几位,再按 `values` 铺 `to` 那几位(没记的位删掉 = 声明默认)。 */
  const writeModelScoped = (
    clear: readonly ModelScopedSlot[],
    to: readonly ModelScopedSlot[],
    values: Record<string, string | number | boolean>
  ) => {
    setSwitches((prev) => {
      const next = { ...prev };
      for (const slot of clear) {
        if (slot.kind === 'switch') delete next[slot.index];
      }
      for (const slot of to) {
        if (slot.kind !== 'switch') continue;
        const value = values[slot.param];
        if (typeof value === 'boolean') next[slot.index] = value;
        else delete next[slot.index];
      }
      return next;
    });
    setPanelValues((prev) => {
      const next = { ...prev };
      for (const slot of clear) {
        if (slot.kind === 'panel') delete next[slot.key];
      }
      for (const slot of to) {
        if (slot.kind !== 'panel') continue;
        const value = values[slot.param];
        if (value !== undefined) next[slot.key] = value;
        else delete next[slot.key];
      }
      return next;
    });
  };
  const swapModelScopedParams = (nextModel: AnimateVideoModel) => {
    if (!active || nextModel.slug === active.slug) return;
    const fromSlots = modelScopedSlots(fields, tool.modelScopedParams);
    modelScopedCacheRef.current[active.slug] = readModelScoped(fromSlots);
    const toSlots = modelScopedSlots(
      resolveVideoFields(tool, mode, nextModel),
      tool.modelScopedParams
    );
    writeModelScoped(
      fromSlots,
      toSlots,
      modelScopedCacheRef.current[nextModel.slug] ?? {}
    );
  };

  const renderField = (field: VideoField, index: number) => {
    switch (field.kind) {
      case 'modeTabs': {
        const tabs = (
          <ModeTabs
            key={index}
            options={field.options}
            active={mode || field.active}
            onChange={setMode}
            /*
             * 同一份 schema、原地 rebase,已传的视频/prompt 切过去还在;我们
             * 是三条路由,此前整页重载全清。导航前把已填的值 stash 进 handoff
             * (目标面 mount 时 consumeHandoff 按字段 kind 回填,本面没有的
             * 字段自动丢弃):源视频、**用户改过的** prompt(等于本面预填的
             * 遮罩与 Target Look(只有 vfx 有落点)。
             */
            onNavigate={
              tool.tabSwitchKeepsForm
                ? (_value, href) => {
                    const slug = href.split('/').pop();
                    if (!slug) return;
                    const promptAt = fields.findIndex(
                      (entry) => entry.kind === 'prompt'
                    );
                    const promptField = promptAt >= 0 ? fields[promptAt] : null;
                    const preset =
                      promptField?.kind === 'prompt'
                        ? (promptField.preset ?? '')
                        : '';
                    const typed = promptAt >= 0 ? prompts[promptAt] : undefined;
                    const userPrompt =
                      typeof typed === 'string' && typed !== preset
                        ? typed
                        : undefined;
                    const maskUrl = Object.values(maskUrls).find(Boolean);
                    const lookAt = fields.findIndex(
                      (entry) => entry.kind === 'targetLook'
                    );
                    const targetLook =
                      lookAt >= 0 ? (uploads[lookAt] ?? undefined) : undefined;
                    stashHandoff({
                      tool: slug,
                      ...(sourceSlots.video
                        ? { source: sourceSlots.video }
                        : {}),
                      ...(userPrompt ? { prompt: userPrompt } : {}),
                      ...(maskUrl || targetLook
                        ? {
                            video: {
                              ...(maskUrl ? { maskUrl } : {}),
                              ...(targetLook ? { targetLook } : {}),
                            },
                          }
                        : {}),
                    });
                  }
                : undefined
            }
          />
        );
        /*
         * 关掉点击,免得一个看着能点的控件把聊天页跳去工具页(与
         * CreationFormPanel 同一处置)。几何不变;工作台原样。
         */
        return isWorkbench ? (
          tabs
        ) : (
          <div key={index} aria-disabled="true" className="pointer-events-none">
            {tabs}
          </div>
        );
      }

      case 'modelCard':
        return (
          <div key={index} className="relative">
            <ModelCard
              value={modelName}
              /*
               * resolveBrand 认 slug 前缀也认 provider 名。
               *
               * **有池时不能把 `tool.modelIcon` 当 provider 传** ——
               * 而卡上写的是我们池里的真模型(Veo 3.1 Lite)。两者一起传时
               * provider 规则先命中,结果就是「Kling 的图标 + Veo 的名字」
               *
               * 2026-09-01(批④)把 toolModel 也补进回落链:单模型面的名字
               * 走 registry(workbench 顶部的 modelName),而图标此前只回落
               * (Upscale 挂 seedance 标写 FlashVSR、Extend 挂 Wan 标写
               * Grok、Edit 挂 Google 标写 Kling O1)。有 toolModel 时一律按
               * 真模型 slug 认标;只有连 toolModel 都没有的纯展示面才用
               */
              slug={active?.slug ?? toolModel?.slug ?? tool.modelIcon ?? ''}
              provider={active || toolModel ? '' : (tool.modelIcon ?? '')}
              onOpen={() => setModelPanelOpen((open) => !open)}
            />
          </div>
        );

      case 'videoUpload':
        return (
          <VideoUploadField
            key={index}
            title={formCopy(field.title)}
            hint={field.hint}
            historySuffix={field.historySuffix}
            // 有货态 hover 的 Expand preview:与参考区 / 图槽共用那只灯箱。
            onPreview={() => {
              const url = uploads[index];
              if (url) setRefPreview({ list: [url], index: 0 });
            }}
            height={field.height}
            accept={field.accept}
            value={uploads[index] ?? null}
            uploading={uploadingKey === String(index)}
            error={uploadErrors[String(index)] ?? null}
            onUploadFiles={(files) => {
              /*
               * LQW-169:入口**同步**快照,异步链路只用快照。文件框 onChange
               * 同步清 value 会把实时 FileList 清空,probeVideoMeta 的 .then
               * 里再读 files[0] 已是 undefined(LQW-166 上线后合规片静默不传)。
               */
              const picked: readonly File[] = files ? Array.from(files) : [];
              /*
               * 体积闸在**直传之前**(2026-09-01 批④):hint 写着
               * 「200MB max」却没有任何 file.size 校验时,超限片白走一轮
               * 直传再等供应商拒单。History 选旧素材那条路拿不到 File,
               * 不过这道 —— 供应商仍兜底。
               * LQW-124:闸 = 字段 maxFileBytes 与 upload-media 通道上限取小,
               * 字段没写时也不让过不了中转的文件白走一趟。
               */
              const first = picked[0];
              const tooLarge = first
                ? mediaUploadSizeRejection(first.size, field.maxFileBytes)
                : null;
              if (tooLarge) {
                setUploadErrors((prev) => ({
                  ...prev,
                  [String(index)]: tooLarge,
                }));
                return;
              }
              /*
               * 时长/边长闸先判后传(LQW-166):此前先把整份文件直传拿到 R2
               * 地址才探元数据,超限片白走一轮直传才被拒(QA 10.24s 片实测,
               * 先发了一次 upload-media 才报错)。选完文件先探本地 blob URL——
               * probeVideoMeta 对 blob: 与远端 URL 一视同仁(<video> 元素 +
               * 字节嗅探两条路都不认 URL 协议)。量得出且超限:就地拒收,零次
               * upload-media。量不出:退回今天的先传后探(setVideoUploadChecked
               * 对远端地址再判一次)。
               */
              if (first && videoUploadHasGate(field)) {
                /*
                 * LQW-171:本地探测(<video> 8s 内部超时 + 字节嗅探两条路赛跑)
                 * 曾经没有整体上限,854×736 以上分辨率的合规片实测要
                 * 30–45s——用户看着空白框,不知道点没点上。这里先把处理中
                 * 状态摆出来(与 uploadMedia 共用同一个 uploadingKey,交接处
                 * 不闪一下),probeVideoMetaLocal 再兜一道 ~5s 硬超时。
                 */
                setUploadingKey(String(index));
                const blobUrl = URL.createObjectURL(first);
                void probeVideoMetaLocal(blobUrl).then((meta) => {
                  URL.revokeObjectURL(blobUrl);
                  const rejection = meta
                    ? videoUploadRejection(field, meta)
                    : null;
                  if (rejection) {
                    setUploadingKey(null);
                    setUploadErrors((prev) => ({
                      ...prev,
                      [String(index)]: rejection,
                    }));
                    return;
                  }
                  void uploadMedia(String(index), picked).then((url) => {
                    if (!url) return;
                    if (meta) {
                      setUploadErrors((prev) => ({
                        ...prev,
                        [String(index)]: null,
                      }));
                      setUpload(index, url);
                    } else {
                      // 本地探不出(坏文件/容器不认识):退回今天的远端探测。
                      setVideoUploadChecked(index, url);
                    }
                  });
                });
                return;
              }
              void uploadMedia(String(index), picked).then((url) => {
                if (url) setVideoUploadChecked(index, url);
              });
            }}
            /*
             * 从资产库选源视频(2026-08-17 修:此前这里直接开系统文件选择
             * 器,资产库里刚生成的视频反而选不到 —— 而这 11 个面的输入几乎
             * 都是「上一步刚生成的那段视频」)。
             *
             * 顺带把提交也修通了:文件选择器那条走的是本地预览(blob URL,
             * 提交不出去),弹层给的是 R2 上的真实地址。
             */
            onPickHistory={() => setHistoryTarget({ index, kinds: ['video'] })}
            onClear={() => setUpload(index, null)}
          />
        );

      case 'pickerUpload': {
        const wantsImage = field.art !== 'video' && field.art !== 'audio';
        const nextField = fields[index + 1];
        /*
         * 并卡 prompt(见 mergedPromptIndexes 注)。`requiresHostValue` 的
         * 选完主体,样例条收起、prompt 才浮出。
         */
        const mergedPrompt =
          mergedPromptIndexes.has(index + 1) &&
          nextField?.kind === 'prompt' &&
          (!nextField.requiresHostValue || Boolean(uploads[index])) ? (
            <PromptField bare {...promptProps(index + 1, nextField)} />
          ) : undefined;
        /*
         * generate() 里的同一份判定挡下。上限随 Resolution 卡收窄
         * (omnihuman 1080p 档 <30s,见 types.ts audioConstraints 注)。
         */
        const audioMax =
          field.art === 'audio' && field.audioConstraints
            ? ((resolution
                ? field.audioConstraints.maxByResolution?.[resolution]
                : undefined) ??
              field.audioConstraints.maxByMode?.[
                String(panelParams.toolValues.videoMode ?? 'standard')
              ] ??
              field.audioConstraints.max)
            : null;
        const audioSeconds = mediaMeta[index]?.seconds;
        const audioOverLimit =
          audioMax !== null &&
          audioSeconds !== undefined &&
          audioSeconds > audioMax;
        const caption = audioOverLimit
          ? `Audio is ${Math.round(audioSeconds)}s, over this model's ${audioMax}s limit.`
          :
            // 不拼 `Duration: …`;lip-sync 那些槽照旧拼。
            field.variant === 'dropzone' && field.caption
            ? field.caption
            : audioMax !== null && field.audioConstraints
              ? `Duration: ${field.audioConstraints.min}s - ${audioMax}s`
              : field.caption;
        /*
         * 视频参考槽的 hint 随 Character Orientation 档重拼(Partial=3–10s,
         */
        const videoMax = videoMaxSecondsOf(field);
        const hint =
          field.videoConstraints && videoMax !== null
            ? `MP4/MOV, ${MEDIA_UPLOAD_MAX_MB}MB max. ${field.videoConstraints.minSeconds}–${videoMax}s, 340–3850px per side`
            : // 音频槽的副题与 caption 用同一个上限(omni 1080p 档 30s):此前 caption
              // 收到 30s 而副题仍写 `Up to 60s`,同一张卡两句话打架。
              audioMax !== null &&
                field.audioConstraints &&
                audioMax !== field.audioConstraints.max
              ? `Upload or record. Up to ${audioMax}s`
              : field.emptyHint;
        const value = uploads[index] ?? null;
        return (
          <PickerUploadField
            key={index}
            title={formCopy(field.title)}
            caption={formCopy(caption)}
            /*
             * 点开裁剪弹框,裁出合规段重传后原地换掉槽里的音频。
             */
            action={
              audioOverLimit && value && field.audioConstraints ? (
                <button
                  type="button"
                  onClick={() =>
                    setTrimTarget({
                      index,
                      url: value,
                      min: field.audioConstraints?.min ?? 1,
                      max: audioMax ?? field.audioConstraints?.max ?? 60,
                    })
                  }
                  className="cursor-pointer text-[12px] leading-4 font-medium text-[#ff6369] transition hover:brightness-110"
                >
                  {formCopy('Trim Audio')}
                </button>
              ) : undefined
            }
            entries={field.entries}
            emptyTitle={field.emptyTitle}
            emptyHint={hint}
            art={field.art}
            artKey={field.artKey}
            artWidth={field.artWidth}
            artHeight={field.artHeight}
            height={field.height}
            entryLayout={field.entryLayout}
            // 有货态 hover 的 Expand preview:与参考区 / 起止帧共用那只灯箱。
            onPreview={() => {
              const url = uploads[index];
              if (url) setRefPreview({ list: [url], index: 0 });
            }}
            extra={mergedPrompt}
            framedExtra={
              nextField?.kind === 'prompt' && nextField.hostFrame === true
            }
            value={uploads[index] ?? null}
            uploading={uploadingKey === String(index)}
            error={uploadErrors[String(index)] ?? null}
            variant={field.variant}
            accept={field.accept}
            filledActions={field.filledActions}
            /*
             * 直传:落桶后走落值闸(音频探时长 → 按秒计价)。按文件类型分流 ——
             * upload-media 白名单不收图片,图片槽有货态的 Upload / Replace 走
             * upload-image(同时记进 Image History),其余照旧走 upload-media。
             *
             * 时长/边长闸先判后传(LQW-166,续①videoUpload 那批):此前这里
             * (Motion Sync 动作参考槽走的正是这个入口)是先把整份文件直传拿
             * R2 地址,再由 setPickerUploadChecked 对远端地址探测拒收 ——
             * 与 videoUpload 槽同一个坑。field.videoConstraints 声明了的视频
             * 槽先探本地 blob URL:量得出且越界(判据与 setPickerUploadChecked
             * 共用 pickerVideoConstraintRejection,不写第二份)就地拒收,零次
             * upload-media;量不出退回今天的先传后探。
             */
            onUploadFiles={(files) => {
              // LQW-169:同步快照,异步链路(probe 之后的直传)只用快照。
              const picked: readonly File[] = files ? Array.from(files) : [];
              const first = picked[0];
              // 体积闸在**直传之前**:先判后传,超限就拒收零次 upload。
              if (first && field.maxFileBytes) {
                const tooLarge = mediaUploadSizeRejection(
                  first.size,
                  field.maxFileBytes
                );
                if (tooLarge) {
                  setUpload(index, null);
                  setUploadErrors((prev) => ({
                    ...prev,
                    [String(index)]: tooLarge,
                  }));
                  return;
                }
              }
              if (first && field.art === 'video' && field.videoConstraints) {
                const constraints = field.videoConstraints;
                const max = videoMaxSecondsOf(field) ?? constraints.maxSeconds;
                // LQW-171:本地先判期间的可见处理中状态,道理同 videoUpload 槽。
                setUploadingKey(String(index));
                const blobUrl = URL.createObjectURL(first);
                void probeVideoMetaLocal(blobUrl).then((meta) => {
                  URL.revokeObjectURL(blobUrl);
                  const rejection = meta
                    ? pickerVideoConstraintRejection(constraints, max, meta)
                    : null;
                  if (rejection) {
                    /*
                     * 这个入口只在槽**已有值**时才会触发(Replace / Upload
                     * hover 钮,见 PR 描述「pickerUpload 主入口」小节)——
                     * 有货态没有错误文案位(见 fields.tsx PickerUploadField),
                     * 要清空落回空态才看得见 emptyHint 位的拒收句,与
                     * setPickerUploadChecked 的远端拒收同一纪律。
                     */
                    setUploadingKey(null);
                    setUpload(index, null);
                    setUploadErrors((prev) => ({
                      ...prev,
                      [String(index)]: rejection,
                    }));
                    return;
                  }
                  void uploadMedia(String(index), picked).then((url) => {
                    if (!url) return;
                    if (meta) {
                      setUploadErrors((prev) => ({
                        ...prev,
                        [String(index)]: null,
                      }));
                      setUpload(index, url);
                      setMediaMeta((prev) => ({ ...prev, [index]: meta }));
                    } else {
                      // 本地探不出:退回今天的远端探测。
                      setPickerUploadChecked(index, url);
                    }
                  });
                });
                return;
              }
              const upload = first?.type.startsWith('image/')
                ? uploadImage
                : uploadMedia;
              void upload(String(index), picked).then((url) => {
                if (url) setPickerUploadChecked(index, url);
              });
            }}
            onEntry={(value) => {
              /*
               * (owner 实报纠偏):`Upload video` 点开的**不是**系统文件
               * 选择器,而是 History 弹层 —— 弹层自带 Upload 磁贴与
               * Uploads 页签,「传新的」与「挑已有的」是同一个面。
               * 2026-08-31 批④再纠两条:
               * - `Record …` 开的是**录音/录像弹框**(MediaRecorder),
               *   不是文件选择器 —— 此前那条 openFilePicker 分支名不副实;
               * - `Pick a Character` 开的是 Characters & Worlds 实体面板
               *   不是 Image History。
               * 其余(Upload… / Choose Audio)一律开弹层;弹层收哪类资产按
               * **入口文案的语义**定,文案不带类型的按槽的 art 兜底。
               */
              const entry = field.entries.find((item) => item.value === value);
              const text = `${value} ${entry?.label ?? ''}`.toLowerCase();
              if (text.includes('record')) {
                if (field.art === 'audio') {
                  setRecordTarget({
                    index,
                    kind: 'audio',
                    min: field.audioConstraints?.min ?? 1,
                    max: audioMax ?? field.audioConstraints?.max ?? 60,
                  });
                } else {
                  setRecordTarget({
                    index,
                    kind: 'video',
                    min: field.videoConstraints?.minSeconds ?? 1,
                    max: videoMax ?? 30,
                  });
                }
                return;
              }
              if (text.includes('character')) {
                setBrandKitIndex(null);
                setEntityPickerTab('entities');
                setEntityPickerTarget({ index });
                return;
              }
              const kinds: readonly HistoryKind[] | undefined = text.includes(
                'video'
              )
                ? ['video']
                : text.includes('audio')
                  ? ['audio']
                  : text.includes('image')
                    ? undefined
                    : wantsImage
                      ? undefined
                      : field.art === 'audio'
                        ? ['audio']
                        : ['video'];
              setHistoryTarget({ index, kinds });
            }}
            onClear={() => setPickerUploadChecked(index, null)}
          />
        );
      }

      case 'refPair':
        return (
          <RefPairField
            key={index}
            title={formCopy(field.title)}
            optional={field.optional}
            cards={field.cards}
            /*
             * 逐张可删,此前只传 counts,卡面永远是空态插画 + 角标数字。
             * counts 由 items 推出,不再单传。
             */
            items={Object.fromEntries(
              field.cards.map((card) => [
                card.value,
                refLists[`${index}:${card.value}`] ?? [],
              ])
            )}
            onRemoveItem={(card, url) =>
              setRefLists((prev) => ({
                ...prev,
                [`${index}:${card}`]: (prev[`${index}:${card}`] ?? []).filter(
                  (item) => item !== url
                ),
              }))
            }
            /*
             * refLists —— 与 History/实体面板选图同一个落位键,上限由
             * pushRefs 再兜一道。
             */
            onDropFiles={(card, files) => {
              const key = `${index}:${card}`;
              const max =
                field.cards.find((item) => item.value === card)?.max ?? 0;
              void (async () => {
                for (const file of files) {
                  const url = await uploadImage(key, [file]);
                  if (url) pushRefs(key, url, max);
                }
              })();
            }}
            /*
             * `Add visual references`(Characters & Worlds ‖ Image 双大页签),
             * 只有底下那条 `History` 才开 Image History。此前两处都开了
             * Image History,于是「挑一个角色实体」这条路在这一面根本没有入口。
             * 环境卡落 Image。
             */
            onAdd={(card) => {
              setBrandKitIndex(null);
              setEntityPickerTab(
                card.toLowerCase().includes('environment')
                  ? 'images'
                  : 'entities'
              );
              setEntityPickerTarget({ index, card });
            }}
            onPickHistory={(card) => setHistoryTarget({ index, card })}
          />
        );

      case 'prompt':
        return <PromptField key={index} {...promptProps(index, field)} />;

      case 'reference': {
        // 与紧邻的 prompt 合成一块卡:标题行、Maximize 都归外层 Block。
        const next = fields[index + 1];
        const refKey = `${index}:refs`;
        const refs = refLists[refKey] ?? [];
        const referenceBody = (
          <ReferenceField
            bare
            onStartFrame={
              baseTool.capability === 'video.t2v' ? beginStartFrames : undefined
            }
            startFrameAvailable={startFrameModels.some(
              (model) => model.slug === selectedSlug
            )}
            layout={field.layout}
            onVideo={
              referenceMediaTabs
                ? () => {
                    setBrandKitIndex(null);
                    setEntityPickerTab('videos');
                    setEntityPickerTarget({ index });
                  }
                : undefined
            }
            onAudio={
              referenceMediaTabs
                ? () => {
                    setBrandKitIndex(null);
                    setEntityPickerTab('audios');
                    setEntityPickerTarget({ index });
                  }
                : undefined
            }
            title={formCopy(field.title)}
            label={formCopy(field.label)}
            hint={field.hint}
            sourceLabels={field.sourceLabels}
            max={refMaxOf(field.max)}
            count={refs.length}
            refs={refs}
            onRemoveRef={(at) => {
              const url = refs[at];
              setRefLists((prev) => ({
                ...prev,
                [refKey]: (prev[refKey] ?? []).filter((_, i) => i !== at),
              }));
              // 删的是品牌套件带进来的那张:弹框里对应的勾也要落下去。
              if (url) dropBrandKitUrl(url);
            }}
            onPreviewRef={(at) => setRefPreview({ refKey, index: at })}
            optional={field.optional}
            brandKit={
              brandKit && brandKitSelectionActive(brandKit.selection)
                ? {
                    name: brandKit.kit.name,
                    onEdit: () => {
                      setEntityPickerTarget(null);
                      setBrandKitIndex(index);
                    },
                    onRemove: () => clearBrandKit(),
                  }
                : undefined
            }
            brandUrls={brandUrls}
            logoUrl={logoUrl}
            onUploadMedia={() => {
              setBrandKitIndex(null);
              /*
               * / `Upload Media` 开的都是「Add visual references」面板的 Image
               * 页签(Characters & Worlds ‖ Image 分段 + 勾选多选),与
               * `Characters & Worlds` 钮同一张面板;此前这颗钮开的是 Image
               * History(单选 `Use`),两颗钮两种弹框。acceptVideo 的参考区
               * (Reference Video 面)照旧走 History 的图 + 视频档。
               */
              if (!field.acceptVideo) {
                setEntityPickerTab('images');
                setEntityPickerTarget({ index });
                return;
              }
              setHistoryTarget({ index, kinds: ['image', 'video'] });
            }}
            onCharacters={() => {
              setBrandKitIndex(null);
              setEntityPickerTab('entities');
              setEntityPickerTarget({ index });
            }}
            /*
             * 不给这个回调时 ReferenceField 就渲染 `Upload Media` /
             * `Characters` 那一套。
             */
            onBrandKit={
              active?.brandKit
                ? () => {
                    setEntityPickerTarget(null);
                    setBrandKitIndex(index);
                  }
                : undefined
            }
          />
        );
        // 落在参考区与 prompt 之间)。refs 逐张删光时随交集过滤自然消失。
        const shownMentions = visibleMentions(mentions, refs);
        const mentionRow =
          shownMentions.length > 0 ? (
            <div className="mt-2">
              <CharacterMentionChips
                mentions={shownMentions}
                onRemove={(at) => {
                  const target = shownMentions[at];
                  if (!target) return;
                  setRefLists((prev) => ({
                    ...prev,
                    [refKey]: (prev[refKey] ?? []).filter(
                      (url) => !target.refs.includes(url)
                    ),
                  }));
                  setMentions((prev) =>
                    prev.filter((mention) => mention !== target)
                  );
                }}
              />
            </div>
          ) : null;
        if (field.layout === 'tiles')
          return (
            <div key={index}>
              {referenceBody}
              {mentionRow}
            </div>
          );
        if (next?.kind !== 'prompt' || !mergedPromptIndexes.has(index + 1)) {
          return (
            <Block
              key={index}
              title={formCopy(field.title)}
              caption={formCopy(field.caption)}
              optional={field.layout === 'tiles' && field.optional}
            >
              {referenceBody}
              {mentionRow}
            </Block>
          );
        }
        /*
         * 并卡时 PromptField 走 `bare`,它自己的标题行(连同 Multi-shot
         * 开关)整个不渲染 —— 开关要由这层 Block 的 action 摆,不然
         * 标题行右端真有它,2026-08-31 SSR 快照)。
         */
        const mergedMultiShot = next.kind === 'prompt' && next.multiShot;
        return (
          <Block
            key={index}
            title={formCopy(field.title)}
            caption={formCopy(field.caption)}
            action={
              mergedMultiShot || field.maximizable ? (
                <span className="flex items-center gap-3">
                  {mergedMultiShot && (
                    <PromptMultiShotSwitch
                      checked={multiShots[index + 1] ?? false}
                      onChange={(on) =>
                        setMultiShots((prev) => ({ ...prev, [index + 1]: on }))
                      }
                    />
                  )}
                  {field.maximizable && (
                    <MaximizeButton onClick={() => setExpandIndex(index + 1)} />
                  )}
                </span>
              ) : undefined
            }
          >
            {next.inset ? (
              /*
               * 是 data-prompt-root(下沉底 + 描边)的**子节点**,不是与输入
               * 区并排的第二块卡 —— 两者各自带框就成了卡中卡。这里把框上提
               * 到共同外层,PromptField 自己的 inset 关掉。
               */
              <div className="flex min-h-0 flex-1 flex-col gap-1 rounded-[12px] border border-[#d3edf8]/[0.11] bg-[#101112] p-1 focus-within:border-[#fb23c2]">
                {referenceBody}
                {mentionRow}
                <PromptField
                  bare
                  {...promptProps(index + 1, next)}
                  inset={false}
                />
              </div>
            ) : (
              <>
                {referenceBody}
                {mentionRow}
                <PromptField bare {...promptProps(index + 1, next)} />
              </>
            )}
          </Block>
        );
      }

      case 'frameSlots': {
        const pair = frames[index] ?? { start: null, end: null };
        const patch = (next: Partial<typeof pair>) =>
          setFrames((prev) => ({
            ...prev,
            [index]: {
              ...(prev[index] ?? { start: null, end: null }),
              ...next,
            },
          }));
        return (
          <FrameSlotsField
            key={index}
            title={formCopy(field.title)}
            layout={field.layout}
            optional={field.optional}
            startLabel={field.startLabel}
            // null = 只收起始帧的模型(decor.endFrame === false)。
            endLabel={field.endLabel}
            start={pair.start}
            end={pair.end}
            uploadingSlot={
              uploadingKey === `${index}:start`
                ? 'start'
                : uploadingKey === `${index}:end`
                  ? 'end'
                  : null
            }
            onUploadFiles={async (slot, files) => {
              const url = await uploadImage(`${index}:${slot}`, files);
              if (url) patch({ [slot]: url });
            }}
            onPickHistory={(slot) =>
              setHistoryTarget(
                field.layout === 'reference'
                  ? { index, pair: true }
                  : { index, slot }
              )
            }
            onClear={(slot) => patch({ [slot]: null })}
            onSwap={() => patch({ start: pair.end, end: pair.start })}
            onPreview={(slot) => {
              const list = [pair.start, pair.end].filter((url): url is string =>
                Boolean(url)
              );
              const at = slot === 'start' ? 0 : list.length - 1;
              setRefPreview({ list, index: Math.max(0, at) });
            }}
          />
        );
      }

      case 'maskPicker':
        return (
          <MaskPickerField
            key={index}
            title={formCopy(field.title)}
            // 画过遮罩后主文案换成编辑语气(重开编辑器是重画,不是追加)。
            label={formCopy(maskUrls[index] ? 'Edit Mask' : field.label)}
            hint={
              maskUrls[index]
                ? 'Mask saved. Selected areas will stay unchanged.'
                : hasVideoSource
                  ? /*
                     * 功能说明(chunk:`d ? "Upload a video first…" :
                     * "Selected areas will stay unchanged…"`);此前只有
                     * 「无视频」「已存遮罩」两态,视频已传、按钮已亮时灰字还在
                     * 让人先传视频。
                     */
                    'Selected areas will stay unchanged in the final video.'
                  : field.hint
            }
            // 前置条件就是那行灰字说的:先有视频才谈得上圈保护区。
            disabled={!hasVideoSource || maskUploading}
            onSelect={() => setMaskEditorIndex(index)}
            /*
             * 遮罩预览(2026-09-01 批④):画完后框里画「首帧∩遮罩」合成图
             * 用户能看到自己涂了哪儿;右上垃圾桶单独移除遮罩。
             */
            frameUrl={
              sourceSlots.video ? videoFrameUrl(sourceSlots.video, 640) : null
            }
            maskUrl={maskUrls[index] ?? null}
            onRemoveMask={() =>
              setMaskUrls((prev) => ({ ...prev, [index]: null }))
            }
          />
        );

      case 'targetLook':
        return (
          <TargetLookField
            key={index}
            title={formCopy(field.title)}
            caption={formCopy(field.caption)}
            footer={field.footer}
            value={uploads[index] ?? null}
            /*
             * prompt + 图片模型」的原地生图对话框,完成回填 Target Look ——
             * 此前落到 History 选择器,按钮写着 Create with AI 却一张新图
             * 也生不出来。
             */
            onCreateWithAi={() => setSceneRefIndex(index)}
            generatingSince={
              sceneRefJob?.index === index ? sceneRefJob.startedAt : null
            }
            onUploadFiles={async (files) => {
              const url = await uploadImage(String(index), files);
              if (url) setUpload(index, url);
            }}
            onPickHistory={() => setHistoryTarget({ index })}
            onClear={() => setUpload(index, null)}
          />
        );

      case 'sampleStrip': {
        /*
         * 样例条通电(2026-08-19,owner 截图对齐):samples 声明了素材键就
         * 渲染真缩略图(视频键取 CF 帧当缩略图),点击把素材带进**前面最近
         * 的主体槽**。槽收图(slot='image')而样例是视频时转成帧图再落 ——
         * image 组端点只吃 image_url,发一个视频 URL 是 422 而钱已扣。
         */
        const subjectIndex = fields
          .slice(0, index)
          .map((entry, at) => ({ entry, at }))
          .reverse()
          .find(({ entry }) => entry.kind === 'pickerUpload')?.at;
        const subjectField =
          subjectIndex === undefined ? undefined : fields[subjectIndex];
        const subjectSlot =
          subjectField?.kind === 'pickerUpload'
            ? (subjectField.slot ?? 'image')
            : 'image';
        /*
         * prompt;2026-08-31)。清掉素材它就回来,选中态还在。
         */
        if (subjectIndex !== undefined && uploads[subjectIndex]) return null;
        return (
          <SampleStrip
            key={index}
            title={formCopy(field.title)}
            count={field.count}
            videoFrom={field.videoFrom}
            duration={field.duration}
            thumbs={field.samples?.map((sample) => {
              const thumb = sample.thumbKey ? assetUrl(sample.thumbKey) : null;
              if (thumb) return thumb;
              const url = assetUrl(sample.key);
              if (!url) return null;
              return sample.video ? videoFrameUrl(url, 256) : url;
            })}
            value={samples[index] ?? null}
            onSelect={(sample) => {
              const next = samples[index] === sample ? null : sample;
              setSamples((prev) => ({ ...prev, [index]: next }));
              const item = field.samples?.[sample];
              if (!item || subjectIndex === undefined) return;
              if (next === null) {
                setPickerUploadChecked(subjectIndex, null);
                return;
              }
              const url = assetUrl(item.key);
              if (!url) return;
              if (
                item.video &&
                subjectSlot === 'image' &&
                !tool.subjectSwitch
              ) {
                setUpload(subjectIndex, videoFrameUrl(url, 1280));
                return;
              }
              // 走落值闸:视频样例落视频槽时探秒数(按秒计费,0086);声明了
              // subjectSwitch 的面(lip-sync)视频落图片槽 = 换到视频模型。
              setPickerUploadChecked(subjectIndex, url);
            }}
          />
        );
      }

      case 'selectCard': {
        /*
         * 三种形态,按声明分派:
         * - `gallery`:预设画廊大模态(背景/灯光/风格);面值 = 选中项 label,
         * - `panel`:参数浮层;面值 = 各节显示值拼接(见 sectionDisplay);
         * - 都没有:纯展示(端点不吃该参数,宁可点了不开也不画假选项),
         *   面值走旧路:selects 或按真模型档位纠一次的静态串。
         */
        const sections =
          !field.gallery && field.panel
            ? resolvePanelSections(field.panel, index)
            : [];
        const galleryPick = field.gallery
          ? (galleryPicks[index] ?? field.gallery.groups[0]?.items[0])
          : undefined;
        const value = field.gallery
          ? (galleryPick?.label ?? field.value)
          : sections.length > 0
            ? sections.map(sectionDisplay).join(' | ')
            : (selects[index] ?? cardValueWithModelTruth(field.value));
        /*
         * 缩略一律尝试边缘变换(预设原图是 ~1.5MB 的 PNG,40px 的卡位直出
         * 原图是白花的带宽;#176 那套基建就是为这个存在的)。变换不可用时
         * 回落原图 —— mediaTransformUrl 的缺省行为。
         */
        const rawSwatch = galleryPick
          ? ('imageUrl' in galleryPick && galleryPick.imageUrl) ||
            (galleryPick.imageKey ? assetUrl(galleryPick.imageKey) : null)
          : null;
        const swatchSrc = rawSwatch
          ? (mediaTransformUrl(rawSwatch, 96) ?? rawSwatch)
          : null;
        const cardBlock = (
          <div
            ref={(node) => {
              cardAnchorsRef.current[index] = node;
            }}
            className={`relative ${field.half ? 'flex min-w-0 flex-1 basis-0' : ''}`}
          >
            <SelectCard
              title={formCopy(field.title)}
              value={value}
              icon={field.icon}
              swatch={field.swatch}
              swatchSrc={swatchSrc || undefined}
              half={field.half}
              raised={Boolean(field.section)}
              expanded={openSelect === index || openGallery === index}
              /*
               * 没有浮层/画廊的卡(端点不吃那个参数)渲染成**静态行**
               * (2026-09-01 批④):此前这里只是「点开不开」,卡面照样是
               * cursor-pointer + hover + 箭头的可点样,Upscale 的 Frame Rate
               * 因此被勘察记成 blocker(「长得能点、点了什么都不出」)。
               * 静态卡错得更远(旧注的这半句继续成立)。
               */
              openable={Boolean(field.gallery) || sections.length > 0}
              onOpen={() => {
                if (field.gallery) {
                  setOpenGallery((open) => (open === index ? null : index));
                  return;
                }
                setOpenSelect((open) =>
                  open === index || sections.length === 0 ? null : index
                );
              }}
            />
            {openSelect === index && sections.length > 0 && (
              <CardSettingsPanel
                anchor={cardAnchorsRef.current[index]}
                /*
                 * `Shot Plan`、浮层叫 `Shot Plan Detail`)。没声明就用卡名。
                 */
                title={formCopy(field.panel?.title ?? field.title)}
                subtitle={formCopy(field.panel?.subtitle)}
                width={field.panel?.width}
                variant={field.panel?.variant}
                sections={sections}
                onChange={(key, nextValue) => {
                  /*
                   * Video Mode 这一节写的不是参数,是**当前模型** ——
                   * 两档是池里两条真模型(见 types.ts modePair 注),
                   * 落 panelValues 没有意义,要落 selectedSlug。
                   */
                  if (key === MODE_SECTION_KEY) {
                    setSelectedSlug(String(nextValue));
                    return;
                  }
                  setPanelValues((prev) => ({
                    ...prev,
                    [`${index}:${key}`]: nextValue,
                  }));
                  // 单选卡点档即关(panel.closeOnPick,LQW-45);缺省照旧不关。
                  if (field.panel?.closeOnPick) setOpenSelect(null);
                }}
                onClose={() => setOpenSelect(null)}
              />
            )}
            {openGallery === index && field.gallery && (
              <GalleryPickerModal
                title={formCopy(field.gallery.title)}
                groups={field.gallery.groups}
                upload={field.gallery.upload}
                sources={field.gallery.sources}
                /*
                 * 侧板,不是居中大模态 —— 锚给面板列根节点,浮层自己取
                 * rect.right 定位(fixed,躲 overflow 裁切的老坑)。
                 */
                anchor={scrollRef.current}
                selectedId={galleryPick?.id ?? null}
                resolveImage={(imageKey) => {
                  const url = assetUrl(imageKey);
                  return url ? (mediaTransformUrl(url, 640) ?? url) : null;
                }}
                onSelect={(item) => {
                  setGalleryPicks((prev) => ({ ...prev, [index]: item }));
                  /*
                   * (用户仍可继续改;Restyle 没有输入框,不走这支)。
                   * 自定义参考(Creations/Uploads/Favorites 选图,prompt 空)
                   * 不动输入框 —— 清空用户已写的句子比不换更糟。
                   */
                  if (
                    field.gallery?.feedsPromptInput &&
                    promptIndex >= 0 &&
                    item.prompt
                  ) {
                    setPrompts((prev) => ({
                      ...prev,
                      [promptIndex]: item.prompt,
                    }));
                  }
                  setOpenGallery(null);
                }}
                onUpload={
                  field.gallery.upload
                    ? () =>
                        openFilePicker(
                          index,
                          '.jpg,.jpeg,.png,.webp,.heic,.heif',
                          'gallery'
                        )
                    : undefined
                }
                onClose={() => setOpenGallery(null)}
              />
            )}
          </div>
        );
        return field.section ? (
          /*
           * `section`(2026-09-01 批④):标题和挑选行同住一张区块卡
           * 的 px-2 pb-2 内距。此前标题是卡外裸行,同屏两段自己都不一致。
           */
          <Block key={index} title={formCopy(field.section)}>
            <div className="px-2 pb-2">{cardBlock}</div>
          </Block>
        ) : (
          <span key={index} className="contents">
            {cardBlock}
          </span>
        );
      }

      case 'switchRow': {
        const switchRow = (
          <SwitchRow
            label={formCopy(field.label)}
            value={switches[index] ?? field.value}
            icon={field.icon}
            half={field.half}
            valueLabel={field.valueLabel}
            onChange={(value) =>
              setSwitches((prev) => ({ ...prev, [index]: value }))
            }
          />
        );
        /*
         * 两支不对称时(一支的 flex item 是带 border 的卡壳、另一支是一层
         * 而不是各 219 —— Frame to Video 的 Audio ‖ Output 就是这么歪的。
         * 结构一样,分配才一样。
         */
        return field.half ? (
          <div key={index} className="flex min-w-0 flex-1 basis-0">
            {switchRow}
          </div>
        ) : (
          <span key={index} className="contents">
            {switchRow}
          </span>
        );
      }

      case 'sectionTitle':
        return <SectionHeading key={index} title={formCopy(field.title)} />;

      case 'languagePicker': {
        const picks = languagePicks[index] ?? [];
        const setPicks = (next: string[]) =>
          setLanguagePicks((prev) => ({
            ...prev,
            [index]: orderLanguagePicks(field.options, next),
          }));
        return (
          <span key={index} className="contents">
            <LanguagePickerField
              title={formCopy(field.title)}
              options={field.options}
              value={picks}
              chooseLabel={field.chooseLabel}
              openLabel={field.openLabel}
              onOpen={() => setOpenLanguage(index)}
              onChange={setPicks}
            />
            {openLanguage === index && (
              <LanguagePickerPanel
                title={formCopy(field.title)}
                options={field.options}
                value={picks}
                allLabel={field.allLabel}
                footer={field.footer}
                // 与画廊侧板同一只外壳、同一个锚(左面板列根节点)。
                anchor={scrollRef.current}
                onChange={setPicks}
                onClose={() => setOpenLanguage(null)}
              />
            )}
          </span>
        );
      }

      case 'retakeRange': {
        // 内联选段(LQW-38):值域 / 选段见 retakeState 注。
        const state = retakeState[index];
        return (
          <RetakeRangeField
            key={index}
            title={formCopy(field.title)}
            duration={state?.enabled ? state.duration : null}
            videoUrl={state?.enabled ? state.url : null}
            range={state?.range ?? { start: 0, end: 0 }}
            minSpan={field.minSpan}
            maxSpan={field.maxSpan}
            step={field.step}
            onChange={(range) => {
              const url = state?.url;
              if (!url) return;
              setRetakeRanges((prev) => ({ ...prev, [index]: { url, range } }));
            }}
          />
        );
      }

      default:
        return null;
    }
  };

  /* ---------------------------------------------------------------- *
   * 提交条
   * ---------------------------------------------------------------- */

  /*
   * - 缺省:内容列 `min-h-full` + 提交条 `sticky bottom-0 mt-auto`,95% 底 +
   *   模糊,内容从它下面滚过去;
   * - `inline-submit`(Restyle Video):提交条是内容列最后一项,静态、无底色,
   *   下面留白。
   */
  const inlineSubmit = tool.panelLayout === 'inline-submit';
  const pair = tool.submitPair;

  const submitControls = (
    <div
      className={
        /*
          跟步进器一样高,于是有步进器的面(Frame to Video / Text to Video /
        */
        inlineSubmit
          ? 'flex flex-row items-center justify-between gap-3'
          : tool.toolHeader
            ? 'flex flex-wrap items-center gap-4'
            : 'flex items-center gap-1.5'
      }
    >
      {/* 聊天列不摆步进器:一张提案 = 一单(见 orderCount 注)。 */}
      {isWorkbench && tool.count && videoCountMax !== null && (
        <CountStepper
          value={count}
          max={videoCountMax}
          onChange={setCount}
          variant={inlineSubmit || tool.toolHeader ? 'inline' : 'bar'}
          noun="video"
        />
      )}
      {pair ? (
        <>
          {/*
            左深灰、右粉色,**等宽各半**(2026-08-17 实测 219 + 219)。
            `basis-0` 是这里的关键:只写 flex-1 时两颗的初始宽度是各自
            文案的宽度,`Create Video ✦585` 比 `Preview Shot Plan ✦60` 长,
            剩余空间平分后右边那颗仍然更宽。
          */}
          <SubmitButton
            variant="secondary"
            size="tall"
            raised
            label={formCopy(pair.secondary.label)}
            /*
             * 价签与实扣同源:shotPlan 面左钮实扣的是 sheet 图那条模型的
             * 现行价(LLM 那步免积分),右钮是 t2v 池里真模型的现行价 ——
             */
            credits={
              tool.shotPlan
                ? (sheetModel?.credits ?? pair.secondary.credits)
                : pair.secondary.credits
            }
            busy={planBusy}
            disabled={
              !capabilityReady ||
              missingPrompt ||
              planBusy ||
              (tool.shotPlan ? !sheetModel : false)
            }
            className="min-w-0 flex-1 basis-0"
            onClick={() => void (tool.shotPlan ? runShotPlan() : generate())}
          />
          <SubmitButton
            variant="primary"
            size="tall"
            raised
            label={formCopy(pair.primary.label)}
            /*
             * 右钮报的是**这一单真会扣的数**,所以走 priceTag(它已经含
             * 按秒乘时长那一步),不是模型行上的裸 credits。
             *
             * 裸 credits 在 unit='job' 的模型上碰巧等于全价,所以这个错在
             * 现网没露出来;换成 unit='second' 的模型就会按 1 秒报价 ——
             * 面上写 ✦10、实扣 ✦200。没有真模型时才回落 data.ts 里那个
             */
            credits={
              tool.shotPlan
                ? active
                  ? priceTag
                  : pair.primary.credits
                : pair.primary.credits
            }
            busy={submitting}
            disabled={
              !capabilityReady || missingSource || missingPrompt || planBusy
            }
            className="min-w-0 flex-1 basis-0"
            onClick={() =>
              void (tool.shotPlan ? generateSmartShot() : generate())
            }
          />
        </>
      ) : (
        <SubmitButton
          variant="primary"
          label={formCopy(submitLabel ?? 'Generate')}
          /*
           * 放了音频、元数据还没探出时按 1s 报,探出后立刻按真秒数。
           * quietUntilReady 的面(lip-sync):主输入没齐、或按秒池的秒数还没
           * priceWhileMissingModels 里的模型只看秒数:秒数已探出就出价、钮仍灰
           * 。
           */
          credits={
            emptyPriceTag !== undefined
              ? emptyPriceTag
              : (active?.audioInput && !sourceSlots.audio) ||
                  secondsPending ||
                  // 秒数必须探出的面探不出:不按上限报价(LQW-110)。
                  durationRequired ||
                  (tool.quietUntilReady && missingFanOut) ||
                  (tool.quietUntilReady &&
                    !secondsFailed &&
                    ((missingNeeds.length > 0 &&
                      !(
                        active &&
                        tool.priceWhileMissingModels?.includes(active.slug)
                      )) ||
                      (active &&
                        (proModel ?? active).unit === 'second' &&
                        !duration &&
                        active.durations[0] === undefined &&
                        probedSeconds === null)))
                ? undefined
                : priceTag
          }
          busy={submitting}
          disabled={
            !capabilityReady ||
            missingSource ||
            missingPrompt ||
            // 秒数还在探(按秒池):探出前不让提交,免得面上一个数实扣另一个数。
            secondsPending ||
            // 扇出面没选任何一项 / 秒数必须探出而探不出(LQW-110)。
            missingFanOut ||
            durationRequired ||
            // 超限音频(lip-sync):caption 已说明原因,钮同步灰。
            audioOverCapMessage !== null
          }
          className="w-full flex-1"
          onClick={() => void generate()}
        />
      )}
    </div>
  );

  /**
   * 按钮下方那一行。两种情形分开说:
   * - 面根本没有供给(没登记 capability / 查不到模型)→「还没上架」;
   * - 有供给但主输入没齐 →「还差一段视频」这种,指名道姓。
   * 都不是时不占位。
   */
  const unavailableLine = !capabilityReady ? (
    <p className="text-center text-[12px] leading-4 text-[#696e77]">
      {UNAVAILABLE_NOTE}
    </p>
  ) : durationRequired && tool.requireProbedSeconds && !missingSource ? (
    <p className="text-center text-[12px] leading-4 text-[#696e77]">
      {tool.requireProbedSeconds.message}
    </p>
  ) : missingNeeds.length > 0 &&
    !tool.quietUntilReady &&
    !tool.quietMissingHint ? (
    <p className="text-center text-[12px] leading-4 text-[#696e77]">
      {missingCopy(missingNeeds)}
    </p>
  ) : missingPrompt &&
    !pair &&
    !tool.quietUntilReady &&
    !tool.quietMissingHint ? (
    /*
     * 置灰,钮下什么都没有。quietUntilReady 的面(Edit Video 0090 起)同款:
     */
    <p className="text-center text-[12px] leading-4 text-[#696e77]">
      {formCopy('Add a prompt to continue.')}
    </p>
  ) : null;

  const submitErrorLine = submitError ? (
    <p role="alert" className="text-center text-[12px] text-[#ff6b81]">
      {submitError}
    </p>
  ) : null;

  const expandField = expandIndex !== null ? fields[expandIndex] : null;
  /** 展开的 prompt 与紧邻其上的参考区并卡时,那块参考区字段(标题与瓦片都从它取)。 */
  const expandCardPrev =
    expandIndex !== null && expandIndex > 0 ? fields[expandIndex - 1] : null;
  const expandCardRef =
    expandCardPrev?.kind === 'reference' ? expandCardPrev : null;

  /** History 弹层里要打勾的那几张(= 当前落点已经装着的素材)。 */
  const historySelection = useMemo(() => {
    if (!historyTarget) return [];
    const { index, slot, card } = historyTarget;
    if (historyTarget.i2p) return [i2p?.image];
    const field = fields[index];
    if (historyTarget.pair && field?.kind === 'frameSlots')
      return [frames[index]?.start, frames[index]?.end];
    if (slot && field?.kind === 'frameSlots') return [frames[index]?.[slot]];
    if (card) return refLists[`${index}:${card}`] ?? [];
    if (field?.kind === 'reference') return refLists[`${index}:refs`] ?? [];
    return [uploads[index]];
  }, [historyTarget, fields, frames, refLists, uploads, i2p?.image]);

  /*
   * 浮层落点(与 image-suite/creation-form-panel 同一处方)。工作台:portal 进
   * 右栏的 relative 容器 —— DOM 位置与抽取前一致(ModelSelector 的遮罩、
   * ReferencePickerPanel 的 absolute 定位量的就是那个容器),React 树上仍归
   * 面板,状态不用外借。首帧宿主容器还没挂上(callback ref 下一帧才到)时先落
   * 自身 —— 那一帧没有任何浮层是开着的,看不出差别。聊天:盖在面板自己的
   * relative 根上。
   */
  /*
   * History 弹层只有一份 JSX,挂两处之一:平时走 mountOverlays 落右栏;
   * Image to Prompt 弹框开着时挂进那层 fixed 遮罩里(右栏里的 absolute z-20
   */
  const historyDialog = (
    <ImageHistoryDialog
      open={historyTarget !== null}
      kinds={historyTarget?.kinds}
      // 只有选中格的品红描边 + 放大镜角标),与图片面那份分叉在这一位。
      showChecks={false}
      closeAfterImageUpload={
        historyTarget !== null &&
        !historyTarget.i2p &&
        (fields[historyTarget.index]?.kind === 'pickerUpload' ||
          (fields[historyTarget.index]?.kind === 'frameSlots' &&
            !!historyTarget.slot))
      }
      variant={historyTarget?.pair ? 'frames' : undefined}
      frameLimit={
        historyTarget?.pair &&
        fields[historyTarget.index]?.kind === 'frameSlots' &&
        (
          fields[historyTarget.index] as Extract<
            VideoField,
            { kind: 'frameSlots' }
          >
        ).endLabel === null
          ? 1
          : 2
      }
      onClose={closeHistory}
      // 目标槽位已占用的 URL:命中的格子在弹层里带品红选中框。
      selectedUrls={historySelection}
      // 「Upload Videos」磁贴的本地先判(LQW-167);i2p 落点与非视频/无落点闸的
      onBeforeUpload={
        historyTarget && !historyTarget.i2p && fields[historyTarget.index]
          ? (file) => historyFilePreflight(fields[historyTarget.index]!, file)
          : undefined
      }
      onPick={(src) => {
        const target = historyTarget;
        if (!target) return;
        if (target.i2p) {
          // Image to Prompt 弹框的 History:落进弹框并立刻反推,弹层留着。
          void generateFromImage(src);
          return;
        }
        const field = fields[target.index];
        if (target.pair && field?.kind === 'frameSlots') {
          setFrames((prev) => {
            const pair = prev[target.index] ?? { start: null, end: null };
            const picked = [pair.start, pair.end].filter((url): url is string =>
              Boolean(url)
            );
            const next = picked.includes(src)
              ? picked.filter((url) => url !== src)
              : [...picked, src].slice(0, field.endLabel === null ? 1 : 2);
            return {
              ...prev,
              [target.index]: { start: next[0] ?? null, end: next[1] ?? null },
            };
          });
        } else if (target.slot && field?.kind === 'frameSlots') {
          setFrames((prev) => ({
            ...prev,
            [target.index]: {
              ...(prev[target.index] ?? { start: null, end: null }),
              [target.slot as 'start' | 'end']: src,
            },
          }));
        } else if (target.card && field?.kind === 'refPair') {
          const card = field.cards.find((item) => item.value === target.card);
          pushRefs(`${target.index}:${target.card}`, src, card?.max ?? 1);
        } else if (field?.kind === 'reference') {
          pushRefs(`${target.index}:refs`, src, refMaxOf(field.max));
        } else if (field?.kind === 'videoUpload') {
          setVideoUploadChecked(target.index, src);
        } else if (
          field?.kind === 'pickerUpload' &&
          field.slot === 'image' &&
          VIDEO_URL_RE.test(src) &&
          !tool.subjectSwitch
        ) {
          /*
           * 统一形;2026-08-19):转成 CF 帧图再落 —— image 组端点只吃
           * image_url,原样落视频提交出去是 422 而钱已扣。
           */
          setUpload(target.index, videoFrameUrl(src, 1280));
        } else if (field?.kind === 'pickerUpload') {
          // 走落值闸:音频探时长、motion 参考探时长/边长(2026-08-31)。
          setPickerUploadChecked(target.index, src);
        } else {
          setUpload(target.index, src);
        }
        /*
         * 立即带进目标槽位、弹层留着」,用户可以连着换几段素材比一比,
         * X / Escape 才是关闭 —— 图像域那 9 个入口一直是这个行为
         * (见 image-history-dialog 的头注 ①),视频域这边却顺手关掉了,
         * 换一段就得重新点开一次。
         */
      }}
    />
  );

  const mountOverlays = (node: ReactElement) =>
    mobileForm
      ? createPortal(node, document.body)
      : overlayHost === 'right' && overlayContainer
        ? createPortal(node, overlayContainer)
        : node;

  /*
   * 页面)、没有 ⓘ。表单态与下面的「模型认不出」态共用这一条。
   */
  const chatHeader = !isWorkbench ? (
    <header className="flex h-14 shrink-0 items-center justify-between py-2 pr-2 pl-4">
      <h2 className="min-w-0 truncate text-[16px] leading-6 font-semibold text-white">
        {formCopy(tool.label)}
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
  ) : null;

  /*
   * 聊天列里带着提案却认不出它的模型(不在这个池里:影子条没映射、模型已下架)
   * → 不摆表单。此前静默回落池首:卡上写的是 A 模型 A 价,打开的表是池首那条,
   * 点 Generate 就 PATCH 成另一条模型的表 —— 用户没得到任何提示就拿到别的引擎
   * 的片子(2026-09-02 审查 medium)。空池不算:那时没有可换成的模型,表照常
   * 摆、Generate 由 capabilityReady 灰着(与图片面板空供给同款)。
   */
  const chatModelMissing =
    !isWorkbench &&
    initialInput !== undefined &&
    models.length > 0 &&
    initialPoolModel === null;

  if (chatModelMissing) {
    return (
      <div
        ref={rootRef}
        data-testid="video-form-panel"
        data-mode={panelMode}
        className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#121314]"
      >
        {chatHeader}
        <div
          role="alert"
          className="flex flex-1 items-center justify-center px-6 text-[13px] text-[#8a9095]"
        >
          <span className="text-[#ff7a8a]">{formCopy(MODEL_MISSING_NOTE)}</span>
        </div>
      </div>
    );
  }

  const tutorialControl = tool.tutorials ? (
    <>
      <button
        ref={tipButtonRef}
        type="button"
        aria-label={formCopy('Preview tutorials')}
        aria-expanded={tipOpen}
        onClick={() => setTipOpen((open) => !open)}
        className={`${tool.toolHeader ? 'size-4' : 'ml-auto size-8'} flex shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition hover:bg-[#ddeaf8]/[0.08] hover:opacity-100 ${
          tipOpen
            ? 'bg-[#ddeaf8]/[0.08] opacity-100'
            : tool.toolHeader
              ? 'opacity-50'
              : 'opacity-[0.88]'
        }`}
      >
        {tool.toolHeader ? (
          <SuiteQuestionMark size={13.333} />
        ) : (
          <Info size={16} />
        )}
      </button>
      {tipOpen && (
        /* Tool tip: a one-line description plus an optional looping demo clip.
           Tools without a tip say so instead of showing an empty slot. */
        <AssetAnchoredPopover
          anchor={tipButtonRef}
          onClose={() => setTipOpen(false)}
          testId="video-tool-tip-popover"
          side="bottom"
          align="center"
          role="none"
          ariaLabel={formCopy(`${tool.label} tutorials`)}
          className="z-50 w-[324px] rounded-[16px] border-0 bg-[#242729] p-3 shadow-[0_9px_32px_0_rgba(0,0,0,0.45)]"
        >
          {tool.tutorialTip ? (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] leading-5 font-medium text-white">
                {tool.tutorialTip.blurb}
              </p>
              {tipDemoUrl && (
                <div className="overflow-hidden rounded-[2px] bg-black/50">
                  <video
                    src={tipDemoUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="pointer-events-none aspect-video w-full object-cover"
                  />
                </div>
              )}
            </div>
          ) : (
            <p className="text-[13px] leading-5 font-medium text-white">
              {formCopy('Tutorials for ')}
              {formCopy(tool.label)} {formCopy(' are coming soon.')}
            </p>
          )}
        </AssetAnchoredPopover>
      )}
    </>
  ) : null;

  return (
    <div
      ref={rootRef}
      data-testid="video-form-panel"
      data-mode={panelMode}
      className={`relative flex h-full min-h-0 flex-1 flex-col ${
        isWorkbench ? '' : 'overflow-hidden bg-[#121314]'
      }`}
    >
      {chatHeader}
      {isWorkbench &&
        (tool.toolHeader ? (
          <SuiteToolHeader
            slug={tool.slug}
            title={formCopy(tool.label)}
            onSwitch={() => setToolSwitcherOpen((open) => !open)}
          >
            {tutorialControl}
          </SuiteToolHeader>
        ) : (
          <header className="flex h-14 shrink-0 items-center p-2">
            <Link
              href="/suite/video"
              aria-label={formCopy('Go back')}
              className="flex size-10 shrink-0 items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
            >
              <ArrowLeftIcon size={20} />
            </Link>
            <h1 className="ml-2 min-w-0 truncate text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
              {formCopy(tool.label)}
            </h1>
            {tutorialControl}
          </header>
        ))}

      {/*
        滚动容器只吃 3,余下 14 归内容列 —— 两者合起来仍是卡的 +17
        x=3 / 宽 474(面板 480,左右各 3)。此前这里是 8,条因此内缩了
      */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-[3px]">
        {/*
          内容列**不撑满**滚动容器(2026-08-17 复量修正:此前是
          `min-h-full` + 条 `mt-auto`,条被永远钉在面板底边)。

          粘在底边,内容短时(Restyle Video / Upscale Video / Add Sound
          Effect)它停在内容末尾、下面露出面板底色。撑满 + mt-auto 会
          把后一种情形也顶到底,面一短提交条就悬在半空。
        */}
        <div className={`flex flex-col ${inlineSubmit ? 'gap-[6px]' : ''}`}>
          <div
            style={
              tool.toolHeader
                ? { paddingInline: tool.toolHeader.contentInset }
                : undefined
            }
            className={`flex flex-1 flex-col px-[14px] ${
              inlineSubmit
                ? 'gap-[12px] pt-1 pb-2 md:gap-[16px]'
                : tool.toolHeader
                  ? frameMode
                    ? 'gap-2'
                    : 'gap-1'
                  : 'gap-2'
            }`}
          >
            {groupPlan.map((segment) => {
              const parts = segment.groups.map((group) => {
                const rendered = group.indexes
                  // 已被前一项并卡吃掉的 prompt 这一轮跳过(见 mergedPromptIndexes)。
                  .filter((index) => !mergedPromptIndexes.has(index))
                  .map((index) => renderField(fields[index], index));
                if (rendered.length === 0) return null;
                if (!group.row) return rendered;
                return (
                  <div
                    key={`row-${group.indexes[0]}`}
                    // 同行两卡之间 8(实测:两卡各 219,244 - (17 + 219) = 8)。
                    className="flex items-stretch gap-2"
                  >
                    {rendered}
                  </div>
                );
              });
              if (!segment.shell) return parts;
              // 设置卡外壳(settingsShell,见 groupPlan 注)。
              return (
                <div
                  key={`shell-${segment.groups[0]?.indexes[0]}`}
                  className="flex w-full flex-col gap-1 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1"
                >
                  {parts}
                </div>
              );
            })}

            {tool.shotPlan && shotPlanText !== null && (
              <Block
                title={formCopy('Shot plan')}
                caption={formCopy(
                  'Edit the direction below, then Create Video uses it.'
                )}
              >
                {/*
                  2026-08-23 换 TipTap(理由见 image-suite/prompt-editor.tsx)。
                  顺带没了原先的 `resize-y` 手柄 —— 不是遗漏:分镜脚本本来
                  就长,自动随内容长高比让用户自己拖强,拖手柄是 textarea
                  撑不高时的补偿动作。
                */}
                <div className="w-full rounded-[12px] px-3 py-2">
                  <PromptEditor
                    value={shotPlanText}
                    onChange={setShotPlanText}
                    placeholder=""
                    ariaLabel={formCopy('Shot plan')}
                    minHeight={132}
                    className="text-[13px] leading-5 text-[#edeef0]"
                  />
                </div>
              </Block>
            )}

            {inlineSubmit && (
              <>
                <div className="min-h-0 flex-1" />
                {submitControls}
                {unavailableLine}
                {submitErrorLine}
              </>
            )}
          </div>

          {!inlineSubmit && (
            // 面 80 = 16 + 48 + 16)。此前 py-3 少了 8。
            <div
              className={`sticky bottom-0 z-20 flex shrink-0 flex-col gap-1.5 bg-[#121314]/95 py-4 backdrop-blur-md ${tool.toolHeader ? 'px-[5px]' : 'px-3'}`}
            >
              {submitControls}
              {unavailableLine}
              {/* 失败文案放条内 —— 放条外会被这条 sticky 挡住,用户滚到底
                  才看得见。 */}
              {submitErrorLine}
            </div>
          )}
        </div>
      </div>

      {/* 域 dock 只属于工具页;聊天列里这块面板是覆盖层,底下已经是聊天的壳。 */}
      {isWorkbench && !mobileForm && <SuiteDock active="video" />}

      {/* pickerUpload 的入口钮共用这一个隐藏 input(它们没有自己的)。 */}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={async (event) => {
          const input = event.target;
          const target = filePickRef.current;
          filePickRef.current = null;
          if (target) {
            if (target.kind === 'gallery') {
              /*
               * 画廊 Upload 磁贴:直传后作为该画廊的选中项(自定义背景),
               * 不落主输入槽 —— uploads[] 是 video/image/audio 槽位的,
               * 这张图走 toolParams.referenceImageUrl(见 galleryParams)。
               */
              const url = await uploadImage(`g${target.index}`, input.files);
              if (url) {
                setGalleryPicks((prev) => ({
                  ...prev,
                  [target.index]: {
                    id: `custom-${target.index}`,
                    label: 'Custom reference',
                    prompt: '',
                    imageUrl: url,
                  },
                }));
                setOpenGallery(null);
              }
            } else if (target.kind === 'image') {
              const url = await uploadImage(String(target.index), input.files);
              if (url) setUpload(target.index, url);
            } else {
              const url = await uploadMedia(String(target.index), input.files);
              // 落值闸(音频探时长 / motion 参考探时长边长,2026-08-31)。
              if (url) setPickerUploadChecked(target.index, url);
            }
          }
          // 清空 value:同一个文件连选两次也要触发 change。
          input.value = '';
        }}
      />

      {cameraPanelIndex !== null && (
        <CameraMovementPopover
          /*
           * 锚 = 右栏 relative 容器(工作台,与抽取前 cameraPopoverAnchorRef
           * 同一个节点);聊天列没有右栏,锚给面板自己的根。
           */
          anchor={
            overlayHost === 'right' && overlayContainer
              ? overlayContainer
              : rootRef.current
          }
          selectedId={cameraMoves[cameraPanelIndex] ?? null}
          onSelect={(id) => setCameraMove(cameraPanelIndex, id)}
          onClose={() => setCameraPanelIndex(null)}
        />
      )}

      {maskEditorIndex !== null && sourceSlots.video && (
        <MaskEditorOverlay
          frameUrl={videoFrameUrl(sourceSlots.video, 1280)}
          onClose={() => setMaskEditorIndex(null)}
          onSave={(blob) => {
            const at = maskEditorIndex;
            setMaskEditorIndex(null);
            void (async () => {
              if (!user) {
                setIsShowSignModal(true);
                return;
              }
              setMaskUploading(true);
              try {
                const form = new FormData();
                // 键名是 **files**(复数,upload-image 路由的契约;单数
                // 会回「No files provided」—— 线上验收当场踩的)。
                form.append(
                  'files',
                  new File([blob], 'vfx-mask.png', { type: 'image/png' })
                );
                const res = await fetch('/api/storage/upload-image', {
                  method: 'POST',
                  body: form,
                });
                // 响应形状是 urls 数组(与 uploadImage 同一契约)——
                // 读单数 url 会把成功的上传当失败报(线上验收抓的第二处)。
                const payload = (await res.json()) as {
                  data?: { urls?: string[] };
                  message?: string;
                };
                const url = payload.data?.urls?.[0];
                if (url) {
                  setMaskUrls((prev) => ({ ...prev, [at]: url }));
                } else {
                  setSubmitError(
                    payload.message || 'Mask upload failed. Try again.'
                  );
                }
              } catch {
                setSubmitError('Mask upload failed. Try again.');
              } finally {
                setMaskUploading(false);
              }
            })();
          }}
        />
      )}

      {sceneRefIndex !== null && (
        /*
         * 场景参考生成器(2026-09-01 批④,VFX 的 Create with AI):
         * 取帧 + prompt + 图片模型,提交即关(LQW-142),生成中与回填在
         * Target Look 槽里做。
         * 未登录先弹登录 —— 提交要真扣积分。
         */
        <SceneRefDialog
          videoUrl={sourceSlots.video ?? null}
          models={sceneRefModels}
          requireAuth={!user}
          onRequireAuth={() => setIsShowSignModal(true)}
          onClose={() => setSceneRefIndex(null)}
          onSubmitted={(jobId) => {
            const at = sceneRefIndex;
            setSceneRefIndex(null);
            setSceneRefJob({ index: at, jobId, startedAt: Date.now() });
            refreshCredits();
          }}
        />
      )}

      {expandField?.kind === 'prompt' && expandIndex !== null && (
        <PromptExpandOverlay
          // 「Describe your video」);独立 prompt 卡照旧用自己的标题。
          title={formCopy(
            expandField.title || expandCardRef?.title || 'Prompt'
          )}
          refs={
            expandCardRef ? (refLists[`${expandIndex - 1}:refs`] ?? []) : []
          }
          brandUrls={brandUrls}
          logoUrl={logoUrl}
          onRemoveRef={(at) => {
            const refKey = `${expandIndex - 1}:refs`;
            const url = (refLists[refKey] ?? [])[at];
            setRefLists((prev) => ({
              ...prev,
              [refKey]: (prev[refKey] ?? []).filter((_, i) => i !== at),
            }));
            if (url) dropBrandKitUrl(url);
          }}
          onPreviewRef={(at) =>
            setRefPreview({ refKey: `${expandIndex - 1}:refs`, index: at })
          }
          onClose={() => setExpandIndex(null)}
        >
          {/*
           * 弹框里的编辑器 = 卡里那只 PromptField 的 bare + fill 形态:同一套
           * 受控接线(promptProps),所以 Camera / Prompt from Image / Enhance /
           * bare 形态本来就不带。
           */}
          <PromptField
            {...promptProps(expandIndex, expandField)}
            // bare 形态不画标题行,这里的 title 只当编辑器的 aria-label(= 弹框标题)。
            title={formCopy(
              expandField.title || expandCardRef?.title || 'Prompt'
            )}
            multiShot={false}
            maximizable={false}
            autoPolish={false}
            counterMax={undefined}
            bare
            fill
            autoFocus
          />
        </PromptExpandOverlay>
      )}

      {i2p && (
        <ImageToPromptDialog
          image={i2p.image}
          uploading={uploadingKey === 'i2p'}
          prompt={i2p.prompt}
          generating={i2p.generating}
          error={i2p.error}
          onClose={() => {
            setI2p(null);
            if (historyTarget?.i2p) setHistoryTarget(null);
          }}
          onUploadFiles={(files) => {
            void (async () => {
              const url = await uploadImage('i2p', files);
              if (url) await generateFromImage(url);
            })();
          }}
          onPickHistory={() =>
            setHistoryTarget({ index: i2p.index, i2p: true })
          }
          onRemove={() =>
            setI2p((prev) =>
              prev
                ? {
                    ...prev,
                    image: null,
                    prompt: null,
                    generating: false,
                    error: null,
                    token: ++i2pTokenRef.current,
                  }
                : prev
            )
          }
          onPreview={() =>
            i2p.image && setRefPreview({ list: [i2p.image], index: 0 })
          }
          onUse={(text) => {
            setPrompts((prev) => ({ ...prev, [i2p.index]: text }));
            setI2p(null);
            if (historyTarget?.i2p) setHistoryTarget(null);
          }}
          historyPanel={historyTarget?.i2p ? historyDialog : null}
        />
      )}

      {toolSwitcherOpen && tool.toolHeader && (
        <SuiteToolSwitcher
          view={toolSwitcherView}
          onViewChange={setToolSwitcherView}
          domain={tool.toolHeader.domain}
          selectedSlug={tool.slug}
          container={mobileForm ? null : overlayContainer}
          onClose={() => setToolSwitcherOpen(false)}
        />
      )}
      {mountOverlays(
        <>
          <ModelSelector
            open={modelPanelOpen}
            title={formCopy('Model')}
            mode={selector.mode}
            entries={selector.entries}
            menus={selector.menus}
            selected={
              active ? [active.slug] : toolModel ? [toolModel.slug] : []
            }
            onClose={() => setModelPanelOpen(false)}
            onSelect={(slug) => {
              const next = models.find((model) => model.slug === slug);
              // 导航** —— 表单里可能已经有图和一段文字了。
              if (next) {
                // 按模型记的参数先存后取(LQW-38;未声明的面无操作)。
                swapModelScopedParams(next);
                switchModel(next);
              }
              setModelPanelOpen(false);
            }}
          />

          {historyTarget?.i2p ? null : historyDialog}

          <ReferencePickerPanel
            open={entityPickerSlot !== null}
            tab={entityPickerTab}
            onTabChange={setEntityPickerTab}
            onClose={() => setEntityPickerTarget(null)}
            onPickImage={(src) => {
              if (!entityPickerSlot) return;
              // 单值槽(pickerUpload):落主槽即收面板,不进 refs 数组。
              if (entityPickerSlot.single !== undefined) {
                setPickerUploadChecked(entityPickerSlot.single, src);
                setEntityPickerTarget(null);
                return;
              }
              pushRefs(entityPickerSlot.key, src, entityPickerSlot.max);
            }}
            /*
             * Video / Audio 页签:落进同一份 refs 列表,按类型
             * 各自封顶(fal seedance ref2v:视频 ≤3、音频 ≤3、三类合计 ≤12);
             * 总上限仍是那道 refMaxOf。
             */
            mediaTabs={referenceMediaTabs}
            onPickVideo={(src) => {
              if (!entityPickerSlot || entityPickerSlot.single !== undefined)
                return;
              const cap = referenceMediaSupport?.maxVideos ?? 0;
              const current = refLists[entityPickerSlot.key] ?? [];
              const total = referenceMediaSupport?.maxTotal ?? Infinity;
              if (
                current.filter((url) => VIDEO_URL_RE.test(url)).length >= cap ||
                current.length >= total
              )
                return;
              pushRefs(entityPickerSlot.key, src, entityPickerSlot.max);
            }}
            onPickAudio={(src) => {
              if (!entityPickerSlot || entityPickerSlot.single !== undefined)
                return;
              const cap = referenceMediaSupport?.maxAudios ?? 0;
              const current = refLists[entityPickerSlot.key] ?? [];
              const total = referenceMediaSupport?.maxTotal ?? Infinity;
              if (
                current.filter((url) => AUDIO_URL_RE.test(url)).length >= cap ||
                current.length >= total
              )
                return;
              pushRefs(entityPickerSlot.key, src, entityPickerSlot.max);
            }}
            onPickEntity={(incoming, entity) => {
              if (!entityPickerSlot) return;
              if (entityPickerSlot.single !== undefined) {
                const first = incoming[0];
                if (first)
                  setPickerUploadChecked(entityPickerSlot.single, first);
                setEntityPickerTarget(null);
                return;
              }
              /*
               * 实体自带一整套参考图:去重后截到剩余名额,带不全时如实说明
               * (image-suite 同一条纪律:不静默吞掉)。taken 在 updater 外算
               * (事件处理器内单次调用,refLists 就是当前值):@胶囊注记要用
               * 同一份 taken。
               */
              const { key, max } = entityPickerSlot;
              const current = refLists[key] ?? [];
              const fresh = incoming.filter((url) => !current.includes(url));
              const room = Math.max(0, max - current.length);
              const taken = fresh.slice(0, room);
              if (fresh.length > taken.length) {
                setSubmitError(
                  `Added ${taken.length} of ${fresh.length} reference images — this slot takes ${max}.`
                );
              }
              if (taken.length > 0) {
                setRefLists((prev) => ({
                  ...prev,
                  [key]: [...(prev[key] ?? []), ...taken],
                }));
                if (entity.kind === 'character') {
                  setMentions((prev) => [
                    ...prev.filter((mention) => mention.name !== entity.name),
                    {
                      name: entity.name,
                      thumb: entity.thumbUrl ?? taken[0] ?? null,
                      refs: taken,
                    },
                  ]);
                }
              }
              setEntityPickerTarget(null);
            }}
            selectedUrls={
              entityPickerSlot ? (refLists[entityPickerSlot.key] ?? []) : []
            }
            remainingSlots={
              entityPickerSlot
                ? Math.max(
                    0,
                    entityPickerSlot.max -
                      (refLists[entityPickerSlot.key] ?? []).length
                  )
                : 0
            }
          />

          {/* 录音 / 录像弹框(2026-08-31 批④;此前两个 Record 入口开的是
              系统文件选择器)。录完直传 R2 再走同一条落值闸。 */}
          {recordTarget?.kind === 'audio' && (
            <RecordVoiceoverDialog
              min={recordTarget.min}
              max={recordTarget.max}
              busy={uploadingKey === String(recordTarget.index)}
              onClose={() => setRecordTarget(null)}
              onConfirm={(file) => {
                const target = recordTarget;
                void uploadMedia(String(target.index), [file]).then((url) => {
                  if (url) {
                    setPickerUploadChecked(target.index, url);
                    setRecordTarget(null);
                  }
                });
              }}
            />
          )}
          {recordTarget?.kind === 'video' && (
            <VideoRecordDialog
              min={recordTarget.min}
              max={recordTarget.max}
              busy={uploadingKey === String(recordTarget.index)}
              uploadError={uploadErrors[String(recordTarget.index)] ?? null}
              onClearUploadError={() =>
                setUploadErrors((prev) => ({
                  ...prev,
                  [String(recordTarget.index)]: null,
                }))
              }
              onClose={() => setRecordTarget(null)}
              onConfirm={(file) => {
                const target = recordTarget;
                void uploadMedia(String(target.index), [file]).then((url) => {
                  if (url) {
                    setPickerUploadChecked(target.index, url);
                    setRecordTarget(null);
                  }
                });
              }}
            />
          )}
          {trimTarget && (
            <AudioTrimDialog
              url={trimTarget.url}
              min={trimTarget.min}
              max={trimTarget.max}
              busy={uploadingKey === String(trimTarget.index)}
              onClose={() => setTrimTarget(null)}
              onConfirm={(file) => {
                const target = trimTarget;
                void uploadMedia(String(target.index), [file]).then((url) => {
                  if (url) {
                    setPickerUploadChecked(target.index, url);
                    setTrimTarget(null);
                  }
                });
              }}
            />
          )}

          {refPreview && (
            <ReferencePreviewLightbox
              refs={refPreviewList}
              index={refPreview.index}
              onIndexChange={(next) =>
                setRefPreview(
                  next === null ? null : { ...refPreview, index: next }
                )
              }
            />
          )}
          <BrandKitPanel
            open={brandKitIndex !== null}
            onClose={() => setBrandKitIndex(null)}
            modelLabel={active?.name}
            selection={brandKit?.selection ?? null}
            onChange={(selection, kit) => {
              const index = brandKitIndex;
              if (index === null) return;
              const field = fields[index];
              if (field?.kind !== 'reference') return;
              const refKey = `${index}:refs`;
              const before = brandKitImageRefs(
                brandKit?.selection,
                brandKit?.kit
              ).map((entry) => entry.url);
              const after = brandKitImageRefs(selection, kit).map(
                (entry) => entry.url
              );
              setBrandKit({ selection, kit });
              // 品牌图与散图同一份列表:撤勾的拿掉、新勾的追加(散图位置不动),
              // 上限与 History / 实体面板同一道 refMaxOf。
              setRefLists((prev) => {
                const current = prev[refKey] ?? [];
                const kept = current.filter(
                  (url) => !before.includes(url) || after.includes(url)
                );
                const added = after.filter((url) => !kept.includes(url));
                return {
                  ...prev,
                  [refKey]: [...kept, ...added].slice(0, refMaxOf(field.max)),
                };
              });
            }}
          />
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 局部件
 * ------------------------------------------------------------------ */

/**
 * 提交按钮。与图像域 `GenerateButton` 同一张皮(纯品牌粉 #fb23c2 + 两道 inset
 * 阴影压出的厚底键帽、r12、15/700、内距 `8 8 12`),但多两件视频域要的事:
 *
 *   credits 是必填 number,表达不了这一态;
 * - **双按钮**:Smart Shot 的左侧 `Preview Shot Plan` 是深灰次级底(走 token
 *   rgba(221,234,248,.08),不发明新色)。
 */
function SubmitButton({
  label,
  credits,
  variant = 'primary',
  size = 'default',
  raised = false,
  busy = false,
  disabled = false,
  className = '',
  onClick,
}: {
  label: string;
  credits?: number;
  variant?: 'primary' | 'secondary';
  raised?: boolean;
  /**
   * 高度档。缺省 44(13 面实测),`tall` 48 —— 只有 Smart Shot 那对双钮是
   * 这一档。走 prop 而不是外面追加 `pt-*`:同名工具类谁胜出取决于 CSS
   * 产物里的先后,不取决于 class 串里的先后,覆盖不了就是一个查不出来的
   * 4px。
   */
  size?: 'default' | 'tall';
  busy?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
}) {
  const formCopy = useSharedFormCopy();
  /*
   * 两张皮(2026-08-31 复量分家):
   *
   *   一层**独立浮层**、用中性黑白 inset(白 30% 顶光 + 黑 30% 底影),按下时
   *   浮层淡出、内容整体下移 2px;次级底是**浅色实底** #edeef0 + 近黑字,
   *   不是深灰半透。此前这一对错抄成了 keycap 皮的次级档,浅底看成了深灰。
   */
  const raisedSkin =
    variant === 'primary'
      ? 'bg-[#fb23c2] text-white'
      : 'bg-[#edeef0] text-[#111113]';
  const keycapSkin =
    variant === 'primary'
      ? 'bg-[#fb23c2] text-white shadow-[inset_0_-4px_0_0_#ed00b5,inset_0_1px_0_0_#ed00b5] hover:brightness-105 disabled:hover:brightness-100'
      : 'bg-[#ddeaf8]/[0.08] text-[#edeef0] hover:bg-[#ddeaf8]/[0.12]';
  const body = (
    <>
      <span className="min-w-0 truncate">
        {formCopy(busy ? 'Generating…' : label)}
      </span>
      {!busy && (
        <span className="flex shrink-0 items-center gap-[2px]">
          <EnhanceIcon className="size-4" />
          {typeof credits === 'number' ? credits : null}
        </span>
      )}
    </>
  );
  if (raised) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={busy || disabled}
        className={`group relative inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-[12px] px-4 pt-[11px] pb-[13px] text-[15px] leading-6 font-bold tracking-[-0.08px] disabled:cursor-not-allowed disabled:opacity-40 ${raisedSkin} ${className}`}
      >
        <span className="inline-flex items-center justify-center gap-2 transition-transform group-active:translate-y-[2px]">
          {body}
        </span>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3),inset_0_-4px_0_0_rgba(0,0,0,0.3)] transition-opacity group-active:opacity-0"
        />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-[12px] px-2 text-[15px] leading-6 font-bold tracking-[-0.08px] transition active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0 ${
        size === 'tall' ? 'pt-[10px] pb-[14px]' : 'pt-2 pb-3'
      } ${keycapSkin} ${className}`}
    >
      {body}
    </button>
  );
}

/** 区块标题行右侧那颗展开钮(与 fields.tsx 里同款,这里给并卡的外层 Block 用)。 */
/**
 * 24 / r6 / 14)。
 *
 * 标题行 48 高,我们此前 40,整张卡因此矮 8。
 */
function MaximizeButton({ onClick }: { onClick: () => void }) {
  const formCopy = useSharedFormCopy();
  return (
    <button
      type="button"
      aria-label={formCopy('Expand prompt')}
      onClick={onClick}
      className="flex size-8 cursor-pointer items-center justify-center rounded-[10px] text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
    >
      <MaximizeIcon size={16} />
    </button>
  );
}

/**
 * prompt 展开编辑器。图像域也有一个,但它的标题写死了 `Describe your image`
 * —— 在视频面上就是一句错话,所以这里自备一个吃标题的最小实现。
 *
 * `w-[70vw] h-[70vh]`、r20、边框 + 0 9 64 阴影;标题行 `pl-2 pr-[10px] py-2`,
 * 标题 16/24 semibold 在 40 高行里,关闭钮 40×40 r12;标题下先排参考瓦片网格
 * (`px-3 pb-2`,与卡里同一份 ReferenceTiles),再是编辑器。标题 = 卡标题
 * (「Describe your video」),不是 prompt 字段自己的空标题。
 */
function PromptExpandOverlay({
  title,
  refs = [],
  brandUrls,
  logoUrl,
  onRemoveRef,
  onPreviewRef,
  onClose,
  children,
}: {
  title: string;
  refs?: readonly string[];
  /** 见 ReferenceTiles 同名参数(品牌套件角标 / `@logo`)。 */
  brandUrls?: readonly string[];
  logoUrl?: string | null;
  onRemoveRef?: (index: number) => void;
  onPreviewRef?: (index: number) => void;
  onClose: () => void;
  /** 编辑器本体(PromptField 的 bare + fill 形态)。 */
  children: ReactNode;
}) {
  const formCopy = useSharedFormCopy();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={formCopy(title)}
        className="flex h-[70vh] w-[70vw] min-w-0 flex-col overflow-clip rounded-[20px] border border-white/10 bg-[#161718] shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]"
      >
        <div className="flex items-center justify-between py-2 pr-[10px] pl-2">
          <div className="flex h-10 min-w-0 flex-1 items-center px-3">
            <h2 className="min-w-0 flex-1 truncate text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
              {formCopy(title)}
            </h2>
          </div>
          <button
            type="button"
            aria-label={formCopy('Close')}
            onClick={onClose}
            className="flex size-10 cursor-pointer items-center justify-center rounded-[12px] text-[#9ba1a6] transition-colors hover:bg-white/10 hover:text-white [&_svg]:size-5"
          >
            <X />
          </button>
        </div>
        {refs.length > 0 && (
          <ReferenceTiles
            refs={refs}
            onRemoveRef={onRemoveRef}
            onPreviewRef={onPreviewRef}
            brandUrls={brandUrls}
            logoUrl={logoUrl}
            className="shrink-0 px-3 pb-2"
          />
        )}
        <div
          data-testid="prompt-expand-editor-host"
          style={{ backgroundColor: 'transparent' }}
          className="flex min-h-0 flex-1 flex-col px-2 pb-2"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
