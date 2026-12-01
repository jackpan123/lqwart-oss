'use client';

import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import Image from 'next/image';
import { selectAutoImageModel } from '@/platform/kernel/auto-image-model';
import { PROMPT_ASSISTANCE_AVAILABLE } from '@/platform/registry/provider-policy';
import { Layers, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import { creationFormId } from '@/config/tools/form-id';
import { capabilityForTool } from '@/shared/blocks/image-suite/capability';
import { useSharedFormCopy } from '@/shared/blocks/studio/shared-form-copy';
import {
  useFormDraftPublisher,
  type StudioFormDraft,
} from '@/shared/blocks/studio/use-form-draft-publisher';
import { useAppContext } from '@/shared/contexts/app';
import type { BrandKitView } from '@/shared/contracts/asset-actions';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { PromptTextResult } from '@/shared/contracts/prompt-tools';
import { replaceUrlKeepingRouterState } from '@/shared/lib/history-replace';
import {
  brandKitImageRefs,
  brandKitSelectionActive,
  resolveBrandKitSubmission,
  type BrandKitSelection,
} from '@/shared/models/brand-kit-selection';
import {
  billingVariantOf,
  creditsForVariant,
} from '@/shared/models/price-variant';

import { AssetAnchoredPopover } from './asset-anchored-popover';
import { AssetConfirmDialog } from './asset-confirm-dialog';
import { BrandKitPanel } from './brand-kit-panel';
import {
  CharacterMentionChips,
  visibleMentions,
  type CharacterMention,
} from './character-mention-chips';
import {
  hasCreateImageModelCookie,
  loadToolForm,
  loadToolModel,
  saveToolForm,
  saveToolModel,
} from './creation-memory';
import {
  ALL_UPSCALE_PRESET_VALUES,
  AUTO_FALLBACK_MODEL,
  AUTO_MODEL_SLUG,
  DEFAULT_CREATE_MODEL,
  IMAGE_UPLOAD_ACCEPT,
  MULTI_MODEL_SLUG,
  OUTPUT_ASPECT_RATIOS,
  OUTPUT_FORMATS,
  QUALITY_TIERS,
  ratiosIntersection,
  RESOLUTION_TIERS,
  toolBySlug,
  UPSCALE_PRESET_OPTIONS,
} from './data';
import {
  AspectGrid,
  AspectGridCard,
  Block,
  BlockSunken,
  CheckboxField,
  CountStepper,
  GenerateButton,
  ModelCard,
  ModeTabs,
  NegativePromptField,
  Notice,
  PromptField,
  ReferenceField,
  Segmented,
  SelectCard,
  SliderField,
  SwitchCard,
  SwitchField,
  UploadField,
} from './fields';
import { HANDOFF_EVENT, peekHandoff, takeHandoff } from './handoff';
import { ImageHistoryDialog } from './image-history-dialog';
import {
  clampQuality,
  CREATE_MODEL_DECOR,
  resolveQualityDecor,
  resolveVariantSelection,
  variantParentOf,
} from './model-decor';
import { ModelSelector } from './model-selector';
import {
  FEATURE_MENU,
  imageModelToSelectorEntry,
  PROVIDER_MENU,
} from './model-selector-state';
import {
  ImageToPromptDialog,
  PromptExpandDialog,
} from './prompt-tools-dialogs';
import { ModelBrandIcon } from './provider-icons';
import {
  ReferencePickerPanel,
  type ReferencePickerTab,
} from './reference-picker-panel';
import { ReferencePreviewLightbox } from './reference-preview-lightbox';
import { collectSourceImages } from './source-images';
import { SuiteDock } from './suite-dock';
import {
  ArrowLeftIcon,
  InfoCircleBoldIcon,
  InfoCircleIcon,
  MaximizeIcon,
  SettingSlidersIcon,
} from './suite-icons';
import type {
  AspectRatio,
  ImageModel,
  ImageToolConfig,
  PromptAction,
  ResolutionTier,
  ToolField,
} from './types';

/** prompt 那一种 field 的配置形状(renderPromptField 的入参)。 */
type PromptFieldConfig = Extract<
  ImageToolConfig['fields'][number],
  { kind: 'prompt' }
>;

/** 顶层 prompt 未声明 `actions` 时的钮集 = 声明引入前的行为(见 types.ts)。 */
const DEFAULT_PROMPT_ACTIONS: readonly PromptAction[] = [
  'expand',
  'scan',
  'enhance',
  'clear',
];
const promptActions = (field: PromptFieldConfig): readonly PromptAction[] =>
  field.actions ?? DEFAULT_PROMPT_ACTIONS;

/**
 * 开关展开项(switch.reveals)的状态槽位:沿用 `(父+1)*100+子` 的编码,
 * 父 = 开关自己的槽位。开关恒在分支表内(≥ baseLen),展开项槽位因此也
 * ≥ baseLen,changeBranchSegment 会一并清掉。
 */
const revealSlot = (switchSlot: number, revealIndex: number) =>
  (switchSlot + 1) * 100 + revealIndex;

/** Advanced 折叠区子项的槽位(与渲染/收集同一套下标约定)。 */
const nestedSlot = (index: number, childIndex: number) =>
  (index + 1) * 100 + childIndex;

type ToolFieldList = ImageToolConfig['fields'];

/**
 * 静态表 + 各带 branches 的 segmented 当前档命中的分支子表(追加在末尾)。
 * 组件的 `fields` memo 与切档时预算新档字段表共用这一处。
 */
const branchedFields = (
  base: ToolFieldList,
  segments: Record<number, string>
): ToolFieldList => {
  let out = base;
  base.forEach((field, index) => {
    if (field.kind !== 'segmented' || !field.branches) return;
    const branch = field.branches[segments[index] ?? field.value];
    if (branch && branch.length > 0) out = [...out, ...branch];
  });
  return out;
};

type CarryTable = 'sliders' | 'checks' | 'prompts' | 'segments';
type CarrySlot = { key: string; table: CarryTable; slot: number };

/**
 * 分支字段(下标 ≥ baseLen)里可跨档保值的控件:键 = 「种类:标题」(开关
 * 展开项带开关 label 前缀),指向它在哪张状态表的哪个槽位。advanced 子项与
 * 开关展开项按渲染同一套槽位编码。
 */
const carrySlotsOf = (list: ToolFieldList, baseLen: number): CarrySlot[] => {
  const out: CarrySlot[] = [];
  const visit = (
    field: ToolFieldList[number],
    slot: number,
    prefix: string
  ) => {
    const push = (kind: string, title: string, table: CarryTable) =>
      out.push({ key: `${prefix}${kind}:${title}`, table, slot });
    switch (field.kind) {
      case 'slider':
        push('slider', field.title, 'sliders');
        return;
      case 'segmented':
        push('segmented', field.title, 'segments');
        return;
      case 'prompt':
        push('prompt', field.title, 'prompts');
        // Auto prompt 开关住在与提示词同槽位的 checks 里。
        if (field.autoPrompt) push('autoPrompt', field.title, 'checks');
        return;
      case 'switch':
        push('switch', field.label, 'checks');
        (field.reveals ?? []).forEach((reveal, revealIndex) =>
          visit(reveal, revealSlot(slot, revealIndex), `${field.label}/`)
        );
        return;
      case 'advanced':
        (field.fields ?? []).forEach((child, childIndex) =>
          visit(child, nestedSlot(slot, childIndex), prefix)
        );
        return;
      default:
        return;
    }
  };
  list.forEach((field, index) => {
    if (index >= baseLen) visit(field, index, '');
  });
  return out;
};

/**
 * Mode / Format 组合卡(LQW-56)只在这一面出现:影子条表单只注册在
 * create-image 下(见 config/tools/image-forms.ts),其它工具仍提交父条。
 */
const VARIANT_TOOL_SLUG = 'create-image';

/** Auto 选中时实际参与计价/档位/提交的模型(v0 = 默认路由,选择器里已写明)。 */
const effectiveSlug = (slug: string) =>
  slug === AUTO_MODEL_SLUG ? AUTO_FALLBACK_MODEL : slug;

const PromptTextEnvelope = itemEnvelope(PromptTextResult);

/** Image to Prompt 模态的整包状态(受控展示件,编排在 workbench)。 */
interface ImageToPromptState {
  open: boolean;
  image: string | null;
  text: string | null;
  loading: boolean;
  uploading: boolean;
  error: string | null;
}
const I2P_CLOSED: ImageToPromptState = {
  open: false,
  image: null,
  text: null,
  loading: false,
  uploading: false,
  error: null,
};

/** Recreate / 模板配方(AssetLibrary 的 onApplyTemplate 形状)。 */
export interface CreationTemplatePreset {
  prompt: string;
  refs?: string[];
  canonicalModelId?: string;
  aspectRatio?: AspectRatio;
  resolutionTier?: ResolutionTier;
  imageCount?: number;
  autoPolish?: boolean;
}

/**
 * 提交批里的一单。常规一单一模型;multi-model 最多 4 单、camera-angle 勾了
 * `Create all angles` 是 anglePresets.length 单 —— 每单独立 formId / 幂等键槽位
 * / 受理 / 计费(内核语义不变),宿主逐单打提交总线。
 */
export interface CreationFormSubmission {
  /** 选中槽原值(Auto 伪段是 `auto`,formId 就按它拼)。 */
  slug: string;
  /** 在途占位卡上显示的模型名(Auto 显示 `Auto`)。 */
  modelName: string;
  formId: string;
  /** 幂等键槽位名:失败重试逐槽复用同键,成功即删(宿主管键)。 */
  key: string;
  input: Record<string, unknown>;
}

/** 宿主可拿到的面板句柄:右栏 Templates 的 Recreate 直灌左面板。 */
export interface CreationFormPanelHandle {
  applyTemplate: (preset: CreationTemplatePreset) => void;
}

export interface CreationFormPanelProps {
  onDraftChange?: (draft: StudioFormDraft) => void;
  /** Optional ownership-aware upload used by project hosts. */
  onUploadFile?: (file: File) => Promise<string>;
  tool: ImageToolConfig; // toolBySlug('create-image')
  models: ImageModel[]; // RSC 注入的模型池(与 create-image 页同源)
  initialModelSlug?: string;
  /** 提案的表单值(WorkbenchImageInput 形状,即工作台提交体);面板据此水合字段。 */
  initialInput?: Record<string, unknown>;
  /** Production hosts can fix inputs while keeping the shared model controls and pricing. */
  lockedInputs?: {
    referenceImages?: string[];
    aspectRatio?: AspectRatio;
    imageCount?: number;
  };
  /**
   * 面板拼出提交体后交给宿主,**不自己 POST**;宿主返回 false 表示失败、面板保持打开。
   * meta 除 formId/credits 外还带本单的 slug/modelName/key(加法,聊天宿主可不看)。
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
  /** 底部主钮文案(缺省 `Generate`);报价由面板自己算并渲染 `✦N`。 */
  submitLabel?: string;
  /** 'chat' = 不同步 URL、不写 creation-memory、不渲染 dock;'workbench' = 工作台原行为。 */
  mode: 'chat' | 'workbench';

  // —— 以下全是工作台宿主的加法(可选;聊天宿主一个都不必传)——

  /** Image Variations 独立目录;缺省回落生图池的 i2i 过滤(mode tab 切面用)。 */
  variationModels?: ImageModel[];
  upscaleModels?: ImageModel[];
  /**
   * 整批提交(给了就替代逐单 onSubmit):工作台要的是「N 单里 k 单失败」这种
   * 批级错误汇总,逐单回调表达不了。返回 false = 至少一单没受理。
   */
  onSubmitBatch?: (
    submissions: CreationFormSubmission[],
    meta: { credits: number }
  ) => Promise<boolean>;
  /** 宿主映射好的提交错误文案,渲染在提交条内(工作台);null = 无错。 */
  submitError?: string | null;
  /**
   * 部分失败后只重试失败的那几单(LQW-177,工作台传入)。不传时提交错误行
   */
  onRetryFailed?: () => void;
  /** 上一批里最终失败的单数,渲染「Retry failed (N)」的 N。 */
  failedCount?: number;
  /**
   * 浮层(模型选择器 / 参考图 picker / brand kit / History / 确认框 / 灯箱)的宿主:
   * 'right' = portal 进 `overlayContainer`(工作台右栏的 relative 容器,DOM 位置
   */
  overlayHost?: 'right' | 'self';
  overlayContainer?: HTMLElement | null;
  /** mode tab 零导航切面后回报当前工具(右栏 Templates 胶囊 / 标题跟着换)。 */
  onToolChange?: (tool: ImageToolConfig) => void;
  panelRef?: Ref<CreationFormPanelHandle>;
}

/**
 * 图片工作台左栏抽出来的表单面板(2026-09-02 批⑦):声明式 field schema 渲染 +
 * 底部提交条,外加从属于它的浮层。两个宿主:
 * - `ImageWorkbench`(mode 'workbench'):URL 段同步 / creation-memory / handoff /
 *   dock 照旧,浮层 portal 回右栏;
 * - Ori 聊天列的 `OriSettingsOverlay`(mode 'chat'):`initialInput` 水合、提交体
 *   交给宿主走 PATCH+confirm,上面那几样全关。
 * 面板自己**不 fetch 提交总线**;提示词工具 / 上传落桶这些表单内交互仍在面板里。
 */
/**
 * 带置灰档的分辨率段(LQW-56:wan2-7 的 4K 随 Mode / 参考图门控)。外观与
 * fields.tsx 的 Segmented 同源;置灰档带 disabled 属性、不可点。没有置灰档
 * 的模型仍走 Segmented,DOM 与引入前一致。
 */
function GatedTierSegmented({
  tiers,
  disabled,
  value,
  onChange,
}: {
  tiers: readonly ResolutionTier[];
  disabled: readonly ResolutionTier[];
  value: ResolutionTier;
  onChange: (value: ResolutionTier) => void;
}): ReactElement {
  const formCopy = useSharedFormCopy();
  return (
    <div
      role="radiogroup"
      aria-label={formCopy('Resolution')}
      className="relative grid gap-[2px] rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04]"
      style={{
        gridTemplateColumns: `repeat(${tiers.length}, minmax(0, 1fr))`,
      }}
    >
      {tiers.map((tier) => {
        const active = tier === value;
        const off = disabled.includes(tier);
        return (
          <button
            key={tier}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={off}
            onClick={() => onChange(tier)}
            className={`relative h-10 rounded-[12px] px-2 py-2.5 text-[13px] leading-5 font-medium transition-colors ${
              active
                ? 'border border-[#d3edf8]/[0.11] bg-[#d6ebfd]/[0.19] text-[#edeef0]'
                : off
                  ? 'cursor-not-allowed text-[#d9edff]/[0.16]'
                  : 'cursor-pointer text-[#d9edff]/[0.36] hover:text-[#edeef0]'
            }`}
          >
            {tier}
          </button>
        );
      })}
    </div>
  );
}

export function CreationFormPanel({
  tool: initialTool,
  models: createModels,
  initialModelSlug: modelSlug,
  initialInput,
  onDraftChange,
  lockedInputs,
  onUploadFile,
  onSubmit,
  onClose,
  submitLabel,
  mode: panelMode,
  variationModels,
  upscaleModels,
  onSubmitBatch,
  submitError = null,
  onRetryFailed,
  failedCount,
  overlayHost = 'self',
  overlayContainer = null,
  onToolChange,
  panelRef,
}: CreationFormPanelProps): ReactElement {
  const formCopy = useSharedFormCopy();
  const appContext = useAppContext();
  const { user, setIsShowSignModal } = appContext;
  /*
   * 一切「页面级副作用」(URL 段、localStorage 记忆、handoff 包裹)只在工作台
   * 模式下发生:聊天列里这块面板是覆盖层,它改 URL 会把聊天页地址写成工具页。
   */
  const isWorkbench = panelMode === 'workbench';

  /*
   * 当前工具面:mode tab 对(Create Image ↔ Image Variations)在组件内零导航
   * 切换(见 handleModeTab),所以 tool 是状态而非 props 直通 —— 初值来自
   * 路由页注入,切换后从词表按 slug 取。整棵组件树跨切换存活,已填参数与
   */
  const [toolSlug, setToolSlug] = useState(initialTool.slug);
  const tool =
    toolSlug === initialTool.slug
      ? initialTool
      : (toolBySlug(toolSlug) ?? initialTool);
  /*
   * 切面回报宿主(右栏的 Templates 胶囊 / hero 标题 / 幂等键清空都跟着当前面
   * 走)。走 ref 取最新回调:宿主多半传的是逐帧新建的箭头函数,直接入依赖会让
   * 这个 effect 每帧都跑一遍。
   */
  const onToolChangeRef = useRef(onToolChange);
  onToolChangeRef.current = onToolChange;
  useEffect(() => {
    onToolChangeRef.current?.(tool);
  }, [tool]);

  const catalogForTool = (slug: string) => {
    if (slug === 'image-variations') {
      return variationModels ?? createModels.filter((model) => model.i2i);
    }
    // 池,页面退化成引入前形态而不是空选择器。
    if (slug === 'image-upscale' && upscaleModels && upscaleModels.length > 0) {
      return upscaleModels;
    }
    return createModels;
  };
  const models = catalogForTool(tool.slug);

  // 当前工具目录建局部查表(替代原 data.ts 的全局 modelBySlug)。
  const modelBySlug = (slug: string) =>
    models.find((model) => model.slug === slug);

  /**
   * 工具面的可用模型池:i2i 类面(variations/upscale…)只认有 i2i 能力的
   * 模型——纯 t2i 模型(flux-2 系/recraft/z-image)在带源图的面里提交必被
   * 内核拒。选择器列表、记忆/handoff/模板装模型、切面回落全走这一个口径。
   */
  const poolForTool = (slug: string) =>
    capabilityForTool(slug) === 'image.t2i'
      ? catalogForTool(slug).filter((model) => model.available !== false)
      : catalogForTool(slug).filter(
          (model) => model.available !== false && model.i2i
        );
  const activePool = poolForTool(tool.slug);
  const selectorPool =
    capabilityForTool(tool.slug) === 'image.t2i'
      ? models
      : models.filter((model) => model.i2i);
  const inActivePool = (slug: string) =>
    activePool.some((model) => model.slug === slug);

  /** 单模型的张数上限(工具级上限 ∩ 模型 countMax;flux-2 系一次一张)。 */
  const countCapFor = (slug: string | undefined) => {
    const toolCap = tool.count?.[1] ?? 1;
    const model = slug ? modelBySlug(slug) : undefined;
    return Math.min(toolCap, model?.countMax ?? toolCap);
  };

  // —— 模型选型 ——
  const isMultiModel = modelSlug === MULTI_MODEL_SLUG;
  const [multi, setMulti] = useState(isMultiModel);
  const [selectedModels, setSelectedModels] = useState<string[]>(() => {
    if (isMultiModel) return models.slice(0, 4).map((m) => m.slug);
    /*
     * 面级钉死的模型(tool.submitModel)排在池首项之前:池序是给 create-image
     * 排的,没有 Model 卡的面此前只能吃池首项那条。不在池里就当没写
     * (未上架/下架的 id 提交必被内核拒),回落原逻辑。
     */
    const pinned =
      tool.submitModel && models.some((m) => m.slug === tool.submitModel)
        ? tool.submitModel
        : undefined;
    return [modelSlug ?? pinned ?? models[0]?.slug ?? AUTO_FALLBACK_MODEL];
  });
  const [modelPanelOpen, setModelPanelOpen] = useState(false);

  /** 模式 tab 的选中项(face-swap 的 Swap Face/Head、create 对的 tab 态)。 */
  const [mode, setMode] = useState<string>(
    tool.fields.find((f) => f.kind === 'modeTabs')?.active ?? ''
  );

  const [tipOpen, setTipOpen] = useState(false);
  const tipButtonRef = useRef<HTMLButtonElement>(null);
  /*
   * 进入即开,离开 150ms 后关;同一对处理器也挂在浮层内容上,鼠标从钮
   * 移进卡片那一瞬不算离开)。触屏仍走点击,否则移动端一碰就弹。
   */
  const tipHoverTimer = useRef<number | null>(null);
  const tipPointerEnter = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    if (tipHoverTimer.current !== null) {
      window.clearTimeout(tipHoverTimer.current);
      tipHoverTimer.current = null;
    }
    setTipOpen(true);
  };
  const tipPointerLeave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    if (tipHoverTimer.current !== null) {
      window.clearTimeout(tipHoverTimer.current);
    }
    tipHoverTimer.current = window.setTimeout(() => {
      tipHoverTimer.current = null;
      setTipOpen(false);
    }, 150);
  };

  /**
   * 表的键是模型的 **routeSlug**,裸路由模型的键是空串;都查不到就用工具级
   * `tool.fields`。
   *
   * 模式优先于模型:有 `fieldsByMode` 的面(face-swap)不摆 Model 卡,两者
   * 事实上不同时出现;真出现时「用户刚点的那个 tab」比模型记忆更贴近意图。
   *
   * ⚠️ 组件里凡是按下标索引表单状态的地方,一律读下面的 `fields` 而不是
   * `tool.fields` —— 两者在有覆盖的面上不是同一张表。
   */
  const baseFields = useMemo(() => {
    const byMode = tool.fieldsByMode?.[mode];
    if (byMode) return byMode;
    const table = tool.fieldsByModel;
    if (!table) return tool.fields;
    const active = models.find((model) => model.slug === selectedModels[0]);
    if (!active) return tool.fields;
    return table[active.routeSlug] ?? tool.fields;
  }, [tool, models, selectedModels, mode]);

  // —— 表单状态(按 field index 索引)——
  // 必须声明在下面的 `fields` memo 之前:分支子表按 segments 当前值算,
  // memo 工厂在渲染期同步执行,晚声明就是 TDZ。
  const [uploads, setUploads] = useState<Record<number, string | null>>({});
  const [prompts, setPrompts] = useState<Record<number, string>>({});
  const [segments, setSegments] = useState<Record<number, string>>({});
  const [sliders, setSliders] = useState<Record<number, number>>({});
  const [checks, setChecks] = useState<Record<number, boolean>>({});
  const [editableRefs, setRefs] = useState<string[]>([]);
  const refs = lockedInputs?.referenceImages ?? editableRefs;
  const [mentions, setMentions] = useState<CharacterMention[]>([]);

  /**
   * 静态表 + 当前档命中的分支子表(segmented.branches,见 types.ts 头注)。
   * 分支追加在末尾:静态字段(上传图/倍率…)的下标跨档稳定,分支字段的
   * 状态在切档时由 changeBranchSegment 清掉、回落各自默认。
   */
  const fields = useMemo(
    () => branchedFields(baseFields, segments),
    [baseFields, segments]
  );
  /** 跨档保值的记忆(carryAcrossBranches):键 = 种类 + 标题,不随切档清。 */
  const branchMemo = useRef<Record<string, unknown>>({});
  /** 按档各记各的 Preset(键 = 档值)。 */
  const presetMemo = useRef<Record<string, string>>({});

  /*
   * 原下标 —— 状态、快照回填、提交体收集全按下标走,搬渲染位置不动数据。
   * 目前只有 camera-angle-control 有这一类字段。
   */
  const submitCheckbox = useMemo(() => {
    const index = fields.findIndex((item) => item.kind === 'checkbox');
    const field = index >= 0 ? fields[index] : undefined;
    return field?.kind === 'checkbox' ? { index, field } : null;
  }, [fields]);

  /**
   * Mode 段选路由(tool.submitModelByMode,camera-angle 的 Fast/Ultra):
   * 命中的 slug 顶掉 selectedModels —— 价签(activeModel.credits)、提交
   * (submitModels)、档位推导(selectedPool)全部跟着当前档走,与内核
   * 实扣同源。不在池里(未上架)忽略,回落 submitModel/池首项。
   */
  const modeModelOverride = useMemo(() => {
    const table = tool.submitModelByMode;
    if (!table) return undefined;
    const index = fields.findIndex(
      (item) => item.kind === 'segmented' && item.title === 'Mode'
    );
    const field = index >= 0 ? fields[index] : undefined;
    if (field?.kind !== 'segmented') return undefined;
    const slug = table[segments[index] ?? field.value];
    return slug && models.some((model) => model.slug === slug)
      ? slug
      : undefined;
  }, [tool, fields, segments, models]);
  // useMemo 保引用稳定:override 生效时每帧新建数组会让下游 selectedPool /
  // refLimits 等 memo 逐帧重算。
  const effectiveSelectedModels = useMemo(
    () => (modeModelOverride ? [modeModelOverride] : selectedModels),
    [modeModelOverride, selectedModels]
  );

  /**
   * 逐条扇出(N 个独立 job),价签同步 ×N —— 此前译成一句「画张 2×2 拼版」
   * 的提示词,用户按 11 份预期只拿到一张拼图。
   */
  const createAllChecked = Boolean(
    tool.anglePresets &&
      submitCheckbox &&
      (checks[submitCheckbox.index] ?? submitCheckbox.field.value)
  );

  /**
   * 本面有没有 Output 卡(create-image / image-variations)。逐模型的默认
   * 比例/张数只在这类面上生效 —— 其余七面(expand / face-swap…)的提交形态
   * 不因切模型而变,保持既有初始值。
   */
  const outputCardFace = tool.fields.some(
    (field) => field.kind === 'selectCard' && field.title === 'Output'
  );

  /**
   * aspectGrid 面(multi-view)的比例卡是「必选一档」语义,没有 Auto 档:
   * autoAspect 初始 true 且这面无处翻 false,提交体从来不带 aspectRatio。
   */
  const aspectGridField = tool.fields.find(
    (
      field
    ): field is Extract<(typeof tool.fields)[number], { kind: 'aspectGrid' }> =>
      field.kind === 'aspectGrid'
  );

  /**
   * seedream-5.0-pro / grok-image-2 默认 2。装饰缺条或未登记的按「有 4:3 档
   * 从装饰表直查(client-safe 纯数据)而不是 ImageModel 投影 —— 这些是
   * 纯展示默认,不值得为它扩投影面。
   */
  const modelUiDefaults = (
    slug: string
  ): { ratio: AspectRatio; count: number } => {
    const toolCount = tool.count?.[0] ?? 1;
    if (slug === AUTO_MODEL_SLUG) return { ratio: '4:3', count: toolCount };
    const decor = CREATE_MODEL_DECOR[effectiveSlug(slug)];
    const ratios = decor?.ratios ?? modelBySlug(effectiveSlug(slug))?.ratios;
    const ratio =
      decor?.defaultRatio ?? (ratios?.includes('4:3') ? '4:3' : '1:1');
    return { ratio, count: decor?.defaultCount ?? toolCount };
  };
  const initialUiDefaults = modelUiDefaults(
    selectedModels[0] ?? AUTO_FALLBACK_MODEL
  );

  const [aspect, setAspect] = useState<AspectRatio>(() =>
    aspectGridField
      ? aspectGridField.value
      : outputCardFace && initialUiDefaults.ratio !== 'Auto'
        ? initialUiDefaults.ratio
        : '1:1'
  );
  /*
   * 自动匹配输入图比例。与 aspect 互斥:选 Auto = 清 aspect,选具体比例 =
   * 自己的 ratios 里真实存在 —— Output 卡不再凭空前置一格。非 Output 卡的
   * 面保持旧初始(true:那些面提交本就不带 aspectRatio);aspectGrid 面
   * `aspectRatio: multiViewAspectRatioSchema.default("16:9")`),恒随体走。
   */
  const [autoAspectState, setAutoAspect] = useState(
    aspectGridField
      ? false
      : outputCardFace
        ? initialUiDefaults.ratio === 'Auto'
        : true
  );
  const autoAspect = lockedInputs?.aspectRatio ? false : autoAspectState;
  // 声明了默认档的模型(wan2-7 默认 4K,LQW-56)从它起步;其余照旧 1K,
  // 由 effectiveResolution 回落到模型档集合。
  const [resolution, setResolution] = useState<ResolutionTier>(
    () =>
      (initialTool.slug === VARIANT_TOOL_SLUG
        ? CREATE_MODEL_DECOR[effectiveSlug(selectedModels[0] ?? '')]?.variants
            ?.defaultResolution
        : undefined) ?? '1K'
  );
  /*
   * Mode / Format 组合状态(LQW-56)。跨模型共享、切模型不重置 —— 与 quality
   * 同一种夹取:卡面、价签、提交体都经 resolveVariantSelection,值对当前模型
   * 不合法(别家的档 / 组合没过闸)就落回该模型默认。undefined = 用默认。
   */
  const [variantMode, setVariantMode] = useState<string | undefined>(undefined);
  const [variantFormat, setVariantFormat] = useState<string | undefined>(
    undefined
  );
  /*
   * 初值取初始模型自己的 Quality 默认(LQW-230 / 257:z-image、gpt-image-1-5
   * 是 medium,gpt 系 low)。此前写死 'low',而 modelDefaultsRef 首跑跳过
   * (保刷新回来的草稿),没有草稿时首挂载就停在 Low。没有 Quality 段的模型
   * 有草稿由记忆水合覆盖;挂载时记忆恢复换了模型,由恢复 effect 落新模型默认。
   */
  const [quality, setQuality] = useState<string>(() => {
    if (isMultiModel) return 'low';
    const initial = models.find(
      (model) =>
        model.slug === effectiveSlug(selectedModels[0] ?? AUTO_FALLBACK_MODEL)
    );
    return resolveQualityDecor(initial?.extras?.quality)?.default ?? 'low';
  });
  const [outputFormat, setOutputFormat] = useState<string>('png');
  /**
   * Preset 状态存的是**端点枚举值**(`Standard V2` 这种),不是卡面文案 ——
   * 存文案就得在提交口再翻译一次。展示值由 presetLabel 查表得。
   */
  const [preset, setPreset] = useState<string>(UPSCALE_PRESET_OPTIONS[0].value);
  /**
   * 当前生效的 Preset 档表 = 活动字段表里那张 Preset 卡的 options(Topaz 面
   * 三档各一套,见 data.ts 的 branches)。`preset` 状态可能带着别档的值
   * (刚切档/旧快照),`effectivePreset` 把它收口到现档表首项 —— 卡面显示
   * 与提交体共用这个收口值,不许出现「显示 A、提交 B」。
   */
  const presetOptions = useMemo(() => {
    for (const field of fields) {
      if (
        field.kind === 'selectCard' &&
        field.title === 'Preset' &&
        field.options
      ) {
        return field.options;
      }
    }
    return null;
  }, [fields]);
  const effectivePreset = presetOptions
    ? presetOptions.some((option) => option.value === preset)
      ? preset
      : presetOptions[0].value
    : preset;
  const presetLabel = presetOptions
    ? (presetOptions.find((option) => option.value === effectivePreset)
        ?.label ?? presetOptions[0].label)
    : preset;
  const [autoPolish, setAutoPolish] = useState(false);
  /*
   * 端点没有对应字段的模型送过去会 422(qwen 基础款就没有扩写开关)。
   */
  const [negativePrompt, setNegativePrompt] = useState('');
  const [promptExtend, setPromptExtend] = useState(true);
  // Output 面按逐模型默认张数起步(seedream-5.0-pro / grok-image-2 = 2)。
  const [editableCount, setCount] = useState(() =>
    outputCardFace ? initialUiDefaults.count : (tool.count?.[0] ?? 1)
  );
  const count = lockedInputs?.imageCount ?? editableCount;
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // —— History 弹层:记录由哪个 field 触发('i2p' = Image to Prompt 模态选图)——
  // 参考图**不再**走这里(它有自己的 `Add visual references` 面板),留下的是
  // 上传槽(number)与 Image to Prompt 两种目标。
  const [historyTarget, setHistoryTarget] = useState<number | 'i2p' | null>(
    null
  );
  /**
   * `Add visual references` 面板当前页签;null = 面板关着。
   *
   * 所以这里是**一个**状态而不是两个开关 —— 两个开关表达不了「切页签」这个
   */
  const [refPicker, setRefPicker] = useState<ReferencePickerTab | null>(null);
  /** `From Brand Kit` 来源面板(与上面那个互斥,由打开时互相关掉保证)。 */
  const [brandKitOpen, setBrandKitOpen] = useState(false);
  /**
   * 图片类条目同步进 refs(与散图同一份列表),色值 / 字体 / 规则随提交体
   * `brandKit` 由表单层折进提示词。
   */
  const [brandKit, setBrandKit] = useState<{
    selection: BrandKitSelection;
    kit: BrandKitView;
  } | null>(null);
  const brandKitSubmission = useMemo(
    () =>
      brandKit && brandKitSelectionActive(brandKit.selection)
        ? resolveBrandKitSubmission(brandKit.selection, brandKit.kit)
        : null,
    [brandKit]
  );
  /** 参考图缩略格的放大镜预览(下标;null = 关)。 */
  const [refPreview, setRefPreview] = useState<number | null>(null);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);

  const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
  const [slotUploadErrors, setSlotUploadErrors] = useState<
    Record<number, string | null>
  >({});

  // —— 提示词工具(魔法棒增强 / Image to Prompt / 展开编辑器)——
  const [enhancing, setEnhancing] = useState(false);
  const [expandOpen, setExpandOpen] = useState(false);
  const [i2p, setI2p] = useState<ImageToPromptState>(I2P_CLOSED);
  /** enhance 后端答复「未配置」后置真:开关/魔法棒置灰,不再空转。 */
  const [promptToolsUnavailable, setPromptToolsUnavailable] = useState(
    !PROMPT_ASSISTANCE_AVAILABLE
  );
  /** 上次增强的产物 —— Auto Polish 提交前若 prompt 未改动就不再增强一遍。 */
  const lastEnhancedRef = useRef<string | null>(null);

  // —— 提交态 ——(在途占位卡 / 资产库刷新 / 幂等键归宿主,面板只管「正在交」)
  const [submitting, setSubmitting] = useState(false);

  const isAuto = !multi && selectedModels[0] === AUTO_MODEL_SLUG;
  // effectiveSelectedModels = Mode 档命中的路由覆盖后的选中集(无覆盖时
  // 就是 selectedModels 本身)。
  const activeModel =
    modelBySlug(effectiveSlug(effectiveSelectedModels[0])) ?? models[0];

  /** 本工具面的 prompt field 槽位(schema 里至多一个)。 */
  const promptFieldIndex = fields.findIndex((field) => field.kind === 'prompt');
  const promptValue = prompts[promptFieldIndex] ?? '';
  const setPromptValue = (value: string) =>
    setPrompts((prev) => ({ ...prev, [promptFieldIndex]: value }));
  /*
   * 用户实际写下的那段文本(多字段按提交体同款拼接)。价签预解析与提交体
   * 里的 autoModelPrompt 必须共用它 —— 两处选模只要看的输入不同,按钮上的
   * 分数就不是实扣的那个模型的价。
   */
  const authoredPrompt = useMemo(
    () => Object.values(prompts).filter(Boolean).join('\n\n'),
    [prompts]
  );

  const hasReferenceField = fields.some((field) => field.kind === 'reference');

  /**
   * Auto 的客户端预解析:与服务端 create-image:auto 同一选模函数、同一
   * 候选池(available 模型;带参考图时收窄到 i2i 池)。价签与提交时的
   * 参考图上限都从这里推 —— 否则按钮报 fallback 模型的价、服务端按 prompt
   * 实选模型扣费,两头对不上。池空(解析抛错)回落 undefined,由调用方
   * 按 fallback 模型兜底。
   */
  /*
   * 预算回落(2026-09-15 上线就绪度实测:见面礼 40 分,Auto 默认落 89 分的
   * nano-banana-2,新用户首单必被拒):余额不够预解析模型时,按买得起的模型
   * 报价与提交 —— 与服务端 create-image:auto 同一规则(每张预算 = 可用积分
   * ÷ 张数),报价即实扣。余额未加载(null)= 不回落,与引入前一致。
   */
  const availableCredits = appContext.credits?.availableCredits;
  const resolveAutoModel = (prompt: string, withRefs: boolean) => {
    try {
      const pool = models.filter(
        (model) =>
          model.available !== false && (!withRefs || model.i2i === true)
      );
      const perImage = tool.count ? Math.max(1, count) : 1;
      const budgetCredits =
        typeof availableCredits === 'number'
          ? Math.floor(availableCredits / perImage)
          : undefined;
      return modelBySlug(
        selectAutoImageModel(
          prompt,
          pool.map((model) => ({
            id: model.slug,
            live: true,
            uniquelyRoutable: true,
            credits: model.credits,
          })),
          { budgetCredits }
        )
      );
    } catch {
      return undefined;
    }
  };
  const autoPreviewModel = useMemo(
    () =>
      isAuto
        ? resolveAutoModel(authoredPrompt, hasReferenceField && refs.length > 0)
        : undefined,
    // resolveAutoModel 闭包随 models / 余额 / 张数变——依赖逐项表达。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isAuto,
      authoredPrompt,
      refs,
      models,
      hasReferenceField,
      availableCredits,
      count,
      tool.count,
    ]
  );

  /**
   * 选中池(Auto 已映射到实际模型),档位/比例/参考图上限都从这里推。
   * Auto 槽映射到**按当前 prompt 预解析出的那个模型**,而不是 AUTO_FALLBACK_MODEL:
   * 价签早就按预解析模型报价了(见下方 credits),档位却一直取 fallback(gemini,
   * 声明 1K/2K/4K),于是中文 prompt 实际路由到 qwen-image(只有 1K/2K)时,面板
   * 仍摆着 4K —— 选了也白选,方言按面积预算把它压回 2K。预解析失败(池空)才回落
   * fallback,与引入前一致。
   */
  const selectedPool = useMemo(() => {
    const picked = effectiveSelectedModels
      .map((slug) =>
        slug === AUTO_MODEL_SLUG && autoPreviewModel
          ? autoPreviewModel
          : modelBySlug(effectiveSlug(slug))
      )
      .filter((model): model is ImageModel => Boolean(model));
    return picked.length > 0 ? picked : [activeModel];
    // modelBySlug 闭包随 models 变——依赖以 models 表达。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSelectedModels, activeModel, models, autoPreviewModel]);

  /**
   * 参考图上限:单模型态取该模型的能力字段;multi-model 态取选中模型里最宽松的
   * 一档(实测:单模型 0/10+20MB,multi-model 0/16+50MB——聚合态放宽到并集上沿,
   * 超出部分由各模型适配器在下发时自行收窄)。
   */
  const refLimits = useMemo(() => {
    const totals = selectedPool
      .map((model) => model.refTotalMaxMb)
      .filter((value): value is number => typeof value === 'number');
    return {
      max: Math.max(...selectedPool.map((model) => model.refImagesMax)),
      maxMb: Math.max(...selectedPool.map((model) => model.refImageMaxMb)),
      totalMb: totals.length > 0 ? Math.max(...totals) : undefined,
    };
  }, [selectedPool]);

  /**
   * 某个模型自己的参考图上限(LQW-270):带参进场/模板/提案会**换模型**,
   * 参考图得按目标模型截,不能按换之前的 refLimits —— z-image 这类
   * refImagesMax=0 的模型会先把带来的参考图截空再切走。查不到目录行
   * (Auto 槽等)回落当前上限。
   */
  const refCapFor = (slug: string | undefined) =>
    (slug ? modelBySlug(slug)?.refImagesMax : undefined) ?? refLimits.max;

  /**
   * gpt-image-2 有,其余模型那两格是 `Images` / `Characters & Worlds`)。
   * multi 态取**交集** —— 选中池里只要有一个不支持,这一格就不该出,
   */
  const brandKitSource = useMemo(
    () =>
      selectedPool.length > 0 &&
      selectedPool.every((model) => model.brandKit === true),
    [selectedPool]
  );

  /** 切到不带 Brand Kit 的模型时,那个面板不能继续开着(入口都没了)。 */
  useEffect(() => {
    if (!brandKitSource) {
      setBrandKitOpen(false);
      setBrandKit(null);
    }
  }, [brandKitSource]);

  /**
   * 该模型的 defaultValues —— Auto Polish 开关、默认比例、默认张数)。
   * ref 跳过首跑:mount 时不覆盖 —— 刷新回来要保留持久化快照里用户上次的
   * 值(creation-memory 水合),模型默认只在「切换模型」这个动作上应用。
   * 自带参数的三条路(记忆恢复的模型 / handoff / Recreate 模板)在换模型前
   * 先把 ref 预标到目标模型,这里就会跳过 —— 否则它们灌进来的比例/张数会
   * 在下一帧被模型默认冲掉。
   */
  const modelDefaultsRef = useRef(activeModel?.slug);
  useEffect(() => {
    if (modelDefaultsRef.current === activeModel?.slug) return;
    modelDefaultsRef.current = activeModel?.slug;
    setAutoPolish(activeModel?.autoPolishDefault ?? false);
    // 切模型即回新模型自己的 Quality 默认(z-image=medium、gpt-image-2=low)。
    const nextQualityDecor = resolveQualityDecor(activeModel?.extras?.quality);
    if (nextQualityDecor) setQuality(nextQualityDecor.default);
    // 该模型 defaultValues)。
    const nextDefaultResolution =
      tool.slug === VARIANT_TOOL_SLUG && activeModel
        ? CREATE_MODEL_DECOR[activeModel.slug]?.variants?.defaultResolution
        : undefined;
    if (nextDefaultResolution) setResolution(nextDefaultResolution);
    if (outputCardFace && !multi) {
      const defaults = modelUiDefaults(selectedModels[0] ?? '');
      setAutoAspect(defaults.ratio === 'Auto');
      if (defaults.ratio !== 'Auto') setAspect(defaults.ratio);
      if (tool.count) {
        setCount(
          Math.min(defaults.count, countCapFor(selectedModels[0] ?? undefined))
        );
      }
    }
    // modelUiDefaults/countCapFor 是逐帧重建的纯查表闭包,不入依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeModel?.slug, activeModel?.autoPolishDefault]);

  const availableRatios = useMemo(
    () => (multi ? ratiosIntersection(selectedPool) : activeModel.ratios),
    [multi, selectedPool, activeModel]
  );
  const effectiveAspect: AspectRatio =
    lockedInputs?.aspectRatio ??
    (availableRatios.includes(aspect) ? aspect : '1:1');

  /**
   * [2K,4K]、5.0-lite=[2K,3K],徽章连续前缀表达不了带洞集合);未声明的
   * 回落徽章推导(向后兼容)。multi 态取全体交集(全序过滤),交集空 =
   * 不出 Resolution 段、各模型按各自默认跑。当前档不在集合时回落集合首
   * (不再恒 1K——4.5 根本没有 1K 档)。
   */
  const baseAvailableTiers = useMemo(() => {
    const tiersOf = (model: ImageModel): readonly ResolutionTier[] =>
      model.resolutionTiers ??
      (model.badges.includes('4K')
        ? (['1K', '2K', '4K'] as const)
        : model.badges.includes('3K')
          ? (['1K', '2K', '3K'] as const)
          : model.badges.includes('2K')
            ? (['1K', '2K'] as const)
            : (['1K'] as const));
    const lists = selectedPool.map(tiersOf);
    return RESOLUTION_TIERS.filter((tier) =>
      lists.every((list) => list.includes(tier))
    );
  }, [selectedPool]);
  /**
   * Mode / Format 组合(LQW-56):仅 create-image 单选态、且当前模型声明了
   * variants 时生效。可选组合 = 父条 + 目录里过闸挂上的影子条;提交目标、
   * 价签、分辨率门控都从这一份解析结果推,不许「卡面 A、提交 B」。
   */
  const variantDecor =
    tool.slug === VARIANT_TOOL_SLUG && !multi && !isAuto
      ? CREATE_MODEL_DECOR[activeModel.slug]?.variants
      : undefined;
  const variantSelection = useMemo(
    () =>
      variantDecor
        ? resolveVariantSelection(
            activeModel.slug,
            variantDecor,
            new Set([
              activeModel.slug,
              ...(activeModel.shadows ?? []).map((shadow) => shadow.slug),
            ]),
            variantMode,
            variantFormat
          )
        : null,
    [variantDecor, activeModel, variantMode, variantFormat]
  );
  /** 当前组合落在影子条上时的单价;父条组合 = undefined(走 activeModel.credits)。 */
  const variantCredits =
    variantSelection && variantSelection.targetId !== activeModel.slug
      ? activeModel.shadows?.find(
          (shadow) => shadow.slug === variantSelection.targetId
        )?.credits
      : undefined;

  /*
   * 分辨率门控随 Mode(wan2-7:Standard 只有 2K、4K 置灰;Pro 带参考图时 4K
   * 置灰)。档位照摆、置灰的不可选;选中档被置灰时落回第一个可选档,用户
   * 记着的档不改,门控解除后自动回来。
   */
  const tierGate =
    variantDecor && variantSelection?.mode
      ? variantDecor.tiersByMode?.[variantSelection.mode]
      : undefined;
  const availableTiers: readonly ResolutionTier[] =
    tierGate?.tiers ?? baseAvailableTiers;
  const disabledTiers: readonly ResolutionTier[] = tierGate
    ? [
        ...(tierGate.disabled ?? []),
        ...(hasReferenceField && refs.length > 0
          ? (tierGate.disabledWithRefs ?? [])
          : []),
      ]
    : [];
  const enabledTiers = availableTiers.filter(
    (tier) => !disabledTiers.includes(tier)
  );
  const showResolution = availableTiers.length > 1;
  const effectiveResolution: ResolutionTier = enabledTiers.includes(resolution)
    ? resolution
    : variantDecor?.defaultResolution &&
        enabledTiers.includes(variantDecor.defaultResolution)
      ? variantDecor.defaultResolution
      : (enabledTiers[0] ?? availableTiers[0] ?? '1K');

  /**
   * Output 扩展段(Quality/Format):仅单选态且模型声明 extras 时出现
   */
  const extras = !multi ? activeModel.extras : undefined;
  /**
   * Quality 档位随模型(gpt 系三档默认 Low;grok v2.0 只有 low|medium、
   * z-image 三档默认 medium)。quality 状态跨模型共享且切模型不重置,所以
   * **卡面显示与提交体都必须过 clampQuality** —— 带着别家的档切过来,
   * 不合法就落本模型默认,而不是把它原样送进端点(422)。
   */
  const qualityDecor = resolveQualityDecor(extras?.quality);
  const effectiveQuality = qualityDecor
    ? clampQuality(quality, qualityDecor)
    : quality;

  /**
   * 提交体里决定计价档的字段(LQW-220):分辨率档与 Quality。handleGenerate 的
   * baseInput 原样摊进这一份,价签拿同一份经 billingVariantOf 拼键(内核实扣调的
   * 是同一只)、creditsForVariant 取档 —— 面上写的档就是提交体送的档。
   * multi 交集为空时不发 tier(见 baseInput 注);Quality 仅在模型声明 extras 时随体。
   */
  const pricingInput: { resolutionTier?: string; quality?: string } = {
    ...(availableTiers.length > 0
      ? { resolutionTier: effectiveResolution.toLowerCase() }
      : {}),
    ...(qualityDecor ? { quality: effectiveQuality } : {}),
  };
  const pricingVariant = billingVariantOf(pricingInput);

  /**
   * 价签与内核扣费同源:multi 态按选中模型累加,单选态 = 所选模型现行价 × 数量。
   * 服务端按 formId 里的 canonicalModelId 取 model_price 实扣(accept.ts),与
   * 工具无关 —— 此前 8 个非 create-image 工具显示 data.ts 写死的 tool.credits,
   * 与实扣对不上(例:multi-view 标 8 分,选 lite 实扣 1 分/张)。
   * Auto 按预解析模型报价(服务端同一选模函数),张数按该模型 countMax 钳
   * (image-forms 的 cappedImageCount 同款)——报价即实扣。
   */
  const credits = useMemo(() => {
    const unitOf = (model: {
      credits: number;
      creditsByVariant?: Record<string, number>;
    }) => creditsForVariant(model, pricingVariant);
    if (multi) {
      // 各模型按各自的档累加(multi 态不送 Quality:分档模型落最贵档,同内核)。
      return selectedPool.reduce((sum, model) => sum + unitOf(model), 0);
    }
    const priced = (isAuto ? autoPreviewModel : undefined) ?? activeModel;
    const billable = tool.count ? Math.min(count, priced.countMax ?? count) : 1;
    // Mode / Format 组合落在影子条上时按影子自己的价(内核按提交的影子 id 实扣);
    // 父条按提交体的档取价(LQW-220 gpt-image-2 的 Quality 档)。
    const unitCredits = variantCredits ?? unitOf(priced);
    /*
     * `Create all angles` = anglePresets.length 个独立 job(见 handleGenerate
     * 的 submissions),按钮分数同步 ×N —— 服务端逐 job 按同一模型现行价
     * 实扣,总账 = 单价 ×N,报价即实扣。
     */
    const fanout =
      createAllChecked && tool.anglePresets ? tool.anglePresets.length : 1;
    return unitCredits * billable * fanout;
  }, [
    multi,
    selectedPool,
    tool,
    activeModel,
    count,
    isAuto,
    autoPreviewModel,
    createAllChecked,
    variantCredits,
    pricingVariant,
  ]);

  /**
   * 张数上限:工具级上限与选中池模型 countMax 的交集(flux-2 系端点无
   * num_images 字段,一次一张 → countMax=1)。超上限的既有值就地回落。
   */
  const countCap = useMemo(() => {
    const toolCap = tool.count?.[1] ?? 1;
    return Math.min(
      toolCap,
      ...selectedPool.map((model) => model.countMax ?? toolCap)
    );
  }, [tool, selectedPool]);
  useEffect(() => {
    setCount((value) => Math.min(value, countCap));
  }, [countCap]);

  /**
   * 定位方式是「找工具段、写它后面那一段」,不是「改最后一段」—— 后者在
   * 初始落点是**裸路由**(壳页直渲、还没补段)时会把工具段本身覆盖掉,
   * 跳出一个 `/suite/topaz-lab` 的死链。空 routeSlug 已无使用方(image-upscale
   * 真遇到就当没配路由段,不动 URL。
   *
   * 挂载期调用(记忆恢复 / handoff 进场)传 `{ mount: true }`(LQW-257):改写推到
   * Next 的 history 补丁装好之后,并保住 __NA / 路由树 —— 否则路由器的
   * canonicalUrl 还是初始段,下一次路由状态提交就把地址写回去(见
   * shared/lib/history-replace.ts 头注)。用户点选(选择器 / Recreate)补丁早已
   * 装好,同步改写。
   */
  const syncModelRoute = (slug: string, options?: { mount?: boolean }) => {
    if (!isWorkbench || !tool.hasModelRoute) return;
    const segment =
      slug === AUTO_MODEL_SLUG ? AUTO_MODEL_SLUG : modelBySlug(slug)?.routeSlug;
    if (!segment) return;
    const toolSlugAtCall = tool.slug;
    replaceUrlKeepingRouterState(
      () => {
        const parts = window.location.pathname.split('/');
        const toolAt = parts.lastIndexOf(toolSlugAtCall);
        if (toolAt < 0) return null;
        const next = [...parts.slice(0, toolAt + 1), segment];
        return next.join('/') + window.location.search;
      },
      { defer: options?.mount === true }
    );
  };

  /** 同 kind 字段的下标序 —— 持久化快照与运行时下标状态之间的映射桥。 */
  const indexesOfKind = (kind: string) =>
    fields.reduce<number[]>((acc, field, index) => {
      if (field.kind === kind) acc.push(index);
      return acc;
    }, []);
  /** 持久化闸:hydration 完成前不写 —— 否则首帧空 state 会覆盖已存记忆。 */
  const hydratedRef = useRef(false);
  /**
   * 模型记忆的落盘闸(LQW-257):挂载期的进场路(记忆恢复 / handoff)排了一次
   * 换模型,选中值还没落到它之前不写 modelByTool。挂载 effect 同帧按声明序跑,
   * 保存 effect 拿的是换模型之前的 selectedModels —— 不拦就先把默认段模型写进
   * 记忆,下一帧才写回,中间一旦重挂载(dev StrictMode 必然),记忆就被改成
   * 默认模型,下次裸进的落点跟着翻。null = 没有待落定的模型。闸只拦一次
   * (保存 effect 读到就清):换模型必然触发下一次提交,那一次照常写。
   */
  const pendingModelRef = useRef<string | null>(null);

  /**
   * 换 tool 定义 + replaceState 重写 URL 的工具/模型两段,组件树不卸载,
   * prompt/参考图/在途占位卡原地保留。此前是 <Link> 跨路由导航,还要过一跳
   * 无模型段壳页的 redirect(),Next 跟随 307 后拿不到合法 flight 载荷会降级
   * 成整页 MPA 导航 —— 用户看到的「切 tab 整页刷新」就是它。
   * 无 href 的装饰 tab 对(face-swap 的 Swap Face/Head)不换工具,只改视觉态。
   */
  const handleModeTab = (value: string) => {
    const tabField = fields.find((field) => field.kind === 'modeTabs');
    const option =
      tabField && tabField.kind === 'modeTabs'
        ? tabField.options.find((item) => item.value === value)
        : undefined;
    const targetSlug = option?.href?.split('/').filter(Boolean).pop();
    const target =
      targetSlug && targetSlug !== tool.slug
        ? toolBySlug(targetSlug)
        : undefined;
    /*
     * 聊天模式不跨面:面板挂的是一张 create-image 提案,提交走 PATCH 且服务端
     * 只认同一 tool 前缀的 formId —— 切到 variations 后每一单都必 400,是条
     * 有入口没出口的死路。跨面的交接归宿主(stashHandoff + 跳工具页),这里
     * 连视觉态都不切;无 href 的装饰 tab(不换工具)照旧。
     */
    if (target && !isWorkbench) return;
    setMode(value);
    if (!target) return;

    // 目标面的可用池(poolForTool 统一口径):i2i 类工具只认有 i2i 能力的
    // 模型——纯 t2i 模型(flux-2 系/recraft/z-image)在带源图的面里提交必败。
    const targetPool = poolForTool(target.slug);
    const inTargetPool = (slug: string) =>
      targetPool.some((model) => model.slug === slug);
    // 记忆模型已下架/在目标面不可用则弃用。聊天模式不读记忆:那是工具页的账。
    const remembered = isWorkbench ? loadToolModel(target.slug) : null;
    const rememberedValid =
      remembered && inTargetPool(remembered) ? remembered : null;
    // multi/auto 是 create-image 独有伪段:目标面不支持时坍缩成单选实模型,
    // 否则切过去再硬刷新 /suite/image-variations/multi-model 会 404。
    // (显式配置位;此前从 defaultModel===multi-model 推断,默认段改单选后失真。)
    const supportsPseudo = target.supportsPseudoModels === true;
    const fallbackSlug = (slug: string | undefined) =>
      slug && inTargetPool(slug)
        ? slug
        : (targetPool[0]?.slug ?? AUTO_FALLBACK_MODEL);
    let nextModels = selectedModels;
    let nextMulti = multi;
    if (!supportsPseudo && (multi || isAuto)) {
      nextModels = [
        rememberedValid ??
          fallbackSlug(effectiveSlug(selectedModels[0] ?? AUTO_FALLBACK_MODEL)),
      ];
      nextMulti = false;
      setMulti(false);
      setSelectedModels(nextModels);
    } else if (
      !multi &&
      rememberedValid &&
      rememberedValid !== selectedModels[0]
    ) {
      nextModels = [rememberedValid];
      setSelectedModels(nextModels);
    } else if (!multi && !inTargetPool(effectiveSlug(selectedModels[0]))) {
      // 当前模型在目标面没有对应能力(如 flux-2-pro 切进 variations):
      // 回落目标池首,不带着一个必然提交失败的选择过去。
      nextModels = [fallbackSlug(undefined)];
      setSelectedModels(nextModels);
    }
    // prompt 值显式迁到目标面的 prompt 槽位 —— 表单值按 field 下标存,
    // 不赌两面的 prompt 恰好同下标。
    const nextPromptIndex = target.fields.findIndex(
      (field) => field.kind === 'prompt'
    );
    if (nextPromptIndex !== promptFieldIndex) {
      setPrompts((prev) => {
        const next = { ...prev };
        if (promptFieldIndex >= 0) delete next[promptFieldIndex];
        if (nextPromptIndex >= 0 && promptValue) {
          next[nextPromptIndex] = promptValue;
        }
        return next;
      });
    }
    // 幂等键归宿主:切面由 onToolChange 回报,宿主在那一刻清键(见
    // ImageWorkbench)—— 跨工具复用会把重试幂等命中到另一个工具的提交上。
    setToolSlug(target.slug);

    // 直链/硬刷新时由 [model]/page.tsx 反向从 URL 段还原。聊天模式不碰 URL。
    if (!isWorkbench || !target.hasModelRoute) return;
    const targetModelBySlug = (slug: string) =>
      targetPool.find((model) => model.slug === slug);
    const segment = nextMulti
      ? MULTI_MODEL_SLUG
      : nextModels[0] === AUTO_MODEL_SLUG
        ? AUTO_MODEL_SLUG
        : targetModelBySlug(effectiveSlug(nextModels[0]))?.routeSlug;
    if (!segment) return;
    const parts = window.location.pathname.split('/');
    parts[parts.length - 2] = target.slug;
    parts[parts.length - 1] = segment;
    window.history.replaceState(
      null,
      '',
      parts.join('/') + window.location.search
    );
  };

  /*
   * 模型记忆恢复(mount 一次):裸进工具(壳页补的**默认段**)时恢复上次
   * ——直链其他模型段的显式意图不被覆盖。记忆模型已下架(不在池)则弃用。
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only 恢复
  useEffect(() => {
    if (!isWorkbench || !tool.hasModelRoute || multi) return;
    const current = selectedModels[0];
    if (current === AUTO_MODEL_SLUG) return;
    if (modelBySlug(current)?.routeSlug !== tool.defaultModel) return;
    // LQW-270 两道闸:① 有待消费的带参包裹 —— 进场意图是包裹说了算(同帧
    // 后面的 handoff effect 再按包裹定模型),记忆不能先把模型换走;② 已有
    // 落地 cookie —— 服务端壳页已按记忆跳过段,此时落在默认段就是显式意图
    // (直链 / 流转目标),这段只给「只有 localStorage」的老用户兜底。
    if (peekHandoff(tool.slug)) return;
    if (tool.slug === 'create-image' && hasCreateImageModelCookie()) return;
    const remembered = loadToolModel(tool.slug);
    if (!remembered || remembered === current || !inActivePool(remembered)) {
      return;
    }
    // 记忆恢复不是「用户切模型」:预标 ref,别让模型默认冲掉同一份记忆里
    // 随后水合进来的比例/张数/开关。
    modelDefaultsRef.current = remembered;
    pendingModelRef.current = remembered;
    setSelectedModels([remembered]);
    // 预标 ref 也跳过了 Quality 回默认:先落恢复后模型自己的默认档,下面的
    // 记忆水合里草稿有合法 quality 再覆盖(草稿优先,LQW-230)。
    const restoredQuality = resolveQualityDecor(
      modelBySlug(remembered)?.extras?.quality
    );
    if (restoredQuality) setQuality(restoredQuality.default);
    syncModelRoute(remembered, { mount: true });
  }, []);

  /*
   * 记忆水合(mount 一次):localStorage 的语义快照灌回运行时状态,刷新/关页
   * effect 之前**:两个 mount effect 同帧按声明序执行,handoff(用户显式的
   * 「带参跳转」意图)后跑覆盖记忆。非法档位值由 effectiveAspect/
   * effectiveResolution 的回落保护;SSR 无 localStorage,全部读写发生在
   * mount 后,不产生 hydration mismatch。
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only 水合
  useEffect(() => {
    // 聊天模式没有记忆可水合(也不落盘);hydratedRef 照样置真,闸只对工作台有意义。
    const snapshot = isWorkbench ? loadToolForm(tool.slug) : null;
    if (snapshot) {
      if (snapshot.prompt && promptFieldIndex >= 0) {
        setPromptValue(snapshot.prompt);
      }
      if (snapshot.aspect) setAspect(snapshot.aspect as AspectRatio);
      // 老快照(无此字段)不动初始值;有记录才恢复,Auto/具体比例都如实还原。
      // aspectGrid 面不吃记忆里的 autoAspect:那面的比例恒随体(修复前存过
      // autoAspect:true 的旧快照会把这条修复静默翻回去)。
      if (typeof snapshot.autoAspect === 'boolean' && !aspectGridField) {
        setAutoAspect(snapshot.autoAspect);
      }
      if (snapshot.resolution) {
        setResolution(snapshot.resolution as ResolutionTier);
      }
      // 老快照可能存 'auto'(三档化之前):不在档位集合里就不恢复,保持 low 默认。
      if (
        snapshot.quality &&
        (QUALITY_TIERS as readonly string[]).includes(snapshot.quality)
      ) {
        setQuality(snapshot.quality);
      }
      if (snapshot.outputFormat) setOutputFormat(snapshot.outputFormat);
      if (typeof snapshot.autoPolish === 'boolean') {
        setAutoPolish(snapshot.autoPolish);
      }
      if (snapshot.count && tool.count) {
        // 上限带模型 countMax(flux-2 系=1):否则快照里的 4 会越过
        // countCap 钳制,提交按 4 扣费、端点只出 1 张。
        setCount(
          Math.min(
            Math.max(snapshot.count, 1),
            countCapFor(effectiveSlug(selectedModels[0]))
          )
        );
      }
      if (snapshot.refs && snapshot.refs.length > 0) {
        setRefs(snapshot.refs.slice(0, refLimits.max));
      }
      // 只认三组档表里的端点值:0030 前存的是旧卡面文案('Standard v2' 这类),
      // 原样恢复会让卡上显示一个弹层里根本没有的档。跨档的值(如 precise 档
      // 恢复出 'Redefine')由 effectivePreset 收口到现档表首项。
      if (
        snapshot.preset &&
        ALL_UPSCALE_PRESET_VALUES.includes(snapshot.preset)
      ) {
        setPreset(snapshot.preset);
      }
      const restoreByKind = <T,>(
        kind: string,
        values: (T | null | undefined)[] | undefined,
        apply: (entries: Record<number, T>) => void
      ) => {
        if (!values) return;
        const slots = indexesOfKind(kind);
        const entries: Record<number, T> = {};
        values.forEach((value, position) => {
          const slot = slots[position];
          if (slot !== undefined && value !== null && value !== undefined) {
            entries[slot] = value;
          }
        });
        if (Object.keys(entries).length > 0) apply(entries);
      };
      restoreByKind<string>('upload', snapshot.uploads, (entries) =>
        setUploads((prev) => ({ ...prev, ...entries }))
      );
      restoreByKind<string>('segmented', snapshot.segments, (entries) =>
        setSegments((prev) => ({ ...prev, ...entries }))
      );
      restoreByKind<number>('slider', snapshot.sliders, (entries) =>
        setSliders((prev) => ({ ...prev, ...entries }))
      );
      restoreByKind<boolean>('checkbox', snapshot.checks, (entries) =>
        setChecks((prev) => ({ ...prev, ...entries }))
      );
    }
    hydratedRef.current = true;
  }, []);

  /*
   * 跨工具流转的入包消费(资产卡 Use ⌄ / 详情弹层动作列 stash 的 handoff):
   * mount 时取出并回填。takeHandoff 消费即删,StrictMode 双跑第二次拿 null,
   * 天然幂等;非法档位值由 effectiveAspect/effectiveResolution 的回落保护,
   * 不必在这里预校验。依赖数组刻意为空 —— 这是「进场时收一次包裹」,不是
   * 「跟着状态变化反复收」。
   */
  const consumeHandoff = (): boolean => {
    // 聊天模式不收包裹:sessionStorage 里的 handoff 是留给工具页的,这里吃掉
    // 等于把用户在别处点的「Use ⌄」偷走。
    if (!isWorkbench) return false;
    const handoff = takeHandoff(tool.slug);
    if (!handoff) return false;
    /*
     * 先定目标模型再算参考图上限(LQW-270):包裹指定且在池 → 用它;没指定、
     * 却带了参考图而当前模型不收参考图(z-image 的 refImagesMax=0)→ 换一个
     * 收参考图的模型(优先默认模型,不在池取池里第一个收的)。否则截空了才
     * 切模型,参考区落 0/N。
     */
    const sourceAsRef =
      !!handoff.source &&
      !fields.some((field) => field.kind === 'upload') &&
      fields.some((field) => field.kind === 'reference');
    const bringsRefs = (handoff.refs?.length ?? 0) > 0 || sourceAsRef;
    const pinnedModel =
      handoff.canonicalModelId && inActivePool(handoff.canonicalModelId)
        ? handoff.canonicalModelId
        : undefined;
    const refCapableFallback =
      !pinnedModel && bringsRefs && refLimits.max === 0
        ? [
            // DEFAULT_CREATE_MODEL 是路由段,按 routeSlug 反查池里的模型。
            activePool.find((model) => model.routeSlug === DEFAULT_CREATE_MODEL)
              ?.slug,
            ...activePool.map((model) => model.slug),
          ].find(
            (slug) =>
              !!slug &&
              inActivePool(slug) &&
              (modelBySlug(slug)?.refImagesMax ?? 0) > 0
          )
        : undefined;
    const targetModel = pinnedModel ?? refCapableFallback;
    const refCap = targetModel ? refCapFor(targetModel) : refLimits.max;
    if (handoff.refs && handoff.refs.length > 0) {
      const taken = handoff.refs.slice(0, refCap);
      setRefs(taken);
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
    if (handoff.prompt && promptFieldIndex >= 0) {
      setPromptValue(handoff.prompt);
    }
    if (handoff.source) {
      const uploadIndex = fields.findIndex((field) => field.kind === 'upload');
      if (uploadIndex >= 0) {
        setUploads((prev) => ({ ...prev, [uploadIndex]: handoff.source! }));
      } else if (sourceAsRef && refCap > 0) {
        // 没有 upload 槽的面(create-image)把源图当参考图收。
        setRefs((prev) =>
          prev.includes(handoff.source!)
            ? prev
            : [...prev, handoff.source!].slice(0, refCap)
        );
      }
    }
    // 带参流转指明了比例 = 用户要这个比例,同步清 Auto(互斥,同 Output 卡)。
    if (handoff.aspectRatio) {
      setAutoAspect(false);
      setAspect(handoff.aspectRatio as AspectRatio);
    }
    if (handoff.resolutionTier) {
      setResolution(handoff.resolutionTier.toUpperCase() as ResolutionTier);
    }
    // 流入的 quality 同样过三档集合(与记忆水合同一条闸,防 'auto' 复活)。
    if (
      handoff.quality &&
      (QUALITY_TIERS as readonly string[]).includes(handoff.quality)
    ) {
      setQuality(handoff.quality);
    }
    if (handoff.outputFormat) setOutputFormat(handoff.outputFormat);
    if (typeof handoff.autoPolish === 'boolean') {
      setAutoPolish(handoff.autoPolish);
    }
    if (handoff.imageCount && tool.count) {
      // 上限按 handoff 指定模型(或当前模型)的 countMax 钳制。
      setCount(
        Math.min(
          Math.max(handoff.imageCount, 1),
          countCapFor(
            handoff.canonicalModelId ?? effectiveSlug(selectedModels[0])
          )
        )
      );
    }
    // 模板/流转指定的模型:在**本面可用池**才吃(下架/无本面能力的模型
    // 静默保持当前选择)——t2i-only 模型装进 variations 会直链 404 且提交必败。
    if (targetModel) {
      setMulti(false);
      if (pinnedModel) {
        // 带参流转自带整套参数:预标 ref,模型默认不覆盖包裹里的比例/张数。
        modelDefaultsRef.current = targetModel;
      }
      // 只带参考图(Reference image)换到收参考图的模型:包裹没有别的参数,
      // 不预标 —— 模型默认照常落(Quality 回新模型自己的默认档),prompt 不动。
      // 与当前选中相同就不排闸:选中值不变,保存 effect 不会再跑来消费它。
      if (targetModel !== selectedModels[0]) {
        pendingModelRef.current = targetModel;
      }
      setSelectedModels([targetModel]);
      // 进场(挂载 effect)与同页事件两条路都走这里;推迟一拍对后者无害。
      syncModelRoute(targetModel, { mount: true });
    }
    // Recreate 一张影子条出的图(LQW-56):恢复 Mode / Format 组合。值对当前
    // 模型不合法时由 resolveVariantSelection 落回默认。
    if (handoff.mode) setVariantMode(handoff.mode);
    if (handoff.format) setVariantFormat(handoff.format);
    return true;
  };
  /*
   * 同页流转(LQW-210):面板已挂载时 stash 不会重挂组件,mount-only 的消费
   * 永远等不到;stashHandoff 发 HANDOFF_EVENT,这里按最新一次渲染的闭包再收一次。
   * 就地收下后 preventDefault:告诉 stash 方「已落位,别再导航」—— 导航到别的
   * 路由段会让 Next 重挂工作台(整页加载后首次跨模型必发生),包裹已被收走,
   * 重挂出来的面板就是全默认(LQW-210 二次)。
   */
  const consumeHandoffRef = useRef(consumeHandoff);
  consumeHandoffRef.current = consumeHandoff;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only 消费
  useEffect(() => {
    consumeHandoffRef.current();
    const onHandoff = (event: Event) => {
      if (consumeHandoffRef.current()) event.preventDefault();
    };
    window.addEventListener(HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(HANDOFF_EVENT, onHandoff);
  }, []);

  /*
   * 提案表单值水合(聊天模式的进场包裹;工作台不传)。形状 = 工作台提交体
   * (config/tools/image-forms.ts 的 WorkbenchImageInput):这是「卡上那单的
   * handoff 之后:同帧按声明序执行,真给了 initialInput 就以它为准(工作台
   * 那两条进场路在聊天模式本就关着)。落位写法与 handoff / applyTemplate 同一套
   * (比例清 Auto、张数按模型 countMax 钳、quality 过三档闸)。
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only 水合
  useEffect(() => {
    if (!initialInput) return;
    const input = initialInput;
    const str = (key: string) =>
      typeof input[key] === 'string' ? (input[key] as string) : undefined;
    const bool = (key: string) =>
      typeof input[key] === 'boolean' ? (input[key] as boolean) : undefined;
    const num = (key: string) =>
      typeof input[key] === 'number' && Number.isFinite(input[key] as number)
        ? (input[key] as number)
        : undefined;
    const urls = (key: string) =>
      Array.isArray(input[key])
        ? (input[key] as unknown[]).filter(
            (item): item is string => typeof item === 'string' && item !== ''
          )
        : undefined;

    // 模型先落:张数上限、参考图上限都按它算;不在本面可用池的静默保持当前。
    // 影子条 id(LQW-56)换回父条,组合落进 Mode / Format 状态。
    const rawModelId = str('canonicalModelId');
    const variantOrigin = rawModelId ? variantParentOf(rawModelId) : undefined;
    const modelId = variantOrigin?.parentId ?? rawModelId;
    if (variantOrigin?.mode) setVariantMode(variantOrigin.mode);
    if (variantOrigin?.format) setVariantFormat(variantOrigin.format);
    const targetModel =
      modelId && inActivePool(modelId)
        ? modelId
        : effectiveSlug(selectedModels[0]);
    if (modelId && inActivePool(modelId)) {
      setMulti(false);
      // 整套参数随体:预标 ref,模型默认不覆盖下面灌进来的比例/张数/开关。
      modelDefaultsRef.current = modelId;
      setSelectedModels([modelId]);
    }

    const prompt = str('prompt');
    if (prompt && promptFieldIndex >= 0) setPromptValue(prompt);

    const aspectRatio = str('aspectRatio');
    if (aspectRatio) {
      setAutoAspect(false);
      setAspect(aspectRatio as AspectRatio);
    } else if (
      outputCardFace &&
      (modelBySlug(targetModel)?.ratios ?? []).includes('Auto')
    ) {
      // 提交体不带 aspectRatio = 当时选的是 Auto(仅 ratios 里真有 Auto 档的
      // 模型才可能),如实还原;其余模型缺省保持模型默认比例。
      setAutoAspect(true);
    }
    const resolutionTier = str('resolutionTier');
    if (resolutionTier) {
      setResolution(resolutionTier.toUpperCase() as ResolutionTier);
    }
    const quality = str('quality');
    if (quality && (QUALITY_TIERS as readonly string[]).includes(quality)) {
      setQuality(quality);
    }
    const outputFormat = str('outputFormat');
    if (outputFormat) setOutputFormat(outputFormat);
    // 提交体键名是 autoEnhancePrompt;autoPolish 是 handoff/模板那边的叫法,两个都认。
    const autoPolishValue = bool('autoEnhancePrompt') ?? bool('autoPolish');
    if (typeof autoPolishValue === 'boolean') setAutoPolish(autoPolishValue);
    const negative = str('negativePrompt');
    if (negative) setNegativePrompt(negative);
    const extend = bool('promptExtend');
    if (typeof extend === 'boolean') setPromptExtend(extend);
    const imageCount = num('imageCount');
    if (imageCount && tool.count) {
      setCount(
        Math.min(Math.max(Math.floor(imageCount), 1), countCapFor(targetModel))
      );
    }

    /*
     * 图片:visualReferences 是参考图;imageUrls = 源图 + 参考图(source-images.ts
     * 「顺序即语义」)。没有 visualReferences 时 imageUrls 整体当参考图收
     * (create-image 没有 upload 槽,两者本就相等);多出来的头几张按 upload
     * 槽序落位(image-variations 这类带源图的面)。
     */
    const visualReferences = urls('visualReferences');
    const imageUrls = urls('imageUrls') ?? [];
    const refsIn = visualReferences ?? imageUrls;
    const sourcesIn = visualReferences
      ? imageUrls.filter((url) => !visualReferences.includes(url))
      : [];
    if (sourcesIn.length > 0) {
      const slots = indexesOfKind('upload');
      const entries: Record<number, string> = {};
      sourcesIn.forEach((url, position) => {
        const slot = slots[position];
        if (slot !== undefined) entries[slot] = url;
      });
      if (Object.keys(entries).length > 0) {
        setUploads((prev) => ({ ...prev, ...entries }));
      }
    }
    if (refsIn.length > 0 && hasReferenceField) {
      setRefs(refsIn.slice(0, refCapFor(targetModel)));
    }
  }, []);

  /**
   * 2026-08-12 实况:prompt/模型/比例/张数全套接管,右栏留在 Templates
   * 视图。与 handoff 不同,这是同组件树内的直灌,不跨页。
   */
  const applyTemplate = (preset: CreationTemplatePreset) => {
    if (preset.prompt && promptFieldIndex >= 0) setPromptValue(preset.prompt);
    if (preset.refs?.length) {
      setRefs(
        preset.refs.slice(
          0,
          preset.canonicalModelId && inActivePool(preset.canonicalModelId)
            ? refCapFor(preset.canonicalModelId)
            : refLimits.max
        )
      );
    }
    // 与 Output 卡选具体比例同一对互斥写法:不清 Auto 的话,面板照旧显示
    if (preset.aspectRatio) {
      setAutoAspect(false);
      setAspect(preset.aspectRatio);
    }
    if (preset.resolutionTier) setResolution(preset.resolutionTier);
    if (typeof preset.autoPolish === 'boolean') {
      setAutoPolish(preset.autoPolish);
    }
    if (preset.imageCount && tool.count) {
      setCount(
        Math.min(
          Math.max(preset.imageCount, 1),
          countCapFor(
            preset.canonicalModelId ?? effectiveSlug(selectedModels[0])
          )
        )
      );
    }
    if (preset.canonicalModelId && inActivePool(preset.canonicalModelId)) {
      setMulti(false);
      // 模板是整套配方接管:预标 ref,模型默认不覆盖配方里的比例/张数。
      modelDefaultsRef.current = preset.canonicalModelId;
      setSelectedModels([preset.canonicalModelId]);
      syncModelRoute(preset.canonicalModelId);
    }
  };
  // 右栏 Templates 的 Recreate 住在宿主那边,靠句柄直灌(不经 props 绕一圈状态)。
  useImperativeHandle(panelRef, () => ({ applyTemplate }));

  /*
   * 记忆落盘(300ms debounce):把当前面板的语义快照写 localStorage。
   * hydratedRef 闸挡掉水合完成前的首帧(否则空值覆盖已存记忆);切面后
   * tool.slug 变化,快照自然写进新面的键(与 UI 呈现一致)。聊天模式不落盘:
   * 那是一单提案的临时改动,写进工具页的记忆会在用户下次进面时莫名冒出来。
   */
  useEffect(() => {
    if (!isWorkbench || !hydratedRef.current) return;
    const timer = window.setTimeout(() => {
      saveToolForm(tool.slug, {
        prompt: promptValue,
        aspect,
        autoAspect,
        resolution,
        quality,
        outputFormat,
        autoPolish,
        count,
        refs,
        uploads: indexesOfKind('upload').map((slot) => uploads[slot] ?? null),
        segments: indexesOfKind('segmented').map((slot) => segments[slot]),
        sliders: indexesOfKind('slider').map((slot) => sliders[slot]),
        checks: indexesOfKind('checkbox').map((slot) => checks[slot]),
        preset,
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // indexesOfKind 是 fields 的纯派生,以 fields 表达依赖(逐模型覆盖的面上
    // 换模型 = 换字段表,下标序跟着变)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    fields,
    promptValue,
    aspect,
    autoAspect,
    resolution,
    quality,
    outputFormat,
    autoPolish,
    count,
    refs,
    uploads,
    segments,
    sliders,
    checks,
    preset,
  ]);

  /*
   * 切换/下次进面时恢复。auto/multi 伪态不记 —— 记忆语义是「上次用的
   * 具体模型」。
   */
  useEffect(() => {
    if (!isWorkbench || multi) return;
    const slug = selectedModels[0];
    if (!slug || slug === AUTO_MODEL_SLUG) return;
    const selected = modelBySlug(slug);
    if (!selected) return;
    // 进场路排的模型还没落定:这一帧的 selectedModels 是换模型之前的旧值,不写。
    // 闸只拦一次:下一次提交里 selectedModels 已是排好的模型,照常写。
    if (pendingModelRef.current !== null) {
      const pending = pendingModelRef.current;
      pendingModelRef.current = null;
      if (pending !== slug) return;
    }
    saveToolModel(tool.slug, slug, selected.routeSlug);
    // modelBySlug 闭包随 models 变——依赖以 models 表达。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool.slug, multi, selectedModels, models]);

  /**
   * 调 /api/prompt/enhance,成功返回增强文本;失败返回 null 并把「未配置」
   * 记账(置灰入口)。魔法棒与 Auto Polish 共用 —— 同一后端同一形态。
   */
  const callEnhance = async (text: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/prompt/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          ...(refs.length > 0 ? { imageUrls: refs.slice(0, 4) } : {}),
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
    if (!current || enhancing) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setEnhancing(true);
    const text = await callEnhance(current);
    setEnhancing(false);
    if (text) {
      lastEnhancedRef.current = text;
      setPromptValue(text);
    }
  };

  /** Image to Prompt:对选中图跑 /api/prompt/from-image,结果进右栏。 */
  const runImageToPrompt = async (imageUrl: string) => {
    setI2p((prev) => ({
      ...prev,
      image: imageUrl,
      text: null,
      loading: true,
      error: null,
    }));
    try {
      const res = await fetch('/api/prompt/from-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl }),
      });
      const payload: unknown = await res.json();
      const ok = PromptTextEnvelope.safeParse(payload);
      if (ok.success) {
        setI2p((prev) => ({
          ...prev,
          loading: false,
          text: ok.data.data.text,
        }));
        return;
      }
      const err = ErrorEnvelope.safeParse(payload);
      if (err.success && err.data.error.code === 'unauthenticated') {
        setIsShowSignModal(true);
      }
      const details = err.success
        ? (err.data.error.details as { reason?: string } | undefined)
        : undefined;
      setI2p((prev) => ({
        ...prev,
        loading: false,
        error:
          details?.reason === 'unconfigured'
            ? 'This feature is not available yet.'
            : "Couldn't read this image — please try another.",
      }));
    } catch {
      setI2p((prev) => ({
        ...prev,
        loading: false,
        error: "Couldn't read this image — please try another.",
      }));
    }
  };

  /** Image to Prompt 模态内上传:落桶(计入上传历史)后立即读图。 */
  const i2pUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    setI2p((prev) => ({ ...prev, uploading: true, error: null }));
    try {
      const form = new FormData();
      form.append('files', files[0]);
      form.append('history', '1');
      const res = onUploadFile
        ? null
        : await fetch('/api/storage/upload-image', {
            method: 'POST',
            body: form,
          });
      const payload = (
        onUploadFile
          ? { data: { urls: [await onUploadFile(form.get('files') as File)] } }
          : await res!.json()
      ) as { data?: { urls?: string[] } };
      const url = payload.data?.urls?.[0];
      setI2p((prev) => ({ ...prev, uploading: false }));
      if (!url) {
        setI2p((prev) => ({
          ...prev,
          error: 'Upload failed — please try another image.',
        }));
        return;
      }
      void runImageToPrompt(url);
    } catch {
      setI2p((prev) => ({
        ...prev,
        uploading: false,
        error: 'Upload failed — please try another image.',
      }));
    }
  };

  /**
   * 上传槽直传:落桶(计入上传历史,与选图弹层的上传格同一语义)后装进
   * 目标槽。失败给槽位错误文案,不清既有值。未登录先弹登录(与生成一致)。
   */
  /**
   * onChange 里的 snapToClosestAspectRatio:在十档数值里取 |ratio-档值|
   * 最小者 —— 传一张竖图,比例格当场从 16:9 跳到 3:4)。只在有 aspectGrid
   * 的面(multi-view)生效;档表读字段 options,不另抄常量。
   */
  const snapAspectToImage = (url: string) => {
    const field = fields.find(
      (
        item
      ): item is Extract<(typeof fields)[number], { kind: 'aspectGrid' }> =>
        item.kind === 'aspectGrid'
    );
    if (!field) return;
    const probe = new window.Image();
    probe.onload = () => {
      if (!probe.naturalWidth || !probe.naturalHeight) return;
      const ratio = probe.naturalWidth / probe.naturalHeight;
      let best: AspectRatio | null = null;
      let bestDelta = Infinity;
      for (const option of field.options) {
        const [w, h] = option.split(':').map(Number);
        if (!w || !h) continue;
        const delta = Math.abs(ratio - w / h);
        if (delta < bestDelta) {
          bestDelta = delta;
          best = option;
        }
      }
      setAutoAspect(false);
      setAspect(best ?? '16:9');
    };
    probe.src = url;
  };

  /**
   * 质量先降、再缩边,压进限内为止。HEIC 在 Chrome/Firefox 解不出位图,
   * createImageBitmap 抛错 → 返回 null,由调用方给诚实的失败文案。
   */
  const compressImageToSize = async (
    file: File,
    maxBytes: number
  ): Promise<File | null> => {
    try {
      const bitmap = await createImageBitmap(file);
      let scale = 1;
      let quality = 0.9;
      for (let attempt = 0; attempt < 8; attempt++) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', quality)
        );
        if (blob && blob.size <= maxBytes) {
          return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', {
            type: 'image/jpeg',
          });
        }
        if (quality > 0.6) quality -= 0.15;
        else scale *= 0.75;
      }
      return null;
    } catch {
      return null;
    }
  };

  /**
   * 弹 AlertDialog 而不是直接拒;确认后压到限内再传)。
   */
  const [oversizeUpload, setOversizeUpload] = useState<{
    slot: number;
    file: File;
    limitMb: number;
  } | null>(null);

  const performSlotUpload = async (slot: number, file: File) => {
    setUploadingSlot(slot);
    setSlotUploadErrors((prev) => ({ ...prev, [slot]: null }));
    try {
      const form = new FormData();
      form.append('files', file);
      form.append('history', '1');
      const res = onUploadFile
        ? null
        : await fetch('/api/storage/upload-image', {
            method: 'POST',
            body: form,
          });
      const payload = (
        onUploadFile
          ? { data: { urls: [await onUploadFile(form.get('files') as File)] } }
          : await res!.json()
      ) as {
        data?: { urls?: string[] };
        message?: string;
      };
      const url = payload.data?.urls?.[0];
      if (!url) {
        // 后端信封带 message(如 `File x.gif is not an image`)就把真话
        // 透出来,读不到再退笼统文案 —— 别把所有失败都说成同一句。
        const serverMessage =
          payload.message && payload.message !== 'ok' ? payload.message : null;
        setSlotUploadErrors((prev) => ({
          ...prev,
          [slot]: serverMessage ?? 'Upload failed — please try another image.',
        }));
        return;
      }
      setUploads((prev) => ({ ...prev, [slot]: url }));
      snapAspectToImage(url);
    } catch {
      setSlotUploadErrors((prev) => ({
        ...prev,
        [slot]: 'Upload failed — please try another image.',
      }));
    } finally {
      setUploadingSlot(null);
    }
  };

  const uploadToSlot = async (slot: number, files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    const file = files[0];
    const field = fields[slot];
    if (field?.kind === 'upload') {
      /*
       * 选择器层的白名单再兜一道(拖放不走 accept):扩展名/或 MIME 子型
       */
      const acceptList = (field.accept ?? IMAGE_UPLOAD_ACCEPT)
        .split(',')
        .map((item) => item.trim().replace(/^\./, '').toLowerCase())
        .filter(Boolean);
      const ext = (file.name.split('.').pop() ?? '').toLowerCase();
      const mimeSub = file.type.split('/')[1]?.toLowerCase() ?? '';
      if (
        acceptList.length > 0 &&
        !acceptList.includes(ext) &&
        !acceptList.includes(mimeSub)
      ) {
        setSlotUploadErrors((prev) => ({
          ...prev,
          [slot]: `Image not supported: use ${acceptList
            .map((item) => item.toUpperCase())
            .join('/')}.`,
        }));
        return;
      }
      // 体积闸(登记了 maxSizeMb 的面):超限先问一句要不要自动压缩,
      if (field.maxSizeMb && file.size > field.maxSizeMb * 1024 * 1024) {
        setOversizeUpload({ slot, file, limitMb: field.maxSizeMb });
        return;
      }
    }
    await performSlotUpload(slot, file);
  };

  /**
   * —— 不设闸的话,无图提交会走 i2i 端点缺 image_url,受理扣费后在供应商
   * 侧失败退款,白折腾一趟。UI 置灰 + handleGenerate 早退双保险。
   *
   * change-background 的第二槽(背景参考图)本就是选填,却和主图一起算进
   * Generate 一直是灰的,整个面根本提交不出去。
   */
  const missingSourceUpload = fields.some(
    (field, index) =>
      field.kind === 'upload' && !field.optional && !uploads[index]
  );

  /**
   * 与 prompt 并卡的可选上传槽:那一卡是「新背景**打哪来**」,图和文字是
   * 同一件事的两种给法,**至少给一种**。
   *
   * 用户能提交一单「换背景,但没说换成什么」,钱照扣。
   */
  const missingPairedSource = fields.some((field, index) => {
    if (field.kind !== 'upload' || !field.withPrompt) return false;
    const paired = fields[index + 1];
    if (paired?.kind !== 'prompt') return false;
    const promptFilled = (prompts[index + 1] ?? '').trim().length > 0;
    return !uploads[index] && !promptFilled;
  });

  /**
   * Image Upscale 面的控件值 → 提交体的 `upscale` 节。
   *
   * 按区块标题认字段,与本文件既有的 `field.title === 'Output' / 'Preset'`
   * 判定同款(声明式 schema 没有独立的语义 id,标题就是那个 id)。其余八面
   * 恒返回 undefined —— 不给不认识这些键的表单送未知字段。
   */
  const collectUpscaleParams = (): Record<string, unknown> | undefined => {
    if (tool.slug !== 'image-upscale') return undefined;
    const detailKeys: Record<string, string> = {
      Creativity: 'creativity',
      Texture: 'texture',
      Sharpen: 'sharpen',
      Denoise: 'denoise',
      'Fix compression': 'fixCompression',
      Strength: 'strength',
    };
    /** 开关按 label 认(Auto prompt 与 Face enhancement 不能串值)。 */
    const switchKeys: Record<string, string> = {
      'Face enhancement': 'faceEnhancement',
    };
    /** 开关展开项(Face enhancement 打开后的两杆)。 */
    const revealKeys: Record<string, string> = {
      'Face strength': 'faceEnhancementStrength',
      'Face creativity': 'faceEnhancementCreativity',
    };
    const out: Record<string, unknown> = {};
    fields.forEach((field, index) => {
      if (field.kind === 'segmented') {
        const value = segments[index] ?? field.value;
        if (field.title === 'Choose an upscale mode') out.mode = value;
        if (field.title === 'Version') out.version = value;
        return;
      }
      if (field.kind === 'slider' && field.title === 'Upscale factor') {
        out.factor = sliders[index] ?? field.value;
        return;
      }
      if (
        field.kind === 'slider' &&
        field.title === 'Choose an enhancement level'
      ) {
        out.enhancementLevel = sliders[index] ?? field.value;
        return;
      }
      if (field.kind === 'selectCard' && field.title === 'Preset') {
        // 收口值(见 effectivePreset 头注):切档后残留的别档 preset 不下发。
        out.preset = effectivePreset;
        return;
      }
      if (field.kind !== 'advanced') return;
      (field.fields ?? []).forEach((child, childIndex) => {
        // 与渲染处同一套下标约定,见该 case 的头注。
        const slot = nestedSlot(index, childIndex);
        if (child.kind === 'prompt') {
          // Auto prompt 开关住在与提示词同槽位的 checks 里。
          if (child.autoPrompt) out.autoPrompt = checks[slot] ?? false;
          return;
        }
        if (child.kind === 'slider') {
          const key = detailKeys[child.title];
          if (key) out[key] = sliders[slot] ?? child.value;
          return;
        }
        if (child.kind === 'segmented' && child.title === 'Subject detection') {
          out.subjectDetection = segments[slot] ?? child.value;
          return;
        }
        if (child.kind === 'switch') {
          const key = switchKeys[child.label];
          if (!key) return;
          const on = checks[slot] ?? child.value;
          out[key] = on;
          // 展开项只在开关打开时随体(关着时它们在面上也不存在)。
          if (!on) return;
          (child.reveals ?? []).forEach((reveal, revealIndex) => {
            if (reveal.kind !== 'slider') return;
            const revealKey = revealKeys[reveal.title];
            if (revealKey) {
              out[revealKey] =
                sliders[revealSlot(slot, revealIndex)] ?? reveal.value;
            }
          });
        }
      });
    });
    return Object.keys(out).length > 0 ? out : undefined;
  };

  /** 折叠区里声明了 autoPrompt 的提示词,其开关是否打开(见 types.ts)。 */
  const autoPromptOn = (): boolean =>
    fields.some(
      (field, index) =>
        field.kind === 'advanced' &&
        (field.fields ?? []).some(
          (child, childIndex) =>
            child.kind === 'prompt' &&
            Boolean(child.autoPrompt) &&
            (checks[nestedSlot(index, childIndex)] ?? false)
        )
    );

  /**
   * 带 branches 的 segmented 切档:写入新档值,并清掉**静态表之后**的全部
   * 表单状态(分支字段本体 + 它们 advanced 折叠区的子槽位 ≥(baseLen+1)×100)。
   * 静态字段(上传图/倍率)的下标 < baseLen,原地保留。
   */
  const changeBranchSegment = (index: number, value: string) => {
    const baseLen = baseFields.length;
    const wipe = <T,>(prev: Record<number, T>): Record<number, T> => {
      const next: Record<number, T> = {};
      for (const key of Object.keys(prev)) {
        const slot = Number(key);
        if (slot < baseLen) next[slot] = prev[slot];
      }
      return next;
    };
    const control = baseFields[index];
    if (control?.kind !== 'segmented' || !control.carryAcrossBranches) {
      setSegments((prev) => ({ ...wipe(prev), [index]: value }));
      setSliders(wipe);
      setChecks(wipe);
      setPrompts(wipe);
      setUploads(wipe);
      return;
    }

    /*
     * 跨档保值(carryAcrossBranches,见 types.ts):旧档里显式设过的值按
     * 「种类 + 标题」记进 branchMemo;进档重设(resetOnEnter)的标题抹掉;
     * 新档同名控件用记忆回灌,其余仍回落默认。
     */
    const memo = branchMemo.current;
    const tables: Record<CarryTable, Record<number, unknown>> = {
      sliders,
      checks,
      prompts,
      segments,
    };
    for (const entry of carrySlotsOf(fields, baseLen)) {
      const current = tables[entry.table][entry.slot];
      if (current !== undefined) memo[entry.key] = current;
    }
    for (const title of control.resetOnEnter?.[value] ?? []) {
      for (const kind of ['prompt', 'slider', 'segmented', 'switch']) {
        delete memo[`${kind}:${title}`];
      }
    }
    const nextSegments = { ...wipe(segments), [index]: value };
    const nextFields = branchedFields(baseFields, nextSegments);
    const carried: Record<CarryTable, Record<number, unknown>> = {
      sliders: {},
      checks: {},
      prompts: {},
      segments: {},
    };
    for (const entry of carrySlotsOf(nextFields, baseLen)) {
      if (entry.key in memo) carried[entry.table][entry.slot] = memo[entry.key];
    }

    // Preset 三档选项不同,不跨档搬值:按档各记各的,没记过的回落该档表首项。
    const previousTier = segments[index] ?? control.value;
    presetMemo.current[previousTier] = effectivePreset;
    const nextPresetField = nextFields.find(
      (field) => field.kind === 'selectCard' && field.title === 'Preset'
    );
    const nextPreset =
      presetMemo.current[value] ??
      (nextPresetField?.kind === 'selectCard'
        ? nextPresetField.options?.[0]?.value
        : undefined);
    if (nextPreset !== undefined) setPreset(nextPreset);

    setSegments({
      ...nextSegments,
      ...(carried.segments as Record<number, string>),
    });
    setSliders((prev) => ({
      ...wipe(prev),
      ...(carried.sliders as Record<number, number>),
    }));
    setChecks((prev) => ({
      ...wipe(prev),
      ...(carried.checks as Record<number, boolean>),
    }));
    setPrompts((prev) => ({
      ...wipe(prev),
      ...(carried.prompts as Record<number, string>),
    }));
    setUploads(wipe);
  };

  /**
   * Camera Angle Control 面的控件值 → 提交给模型的指令。
   *
   * 这一面**没有 prompt 输入框**:两根转角杆、Camera Type、Mode、
   * Create all angles 就是全部输入(按区块标题认字段,与
   * 不变)。Mode 走 submitModelByMode 选路由、Create all angles 走
   * anglePresets 扇出,均不进这句指令。
   */
  /**
   * 单条机位 → 一句英文指令(纯函数:`Create all angles` 的 11 条预设与
   * 手动控件走同一个措辞出口,预设批不会与单发批说两种话)。cameraMove
   * 只有预设表里的 "backward" 一种;cameraType 用 segment 词表 wide/close。
   */
  const cameraAngleInstructionFor = (preset: {
    angleX: number;
    angleY: number;
    cameraType?: string;
    cameraMove?: string;
  }): string => {
    const moves: string[] = [];
    if (preset.angleX !== 0) {
      moves.push(
        `orbit the camera ${Math.abs(preset.angleX)}° to the ${
          preset.angleX > 0 ? 'right' : 'left'
        }`
      );
    }
    if (preset.angleY !== 0) {
      moves.push(
        `${preset.angleY > 0 ? 'raise' : 'lower'} the camera ${Math.abs(
          preset.angleY
        )}° for a ${preset.angleY > 0 ? 'high' : 'low'} angle`
      );
    }
    if (preset.cameraMove === 'backward') {
      moves.push(
        'dolly the camera straight back so the subject sits further away in a wider view'
      );
    }
    if (preset.cameraType === 'wide') {
      moves.push(
        'shoot it on a wide-angle lens for an expansive field of view'
      );
    }
    if (preset.cameraType === 'close') {
      moves.push('move in for a tight close-up on the subject');
    }
    /*
     * 所有控件都停在默认时仍得给模型一句话干活 —— 否则又回到「空指令出
     * 复制品」。
     */
    const framing =
      moves.length > 0
        ? moves.join(' and ')
        : 'shift the camera to a noticeably different position while keeping the same framing';
    return (
      `Re-shoot this exact scene from a new camera angle: ${framing}.` +
      ' Keep the subject, outfit, lighting, colours and background identical — only the camera moves.'
    );
  };

  /** 当前控件值(两根杆 + Camera Type)收拢成一条机位。 */
  const currentCameraPreset = (): {
    angleX: number;
    angleY: number;
    cameraType?: string;
  } => {
    let angleX = 0;
    let angleY = 0;
    let cameraType: string | undefined;
    fields.forEach((field, index) => {
      if (field.kind === 'slider') {
        const deg = sliders[index] ?? field.value;
        if (field.title === 'Rotate Right-Left') angleX = deg;
        if (field.title === 'Rotate Up-Down') angleY = deg;
        return;
      }
      if (field.kind === 'segmented' && field.title === 'Camera Type') {
        cameraType = segments[index] ?? field.value;
      }
    });
    return { angleX, angleY, cameraType };
  };

  const cameraAngleInstruction = (): string | undefined => {
    if (tool.slug !== 'camera-angle-control') return undefined;
    return cameraAngleInstructionFor(currentCameraPreset());
  };

  const buildDraftInput = (
    slug: string,
    prompt: string,
    autoSubmitModel?: ImageModel
  ) => {
    const sourceImages = collectSourceImages(fields, uploads);
    const withRefs = hasReferenceField && refs.length > 0;
    const upscaleParams = collectUpscaleParams();
    // capability 不再由前端定:总线按注册表 resolve(带图=i2i)统一裁,
    // 见 src/config/tools/image-forms.ts。
    const baseInput = {
      tool: tool.slug,
      prompt,
      /*
       * Auto Polish 时 prompt 已被改写成英文,拿它选模会让服务端选出与
       * 价签不同的模型(实扣可达报价 4 倍)。仅 Auto 且确实发生过改写时随体;
       */
      ...(isAuto && prompt !== authoredPrompt
        ? { autoModelPrompt: authoredPrompt }
        : {}),
      // Auto 比例(仅 Output 卡)= 不传 aspectRatio,让模型自动匹配输入图
      ...(autoAspect ? {} : { aspectRatio: effectiveAspect }),
      // multi 交集为空(如 4.5[2K,4K]×flux-1[1K])时不发 tier——发 '1k' 会
      // 把无 1K 档的模型压到台面下没有的档;省略 = 各模型按各自默认跑
      // (服务端 image-forms 会按模型档集合补默认)。
      // 取值来自 pricingInput —— 价签按的就是这一份(LQW-220)。
      ...(pricingInput.resolutionTier !== undefined
        ? { resolutionTier: pricingInput.resolutionTier }
        : {}),
      imageCount: !multi && tool.count ? count : 1,
      autoEnhancePrompt: autoPolish,
      // 一致;executor 白名单 + 适配器方言各有一道闸)。Quality 同取自 pricingInput。
      ...(pricingInput.quality !== undefined
        ? { quality: pricingInput.quality }
        : {}),
      ...(extras?.outputFormat ? { outputFormat } : {}),
      // 负向提示词/提示词扩写同款门控(2026-08-23)。空串不随体 —— 送空
      // negative_prompt 会把端点默认覆盖掉。
      ...(extras?.negativePrompt && negativePrompt.trim()
        ? { negativePrompt: negativePrompt.trim() }
        : {}),
      ...(extras?.promptExtend ? { promptExtend } : {}),
      // 超分面的控件值(仅 image-upscale 非空)。
      ...(upscaleParams ? { upscale: upscaleParams } : {}),
    };
    /**
     * 参考图逐模型随体:无参考能力的模型(refImagesMax=0,UI 已换黄条)
     * 不带 refs——否则注册表按「带图=i2i」切能力,t2i-only 模型必被内核拒。
     * 单选态由黄条挡住加图入口,这里同时覆盖 multi 态混选与遗留 refs。
     */
    const inputFor = (slug: string) => {
      // 逐模型收窄到该模型的参考图上限:multi 态 refLimits 取并集上沿
      // (4.5 的 14 张),原样扇给 flux-2(上限 8)会被端点 422。
      // Auto 槽没有同名目录行(modelBySlug('auto')=undefined ⇒ refCap 0 会
      // 把参考图整批剥光):按预解析模型的上限收窄,解析失败回落 UI 上限。
      const refCap =
        slug === AUTO_MODEL_SLUG
          ? (autoSubmitModel?.refImagesMax ?? refLimits.max)
          : (modelBySlug(slug)?.refImagesMax ?? 0);
      const modelRefs = withRefs && refCap > 0 ? refs.slice(0, refCap) : [];
      const imageUrls = [...sourceImages, ...modelRefs];
      return {
        ...baseInput,
        visualReferences: modelRefs,
        ...(imageUrls.length > 0 ? { imageUrls } : {}),
        // 模型上随体,表单层把色值 / 字体 / 规则折进提示词。
        ...(brandKitSubmission && modelBySlug(slug)?.brandKit
          ? { brandKit: brandKitSubmission }
          : {}),
      };
    };
    return inputFor(slug);
  };

  useFormDraftPublisher(
    onDraftChange
      ? {
          formId: creationFormId(
            tool.slug,
            variantSelection?.targetId ?? effectiveSelectedModels[0]
          ),
          values: buildDraftInput(effectiveSelectedModels[0], authoredPrompt),
        }
      : null,
    onDraftChange
  );

  const handleGenerate = async () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    if (submitting) return;
    if (missingSourceUpload || missingPairedSource) return;
    setSubmitting(true);

    /*
     * 用户没写(或这面根本没有 prompt 框)时补面级隐含指令 —— face-swap
     * 用户真填了就以用户的为准,隐含指令不参与拼接。
     */
    let prompt =
      authoredPrompt.trim() ||
      tool.implicitPrompt?.[mode] ||
      tool.implicitPrompt?.[''] ||
      authoredPrompt;
    /*
     * autoprompt、不送 prompt —— 框里的字留着(关掉即恢复),提交体置空。
     */
    const autoPromptActive = autoPromptOn();
    if (autoPromptActive) prompt = '';
    /*
     * autoPolish 字段 —— 它是前端在提交前跑一次 enhance 的行为开关)。
     * prompt 与上次增强产物相同(手动魔法棒刚跑过)则跳过,不重复计费。
     *
     * 闸门看的是 **authoredPrompt**:隐含指令是面的语义,不是用户写的句子,
     * 拿去「润色」只会把它改写成别的意思。
     */
    if (
      autoPolish &&
      !autoPromptActive &&
      !promptToolsUnavailable &&
      authoredPrompt.trim() &&
      prompt !== lastEnhancedRef.current
    ) {
      const polished = await callEnhance(prompt);
      if (polished) {
        lastEnhancedRef.current = polished;
        prompt = polished;
        if (promptFieldIndex >= 0) setPromptValue(polished);
      }
    }
    /*
     * upload 槽装的是**源图**(被加工的主体),与 visualReferences(风格参考)
     * 是两回事,提交体里必须分开送。此前这个字段整个没送,七个图生图工具
     * 一直在按 prompt 另画一张 —— 详见 source-images.ts 的头注。
     * 空数组时整字段省略,与 fal 适配器「纯 t2i 不送未知字段(会 422)」同步。
     */
    /*
     * 相机指令压在 Auto Polish 之后:这面没有输入框,prompt 恒空,增强那步
     * 本来就跳过;放在这里是为了万一将来这面加了输入框,增强也别去改写这句
     * 机位指令。
     */
    const cameraInstruction = !authoredPrompt.trim()
      ? cameraAngleInstruction()
      : undefined;
    if (cameraInstruction) prompt = cameraInstruction;
    const sourceImages = collectSourceImages(fields, uploads);
    /*
     * 带参考图 = image2image,不带 = text2image——同一面板底层两个 capability,
     * 按 visualReferences 有无切换。参考图必须并入 imageUrls 下发:适配器只
     * 消费 imageUrls(fal 收 image_urls),此前恒发 t2i + refs 只进无人消费的
     * visualReferences 字段,等于参考图被静默丢弃。
     */
    const withRefs = hasReferenceField && refs.length > 0;
    /*
     * Auto 的提交时预解析:用**用户原文**(authoredPrompt)重跑同一选模函数,
     * 与价签的预解析看同一个输入。服务端也按原文选(提交体里的
     * autoModelPrompt),所以三处结论一致 —— 报价即实扣。
     * 此前这里传的是增强后的 prompt:Auto Polish 会把文本整段改写成英文,
     * 选模规则第一条「含中日韩字符 ⇒ qwen-image」于是永远不命中,中文用户
     * 既拿不到最合适的模型,按钮上的分数也和实扣对不上(实测最大 4 倍)。
     * 解析失败(池空)不剥参考图 —— 剥掉会让服务端安静按 t2i 出一张无关图
     * 照常扣费,原样送过去换服务端诚实的 model_unavailable。
     */
    const autoSubmitModel = isAuto
      ? resolveAutoModel(authoredPrompt, withRefs)
      : undefined;
    /*
     * multi-model 扇出 = N 个**兄弟 job**(手册卷5-07 语义):每个选中模型
     * 一个独立 job、独立幂等键、独立 reservation。此前把其余模型塞进
     * `input.models` 数组只发一个 job —— 后端从没消费过那个字段,UI 按 N 份
     * 步进器隐藏),单模型态才有 1–4 张。
     */
    const submitModels = multi
      ? [...new Set(selectedModels.filter((slug) => slug !== AUTO_MODEL_SLUG))]
      : [effectiveSelectedModels[0]];
    const inputFor = (slug: string) =>
      buildDraftInput(slug, prompt, autoSubmitModel);

    /*
     * 提交批:常规 = 每个选中模型一单;camera-angle 勾了 `Create all angles`
     * 11 个**独立 job**,各自的指令/幂等键/扣费,可单独下载再加工)——
     * 不再是「让模型画一张 2×2 拼版」。幂等键按批内槽位命名,失败重试逐槽复用。
     */
    // 统一提交总线的 formId = `{tool}:{model}`,capability/canonicalModelId
    const submissionFor = (
      slug: string,
      key: string,
      input: Record<string, unknown>
    ): CreationFormSubmission => {
      // Mode / Format 组合落在影子条上时,表单打影子 id(`create-image:
      // recraft-v4-pro-vector`),占位卡上的模型名仍是父条的(不露影子 id)。
      const target =
        variantSelection && slug === activeModel.slug
          ? variantSelection.targetId
          : slug;
      return {
        slug: target,
        modelName:
          slug === AUTO_MODEL_SLUG ? 'Auto' : (modelBySlug(slug)?.name ?? slug),
        formId: creationFormId(tool.slug, target),
        key,
        input,
      };
    };
    const submissions: CreationFormSubmission[] =
      createAllChecked && tool.anglePresets
        ? tool.anglePresets.map((preset, index) =>
            submissionFor(
              submitModels[0],
              `${submitModels[0]}#angle-${index}`,
              {
                ...inputFor(submitModels[0]),
                prompt: cameraAngleInstructionFor(preset),
              }
            )
          )
        : submitModels
            .slice(0, 4)
            .map((slug) => submissionFor(slug, slug, inputFor(slug)));

    /*
     * 提交本身交给宿主(面板不打提交总线):工作台走整批回调(要「k/N 单失败」
     * 的汇总);逐单回调的宿主(聊天列)手里只有**一张**提案 —— 一次 PATCH+
     * confirm 就把它提交掉了,再发第 2 单只会撞 409 already_submitted,所以
     * 逐单路径只认 submissions[0]。multi/Auto 入口在聊天模式已关(见
     * ModelSelector 的 allowAuto),这里是第二道保险。
     */
    try {
      if (onSubmitBatch) {
        await onSubmitBatch(submissions, { credits });
      } else {
        const [submission] = submissions;
        if (submission) {
          await onSubmit(submission.input, {
            formId: submission.formId,
            /*
             * 报价按**这一单的模型**计:`credits` 在 multi 态是选中池的累加值
             * (按钮上的总价),塞给单模型的一单会让宿主拿着多模型总价去 confirm。
             * 单选态 credits 本来就是该模型价 × 张数(× 角度扇出),原样给。
             */
            credits: multi
              ? (() => {
                  const picked = modelBySlug(submission.slug);
                  return picked
                    ? creditsForVariant(picked, pricingVariant)
                    : credits;
                })()
              : credits,
            slug: submission.slug,
            modelName: submission.modelName,
            key: submission.key,
          });
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const pickReferenceImage = (src: string) => {
    setRefs((prev) => {
      if (prev.includes(src)) return prev;
      if (prev.length >= refLimits.max) {
        toast.info(`This model takes ${refLimits.max} reference images.`);
        return prev;
      }
      return [...prev, src];
    });
  };

  const pickFromHistory = (src: string) => {
    if (historyTarget === 'i2p') {
      void runImageToPrompt(src);
      return;
    }
    if (typeof historyTarget === 'number') {
      setUploads((prev) => ({ ...prev, [historyTarget]: src }));
      // onChange 对两条来源一视同仁)。
      snapAspectToImage(src);
    }
  };

  /**
   * `Characters & Worlds` 选中一个实体:把它那一整套参考图铺进参考图区。
   *
   * 去重后再截断,而不是先截后去重 —— 否则「已经在参考区里的那张」会占掉
   * 一个名额,用户看到「带进来 3 张」实际只多了 2 张。带不全时如实说明,
   * 不静默吞掉。
   */
  const pickEntityRefs = (incoming: string[], entity?: CreativeEntity) => {
    // taken 在 updater 外算(事件处理器内单次调用,refs 就是当前值):
    // mention 注记要用同一份 taken,不能只活在 updater 闭包里。
    const fresh = incoming.filter((url) => !refs.includes(url));
    const room = Math.max(0, refLimits.max - refs.length);
    const taken = fresh.slice(0, room);
    if (fresh.length > taken.length) {
      toast.info(
        `Added ${taken.length} of ${fresh.length} reference images — this model takes ${refLimits.max}.`
      );
    }
    if (taken.length > 0) {
      setRefs([...refs, ...taken]);
      if (entity?.kind === 'character') {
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
    setRefPicker(null);
  };

  /** 点胶囊 ×:整组撤掉该角色带进来的参考图。 */
  const removeMention = (at: number) => {
    const shown = visibleMentions(mentions, refs);
    const target = shown[at];
    if (!target) return;
    setRefs((prev) => prev.filter((url) => !target.refs.includes(url)));
    setMentions((prev) => prev.filter((mention) => mention !== target));
  };

  /** 目标槽位当前已占用的 URL —— 弹层据此画选中描边。 */
  const historySelection =
    historyTarget === 'i2p'
      ? [i2p.image]
      : typeof historyTarget === 'number'
        ? [uploads[historyTarget] ?? null]
        : [];

  /**
   * enhancement 的两根杆)。目前只兑现滑杆 —— 声明里只有这一种。
   */
  const renderReveals = (
    reveals: ToolField[] | undefined,
    switchSlot: number
  ) => {
    if (!reveals || reveals.length === 0) return null;
    return reveals.map((reveal, revealIndex) => {
      if (reveal.kind !== 'slider') return null;
      const slot = revealSlot(switchSlot, revealIndex);
      return (
        <SliderField
          key={slot}
          title={formCopy(reveal.title)}
          min={reveal.min}
          max={reveal.max}
          value={sliders[slot] ?? reveal.value}
          unit={reveal.unit}
          step={reveal.step}
          readout={reveal.readout}
          precision={reveal.precision}
          onChange={(value) =>
            setSliders((prev) => ({ ...prev, [slot]: value }))
          }
        />
      );
    });
  };

  /**
   * prompt 输入区。提成函数是因为它有两个落点:自己的区块卡(没有参考图的
   * 两者装在一块)。`index` 始终是该 field 在 tool.fields 里的下标 ——
   * prompts / setPrompts 按它寻址。
   */
  const renderPromptField = (
    field: PromptFieldConfig,
    index: number,
    bare = false
  ) => (
    <>
      {visibleMentions(mentions, refs).length > 0 && (
        <div className="mb-2">
          <CharacterMentionChips
            mentions={visibleMentions(mentions, refs)}
            onRemove={removeMention}
          />
        </div>
      )}
      <PromptField
        bare={bare}
        /*
         * placeholder 逐模型只在**有模型路由段的面**上成立(create-image /
         * 「Describe what background you want to change? …」不论底下路由到哪个
         * 模型都是同一句。此前不分面一律让模型文案压过工具文案,于是这些面上
         * 全站统一显示成了生图面的那句「Describe the image」。
         */
        placeholder={formCopy(
          (!multi && tool.hasModelRoute && activeModel?.promptPlaceholder) ||
            field.placeholder
        )}
        value={prompts[index] ?? ''}
        onChange={(value) =>
          setPrompts((prev) => ({ ...prev, [index]: value }))
        }
        /*
         * qwen-image-2/3 与 wan2-7 的面上这个开关整个不出现(SSR grep = 0)。
         * 工具级 field.autoPolish 仍是默认形态,装饰表只做摘除;multi 态保持
         * 工具级(混选时不逐家裁)。
         */
        autoPolish={
          PROMPT_ASSISTANCE_AVAILABLE &&
          field.autoPolish &&
          (multi ||
            (CREATE_MODEL_DECOR[effectiveSlug(selectedModels[0] ?? '')]
              ?.showAutoPolish ??
              true))
        }
        autoPolishOn={autoPolish && !promptToolsUnavailable}
        // 后端答复「未配置」(FAL key 缺失)时才置灰
        autoPolishDisabled={promptToolsUnavailable}
        onAutoPolishChange={setAutoPolish}
        // 钮集按声明出(缺省 = 声明引入前的 Scan / Enhance / Clear)。
        promptFromImage={
          PROMPT_ASSISTANCE_AVAILABLE && promptActions(field).includes('scan')
        }
        generateFromImage={
          PROMPT_ASSISTANCE_AVAILABLE &&
          promptActions(field).includes('generateFromImage')
        }
        onPromptFromImage={() => setI2p({ ...I2P_CLOSED, open: true })}
        // 魔法棒(Magicpen):一次性增强当前 prompt 并回填。
        // 与 Auto Polish 同后端不同时机 —— 开关是「提交前替我润」,
        // 魔法棒是「现在就润给我看」,润完的文案用户还能接着改。
        // 后端答复「未配置」后与开关一起置灰,不留空转入口。
        onEnhance={
          promptToolsUnavailable || !promptActions(field).includes('enhance')
            ? undefined
            : runEnhance
        }
        enhancing={enhancing}
        onClear={
          promptActions(field).includes('clear')
            ? () => setPrompts((prev) => ({ ...prev, [index]: '' }))
            : undefined
        }
        // 字数上限逐工具(change-background 2000;见 types.ts)。
        maxLength={field.maxLength}
      />
      {/*
        multi 态不出(与 extras 其余项同一条纪律 —— 多模型混选时各家字段
        不一致,统一回落基础参数)。
      */}
      {!multi && extras?.negativePrompt && (
        <div className="mt-2">
          <NegativePromptField
            value={negativePrompt}
            onChange={setNegativePrompt}
          />
        </div>
      )}
      {/*
        的参数开关卡(SettingSwitch),见 selectCard 分支里的 SwitchCard。
      */}
    </>
  );

  /*
   * - 缺省:内容列 `min-h-full` + 提交条 `sticky bottom-0 mt-auto`,带 95%
   *   底与模糊,内容从它下面滚过去(change-background 就是这条);
   * - `inline-submit`:提交条是内容列的最后一项,静态、无底色 —— 字段少时
   *   它停在字段下方,下面留一大片空(multi-view 就是这条)。
   */
  const inlineSubmit = tool.panelLayout === 'inline-submit';

  const submitControls = (
    /*
     * 步进器的面(change-background)由 48 高的步进器把它拉齐,没有步进器的
     * 面(camera-angle)就停在 44。此前是 items-center,两种情形都得靠
     * GenerateButton 自己钉高度才对得上。
     */
    <div
      className={
        inlineSubmit
          ? 'flex flex-row items-center justify-between gap-4'
          : 'flex items-stretch gap-1.5'
      }
    >
      {tool.count && !multi && lockedInputs?.imageCount === undefined && (
        <CountStepper
          value={count}
          max={countCap}
          onChange={setCount}
          variant={inlineSubmit ? 'inline' : 'bar'}
        />
      )}
      <GenerateButton
        credits={credits}
        label={formCopy(submitLabel)}
        busy={submitting}
        disabled={missingSourceUpload || missingPairedSource}
        onClick={() => void handleGenerate()}
      />
    </div>
  );

  const submitErrorLine = submitError ? (
    onRetryFailed && failedCount ? (
      <div className="flex flex-wrap items-center justify-center gap-2">
        <p role="alert" className="text-center text-[12px] text-[#ff6b81]">
          {submitError}
        </p>
        <button
          type="button"
          onClick={onRetryFailed}
          className="cursor-pointer text-[12px] text-[#ff6b81] underline underline-offset-2 hover:text-[#ff8a9c]"
        >
          {formCopy('Retry failed (')}
          {failedCount})
        </button>
      </div>
    ) : (
      <p role="alert" className="text-center text-[12px] text-[#ff6b81]">
        {submitError}
      </p>
    )
  ) : null;

  /*
   * 浮层落点。工作台:portal 进右栏的 relative 容器 —— DOM 位置与抽取前完全
   * 一致(absolute 浮层量的就是那个容器),React 树上仍归面板,状态不用外借。
   * 首帧宿主容器还没挂上(callback ref 下一帧才到)时先落自身 —— 那一帧没有
   * 任何浮层是开着的,看不出差别。聊天:盖在面板自己的 relative 根上。
   */
  const mountOverlays = (node: ReactElement) =>
    overlayHost === 'right' && overlayContainer
      ? createPortal(node, overlayContainer)
      : node;

  return (
    <div
      data-testid="creation-form-panel"
      data-mode={panelMode}
      className={`relative flex h-full min-h-0 flex-1 flex-col ${
        isWorkbench ? '' : 'overflow-hidden bg-[#121314]'
      }`}
    >
      {!isWorkbench && (
        /*
         * 的圆形 ✕;没有返回钮(这不是一个页面)、没有 ⓘ。
         */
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
      )}
      {isWorkbench && (
        <>
          {/*
            标题行 56 高。2026-08-16 逐项复量把内部拆解也校准了:内距是 8
            (不是 12)、返回钮 40 见方的**圆**且色是 #b0b4ba(不是 32 见方的
            白色方钮)、标题与钮之间 8。

            贴右边缘、`aria-label="Preview tutorials"` 的钮,只是图标 88%
            不透明度贴在深底上,截图里几乎看不出来。点开是一张 324 宽的卡:
            一句工具简介 + 一段 16:9 演示媒体。文案逐面不同,所以按
            `tool.tip` 出钮 —— 没登记简介的面不摆一颗点开是空的钮。
          */}
          <header className="flex h-14 shrink-0 items-center p-2">
            <Link
              href="/suite/image"
              aria-label={formCopy('Back to Image')}
              className="flex size-10 shrink-0 items-center justify-center rounded-full text-[#b0b4ba] transition-colors hover:bg-white/5 hover:text-white"
            >
              <ArrowLeftIcon className="size-5" />
            </Link>
            <h1 className="ml-2 min-w-0 truncate text-[16px] leading-6 font-semibold tracking-[-0.12px] text-white">
              {formCopy(tool.label)}
            </h1>
            {tool.tip && (
              <>
                {/*
                  常态 88% 不透明;打开(与 hover)时垫一层 rgba(221,234,248,.08)
                  的底、不透明度补满。
                */}
                <button
                  ref={tipButtonRef}
                  type="button"
                  aria-label={formCopy('Preview tutorials')}
                  aria-expanded={tipOpen}
                  onClick={() => setTipOpen((open) => !open)}
                  onPointerEnter={tipPointerEnter}
                  onPointerLeave={tipPointerLeave}
                  className={`ml-auto flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-white transition hover:bg-[#ddeaf8]/[0.08] hover:opacity-100 ${
                    tipOpen
                      ? 'bg-[#ddeaf8]/[0.08] opacity-100'
                      : 'opacity-[0.88]'
                  }`}
                >
                  <InfoCircleBoldIcon className="size-4" />
                </button>
                {tipOpen && (
                  <AssetAnchoredPopover
                    anchor={tipButtonRef}
                    onClose={() => setTipOpen(false)}
                    testId="tool-tip-popover"
                    side="bottom"
                    align="center"
                    role="none"
                    ariaLabel={formCopy(`${tool.label} overview`)}
                    // 内距 12、影 `0 9px 32px rgba(0,0,0,.45)`、无边;
                    // 内容列 300 宽,两段之间 8。
                    className="z-50 w-[324px] rounded-[16px] border-0 bg-[#242729] p-3 shadow-[0_9px_32px_0_rgba(0,0,0,0.45)]"
                  >
                    <div
                      className="flex w-[300px] flex-col items-start gap-2"
                      onPointerEnter={tipPointerEnter}
                      onPointerLeave={tipPointerLeave}
                    >
                      <div className="flex min-h-[60px] w-full min-w-0 items-center justify-center px-1">
                        <p className="text-[13px] leading-5 font-medium text-white">
                          {tool.tip.text}
                        </p>
                      </div>
                      {/*
                        的 16:9 mp4,桌面档 300×169、r2)。视频原件已转存
                        自有 R2(assets.ts SUITE_TIP_VIDEOS);没登记视频的
                        面退回静帧。
                      */}
                      {tool.tip.video ? (
                        <div className="relative h-[169px] w-full shrink-0 overflow-hidden rounded-[2px] bg-black">
                          <video
                            src={tool.tip.video}
                            poster={tool.tip.media ?? undefined}
                            autoPlay
                            muted
                            loop
                            playsInline
                            preload="metadata"
                            className="absolute inset-0 h-full w-full object-cover"
                          />
                        </div>
                      ) : tool.tip.media ? (
                        <div className="relative h-[169px] w-full shrink-0 overflow-hidden rounded-[2px] bg-black/50">
                          <Image
                            src={tool.tip.media}
                            alt=""
                            fill
                            unoptimized
                            className="object-cover"
                          />
                        </div>
                      ) : null}
                    </div>
                  </AssetAnchoredPopover>
                )}
              </>
            )}
          </header>
        </>
      )}

      {/*
       * 同样是面板级命名容器)。挂在网格自己的父级上不行 —— 逐层 padding
       * 扣下来比面板窄十几像素,刚好跨过 420px 那一档,于是同样的面板宽度
       */}
      {/*
            2026-08-16 复量修正:滚动区是**两层**内距 —— 外层 8(得 462,就是
            上一轮量到的那个数),里面还有一层 6,卡片实际宽 450;卡与卡之间
            gap **10**。上一轮把 462 当成了卡宽、又把 gap 记成 0,于是每张卡
            宽出 12px、六张卡还全糊在一起。提交条住在同一个滚动容器里
            (sticky bottom-0 + 半透明底 + 模糊),内容从它下面穿过去。
          */}
      <div className="@container/panel min-h-0 flex-1 overflow-y-auto px-2">
        <div
          /*
           * `min-h-full … gap-[6px]` **两个都有**,配合内容层 flex-1 的
           * 垫子把提交条钉到面板底 —— 此前三元把它们写成二选一,
           * multi-view 的 Generate 停在比例卡下面,底下空三百多像素。
           */
          className={`flex min-h-full flex-col ${inlineSubmit ? 'gap-[6px]' : ''}`}
        >
          <div
            className={`flex flex-1 flex-col px-1.5 ${
              inlineSubmit ? 'gap-[12px] pt-1 pb-2 md:gap-[16px]' : 'gap-[10px]'
            }`}
          >
            {fields.map((field, index) => {
              /*
               * 一个下沉容器。两者在 fields 里是相邻的两项,这里把后一项并进
               * 前一项渲染,prompt 自己那一轮跳过 —— 不改 fields 数据结构,
               * 因为「同卡」是呈现决定,别的工具面(只有 prompt、没有参考图)
               * 仍走各自独立的区块卡。
               */
              const mergedPrompt =
                field.kind === 'reference' &&
                fields[index + 1]?.kind === 'prompt'
                  ? (fields[index + 1] as PromptFieldConfig)
                  : null;
              /*
               * 上传区也有同一种「并卡」:change-background 的
               * `Add new background` 把上传区与 prompt 装进一个下沉框。
               * 只有显式声明 `withPrompt` 的上传区才并 —— face-swap 那类
               * 「两个上传区 + 一条 prompt」的面并进去反而错位。
               */
              const mergedUploadPrompt =
                field.kind === 'upload' &&
                field.withPrompt &&
                fields[index + 1]?.kind === 'prompt'
                  ? (fields[index + 1] as PromptFieldConfig)
                  : null;
              const prevField = fields[index - 1];
              if (
                field.kind === 'prompt' &&
                (prevField?.kind === 'reference' ||
                  (prevField?.kind === 'upload' && prevField.withPrompt))
              ) {
                return null;
              }

              switch (field.kind) {
                case 'modeTabs':
                  /*
                   * 不通向别的面:关掉点击,免得一个看着能点的控件通向
                   * 必败的提交(见 handleModeTab 头注)。几何不变。
                   */
                  return isWorkbench ? (
                    <ModeTabs
                      key={index}
                      options={field.options}
                      active={mode || field.active}
                      onChange={handleModeTab}
                    />
                  ) : (
                    <div
                      key={index}
                      aria-disabled="true"
                      className="pointer-events-none"
                    >
                      <ModeTabs
                        options={field.options}
                        active={mode || field.active}
                      />
                    </div>
                  );

                case 'modelCard':
                  return (
                    <ModelCard
                      key={index}
                      label={formCopy(multi ? 'Models' : 'Model')}
                      value={
                        multi
                          ? selectedModels.length === 0
                            ? 'Select Models'
                            : `${selectedModels.length} models selected`
                          : isAuto
                            ? 'Auto'
                            : activeModel.name
                      }
                      icon={
                        multi ? undefined : isAuto ? (
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/10">
                            <Layers size={16} className="text-white" />
                          </span>
                        ) : (
                          <ModelBrandIcon
                            slug={activeModel.slug}
                            provider={activeModel.provider}
                            name={activeModel.name}
                            className="size-12 shrink-0"
                          />
                        )
                      }
                      onOpen={() => setModelPanelOpen(true)}
                    />
                  );

                case 'upload': {
                  /*
                   * preview:'cube'(camera-angle):已选态换可拖拽 3D
                   * 机位立方体,两根转角杆与 Camera Type 的状态按区块
                   * 标题查槽位,拖立方体 = 写那两根杆(双向同步)。
                   */
                  const cubeProps =
                    field.preview === 'cube'
                      ? (() => {
                          const yawIndex = fields.findIndex(
                            (item) =>
                              item.kind === 'slider' &&
                              item.title === 'Rotate Right-Left'
                          );
                          const pitchIndex = fields.findIndex(
                            (item) =>
                              item.kind === 'slider' &&
                              item.title === 'Rotate Up-Down'
                          );
                          const cameraTypeIndex = fields.findIndex(
                            (item) =>
                              item.kind === 'segmented' &&
                              item.title === 'Camera Type'
                          );
                          const sliderDefault = (slot: number) => {
                            const item = fields[slot];
                            return item?.kind === 'slider' ? item.value : 0;
                          };
                          const segmentDefault = (slot: number) => {
                            const item = fields[slot];
                            return item?.kind === 'segmented' ? item.value : '';
                          };
                          return {
                            angleX:
                              sliders[yawIndex] ?? sliderDefault(yawIndex),
                            angleY:
                              sliders[pitchIndex] ?? sliderDefault(pitchIndex),
                            cameraType:
                              segments[cameraTypeIndex] ??
                              segmentDefault(cameraTypeIndex),
                            onAngleChange: (angleX: number, angleY: number) =>
                              setSliders((prev) => ({
                                ...prev,
                                [yawIndex]: angleX,
                                [pitchIndex]: angleY,
                              })),
                          };
                        })()
                      : undefined;
                  const uploadField = (
                    <UploadField
                      label={formCopy(field.label)}
                      value={uploads[index] ?? null}
                      uploading={uploadingSlot === index}
                      uploadError={slotUploadErrors[index] ?? null}
                      height={field.height}
                      heightMd={field.heightMd}
                      art={field.art}
                      hintTail={field.hintTail}
                      accept={field.accept}
                      cube={cubeProps}
                      onUploadFiles={(files) => void uploadToSlot(index, files)}
                      onPickHistory={() => setHistoryTarget(index)}
                      onPreview={() => setUploadPreview(uploads[index] ?? null)}
                      onClear={() =>
                        setUploads((prev) => ({ ...prev, [index]: null }))
                      }
                    />
                  );
                  if (field.bare) {
                    return <div key={index}>{uploadField}</div>;
                  }
                  return (
                    <Block
                      key={index}
                      title={formCopy(field.title || undefined)}
                      caption={formCopy(field.caption)}
                    >
                      {/* `withPrompt`:上传区与紧随其后的 prompt 同住一个下沉框*/}
                      {mergedUploadPrompt ? (
                        <BlockSunken>
                          {uploadField}
                          {renderPromptField(
                            mergedUploadPrompt,
                            index + 1,
                            true
                          )}
                        </BlockSunken>
                      ) : (
                        uploadField
                      )}
                    </Block>
                  );
                }

                case 'reference':
                  // 无参考图能力的模型(fal 端点无图片输入字段):不给能
                  if (!multi && refLimits.max === 0) {
                    /*
                     * ⚠️ 这一支必须和下面的正常支一样把 prompt 渲染出来。
                     * `reference` 字段承载的是**参考图区 + 提示词框**两样
                     * (它们同住一个 BlockSunken),此前这里早退只摆黄条,
                     * 把提示词框一起吞了 —— refImagesMax=0 的模型
                     * (z-image / recraft-v4 / qwen-image-max / juggernaut 三款)
                     *
                     * 「Your selected model doesn't support adding reference
                     * images. To create from an image, switch to Image
                     * Variations.」,渲染成**提示词块之后**的一行(16px ⓘ +
                     * 12/16 警示色,p-12 r12,无边框无底色)—— 此前是琥珀
                     * hideReferenceNotice 摘除。
                     */
                    const hideNotice =
                      CREATE_MODEL_DECOR[effectiveSlug(selectedModels[0] ?? '')]
                        ?.hideReferenceNotice === true;
                    return (
                      <div key={index} className="flex flex-col gap-2">
                        <Block
                          title={formCopy(field.title)}
                          action={
                            <button
                              type="button"
                              title={formCopy('Expand editor')}
                              aria-label={formCopy('Expand prompt editor')}
                              onClick={() => setExpandOpen(true)}
                              className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
                            >
                              <MaximizeIcon className="size-4" />
                            </button>
                          }
                        >
                          <BlockSunken>
                            {mergedPrompt &&
                              renderPromptField(mergedPrompt, index + 1, true)}
                          </BlockSunken>
                        </Block>
                        {!hideNotice && (
                          <div className="flex gap-4 rounded-[12px] p-3 text-[12px] leading-[16px] text-amber-200/90">
                            <InfoCircleIcon className="size-4 shrink-0" />
                            <span>
                              {formCopy(
                                "Your selected model doesn't support adding reference images. To create from an image,"
                              )}
                              {formCopy(' ')}
                              {isWorkbench ? (
                                <button
                                  type="button"
                                  onClick={() => handleModeTab('variations')}
                                  className="cursor-pointer underline underline-offset-2 hover:text-amber-100"
                                >
                                  {formCopy('switch to Image Variations')}
                                </button>
                              ) : (
                                // 聊天模式不跨面(handleModeTab 头注):同一句话,不挂死钮。
                                <span>
                                  {formCopy('switch to Image Variations')}
                                </span>
                              )}
                              .
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <Block
                      key={index}
                      title={formCopy(field.title)}
                      // prompt 框底部工具行。
                      action={
                        <button
                          type="button"
                          title={formCopy('Expand editor')}
                          aria-label={formCopy('Expand prompt editor')}
                          onClick={() => setExpandOpen(true)}
                          className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
                        >
                          <MaximizeIcon className="size-4" />
                        </button>
                      }
                    >
                      <BlockSunken>
                        {lockedInputs?.referenceImages ? (
                          <div
                            className="space-y-2 p-3"
                            aria-label={formCopy(
                              'Shot specification references'
                            )}
                          >
                            <p className="text-xs text-[#a0a4ac]">
                              {formCopy(
                                'References are saved in this shot’s production specification.'
                              )}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {refs.map((url, index) => (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  key={`${index}:${url}`}
                                  src={url}
                                  alt={`Shot reference ${index + 1}`}
                                  className="size-16 rounded-md object-contain"
                                />
                              ))}
                            </div>
                          </div>
                        ) : (
                          <ReferenceField
                            label={formCopy(field.label)}
                            count={refs.length}
                            max={refLimits.max}
                            maxMb={refLimits.maxMb}
                            totalMb={refLimits.totalMb}
                            /*
                             * 副行的 MP/边长/格式段是单模型的展示约束
                             * (2026-08-31 逐模型 SSR 实测),multi 混选时
                             * 各家不一致,回落格式 + MB 两段(与引入前同)。
                             */
                            {...(!multi
                              ? (CREATE_MODEL_DECOR[
                                  effectiveSlug(selectedModels[0] ?? '')
                                ]?.refConstraints ?? {})
                              : {})}
                            refs={refs}
                            activeSource={
                              brandKitOpen
                                ? 'brandkit'
                                : refPicker === 'entities'
                                  ? 'entities'
                                  : refPicker === 'images'
                                    ? 'images'
                                    : null
                            }
                            onAdd={() => {
                              setBrandKitOpen(false);
                              setRefPicker('images');
                            }}
                            // 参考图区只有散图一个来源,点卡直接开图库)。
                            onAddFromImages={
                              tool.slug === 'create-image'
                                ? () => {
                                    setBrandKitOpen(false);
                                    setRefPicker('images');
                                  }
                                : undefined
                            }
                            onAddFromEntities={
                              tool.slug === 'create-image'
                                ? () => {
                                    setBrandKitOpen(false);
                                    setRefPicker('entities');
                                  }
                                : undefined
                            }
                            onAddFromBrandKit={
                              tool.slug === 'create-image' && brandKitSource
                                ? () => {
                                    setRefPicker(null);
                                    setBrandKitOpen(true);
                                  }
                                : undefined
                            }
                            onRemove={(index) =>
                              setRefs((current) =>
                                current.filter((_, i) => i !== index)
                              )
                            }
                            onPreview={(index) => setRefPreview(index)}
                          />
                        )}
                        {mergedPrompt &&
                          renderPromptField(mergedPrompt, index + 1, true)}
                      </BlockSunken>
                    </Block>
                  );

                case 'prompt':
                  return (
                    <Block
                      key={index}
                      title={formCopy(field.title || undefined)}
                      optional={field.optional}
                      // heading 行,底条只留 Scan / Prompt from Image / Trash。
                      action={
                        promptActions(field).includes('expand') && (
                          <button
                            type="button"
                            title={formCopy('Expand editor')}
                            aria-label={formCopy('Expand prompt editor')}
                            onClick={() => setExpandOpen(true)}
                            className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-[#9ba1a6] transition-colors hover:bg-white/5 hover:text-white"
                          >
                            <MaximizeIcon className="size-4" />
                          </button>
                        )
                      }
                    >
                      {renderPromptField(field, index)}
                    </Block>
                  );

                case 'selectCard': {
                  const key = `card-${index}`;
                  const isOutput = field.title === 'Output';
                  const isPreset = field.title === 'Preset';
                  // 分辨率大写);无分辨率档的模型只显比例(不造假开关,#113 纪律)。
                  const value = isOutput
                    ? showResolution
                      ? `${autoAspect ? 'Auto' : effectiveAspect} | ${effectiveResolution}`
                      : autoAspect
                        ? 'Auto'
                        : effectiveAspect
                    : isPreset
                      ? presetLabel
                      : effectiveAspect === '1:1'
                        ? 'Original'
                        : effectiveAspect;

                  /*
                   * 网格弹层),不再降级成一排 Segmented —— 三档挤一行既放不下
                   * 五档,也没有描述那一行。
                   */
                  if (field.options) {
                    return (
                      <SelectCard
                        key={index}
                        title={formCopy(field.title)}
                        value={value}
                        icon={field.icon}
                        options={field.options}
                        cols={field.cols}
                        onSelect={(next) => {
                          if (isPreset) setPreset(next);
                          setExpandedCard(null);
                        }}
                        expanded={expandedCard === key}
                        onToggle={() =>
                          setExpandedCard(expandedCard === key ? null : key)
                        }
                      />
                    );
                  }

                  const outputCard = (
                    <SelectCard
                      key={index}
                      title={formCopy(field.title)}
                      value={value}
                      icon={field.icon}
                      expanded={expandedCard === key}
                      onToggle={() =>
                        setExpandedCard(expandedCard === key ? null : key)
                      }
                    >
                      <>
                        <div>
                          <p className="mb-1.5 text-[12px] text-[#9ba1a6]">
                            {formCopy('Aspect ratio')}
                          </p>
                          {/* Output 卡=当前模型的档位(逐模型 10/11 档,
                              真有 Auto 语义的模型(z-image / grok 系)Auto 在
                              它们自己的 ratios 里;非 Output 卡(Expand 等)
                              沿用旧 5 档 */}
                          {lockedInputs?.aspectRatio ? (
                            <p className="text-sm text-[#edeef0]">
                              {lockedInputs.aspectRatio}{' '}
                              {formCopy(' · Shot specification')}
                            </p>
                          ) : (
                            <AspectGrid
                              options={
                                isOutput
                                  ? availableRatios
                                  : OUTPUT_ASPECT_RATIOS
                              }
                              value={
                                isOutput && autoAspect
                                  ? 'Auto'
                                  : effectiveAspect
                              }
                              onChange={(v) => {
                                if (v === 'Auto') {
                                  setAutoAspect(true);
                                } else {
                                  setAutoAspect(false);
                                  setAspect(v);
                                }
                              }}
                              columns={isOutput ? availableRatios.length : 5}
                            />
                          )}
                        </div>
                        {/* Resolution 段由能力徽章门控:lite 这类无 2K/4K*/}
                        {isOutput && showResolution && (
                          <div>
                            <p className="mb-1.5 text-[12px] text-[#9ba1a6]">
                              {formCopy('Resolution')}
                            </p>
                            {disabledTiers.length > 0 ? (
                              <GatedTierSegmented
                                tiers={availableTiers}
                                disabled={disabledTiers}
                                value={effectiveResolution}
                                onChange={setResolution}
                              />
                            ) : (
                              <Segmented
                                label={formCopy('Resolution')}
                                options={availableTiers.map((tier) => ({
                                  value: tier,
                                  label: tier,
                                }))}
                                value={effectiveResolution}
                                onChange={(value) =>
                                  setResolution(value as ResolutionTier)
                                }
                              />
                            )}
                          </div>
                        )}
                        {/* 防线:只声明 Format 无 Quality 的模型(现无,防
                            未来)——Format 段回落进本卡而不是凭空消失。 */}
                        {isOutput &&
                          !extras?.quality &&
                          extras?.outputFormat && (
                            <div>
                              <p className="mb-1.5 text-[12px] text-[#9ba1a6]">
                                {formCopy('Format')}
                              </p>
                              <Segmented
                                label={formCopy('Format')}
                                options={OUTPUT_FORMATS.map((format) => ({
                                  value: format,
                                  label: format.toUpperCase(),
                                }))}
                                value={outputFormat}
                                onChange={setOutputFormat}
                              />
                            </div>
                          )}
                      </>
                    </SelectCard>
                  );

                  /*
                   * 浮层内段)。extras 逐模型门控,无声明的模型保持单卡全宽。
                   */
                  if (isOutput && extras?.quality) {
                    const qualityKey = `${key}-quality`;
                    return (
                      <div key={index} className="grid grid-cols-2 gap-2">
                        {outputCard}
                        <SelectCard
                          title={formCopy('Quality')}
                          value={
                            effectiveQuality.charAt(0).toUpperCase() +
                            effectiveQuality.slice(1)
                          }
                          expanded={expandedCard === qualityKey}
                          onToggle={() =>
                            setExpandedCard(
                              expandedCard === qualityKey ? null : qualityKey
                            )
                          }
                        >
                          <div>
                            <p className="mb-1.5 text-[12px] text-[#9ba1a6]">
                              {formCopy('Quality')}
                            </p>
                            <Segmented
                              label={formCopy('Quality')}
                              options={(
                                qualityDecor?.tiers ?? QUALITY_TIERS
                              ).map((tier) => ({
                                value: tier,
                                label:
                                  tier.charAt(0).toUpperCase() + tier.slice(1),
                              }))}
                              value={effectiveQuality}
                              onChange={setQuality}
                            />
                          </div>
                        </SelectCard>
                      </div>
                    );
                  }

                  /*
                   * 与 Output 并排在 grid-cols-2 里、排 Output 之后)——
                   * 不再是提示词框下的一行裸开关。extras 已按 !multi 收口,
                   * 与 quality 的模型集不相交,两个包装分支不会同时命中。
                   */
                  if (isOutput && extras?.promptExtend) {
                    return (
                      <div key={index} className="grid grid-cols-2 gap-2">
                        {outputCard}
                        <SwitchCard
                          title={formCopy('Prompt Extend')}
                          checked={promptExtend}
                          onChange={setPromptExtend}
                          icon={
                            <SettingSlidersIcon className="size-5 text-[#edeef0]" />
                          }
                        />
                      </div>
                    );
                  }

                  /*
                   * Mode 与 Output 并排在 grid-cols-2 里、排 Output 之后;
                   * Format 段在其后全宽。只在单选态、当前模型声明了
                   * variants 且该轴过闸选项 ≥ 2 时出现。与 Quality /
                   * Prompt Extend 两个包装分支的模型集不相交。
                   */
                  if (isOutput && variantSelection) {
                    const modeKey = `${key}-mode`;
                    const modeDecl = variantDecor?.mode;
                    const showMode =
                      modeDecl !== undefined &&
                      variantSelection.modeOptions.length > 1;
                    const showFormat =
                      variantSelection.formatOptions.length > 1;
                    if (showMode || showFormat) {
                      const modeLabel =
                        variantSelection.modeOptions.find(
                          (option) => option.value === variantSelection.mode
                        )?.label ?? '';
                      return (
                        <div key={index} className="flex flex-col gap-2">
                          {showMode ? (
                            <div className="grid grid-cols-2 gap-2">
                              {outputCard}
                              <div
                                title={formCopy(modeDecl?.tooltip)}
                                data-testid="mode-card"
                              >
                                <SelectCard
                                  title={formCopy('Mode')}
                                  value={modeLabel}
                                  expanded={expandedCard === modeKey}
                                  onToggle={() =>
                                    setExpandedCard(
                                      expandedCard === modeKey ? null : modeKey
                                    )
                                  }
                                >
                                  <div
                                    role="radiogroup"
                                    aria-label={formCopy('Mode')}
                                    className="grid gap-[2px] rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04]"
                                  >
                                    {variantSelection.modeOptions.map(
                                      (option) => {
                                        const active =
                                          option.value ===
                                          variantSelection.mode;
                                        return (
                                          <button
                                            key={option.value}
                                            type="button"
                                            role="radio"
                                            aria-checked={active}
                                            onClick={() => {
                                              setVariantMode(option.value);
                                              setExpandedCard(null);
                                            }}
                                            className={`cursor-pointer rounded-[12px] px-3 py-[10px] text-left text-[13px] leading-[20px] font-medium transition-colors ${
                                              active
                                                ? 'bg-[#d6ebfd]/[0.19] text-[#edeef0]'
                                                : 'text-[#d9edff]/[0.36] hover:text-[#edeef0]'
                                            }`}
                                          >
                                            {formCopy(option.label)}
                                          </button>
                                        );
                                      }
                                    )}
                                  </div>
                                </SelectCard>
                              </div>
                            </div>
                          ) : (
                            outputCard
                          )}
                          {showFormat && (
                            <div className="flex flex-col gap-[6px]">
                              <span className="px-[8px] text-[13px] leading-[20px] font-medium text-[#b0b4ba]">
                                {formCopy('Format')}
                              </span>
                              <div
                                role="group"
                                aria-label={formCopy('Format')}
                                className="grid grid-cols-2 gap-[2px] rounded-[12px] border border-[#d6e1ff]/[0.02] bg-[#d6e1ff]/[0.04]"
                              >
                                {variantSelection.formatOptions.map(
                                  (option) => {
                                    const active =
                                      option.value === variantSelection.format;
                                    return (
                                      <button
                                        key={option.value}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() =>
                                          setVariantFormat(option.value)
                                        }
                                        className={`cursor-pointer rounded-[12px] py-[10px] text-[13px] leading-[20px] font-medium transition-colors ${
                                          active
                                            ? 'bg-[#d6ebfd]/[0.19] text-[#edeef0]'
                                            : 'text-[#d9edff]/[0.36] hover:text-[#edeef0]'
                                        }`}
                                      >
                                        {formCopy(option.label)}
                                      </button>
                                    );
                                  }
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }
                  }

                  return outputCard;
                }

                case 'segmented':
                  return (
                    <Block key={index} title={formCopy(field.title)}>
                      <Segmented
                        label={formCopy(field.title)}
                        options={field.options}
                        value={segments[index] ?? field.value}
                        onChange={(value) =>
                          // 带分支的档控件走切档清理(见 changeBranchSegment)。
                          field.branches
                            ? changeBranchSegment(index, value)
                            : setSegments((prev) => ({
                                ...prev,
                                [index]: value,
                              }))
                        }
                      />
                    </Block>
                  );

                case 'aspectGrid':
                  /*
                   * 一行 13px/500 #b0b4ba(左右各 8 内距),网格本身才是
                   * 那张卡。
                   */
                  return (
                    <div key={index} className="flex flex-col gap-[6px]">
                      <span className="px-[8px] text-[13px] leading-[20px] font-medium text-[#b0b4ba]">
                        {formCopy(field.title)}
                      </span>
                      <AspectGridCard
                        options={field.options}
                        value={aspect}
                        onChange={(v) => {
                          // 与 Output 卡那对互斥写法同款:点档 = 关 Auto。
                          setAutoAspect(false);
                          setAspect(v);
                        }}
                        columns={5}
                      />
                    </div>
                  );

                case 'slider':
                  return (
                    <SliderField
                      key={index}
                      title={formCopy(field.title)}
                      min={field.min}
                      max={field.max}
                      value={sliders[index] ?? field.value}
                      unit={field.unit}
                      step={field.step}
                      resettable={field.resettable}
                      readout={field.readout}
                      precision={field.precision}
                      signed={field.signed}
                      onChange={(value) =>
                        setSliders((prev) => ({ ...prev, [index]: value }))
                      }
                      onReset={() =>
                        setSliders((prev) => ({
                          ...prev,
                          [index]: field.value,
                        }))
                      }
                    />
                  );

                case 'checkbox':
                  // 就在 Generate 正上方(camera-angle 的
                  // `Create all angles`)。此前渲染在末卡之后,正好被那条
                  // sticky 的提交条盖住,要滚到底才露出来。渲染位置见
                  // 下面提交条那段。
                  return null;

                case 'switch': {
                  const on = checks[index] ?? field.value;
                  return (
                    <div key={index} className="space-y-3">
                      <SwitchField
                        label={formCopy(field.label)}
                        checked={on}
                        onChange={(value) =>
                          setChecks((prev) => ({ ...prev, [index]: value }))
                        }
                      />
                      {on && renderReveals(field.reveals, index)}
                    </div>
                  );
                }

                case 'notice':
                  return <Notice key={index} text={field.text} />;

                case 'advanced': {
                  /*
                   * 0–1 细调杆 + Strength + Subject detection + Face
                   * enhancement 开关)。嵌套项的状态下标用 `(父+1)*100+子`
                   * 隔开,不与顶层下标撞车 —— 顶层字段数远小于 100。
                   */
                  const nested = field.fields ?? [];
                  return (
                    <div
                      key={index}
                      className="flex flex-col gap-1 rounded-[16px] border border-[#d6e1ff]/[0.02] bg-[#16181a] p-1"
                    >
                      <button
                        type="button"
                        onClick={() => setAdvancedOpen(!advancedOpen)}
                        aria-expanded={advancedOpen}
                        className="flex w-full cursor-pointer items-center px-3 py-2 text-[14px] font-semibold text-white"
                      >
                        {formCopy(field.title)}
                        <span
                          aria-hidden="true"
                          className={`ml-auto text-[#9ba1a6] transition-transform ${
                            advancedOpen ? 'rotate-90' : ''
                          }`}
                        >
                          <svg width="10" height="10" viewBox="0 0 10 10">
                            <path d="M3 1.5 8 5 3 8.5Z" fill="currentColor" />
                          </svg>
                        </span>
                      </button>
                      {advancedOpen && nested.length > 0 && (
                        <div className="space-y-3 px-3 pb-2">
                          {nested.map((child, childIndex) => {
                            const slot = nestedSlot(index, childIndex);
                            if (child.kind === 'prompt') {
                              /*
                               * Generative/Creative 档的「Describe what
                               * you want」)。值走通用 prompt 通道 ——
                               * authoredPrompt 汇总全部 prompts 槽位,
                               * 提交体的 prompt 就是它(Auto prompt 开着
                               * 时提交口置空)。钮集按声明出,缺省空集
                               * (声明引入前这里一颗钮都没有);
                               * enhance / expand 作用于顶层框,不在这里摆。
                               */
                              const actions = child.actions ?? [];
                              const autoOn = child.autoPrompt
                                ? (checks[slot] ?? false)
                                : false;
                              return (
                                <div key={slot}>
                                  <p className="mb-1.5 text-[12px] text-[#9ba1a6]">
                                    {formCopy(child.title)}
                                  </p>
                                  {child.autoPrompt && (
                                    <SwitchField
                                      label={formCopy(child.autoPrompt.label)}
                                      checked={autoOn}
                                      onChange={(value) =>
                                        setChecks((prev) => ({
                                          ...prev,
                                          [slot]: value,
                                        }))
                                      }
                                    />
                                  )}
                                  {/*
                                        Auto prompt 开着:外层置灰且不可点
                                        opacity-50 aria-disabled),框里的字
                                        保留,关掉即恢复可编辑。
                                      */}
                                  <div
                                    aria-disabled={autoOn || undefined}
                                    style={
                                      autoOn
                                        ? {
                                            pointerEvents: 'none',
                                            opacity: 0.5,
                                          }
                                        : undefined
                                    }
                                  >
                                    <PromptField
                                      placeholder={formCopy(
                                        autoOn && child.autoPrompt
                                          ? child.autoPrompt.placeholder
                                          : child.placeholder
                                      )}
                                      value={prompts[slot] ?? ''}
                                      onChange={(value) =>
                                        setPrompts((prev) => ({
                                          ...prev,
                                          [slot]: value,
                                        }))
                                      }
                                      maxLength={child.maxLength}
                                      promptFromImage={
                                        PROMPT_ASSISTANCE_AVAILABLE &&
                                        actions.includes('scan')
                                      }
                                      generateFromImage={
                                        PROMPT_ASSISTANCE_AVAILABLE &&
                                        actions.includes('generateFromImage')
                                      }
                                      onPromptFromImage={() =>
                                        setI2p({ ...I2P_CLOSED, open: true })
                                      }
                                      onClear={
                                        actions.includes('clear')
                                          ? () =>
                                              setPrompts((prev) => ({
                                                ...prev,
                                                [slot]: '',
                                              }))
                                          : undefined
                                      }
                                    />
                                  </div>
                                </div>
                              );
                            }
                            if (child.kind === 'slider') {
                              return (
                                <SliderField
                                  key={slot}
                                  title={formCopy(child.title)}
                                  min={child.min}
                                  max={child.max}
                                  value={sliders[slot] ?? child.value}
                                  unit={child.unit}
                                  step={child.step}
                                  readout={child.readout}
                                  precision={child.precision}
                                  onChange={(value) =>
                                    setSliders((prev) => ({
                                      ...prev,
                                      [slot]: value,
                                    }))
                                  }
                                />
                              );
                            }
                            if (child.kind === 'segmented') {
                              return (
                                <div key={slot}>
                                  <p className="mb-1.5 text-[12px] text-[#9ba1a6]">
                                    {formCopy(child.title)}
                                  </p>
                                  <Segmented
                                    label={formCopy(child.title)}
                                    options={child.options}
                                    value={segments[slot] ?? child.value}
                                    onChange={(value) =>
                                      setSegments((prev) => ({
                                        ...prev,
                                        [slot]: value,
                                      }))
                                    }
                                  />
                                </div>
                              );
                            }
                            if (child.kind === 'switch') {
                              const on = checks[slot] ?? child.value;
                              return (
                                <div key={slot} className="space-y-3">
                                  <SwitchField
                                    label={formCopy(child.label)}
                                    checked={on}
                                    onChange={(value) =>
                                      setChecks((prev) => ({
                                        ...prev,
                                        [slot]: value,
                                      }))
                                    }
                                  />
                                  {on && renderReveals(child.reveals, slot)}
                                </div>
                              );
                            }
                            return null;
                          })}
                        </div>
                      )}
                    </div>
                  );
                }

                default:
                  return null;
              }
            })}

            {/* 多模型兼容性提示条(仅 multi-model 态)。它不是区块卡,
              上面那道 gap 已经把它与末卡隔开了。 */}
            {multi && selectedModels.length > 1 && (
              <Notice text="With several models picked, output settings fall back to what they all support." />
            )}

            {/*
             * 但两侧各吃一个 16 的 gap —— 于是末个字段与提交条之间恰好 32。
             */}
            {inlineSubmit && (
              <>
                <div className="min-h-0 flex-1" />
                {submitControls}
                {submitErrorLine}
              </>
            )}
          </div>

          {/* 底部提交条:贴在滚动容器底部,底色 = 面板底 95% + 背景模糊,
                · 带复选行(camera-angle):`16 12` + gap 12,整条 106 高
                · 不带(其余各面):`12` + gap 6,整条 72 高 */}
          {!inlineSubmit && (
            <div
              className={`sticky bottom-0 z-20 mt-auto flex shrink-0 flex-col bg-[#121314]/95 px-3 backdrop-blur-md ${
                submitCheckbox ? 'gap-3 py-4' : 'gap-1.5 py-3'
              }`}
            >
              {submitCheckbox && (
                <CheckboxField
                  label={formCopy(submitCheckbox.field.label)}
                  checked={
                    checks[submitCheckbox.index] ?? submitCheckbox.field.value
                  }
                  onChange={(value) =>
                    setChecks((prev) => ({
                      ...prev,
                      [submitCheckbox.index]: value,
                    }))
                  }
                />
              )}
              {submitControls}
              {/* 提交失败的话放条内 —— 放在条外会被这条 sticky 的挡住,
                  用户滚到底才看得见。 */}
              {submitErrorLine}
            </div>
          )}
        </div>
      </div>

      {/* 域 dock 只属于工具页;聊天列里这块面板是覆盖层,底下已经是聊天的壳。 */}
      {isWorkbench && <SuiteDock active="image" />}

      {mountOverlays(
        <>
          <ModelSelector
            open={modelPanelOpen}
            // i2i 类面(variations/upscale…)只列有 i2i 能力的模型;
            // create-image(t2i 面)给全池(poolForTool 统一口径)。面板不认
            // ImageModel,这里投影成通用条目(与视频面共用同一个面板)。
            entries={selectorPool.map(imageModelToSelectorEntry)}
            // 推荐条 / 工具条 / 芯片只属于 supportsPseudoModels 的面
            // (create-image);其余面(image-variations 等)是纯行列表。
            mode={tool.supportsPseudoModels === true ? 'full' : 'simple'}
            menus={{ providers: PROVIDER_MENU, features: FEATURE_MENU }}
            // Auto 行 + 多选(Select Multiple)同样只在 create-image 出。
            // 聊天模式再关一道:面板对应**一张**提案、一次 PATCH+confirm,
            // Auto/multi 都是工作台 URL 上的伪段 —— multi 会让一次点击对同一
            // proposalId 连发 N 单(第 2 单起必 409),Auto 的报价模型与卡上
            // 的模型对不上;卡上本来就是具体模型,这里只认具体模型。
            allowAuto={tool.supportsPseudoModels === true && isWorkbench}
            title={formCopy(tool.slug === 'image-upscale' ? 'Model' : 'Models')}
            multi={multi}
            selected={selectedModels}
            onClose={() => setModelPanelOpen(false)}
            onSelect={(slug) => {
              setSelectedModels([slug]);
              setModelPanelOpen(false);
              syncModelRoute(slug);
            }}
            onToggleMulti={(slug) =>
              setSelectedModels((prev) =>
                prev.includes(slug)
                  ? prev.filter((item) => item !== slug)
                  : prev.length >= 4
                    ? prev
                    : [...prev, slug]
              )
            }
            onEnterMulti={() => {
              setMulti(true);
              // Auto 不参与多选:进入多选时落回其实际模型
              setSelectedModels((prev) => prev.map(effectiveSlug));
            }}
            onExitMulti={() => {
              setMulti(false);
              setSelectedModels((prev) =>
                prev.length > 0 ? prev.slice(0, 1) : [models[0].slug]
              );
            }}
          />

          <ImageHistoryDialog
            open={historyTarget !== null}
            onClose={() => setHistoryTarget(null)}
            onPick={pickFromHistory}
            selectedUrls={historySelection}
          />

          {/*
            canvas 压缩到限内再传,取消什么也不发。复用资产库的确认框组件。
          */}
          <AssetConfirmDialog
            open={oversizeUpload !== null}
            onOpenChange={(next) => {
              if (!next) setOversizeUpload(null);
            }}
            title={formCopy('File too large')}
            description={formCopy(
              oversizeUpload
                ? `Upload file size (${(
                    oversizeUpload.file.size /
                    (1024 * 1024)
                  ).toFixed(
                    1
                  )}MB) exceeds model limit (${oversizeUpload.limitMb}MB). Would you like to compress it to upload?`
                : undefined
            )}
            confirmLabel="Compress & Upload"
            cancelLabel="Cancel"
            onConfirm={() => {
              const pending = oversizeUpload;
              setOversizeUpload(null);
              if (!pending) return;
              void (async () => {
                setUploadingSlot(pending.slot);
                const compressed = await compressImageToSize(
                  pending.file,
                  pending.limitMb * 1024 * 1024
                );
                if (!compressed) {
                  setUploadingSlot(null);
                  setSlotUploadErrors((prev) => ({
                    ...prev,
                    [pending.slot]:
                      'Compression failed — please try another image.',
                  }));
                  return;
                }
                await performSlotUpload(pending.slot, compressed);
              })();
            }}
          />

          <ReferencePickerPanel
            open={refPicker !== null}
            tab={refPicker ?? 'entities'}
            onTabChange={setRefPicker}
            onClose={() => setRefPicker(null)}
            onPickImage={pickReferenceImage}
            onPickEntity={pickEntityRefs}
            selectedUrls={refs}
            remainingSlots={Math.max(0, refLimits.max - refs.length)}
          />

          <BrandKitPanel
            open={brandKitOpen}
            onClose={() => setBrandKitOpen(false)}
            modelLabel={
              selectedPool.length === 1 ? selectedPool[0]?.name : undefined
            }
            selection={brandKit?.selection ?? null}
            onChange={(selection, kit) => {
              const before = brandKitImageRefs(
                brandKit?.selection,
                brandKit?.kit
              ).map((entry) => entry.url);
              const after = brandKitImageRefs(selection, kit).map(
                (entry) => entry.url
              );
              setBrandKit({ selection, kit });
              // 品牌图与散图同一份 refs:撤勾的拿掉、新勾的追加,上限同 refLimits。
              setRefs((prev) => {
                const kept = prev.filter(
                  (url) => !before.includes(url) || after.includes(url)
                );
                const added = after.filter((url) => !kept.includes(url));
                return [...kept, ...added].slice(0, refLimits.max);
              });
            }}
          />

          <ReferencePreviewLightbox
            refs={refs}
            index={refPreview}
            onIndexChange={setRefPreview}
          />

          {/* 已选上传图的放大预览。单张,所以下标空间只有 0 —— 关掉即置 null。 */}
          <ReferencePreviewLightbox
            refs={uploadPreview ? [uploadPreview] : []}
            index={uploadPreview ? 0 : null}
            onIndexChange={(next) => {
              if (next === null) setUploadPreview(null);
            }}
          />

          <ImageToPromptDialog
            open={i2p.open}
            image={i2p.image}
            text={i2p.text}
            loading={i2p.loading}
            uploading={i2p.uploading}
            error={i2p.error}
            onUploadFiles={(files) => void i2pUpload(files)}
            onPickFromHistory={() => setHistoryTarget('i2p')}
            onUsePrompt={() => {
              if (i2p.text && promptFieldIndex >= 0) {
                setPromptValue(i2p.text);
              }
              setI2p(I2P_CLOSED);
              setHistoryTarget(null);
            }}
            onClose={() => {
              setI2p(I2P_CLOSED);
              if (historyTarget === 'i2p') setHistoryTarget(null);
            }}
          />

          <PromptExpandDialog
            open={expandOpen}
            value={promptValue}
            placeholder={formCopy(
              (() => {
                const field = fields[promptFieldIndex];
                return field?.kind === 'prompt' ? field.placeholder : '';
              })()
            )}
            onChange={setPromptValue}
            onClose={() => setExpandOpen(false)}
          />
        </>
      )}
    </div>
  );
}
