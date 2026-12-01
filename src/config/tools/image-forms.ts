/**
 * 图像域 creation forms —— 由模型目录**程序化生成**,不手写 N×M 矩阵。
 *
 * 表单 = 数据的派生物。本文件是**纯函数**:模型名录由调用方注入——
 * 生产路径从 registry 投影(src/shared/models/model-catalog.ts)取,
 * 单测喂 fixture;上/下架模型改数据库,本文件与注册表装配零改动。
 *
 * 按 input.imageUrls 有无切 capability——与 workbench.tsx 原先在前端算
 * withRefs 的逻辑同义,现在收进注册表,前端不再自带路由脑子。
 */
import { selectAutoImageModel } from '@/platform/kernel/auto-image-model';
import { z } from 'zod';

import { capabilityForTool } from '@/shared/blocks/image-suite/capability';
import { IMAGE_TOOLS } from '@/shared/blocks/image-suite/data';
import type {
  EditImageModel,
  ImageModel,
} from '@/shared/blocks/image-suite/types';
import {
  applyBrandKitToPrompt,
  BrandKitSubmission,
} from '@/shared/models/brand-kit-selection';
import {
  billingVariantOf,
  creditsForVariant,
} from '@/shared/models/price-variant';

import type { CreationFormDef, CreationResolveContext } from './types';

/**
 * loose:未知键透传(executor 端有白名单闸),已知键做形状与范围。
 */
const WorkbenchImageInput = z.looseObject({
  tool: z.string().min(1),
  prompt: z.string().default(''),
  /*
   * Auto 档的选模依据 = 用户原文。开着 Auto Polish 时 prompt 是 LLM 改写稿
   * (强制英文),拿它选模会与前端价签的预解析结论分叉。仅 create-image:auto
   * 消费;不影响生成(生成永远用 prompt)。
   */
  autoModelPrompt: z.string().optional(),
  aspectRatio: z.string().optional(),
  resolutionTier: z.string().optional(),
  imageCount: z.number().int().min(1).max(8).optional(),
  autoEnhancePrompt: z.boolean().optional(),
  visualReferences: z.array(z.string()).optional(),
  quality: z.string().optional(),
  outputFormat: z.string().optional(),
  /*
   * 本来就不丢未知键,显式声明是为了让契约看得见 —— 值域闸在 executor 的
   * parseImageInput,方言翻译在适配器层,与 quality/outputFormat 同一条链。
   */
  negativePrompt: z.string().optional(),
  promptExtend: z.boolean().optional(),
  imageUrls: z.array(z.string()).optional(),
  /**
   * 规则由 resolve 折进提示词,它带的图早已随 imageUrls 进来;整份落 toolParams
   * 留档(草稿 / Recreate 回灌要用)。只有带 `From Brand Kit` 的模型面会送。
   */
  brandKit: BrandKitSubmission.optional(),
  /**
   * 层(fal topaz / clarity 两个分支),这里只做形状与值域。整字段可选 ——
   */
  upscale: z
    .looseObject({
      mode: z.string().optional(),
      /**
       * UI 滑杆已收到端点真上限 4(2026-09-01 批④:16× 是假刻度,拖到 8×
       * 出的还是 4×);这里仍收 1..16 只为老客户端/直连调用的向后兼容 ——
       * 超 4 的值由适配器 clamp,不拒单。
       */
      factor: z.number().min(1).max(16).optional(),
      /** Topaz preset(端点 `model` 枚举原值,如 `Standard V2`) */
      preset: z.string().optional(),
      sharpen: z.number().min(0).max(1).optional(),
      denoise: z.number().min(0).max(1).optional(),
      fixCompression: z.number().min(0).max(1).optional(),
      strength: z.number().min(0.01).max(1).optional(),
      subjectDetection: z.enum(['All', 'Foreground', 'Background']).optional(),
      faceEnhancement: z.boolean().optional(),
      version: z.string().optional(),
      /*
       * Topaz Generative/Creative 档的 Advanced(LQW-58,fal OpenAPI 值域):
       * creativity / texture 为整数杆;face 两杆只在 faceEnhancement 为真时随体。
       */
      creativity: z.number().int().min(1).max(6).optional(),
      texture: z.number().int().min(1).max(5).optional(),
      autoPrompt: z.boolean().optional(),
      faceEnhancementStrength: z.number().min(0).max(1).optional(),
      faceEnhancementCreativity: z.number().min(0).max(1).optional(),
      /**
       * (clarity 端点 creativity 0–1)。独立键,不与 Topaz 的 creativity 共名。
       */
      enhancementLevel: z.number().min(0).max(1).optional(),
    })
    .optional(),
});

const EditImageInput = z.looseObject({
  tool: z.literal('edit-image'),
  prompt: z.string().min(1),
  editMode: z.enum(['describe', 'area', 'annotate']),
  /** 首图 = 待编辑主体,顺序即语义 */
  imageUrls: z.array(z.string()).min(1),
});

const hasImages = (input: Record<string, unknown>) =>
  Array.isArray(input.imageUrls) && input.imageUrls.length > 0;

/**
 * 走通用 workbench 的图像工具(8 个)。
 *
 * 判据是「有没有 field schema」而**不是**「slug 不等于 edit-image」:
 * `IMAGE_TOOLS` 里现在还住着两条 `fields: []` 的自有面板工具
 * (edit-image 画布式、animate-video 视频面),按 slug 排除只会记得排掉
 * 当时那一个 —— animate-video 上架时就会被静默配上一整排
 * `animate-video:{每个图像模型}` 的假表单(提交能力是 image.t2i,而那个面
 * 根本不生图)。以 fields 为判据,下一个自有面板的工具不必回头改这里。
 */
const WORKBENCH_TOOL_SLUGS = IMAGE_TOOLS.filter(
  (tool) => tool.fields.length > 0
).map((tool) => tool.slug);

/**
 * 张数按模型 countMax 收口(服务端钱闸):flux-2 系 fal 端点无 num_images
 * (一次恒一张,适配器会剥字段),imageCount>1 的提交若原样计费就是
 * 「按 N 份扣钱、交付 1 张」。UI 已钳,但直接打 API 的请求也必须在
 * 扣费口径上兜住。
 */
function cappedImageCount(
  input: Record<string, unknown>,
  model: ImageModel
): number {
  const raw =
    typeof input.imageCount === 'number' && input.imageCount >= 1
      ? Math.floor(input.imageCount)
      : 1;
  return Math.min(raw, model.countMax ?? raw);
}

function wrapChangeBackgroundPrompt(input: Record<string, unknown>): string {
  const userPrompt =
    typeof input.prompt === 'string' ? input.prompt.trim() : '';
  const imageCount = Array.isArray(input.imageUrls)
    ? input.imageUrls.length
    : 0;
  return [
    'Replace only the background of the input image.',
    'Keep the main subject, identity, pose, clothing, and foreground details unchanged.',
    userPrompt ? `The new background should be: "${userPrompt}".` : '',
    imageCount > 1
      ? 'Use the second input image as the visual reference for the new background.'
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * 品牌套件折进提示词(见 WorkbenchImageInput.brandKit 注):`brandKit` 从一等键
 * 挪到 toolParams.brandKit 留档,prompt 追加色值 / 字体 / 规则那一段。没带
 */
function withBrandKitFolded(
  input: Record<string, unknown>
): Record<string, unknown> {
  const parsed = BrandKitSubmission.safeParse(input.brandKit);
  if (!parsed.success) {
    const { brandKit: _brandKit, ...rest } = input;
    return rest;
  }
  const { brandKit: _brandKit, ...rest } = input;
  const toolParams =
    rest.toolParams && typeof rest.toolParams === 'object'
      ? { ...(rest.toolParams as Record<string, unknown>) }
      : {};
  toolParams.brandKit = parsed.data;
  return {
    ...rest,
    prompt: applyBrandKitToPrompt(
      typeof rest.prompt === 'string' ? rest.prompt : '',
      parsed.data
    ),
    toolParams,
  };
}

/**
 * 单价 = 投影目录的现行价按**提交体**取档(LQW-220):键由 billingVariantOf 拼
 * (内核 accept.ts 实扣调的是同一只),档价由 creditsForVariant 取(与内核
 */
function unitCreditsFor(
  model: ImageModel,
  input: Record<string, unknown>
): number {
  return creditsForVariant(model, billingVariantOf(input));
}

function workbenchForm(toolSlug: string, model: ImageModel): CreationFormDef {
  /*
   * imageCount 收口到模型上限——扣费(estimateCredits)与下发用同一值。
   * resolutionTier 缺省时按模型档集合补默认:非 UI 调用不带 tier 会让
   * 方言回落 preset,21:9 被静默坍缩成 16:9(带洞档模型如 4.5 也不能
   * 让端点默认落到台面下没有的档)。估价读的也是这一份(内核按它取档)。
   */
  const resolvedInput = (input: Record<string, unknown>) => ({
    ...withBrandKitFolded(input),
    ...(typeof input.imageCount === 'number'
      ? { imageCount: cappedImageCount(input, model) }
      : {}),
    ...(!input.resolutionTier && model.resolutionTiers?.length
      ? { resolutionTier: model.resolutionTiers[0].toLowerCase() }
      : {}),
    // 换背景面:用户原句包进「只换背景」指令模板(见上方头注)。
    ...(toolSlug === 'change-image-background'
      ? { prompt: wrapChangeBackgroundPrompt(input) }
      : {}),
  });
  return {
    formId: `${toolSlug}:${model.slug}`,
    tool: toolSlug,
    model: model.slug,
    referenceImages: {
      field: 'imageUrls',
      aliases: ['visualReferences'],
      max: model.i2i ? model.refImagesMax : 0,
    },
    inputSchema: WorkbenchImageInput,
    resolve: (input) => ({
      capability: hasImages(input) ? 'image.i2i' : capabilityForTool(toolSlug),
      canonicalModelId: model.slug,
      input: resolvedInput(input),
    }),
    estimateCredits: (input) => {
      // credits 来自投影目录(model_price 现行价)按提交体取档——价签与扣费同源。
      return (
        unitCreditsFor(model, resolvedInput(input)) *
        cappedImageCount(input, model)
      );
    },
  };
}

/**
 * Mode / Format 影子条的表单化身(LQW-56,照 video-forms 的 proShadowOf):
 * 比例、档位、张数上限继承父条,只换 slug 与价 —— estimateCredits 用影子
 * 自己的 credits,与内核按 canonicalModelId 取的 model_price 同源。只在
 * create-image 下注册:Mode / Format 只出现在那一面,其它工具仍提交父条。
 */
function shadowModelsOf(model: ImageModel): ImageModel[] {
  return (model.shadows ?? []).map((shadow) => ({
    ...model,
    slug: shadow.slug,
    credits: shadow.credits,
    // 影子条是独立 canonical、一口价:父条的分档表不属于它。
    creditsByVariant: undefined,
    shadows: undefined,
  }));
}

/** 带影子条的工具面(Mode / Format 卡只在 create-image 出现)。 */
const SHADOW_FORM_TOOL = 'create-image';

function autoCreateImageForm(models: readonly ImageModel[]): CreationFormDef {
  const available = models.filter((model) => model.available !== false);
  const select = (
    input: Record<string, unknown>,
    ctx?: CreationResolveContext
  ) => {
    /*
     * 而改写强制输出英文 —— 选模规则第一条「含中日韩字符 ⇒ qwen-image」
     */
    const prompt =
      typeof input.autoModelPrompt === 'string' && input.autoModelPrompt
        ? input.autoModelPrompt
        : typeof input.prompt === 'string'
          ? input.prompt
          : '';
    /*
     * 候选池必须跟着请求能力走:带图 = image.i2i,纯 t2i 模型
     * (qwen-image/recraft/z-image 这类)选中后内核 S9 必拒 CAPABILITY_UNSUPPORTED。
     * live/uniquelyRoutable 不是拍脑袋的字面量:投影目录的 available 就是
     * 「status=live 且该能力唯一可路由」四道闸的产物,过滤后恒真。
     * 池空(如全池无 i2i)由 selectAutoImageModel 抛
     * AutoModelUnavailableError,提交总线映射成 model_unavailable。
     */
    const pool = hasImages(input)
      ? available.filter(
          (model) =>
            model.i2i === true &&
            (input.imageUrls as unknown[]).length <= model.refImagesMax
        )
      : available;
    /*
     * 预算回落(2026-09-15):每张预算 = 可用积分 ÷ 张数。所选模型买不起就在
     * 买得起的子集上重跑同一套规则;一个都买不起保留原选择,让内核回
     * insufficient_credits(前端已有充值引导)。ctx 缺省 = 不回落。
     */
    const imageCount =
      typeof input.imageCount === 'number' && input.imageCount >= 1
        ? Math.floor(input.imageCount)
        : 1;
    const budgetCredits =
      typeof ctx?.availableCredits === 'number'
        ? Math.floor(ctx.availableCredits / imageCount)
        : undefined;
    const id = selectAutoImageModel(
      prompt,
      pool.map((model) => ({
        id: model.slug,
        live: true,
        uniquelyRoutable: true,
        credits: model.credits,
      })),
      { budgetCredits }
    );
    const model = pool.find((candidate) => candidate.slug === id);
    if (!model) throw new Error('Auto selected a model outside the catalog');
    return model;
  };
  return {
    formId: 'create-image:auto',
    tool: 'create-image',
    model: 'auto',
    referenceImages: {
      field: 'imageUrls',
      aliases: ['visualReferences'],
      max: Math.max(
        0,
        ...available
          .filter((model) => model.i2i)
          .map((model) => model.refImagesMax)
      ),
    },
    inputSchema: WorkbenchImageInput,
    resolve: (input, ctx) => {
      const model = select(input, ctx);
      const { autoModelPrompt: _autoModelPrompt, ...forwarded } = input;
      return {
        capability: hasImages(input) ? 'image.i2i' : 'image.t2i',
        canonicalModelId: model.slug,
        input: {
          ...forwarded,
          _auto: {
            selectedCanonicalModelId: model.slug,
            policyVersion: 'create-image-v1',
          },
          ...(typeof input.imageCount === 'number'
            ? { imageCount: cappedImageCount(input, model) }
            : {}),
        },
      };
    },
    estimateCredits: (input, ctx) => {
      const model = select(input, ctx);
      // resolve 原样转发提交体(不补档),内核按同一份键取档。
      return unitCreditsFor(model, input) * cappedImageCount(input, model);
    },
  };
}

function editImageForm(model: EditImageModel): CreationFormDef {
  return {
    formId: `edit-image:${model.slug}`,
    mediaInputs: { image: { field: 'imageUrls', array: true, max: 1 } },
    tool: 'edit-image',
    model: model.slug,
    inputSchema: EditImageInput,
    resolve: (input) => ({
      capability: capabilityForTool('edit-image'),
      canonicalModelId: model.slug,
      input,
    }),
    estimateCredits: () => model.credits,
  };
}

/**
 * 图像域全量表单:8 工具 × 生图池 + edit-image × 编辑池。
 * 纯函数——名录注入,无 IO;装配与缓存在 ../tools/index.ts。
 */
export function buildImageCreationForms(
  createModels: readonly ImageModel[],
  editModels: readonly EditImageModel[],
  variationModels: readonly ImageModel[] = createModels,
  upscaleModels: readonly ImageModel[] = []
): CreationFormDef[] {
  /*
   * 逐工具池:variations 与 upscale 各有独立名录(前者是 i2i 展示白名单,
   * upscale 池空(迁移未跑)时回落生图池,表单集与引入前逐条一致。
   */
  const poolFor = (toolSlug: string): readonly ImageModel[] => {
    if (toolSlug === 'image-variations') return variationModels;
    if (toolSlug === 'image-upscale' && upscaleModels.length > 0) {
      return upscaleModels;
    }
    return createModels;
  };
  return [
    ...(createModels.some((model) => model.available !== false)
      ? [autoCreateImageForm(createModels)]
      : []),
    ...WORKBENCH_TOOL_SLUGS.flatMap((toolSlug) =>
      poolFor(toolSlug)
        .filter((model) => model.available !== false)
        .flatMap((model) => [
          workbenchForm(toolSlug, model),
          ...(toolSlug === SHADOW_FORM_TOOL
            ? shadowModelsOf(model).map((shadow) =>
                workbenchForm(toolSlug, shadow)
              )
            : []),
        ])
    ),
    ...editModels.map((model) => editImageForm(model)),
  ];
}
