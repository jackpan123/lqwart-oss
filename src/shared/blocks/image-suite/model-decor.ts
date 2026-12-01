/**
 * 模型 UI 装饰表 —— 投影架构的「代码半边」。
 *
 * 分工(PR #122 拆解 §8 的欠账兑现):**运行时真相**(模型存在性/上下架/
 * 价格/能力)从 registry 三表投影(src/shared/models/model-catalog.ts),
 * 本表只留**产品修饰**:路由段、tagline 文案、徽章、比例档、参考图上限、
 * 推荐位、GPT 专属扩展段、编辑模式禁用闸。这些是 UI/文案决策,不是库里
 * 的事实——塞进 DB 会把「改文案」变成「跑迁移」。
 *
 * 合成规则(model-catalog.projectImageCatalog):
 * - DB 有行、装饰有条 → 完整卡(顺序按装饰表 order);
 * - DB 有行、装饰缺条 → 兜底卡(name=DB displayName、默认比例档、无徽章,
 *   排在有装饰的后面)——**上新模型只加 DB 三行就能出现在前端**,装饰是
 *   可选打磨;
 * - 装饰有条、DB 无行(下架/改名) → 不显示。DB 是白名单。
 *
 * client-safe:纯数据,无 drizzle/db 依赖(asset-flows 等客户端模块直读)。
 */
import type { AspectRatio, ModelFeatureTag, ResolutionTier } from './types';

export const CREATE_RATIOS: AspectRatio[] = [
  '9:16',
  '2:3',
  '3:4',
  '4:5',
  '1:1',
  '5:4',
  '4:3',
  '3:2',
  '16:9',
  '21:9',
];
/** gpt-image-2 独多一档 9:21(其表单 zod 实证 11 档)。 */
export const CREATE_RATIOS_GPT: AspectRatio[] = ['9:21', ...CREATE_RATIOS];

/*
 * GPT Image 1.5 的端点 image_size 是硬枚举,只有三个值(2026-08-14 OpenAPI 实证:
 * GptImage15Input.image_size enum = 1024x1024 / 1536x1024 / 1024x1536),
 * 分别就是 1:1 / 3:2 / 2:3。此前这里摆 7 档,而 gpt15Size() 把 16:9、4:3 一并
 * 折进 1536x1024、9:16、3:4 一并折进 1024x1536 —— 选 16:9 实际出 3:2,四档是
 * 假开关。与本文件 gpt-image-1.5 装饰条上「摆 1K/2K/4K 档就是假开关」同一条纪律。
 */
const GPT_15_RATIOS: AspectRatio[] = ['2:3', '1:1', '3:2'];

/**
 * 8 档宽比集(无 4:5/5:4):kling/kontext 端点 aspect_ratio 枚举与标准档的
 * 端点 image_size 收自定义 {width,height}(OpenAPI 实证),方言按
 * 比例×分辨率精确算宽高下发,档位不打折。
 */
const WIDE8_RATIOS: AspectRatio[] = [
  '9:16',
  '2:3',
  '3:4',
  '1:1',
  '4:3',
  '3:2',
  '16:9',
  '21:9',
];
const KLING_RATIOS: AspectRatio[] = WIDE8_RATIOS;
/** flux-pro/kontext 同 8 档(其枚举另含 9:21,不入 UI 档)。 */
const KONTEXT_RATIOS: AspectRatio[] = WIDE8_RATIOS;

/**
 * 或端点比例枚举未完全实证(wan/recraft)时的安全子集。
 */
const PRESET_RATIOS: AspectRatio[] = ['9:16', '3:4', '1:1', '4:3', '16:9'];

/**
 * 端点 image_size 没有 auto 值 —— presetImageSize('Auto') 返回 undefined,
 */
const ZIMAGE_RATIOS: AspectRatio[] = ['Auto', ...PRESET_RATIOS];

/**
 * 端点 image_size 收自定义 {width,height}(OpenAPI 实证),方言按比例算宽高,
 * 不再受 5 档安全子集限制。
 */
const RECRAFT_RATIOS: AspectRatio[] = CREATE_RATIOS.filter((r) => r !== '21:9');

/**
 * 端点 aspect_ratio 枚举 13 档逐条对上(2:1/20:9/19.5:9/1:2/9:19.5/9:20 是
 * 它独有的超宽超高档);首档 Auto 不在枚举里 —— 方言层不下发该字段,
 */
const GROK_RATIOS: AspectRatio[] = [
  'Auto',
  '9:20',
  '9:19.5',
  '9:16',
  '1:2',
  '2:3',
  '3:4',
  '1:1',
  '4:3',
  '3:2',
  '16:9',
  '2:1',
  '19.5:9',
  '20:9',
];

export type CreateModelDecor = {
  /** URL 路由段(/suite/create-image/{routeSlug});与 canonicalModelId 解耦 */
  routeSlug: string;
  tagline: string;
  badges: ('Reference' | '2K' | '3K' | '4K')[];
  flags?: ('New' | 'Fast')[];
  /**
   * 单次生成张数上限。缺省 = 工具级上限(create-image 为 8)。
   *
   * 注意这**不再等同于**端点 `num_images` 的上限:端点吐不下的张数由 fal
   * 适配器拆批兑现(fal-ai/nano-banana-2 的 OpenAPI 上限是 4,面板照样能要
   * 8 张)。这里写死一个值,意思是「这个模型我们只让要这么多」——
   * flux-2 系那三条端点 schema 里连 num_images 字段都没有,一次一张,8 张
   * 就是 8 次提交,延迟与失败面都翻八倍,所以留在 1。
   */
  countMax?: number;
  /** 参考图张数/单张体积上限;DB capabilities.ref_images_max 优先于此值 */
  refImagesMax: number;
  refImageMaxMb: number;
  refTotalMaxMb?: number;
  /**
   * 的副行是 buildReferenceSubtitle 按 constraints 拼的多子句(格式 → MB max
   * → MB total → MP max → 边长区间),我们此前只有一根「JPEG/PNG/WEBP, N MB
   * max」的死模板,MP 与边长两段永远出不来。MB 两值仍走上面的
   * refImageMaxMb / refTotalMaxMb(它们要过 model-catalog 投影进 ImageModel,
   * 别处还有消费方);这里只补投影之外的展示段,由 workbench 直查本表。
   * `formats: null` = 不输出格式前缀(grok-imagine-image-2 的副行就没有)。
   */
  refConstraints?: {
    formats?: string[] | null;
    maxMegapixels?: number;
    minPx?: number;
    maxPx?: number;
  };
  /**
   * gpt-image-2 这一款,面板提示语就写着「only available with Image 2」)。
   * 缺省 = 那两格走通用的 `Images` / `Characters & Worlds`。
   */
  brandKit?: boolean;
  autoPolishDefault?: boolean;
  /**
   * 缺省 true —— 工具级 data.ts 的 autoPolish 仍是默认形态,这里只做逐模型
   * 摘除。
   */
  showAutoPolish?: boolean;
  /**
   * 真有 Auto 语义的模型(z-image / grok 系)Auto 就在自己的 ratios 里,
   * 不再由 workbench 凭空前置一格。
   */
  defaultRatio?: AspectRatio;
  defaultCount?: number;
  hideReferenceNotice?: boolean;
  promptPlaceholder?: string;
  ratios: AspectRatio[];
  /**
   * 缺省=按徽章推导连续前缀(向后兼容)。
   */
  resolutionTiers?: ResolutionTier[];
  recommended?: boolean;
  /**
   * Output 浮层/提示词区的扩展控件,逐模型(端点 OpenAPI 实证才声明,
   * 否则就是假开关)。quality/outputFormat 是 gpt 系;negativePrompt 与
   */
  extras?: {
    /**
     * `true` = gpt 系三档(low/medium/high,默认 low);对象形 = 档位随端点
     * 枚举收窄(grok-imagine-image-2 只有 low|medium)或换默认(z-image 默认
     * medium)。切模型不重置 quality 状态,**合法性在提交口与卡面统一夹取**
     * (resolveQualityDecor):带着别家的档切过来,不合法就落本模型默认 ——
     * 否则 z-image 的 high 会被原样送进只收 low|medium 的 grok v2.0,422。
     */
    quality?: boolean | { tiers: string[]; default: string };
    outputFormat?: boolean;
    negativePrompt?: boolean;
    promptExtend?: boolean;
  };
  /**
   * Mode / Format 组合声明(LQW-56)。只在 create-image 单选态生效;其它工具
   * 与多选态一律提交父条。渲染器不按模型 slug 分叉 —— 选项、默认值、组合
   * 映射、分辨率门控全部写在这里。
   */
  variants?: CreateModelVariants;
  /** 模型选择器展示序(小在前);无装饰的兜底卡排全部之后 */
  order: number;
};

export type VariantOption = { value: string; label: string };

export type CreateModelVariants = {
  mode?: { options: VariantOption[]; default: string; tooltip?: string };
  format?: { options: VariantOption[]; default: string };
  /**
   * 组合 → 提交目标 canonicalModelId。键 = variantKey(mode, format)(缺的轴
   * 不进键)。默认组合映射父条自己;其余是影子条,过不了闸的组合整个不出现。
   */
  targets: Record<string, string>;
  /**
   * 分辨率门控,按 Mode:`tiers` = Output 浮层摆出的档;`disabled` = 该档位
   * 置灰;`disabledWithRefs` = 带参考图时再置灰。选中档被置灰时落回第一个
   * 可选档(不改用户记着的档,门控解除后自动回来)。
   */
  tiersByMode?: Record<
    string,
    {
      tiers: ResolutionTier[];
      disabled?: ResolutionTier[];
      disabledWithRefs?: ResolutionTier[];
    }
  >;
  defaultResolution?: ResolutionTier;
};

export type EditModelDecor = {
  tagline: string;
  disabledModes: readonly ('describe' | 'area' | 'annotate')[];
  order: number;
};

export type ModelPresentation = {
  canonicalModelId: string;
  routeSlug: string;
  name: string;
  description: string;
  flags: ('New' | 'Fast')[];
  featureTags: ModelFeatureTag[];
  vendorFilter: string;
  order: number;
  recommended?: {
    r2Key: string;
    mediaType: 'image' | 'video';
  };
};

type PresentationRow = readonly [
  canonicalModelId: string,
  routeSlug: string,
  name: string,
  description: string,
  flags: readonly ('New' | 'Fast')[],
  featureTags: readonly ModelFeatureTag[],
  vendorFilter: string,
];

/*
 * 补回一行 PRESENTATION_ROWS 即可,不必重建控件配置。
 */
const PRESENTATION_ROWS = [
  [
    'gpt-image-2',
    'gpt-image-2',
    'GPT Image 2',
    'OpenAI image model · reference images',
    ['New'],
    ['Reference'],
    'OpenAI',
  ],
  [
    'gemini-3.1-flash-lite-image',
    'nano-banana-2-lite',
    'Nano Banana 2 Lite',
    'Google image model · reference images',
    ['New'],
    ['Reference'],
    'Google',
  ],
  [
    'gemini-3.1-flash-image',
    'nano-banana-2',
    'Nano Banana 2',
    'Google image model · reference images, up to 4K',
    ['New'],
    ['Reference', '4K'],
    'Google',
  ],
  [
    'seedream-5.0-pro',
    'byte-plus-seedream-5-pro',
    'Seedream 5.0 Pro',
    'Seedream image model · reference images, up to 2K',
    ['New'],
    ['Reference', '2K'],
    'Seedream',
  ],
  [
    'gemini-3-pro-image',
    'nano-banana-pro',
    'Nano Banana Pro',
    'Google image model · reference images, up to 4K',
    [],
    ['Reference', '4K'],
    'Google',
  ],
  [
    'recraft-v4',
    'recraft-v4',
    'Recraft V4',
    'Recraft image model · up to 2K',
    ['New'],
    ['2K', 'SVG'],
    'Recraft',
  ],
  [
    'wan-2.7-image',
    'wan2-7-image',
    'Wan 2.7',
    'Wan image model · reference images, up to 4K',
    ['New'],
    ['Reference', '4K'],
    'Wan',
  ],
  [
    'grok-imagine-image-2',
    'grok-imagine-image-2',
    'Grok Imagine Image 2.0',
    'xAI image model · reference images, up to 2K',
    [],
    ['Reference', '2K'],
    'xAI',
  ],
  [
    'grok-imagine',
    'grok-imagine',
    'Grok Imagine',
    'xAI image model · reference images, up to 2K',
    ['New', 'Fast'],
    ['Reference', '2K'],
    'xAI',
  ],
  [
    'seedream-5.0-lite',
    'byte-plus-seedream-5-lite',
    'Seedream 5.0 Lite',
    'Seedream image model · reference images, up to 3K',
    [],
    ['Reference', '3K'],
    'Seedream',
  ],
  [
    'seedream-4.5',
    'byte-plus-seedream-4-5',
    'Seedream 4.5',
    'Seedream image model · reference images, up to 4K',
    ['Fast'],
    ['Reference', '4K'],
    'Seedream',
  ],
  [
    'kling-3-omni',
    'kling-3-omni',
    'Kling 3.0 Omni',
    'Kling image model · reference images, up to 4K',
    [],
    ['Reference', '4K'],
    'Kling',
  ],
  [
    'gemini-2.5-flash-image',
    'nano-banana',
    'Nano Banana',
    'Google image model · reference images',
    [],
    ['Reference'],
    'Google',
  ],
  [
    'seedream-4.0',
    'byte-plus-seedream-4',
    'Seedream 4.0',
    'Seedream image model · reference images, up to 4K',
    [],
    ['Reference', '4K'],
    'Seedream',
  ],
  [
    'qwen-image-3',
    'qwen-image-3',
    'Qwen Image 3.0',
    'Qwen image model · reference images',
    ['New'],
    ['Reference'],
    'Qwen',
  ],
  [
    'qwen-image-2',
    'qwen-image-2',
    'Qwen Image 2',
    'Qwen image model',
    ['Fast'],
    ['Open-source'],
    'Qwen',
  ],
  [
    'kling-o1',
    'kling-O1',
    'Kling O1',
    'Kling image model · reference images, up to 2K',
    [],
    ['Reference', '2K'],
    'Kling',
  ],
  [
    'flux-kontext-pro',
    'flux-kontext-pro',
    'Flux Kontext Pro',
    'Flux image model · reference images',
    [],
    ['Reference'],
    'Flux',
  ],
  [
    'gpt-image-1.5',
    'gpt-image-1-5',
    'GPT Image 1.5',
    'OpenAI image model · reference images',
    [],
    ['Reference'],
    'OpenAI',
  ],
  [
    'flux-2-pro',
    'flux-2-pro',
    'Flux 2 Pro',
    'Flux image model · reference images',
    [],
    ['Reference'],
    'Flux',
  ],
  [
    'z-image-turbo',
    'z-image',
    'Z-Image',
    'Z-image image model · variations',
    [],
    ['Variations'],
    'Z-image',
  ],
  [
    'qwen-image-max',
    'qwen-image-max',
    'qwen-image-max',
    'Qwen image model',
    [],
    ['Open-source'],
    'Qwen',
  ],
  // 商用档位——plus 只有阿里百炼官方 API 有(fal 无端点,2026-08-13 OpenAPI
  // 探测 404),owner 拍板不为一个模型多接一个供应商;开源版以自己的名字
  [
    'qwen-image',
    'qwen-image',
    'Qwen Image',
    'Qwen image model',
    [],
    ['Open-source'],
    'Qwen',
  ],
  [
    'flux-2-klein-9b',
    'flux-2-klein-9b',
    'Flux 2 Klein 9B',
    'Flux image model · reference images',
    [],
    ['Reference'],
    'Flux',
  ],
  [
    'flux-2-max',
    'flux-2-max',
    'Flux 2 Max',
    'Flux image model · reference images',
    [],
    ['Reference'],
    'Flux',
  ],
  [
    'flux-2-flex',
    'flux-2-flex',
    'Flux 2 Flex',
    'Flux image model · reference images',
    [],
    ['Reference'],
    'Flux',
  ],
  [
    'flux-1-dev',
    'flux-1-dev',
    'Flux 1 Dev',
    'Flux image model · variations',
    [],
    ['Variations'],
    'Flux',
  ],
  [
    'flux-1.1-pro',
    'flux-1-1-pro',
    'Flux 1.1 Pro',
    'Flux image model',
    [],
    ['Open-source'],
    'Flux',
  ],
  [
    'flux-kontext-max',
    'flux-kontext-max',
    'Flux Kontext Max',
    'Flux image model · reference images',
    [],
    ['Reference'],
    'Flux',
  ],
  [
    'juggernaut-flux-pro',
    'juggernaut-flux-pro',
    'Juggernaut Flux Pro',
    'Flux image model · variations',
    [],
    ['Variations'],
    'Flux',
  ],
  [
    'juggernaut-xl',
    'juggernaut-xl',
    'Juggernaut XL',
    'SD image model · variations',
    [],
    ['Variations'],
    'SD',
  ],
  [
    'dynavision-xl',
    'dynavision-xl',
    'DynaVision XL',
    'SD image model · variations',
    [],
    ['Variations'],
    'SD',
  ],
] as const satisfies readonly PresentationRow[];

const RECOMMENDED_BY_ID = {
  'gpt-image-2': {
    r2Key: 'suite/create-image/models/2026-08-13/gpt-image-2.mp4',
    mediaType: 'video',
  },
  'gemini-3.1-flash-lite-image': {
    r2Key: 'suite/create-image/models/2026-08-13/nano-banana-2-lite.mp4',
    mediaType: 'video',
  },
  'seedream-5.0-pro': {
    r2Key: 'suite/create-image/models/2026-08-13/seedream-5-pro.mp4',
    mediaType: 'video',
  },
} as const;

export const CREATE_MODEL_PRESENTATION: readonly ModelPresentation[] =
  PRESENTATION_ROWS.map(
    (
      [
        canonicalModelId,
        routeSlug,
        name,
        description,
        flags,
        featureTags,
        vendorFilter,
      ],
      order
    ) => ({
      canonicalModelId,
      routeSlug,
      name,
      description,
      flags: [...flags],
      featureTags: [...featureTags],
      vendorFilter,
      order,
      ...(canonicalModelId in RECOMMENDED_BY_ID
        ? {
            recommended:
              RECOMMENDED_BY_ID[
                canonicalModelId as keyof typeof RECOMMENDED_BY_ID
              ],
          }
        : {}),
    })
  );

/**
 * Create Image catalog with a feature filter applied. Keep the presentation
 * order independent here; the registry projector later removes entries that
 * do not currently have a live, uniquely routable `image.i2i` lane.
 */
const VARIATION_PRESENTATION_ROWS = [
  [
    'gpt-image-2',
    'gpt-image-2',
    'GPT Image 2',
    "OpenAI's next-gen image editing",
    ['New'],
    ['Reference'],
    'OpenAI',
  ],
  [
    'grok-imagine',
    'grok-imagine',
    'Grok Imagine',
    "xAI's Aurora-powered image editing",
    ['New', 'Fast'],
    ['Reference'],
    'xAI',
  ],
  [
    'juggernaut-flux-pro',
    'juggernaut-flux-pro',
    'Juggernaut Flux Pro',
    'Enhanced naturalism & fidelity',
    [],
    ['Variations'],
    'Flux',
  ],
  [
    'z-image-turbo',
    'z-image',
    'Z-Image',
    'Enhanced speed & iteration efficiency',
    [],
    ['Variations'],
    'Z-image',
  ],
  [
    'sdxl',
    'sdxl',
    'SDXL',
    'SDXL tuned for versatile creative imagery',
    [],
    ['Variations'],
    'SD',
  ],
  [
    'juggernaut-xl',
    'juggernaut-xl',
    'Juggernaut XL',
    'SDXL with strong realism and detail',
    [],
    ['Variations'],
    'SD',
  ],
  [
    'dynavision-xl',
    'dynavision-xl',
    'DynaVision XL',
    'Stylized 3D all-in-one SDXL checkpoint',
    [],
    ['Variations'],
    'SD',
  ],
  [
    'wai-ani-ponyxl',
    'wai-ani-ponyxl',
    'WAI-ANI PonyXL',
    'Pony-based SDXL anime checkpoint',
    [],
    ['Variations'],
    'SD',
  ],
] as const satisfies readonly PresentationRow[];

export const VARIATION_MODEL_PRESENTATION: readonly ModelPresentation[] =
  VARIATION_PRESENTATION_ROWS.map(
    (
      [
        canonicalModelId,
        routeSlug,
        name,
        description,
        flags,
        featureTags,
        vendorFilter,
      ],
      order
    ) => ({
      canonicalModelId,
      routeSlug,
      name,
      description,
      flags: [...flags],
      featureTags: [...featureTags],
      vendorFilter,
      order,
    })
  );

/**
 * Image Upscale 池(整池只有两条,展示序 Topaz 在前)。
 *
 * `/suite/image-upscale/auto`(200)。按旧读数写的 `routeSlug: ''` 让我们
 * 两面正好对调,还把 /auto 变成 404。
 */
const UPSCALE_PRESENTATION_ROWS = [
  [
    'topaz-upscale',
    'topaz-lab',
    'Topaz',
    'Upscaling by Topaz.',
    [],
    [],
    'Topaz',
  ],
  [
    'house-upscale',
    'auto',
    'Lqwart Upscale',
    "Upscale images with Lqwart's Precise, Refined, and Creative modes.",
    [],
    [],
    'LQW Art',
  ],
] as const satisfies readonly PresentationRow[];

export const UPSCALE_MODEL_PRESENTATION: readonly ModelPresentation[] =
  UPSCALE_PRESENTATION_ROWS.map(
    (
      [
        canonicalModelId,
        routeSlug,
        name,
        description,
        flags,
        featureTags,
        vendorFilter,
      ],
      order
    ) => ({
      canonicalModelId,
      routeSlug,
      name,
      description,
      flags: [...flags],
      featureTags: [...featureTags],
      vendorFilter,
      order,
    })
  );

/** 生图池装饰(键 = canonicalModelId;内容自原 IMAGE_MODELS 手抄迁移)。 */
export const CREATE_MODEL_DECOR: Record<string, CreateModelDecor> = {
  'gpt-image-2': {
    routeSlug: 'gpt-image-2',
    tagline: 'Image model',
    badges: ['Reference'],
    flags: ['New'],
    // 0/16、单张 50MB、总量 50MB;Auto Polish 默认开;placeholder 独有短句。
    refImagesMax: 16,
    refImageMaxMb: 50,
    refTotalMaxMb: 50,
    brandKit: true,
    autoPolishDefault: true,
    promptPlaceholder: 'Describe the image',
    ratios: CREATE_RATIOS_GPT,
    defaultRatio: '1:1',
    recommended: true,
    // (openai/gpt-image-2)已实证收 quality + output_format。
    // LQW-213 乙曾收成只留 Low 止血;LQW-220 迁移 0105 落了按 Quality 分档价
    // (~low 89 / ~medium 89 / ~high 319),改回 gpt 系三档默认 Low(true 形)。
    // 价签与实扣同走 price-variant 的 billingVariantOf → creditsForVariant;面上
    // 每一档都必须有对应的 '~<档>' 价行(tests/kernel/gpt-image-2-quality-pricing 哨兵)。
    extras: { quality: true, outputFormat: true },
    /*
     * 不设 resolutionTiers。#140 给本模型显式补过 ['1K','2K','4K'],但两头都
     * 不成立:① fal 的 gpt-image 方言分支只送 presetImageSize(比例→6 档预设),
     * gpt-image-2 的 featureTags 只有 'Reference',并无 4K 标(与 gpt-image-1.5
     * 同款结论)。摆着就是假开关,#113「gpt 不造假 4K」那条纪律同样适用。
     * 端点 image_size 本身收 {width,height}(OpenAPI 实证),将来要真做多档就
     */
    order: 0,
  },
  'gpt-image-1.5': {
    routeSlug: 'gpt-image-1-5',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 16,
    refImageMaxMb: 50,
    refTotalMaxMb: 50,
    autoPolishDefault: true,
    promptPlaceholder: 'Describe the image',
    ratios: GPT_15_RATIOS,
    extras: {
      quality: { tiers: ['low', 'medium', 'high'], default: 'medium' },
      outputFormat: true,
    },
    // 不设 resolutionTiers:fal GPT_15 方言按比例映射固定 1024/1536 尺寸,
    // resolutionTier 整个被忽略 —— 摆 1K/2K/4K 档就是假开关(#113 纪律:
    order: 18,
  },
  'gemini-3.1-flash-lite-image': {
    routeSlug: 'nano-banana-2-lite',
    tagline: 'Image model',
    badges: ['Reference'],
    flags: ['Fast'],
    refImagesMax: 10,
    refImageMaxMb: 20,
    promptPlaceholder:
      "Describe the image, e.g. 'a red bicycle against a brick wall at dusk'.",
    ratios: CREATE_RATIOS,
    defaultRatio: '1:1',
    recommended: true,
    order: 1,
  },
  'gemini-3.1-flash-image': {
    routeSlug: 'nano-banana-2',
    tagline: 'Image model',
    badges: ['Reference', '4K'],
    refImagesMax: 14,
    refImageMaxMb: 20,
    ratios: CREATE_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K', '4K'],
    order: 2,
    defaultCount: 2,
  },
  'gemini-3-pro-image': {
    routeSlug: 'nano-banana-pro',
    tagline: 'Image model',
    badges: ['Reference', '4K'],
    refImagesMax: 14,
    refImageMaxMb: 20,
    ratios: CREATE_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K', '4K'],
    order: 3,
    defaultCount: 2,
  },
  'seedream-5.0-pro': {
    routeSlug: 'byte-plus-seedream-5-pro',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    refImagesMax: 10,
    // (此前 10 是收紧了 3 倍 —— 用户 30MB 的图我们不让传)。
    refImageMaxMb: 30,
    refConstraints: { maxMegapixels: 36, minPx: 15, maxPx: 6000 },
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    defaultCount: 2,
    resolutionTiers: ['1K', '2K'],
    order: 3,
  },
  'seedream-4.5': {
    routeSlug: 'byte-plus-seedream-4-5',
    tagline: 'Image model',
    badges: ['Reference', '4K'],
    refImagesMax: 14,
    refImageMaxMb: 10,
    refConstraints: { maxMegapixels: 36, minPx: 15, maxPx: 6000 },
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    recommended: true,
    resolutionTiers: ['2K', '4K'],
    order: 4,
    defaultCount: 2,
  },
  'grok-imagine-image-2': {
    /*
     * fal 端点 xai/grok-imagine-image/v2.0/{text-to-image,edit}(OpenAPI
     * 实证):aspect_ratio 13 档枚举与 1.0 逐值相同、resolution '1k'|'2k'、
     * num_images ≤4 —— 适配器的 grok-imagine 分支(按 id.includes 匹配)
     * 原样命中,零方言改动。quality:两端点(t2i/edit)enum 均为
     * low|medium、默认 medium(2026-09-01 双端点 OpenAPI 复证)—— 方言在
     * grok 分支按 `/v2.0/` 门控透传,老 grok-imagine 无此键不送。UI 默认按
     */
    routeSlug: 'grok-imagine-image-2',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    extras: { quality: { tiers: ['low', 'medium'], default: 'low' } },
    refImagesMax: 3,
    refImageMaxMb: 25, // 副行 `25 MB max, at least 100 px per side`(无格式前缀)
    refConstraints: { formats: null, minPx: 100 },
    ratios: GROK_RATIOS,
    defaultRatio: '1:1',
    defaultCount: 2,
    resolutionTiers: ['1K', '2K'],
    order: 4.7,
  },
  'grok-imagine': {
    routeSlug: 'grok-imagine',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    flags: ['New'],
    refImagesMax: 5,
    refImageMaxMb: 20,
    ratios: GROK_RATIOS,
    resolutionTiers: ['1K', '2K'],
    order: 5,
    defaultCount: 2,
  },
  'recraft-v4': {
    routeSlug: 'recraft-v4',
    tagline: 'Image model',
    badges: [],
    flags: ['New'],
    refImagesMax: 0, // 端点无图片输入字段(t2i only)
    refImageMaxMb: 0,
    // 都不摆(SSR grep 提示句 = 0),z-image 那条黄提示别搬过来。
    hideReferenceNotice: true,
    ratios: RECRAFT_RATIOS,
    defaultRatio: '4:3',
    /*
     * 空档位 = 分辨率不可控。recraft 方言分支只送 presetImageSize(比例预设),
     * 从不读 resolutionTier;不显式声明的话 workbench 会拿 parity 展示标签里的
     * '2K' 反推出 1K/2K 两档,选 2K 与选 1K 出的是同一张图。
     * (端点本身收 {width,height},将来要真做 2K 就改方言分支送 customImageSize,
     * 那时再把档位填回来。)
     */
    resolutionTiers: [],
    /*
     * fast、format raster|vector 默认 raster)。四个组合各是一条 fal 端点、
     * 一个价(0100 迁移);Quality 走 pro 端点,适配器缺档时按 2K 面积下发。
     */
    variants: {
      mode: {
        options: [
          { value: 'fast', label: 'Fast' },
          { value: 'quality', label: 'Quality' },
        ],
        default: 'fast',
      },
      format: {
        options: [
          { value: 'raster', label: 'Image' },
          { value: 'vector', label: 'SVG' },
        ],
        default: 'raster',
      },
      targets: {
        'fast|raster': 'recraft-v4',
        'fast|vector': 'recraft-v4-vector',
        'quality|raster': 'recraft-v4-pro',
        'quality|vector': 'recraft-v4-pro-vector',
      },
    },
    order: 6,
    defaultCount: 2,
  },
  reve: {
    routeSlug: 'reve',
    tagline: 'Image model',
    badges: ['Reference'],
    flags: ['New'],
    refImagesMax: 8,
    refImageMaxMb: 40,
    // fal reve 端点 aspect_ratio 7 档枚举(无 4:5/5:4/21:9)。
    ratios: ['9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9'],
    /*
     * 空档位 = 分辨率不可控,Output 面板不出 Resolution 段。reve 端点整个
     * 没有 image_size 字段(2026-08-14 OpenAPI 实证:只有 aspect_ratio +
     * output_format),方言分支也只送这两样。不显式声明的话,workbench 会拿
     * parity 展示标签里的 '4K' 反推出 1K/2K/4K 三档——那是纯假开关。
     */
    resolutionTiers: [],
    order: 7,
  },
  'wan-2.7-image': {
    routeSlug: 'wan2-7-image',
    tagline: 'Image model',
    badges: ['Reference', '4K'],
    flags: ['New'],
    refImagesMax: 9,
    refImageMaxMb: 20,
    ratios: CREATE_RATIOS_GPT,
    /*
     * (customImageSize 算出 3056×4080 / 12.5MP),产物一律回到 1760×2352
     * (4.14MP)—— 正好是等比缩到 ~4.2MP 的结果,端点既不报错也不拒收。
     * 摆着 4K 就是假开关(与 reve/recraft 的空档位同一条纪律)。
     * 4K 已由 LQW-56 的 Pro 档兑现:Create Image 单选态的 Mode = Pro 时提交
     * 影子条 wan-2.7-image-pro(fal wan/v2.7/pro 端点),Output 摆 2K / 4K
     * (见下方 variants.tiersByMode)。这里的 ['2K'] 是父条(标准端点)的
     * 真相,多选态与其它工具面仍按它走。
     */
    resolutionTiers: ['2K'],
    /*
     * 4K 只在 pro 且没有参考图时可选,否则落回 2K)。
     */
    variants: {
      mode: {
        options: [
          { value: 'standard', label: 'Standard' },
          { value: 'pro', label: 'Pro' },
        ],
        default: 'pro',
        tooltip: 'Standard is faster. Pro supports 4K when no references attached.',
      },
      targets: {
        standard: 'wan-2.7-image',
        pro: 'wan-2.7-image-pro',
      },
      tiersByMode: {
        standard: { tiers: ['2K', '4K'], disabled: ['4K'] },
        pro: { tiers: ['2K', '4K'], disabledWithRefs: ['4K'] },
      },
      defaultResolution: '4K',
    },
    defaultRatio: '4:3',
    // 它的 Thinking 开关(thinkingMode)fal 两个端点(主档/pro)的 OpenAPI
    // 都没有对应字段,表达不了 —— 不摆假开关。
    refConstraints: { minPx: 240, maxPx: 8000 },
    showAutoPolish: false,
    order: 8,
  },
  'seedream-5.0-lite': {
    routeSlug: 'byte-plus-seedream-5-lite',
    tagline: 'Image model',
    badges: ['Reference', '3K'],
    refImagesMax: 14,
    refImageMaxMb: 10,
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['2K', '3K'],
    order: 9,
    defaultCount: 2,
  },
  'kling-3-omni': {
    routeSlug: 'kling-3-omni',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    refImagesMax: 10,
    refImageMaxMb: 10,
    refConstraints: { minPx: 300 },
    ratios: KLING_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K'],
    order: 10,
  },
  'gemini-2.5-flash-image': {
    routeSlug: 'nano-banana',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 10,
    refImageMaxMb: 20,
    ratios: CREATE_RATIOS,
    order: 11,
  },
  'seedream-4.0': {
    routeSlug: 'byte-plus-seedream-4',
    tagline: 'Image model',
    badges: ['Reference', '4K'],
    refImagesMax: 10,
    refImageMaxMb: 10,
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K', '4K'],
    order: 12,
    defaultCount: 2,
  },
  'qwen-image-3': {
    routeSlug: 'qwen-image-3',
    tagline: 'Image model',
    badges: ['Reference'],
    flags: ['New'],
    refImagesMax: 3,
    refImageMaxMb: 10,
    refConstraints: { minPx: 384, maxPx: 8000 },
    ratios: PRESET_RATIOS,
    defaultRatio: '1:1',
    /*
     * presetImageSize(比例→6 档预设),从不读 resolutionTier —— 摆了选 2K
     * 与选 1K 出同一张图(#113 假开关纪律)。要真做得改方言送
     * customImageSize(端点 image_size 收自定义,总像素 ≤2048×2048)。
     */
    showAutoPolish: false,
    extras: { negativePrompt: true, promptExtend: true },
    order: 13,
  },
  'qwen-image-2': {
    routeSlug: 'qwen-image-2',
    tagline: 'Image model',
    badges: ['Reference'],
    flags: ['Fast'],
    refImagesMax: 3,
    refImageMaxMb: 10,
    ratios: PRESET_RATIOS,
    defaultRatio: '1:1',
    showAutoPolish: false,
    extras: { negativePrompt: true, promptExtend: true },
    order: 14,
    defaultCount: 2,
  },
  'qwen-image-max': {
    routeSlug: 'qwen-image-max',
    tagline: 'Image model',
    badges: [],
    refImagesMax: 0,
    refImageMaxMb: 10,
    ratios: PRESET_RATIOS,
    defaultRatio: '1:1',
    extras: { negativePrompt: true, promptExtend: true },
    order: 21,
    defaultCount: 2,
  },
  'qwen-image': {
    routeSlug: 'qwen-image',
    tagline: 'Image model',
    badges: [],
    refImagesMax: 0, // 端点无图片输入字段(t2i only;i2i 位由编辑池 qwen-image-edit-2511 承担)
    refImageMaxMb: 0,
    // fal-ai/qwen-image 的 image_size 收 preset 或任意 {width,height}
    // (OpenAPI 实证)——8 档宽比 × 1K/2K 显式档按方言精确落地;
    // num_images 1..4 原生支持,不设 countMax。
    ratios: WIDE8_RATIOS,
    defaultRatio: '1:1',
    resolutionTiers: ['1K', '2K'],
    extras: { negativePrompt: true },
    order: 22,
  },
  'kling-o1': {
    routeSlug: 'kling-O1',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    refImagesMax: 10,
    refImageMaxMb: 10,
    ratios: KLING_RATIOS,
    resolutionTiers: ['1K', '2K'],
    order: 15,
    defaultCount: 2,
  },
  'flux-kontext-pro': {
    routeSlug: 'flux-kontext-pro',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 1, // fal kontext 为单图 image_url 端点
    refImageMaxMb: 20,
    ratios: KONTEXT_RATIOS,
    order: 16,
    defaultCount: 2,
  },
  'flux-2-pro': {
    routeSlug: 'flux-2-pro',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    refImagesMax: 8,
    refImageMaxMb: 20,
    refConstraints: { maxMegapixels: 20, minPx: 64 },
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K'],
    order: 17,
    defaultCount: 2,
  },
  'flux-2-klein-9b': {
    routeSlug: 'flux-2-klein-9b',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 4,
    refImageMaxMb: 20,
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    // 方言 KLEIN_9B_IDS 分支已走 customImageSize,档位真落地。
    resolutionTiers: ['1K', '2K'],
    order: 23,
    defaultCount: 2,
  },
  'z-image-turbo': {
    routeSlug: 'z-image',
    tagline: 'Image model',
    badges: [],
    refImagesMax: 0,
    refImageMaxMb: 0,
    ratios: ZIMAGE_RATIOS,
    // 自定义 {width,height},方言按面积×比例算宽高下发。
    resolutionTiers: ['1MP', '2.3MP', '4MP'],
    defaultRatio: '4:3',

    extras: {
      quality: { tiers: ['low', 'medium', 'high'], default: 'medium' },
    },
    order: 18,
    defaultCount: 2,
  },
  'flux-2-max': {
    routeSlug: 'flux-2-max',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    refImagesMax: 8,
    refImageMaxMb: 20,
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K'],
    order: 19,
    defaultCount: 2,
  },
  'flux-2-flex': {
    routeSlug: 'flux-2-flex',
    tagline: 'Image model',
    badges: ['Reference', '2K'],
    refImagesMax: 8,
    refImageMaxMb: 20,
    ratios: WIDE8_RATIOS,
    defaultRatio: '4:3',
    resolutionTiers: ['1K', '2K'],
    order: 20,
    defaultCount: 2,
  },
  'flux-1-dev': {
    routeSlug: 'flux-1-dev',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 1,
    refImageMaxMb: 20,
    ratios: WIDE8_RATIOS,
    order: 21,
    defaultCount: 2,
  },
  'flux-1.1-pro': {
    routeSlug: 'flux-1-1-pro',
    tagline: 'Image model',
    badges: [],
    refImagesMax: 0,
    refImageMaxMb: 0,
    ratios: WIDE8_RATIOS,
    order: 22,
    defaultCount: 2,
  },
  'flux-kontext-max': {
    routeSlug: 'flux-kontext-max',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 1,
    refImageMaxMb: 20,
    ratios: KONTEXT_RATIOS,
    order: 23,
    defaultCount: 2,
  },
  'juggernaut-flux-pro': {
    routeSlug: 'juggernaut-flux-pro',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 0,
    refImageMaxMb: 20,
    ratios: PRESET_RATIOS,
    order: 24,
    defaultCount: 2,
  },
  'juggernaut-xl': {
    routeSlug: 'juggernaut-xl',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 0,
    refImageMaxMb: 20,
    ratios: PRESET_RATIOS,
    order: 30,
  },
  'dynavision-xl': {
    routeSlug: 'dynavision-xl',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 0,
    refImageMaxMb: 20,
    ratios: PRESET_RATIOS,
    order: 31,
  },
  'wai-ani-ponyxl': {
    routeSlug: 'wai-ani-ponyxl',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 1,
    refImageMaxMb: 20,
    ratios: PRESET_RATIOS,
    order: 32,
  },
  sdxl: {
    routeSlug: 'sdxl',
    tagline: 'Image model',
    badges: ['Reference'],
    refImagesMax: 1,
    refImageMaxMb: 20,
    ratios: PRESET_RATIOS,
    order: 25,
  },
};

export const EDIT_MODEL_DECOR: Record<string, EditModelDecor> = {
  'nano-banana-pro-edit': {
    tagline: 'Image model',
    disabledModes: [],
    order: 0,
  },
  'wan-2.7-image-pro-edit': {
    tagline: 'Image model',
    disabledModes: ['annotate'],
    order: 1,
  },
  'nano-banana-2-edit': {
    tagline: 'Image model',
    disabledModes: [],
    order: 2,
  },
  'qwen-image-edit-2511': {
    tagline: 'Image model',
    disabledModes: ['area'],
    order: 3,
  },
  'nano-banana-edit': {
    tagline: 'Image model',
    disabledModes: [],
    order: 4,
  },
};

/**
 * registry family → 厂商标识(provider-icons 底色)。新家族缺映射时兜底
 */
const FAMILY_PROVIDER: Record<string, string> = {
  'gemini-image': 'google',
  'gpt-image': 'openai',
  seedream: 'bytedance',
  'qwen-image': 'alibaba',
  'wan-image': 'alibaba',
  grok: 'xai',
  // 0020 模型池新家族(图标走 LetterGlyph 兜底,不因缺图标挡上新)
  recraft: 'recraft',
  reve: 'reve',
  kling: 'kling',
  'z-image': 'alibaba',
  flux: 'bfl',
  sdxl: 'stability',
  topaz: 'topaz',
  house: 'house',
};

/**
 * extras.quality 的两种写法归一成 {tiers, default}。null = 本模型无 Quality 卡。
 *
 * `clampQuality` 是唯一的合法性闸:quality 状态跨模型共享且切模型不重置,
 * 卡面显示与提交体都必须经它 —— 档位不合法时落本模型默认,而不是把别家的
 * 档原样送出去。
 */
export function resolveQualityDecor(
  quality: boolean | { tiers: string[]; default: string } | undefined
): { tiers: string[]; default: string } | null {
  if (!quality) return null;
  if (quality === true) {
    return { tiers: ['low', 'medium', 'high'], default: 'low' };
  }
  return quality;
}

export function clampQuality(
  value: string,
  decor: { tiers: string[]; default: string }
): string {
  return decor.tiers.includes(value) ? value : decor.default;
}

export function providerForFamily(family: string): string {
  return FAMILY_PROVIDER[family] ?? 'house';
}

/**
 * 选择器筛选词(model-selector-state 的 PROVIDER_MENU / FEATURE_MENU 词表)
 * ——legacy 投影也必须用 menu-cased 词,否则筛选比较恒不相等、全菜单空结果。
 * presentation 表优先(33 行白名单),缺条按 family 回落。
 */
const VENDOR_FILTER_BY_ID = new Map(
  CREATE_MODEL_PRESENTATION.map((row) => [
    row.canonicalModelId,
    row.vendorFilter,
  ])
);
const FEATURE_TAGS_BY_ID = new Map<string, readonly ModelFeatureTag[]>(
  CREATE_MODEL_PRESENTATION.map((row) => [
    row.canonicalModelId,
    row.featureTags,
  ])
);
/** family → 菜单词(与 FAMILY_PROVIDER 的图标 slug 是两套词表,别合并)。 */
const FAMILY_VENDOR_FILTER: Record<string, string> = {
  'gemini-image': 'Google',
  'gpt-image': 'OpenAI',
  seedream: 'Seedream',
  'qwen-image': 'Qwen',
  'wan-image': 'Wan',
  grok: 'xAI',
  recraft: 'Recraft',
  reve: 'Reve',
  kling: 'Kling',
  'z-image': 'Z-image',
  flux: 'Flux',
  sdxl: 'SD',
};

export function vendorFilterForModel(
  canonicalModelId: string,
  family: string
): string {
  return (
    VENDOR_FILTER_BY_ID.get(canonicalModelId) ??
    FAMILY_VENDOR_FILTER[family] ??
    'LQW Art'
  );
}

/** presentation 表的展示/筛选标签;白名单外的模型返回 undefined 由调用方兜底。 */
export function featureTagsForModel(
  canonicalModelId: string
): ModelFeatureTag[] | undefined {
  const tags = FEATURE_TAGS_BY_ID.get(canonicalModelId);
  return tags ? [...tags] : undefined;
}

/**
 * canonicalModelId → 路由段(装饰缺条时把 id 里的点替换成 `-` 兜底,
 * 保证任何模型都有合法 URL 段)。asset-flows 的 Use⌄ 跳转等客户端模块
 * 直用本函数,不再依赖运行时名录。
 */
export function routeSlugForModel(canonicalModelId: string): string {
  return (
    CREATE_MODEL_DECOR[canonicalModelId]?.routeSlug ??
    canonicalModelId.replaceAll('.', '-')
  );
}

/*
 * —— Mode / Format 组合解析(LQW-56)——
 *
 * 纯函数、client-safe:面板、目录投影、表单注册与 Recreate 共用同一份声明,
 * 不在各处各写一遍组合表。
 */

/** 组合键:缺的轴不进键(Wan 只有 Mode → 'pro';Recraft → 'quality|vector')。 */
export function variantKey(
  variants: CreateModelVariants,
  mode: string | undefined,
  format: string | undefined
): string {
  return [variants.mode ? mode : undefined, variants.format ? format : undefined]
    .filter((part): part is string => typeof part === 'string')
    .join('|');
}

/** 父条上声明的全部影子 id(组合目标里去掉父条自己)。 */
export function variantShadowIds(parentId: string): string[] {
  const variants = CREATE_MODEL_DECOR[parentId]?.variants;
  if (!variants) return [];
  return [...new Set(Object.values(variants.targets))].filter(
    (id) => id !== parentId
  );
}

/**
 * 组合目标 id → 父条与组合(Recreate / 提案回填用)。父条自己也命中(映射到
 * 默认组合 —— Recreate 一张 Wan Standard 的图要落回 Standard,而不是面板
 * 默认的 Pro);未登记的 id 返回 undefined。
 */
export function variantParentOf(
  canonicalModelId: string
): { parentId: string; mode?: string; format?: string } | undefined {
  for (const [parentId, decor] of Object.entries(CREATE_MODEL_DECOR)) {
    const variants = decor.variants;
    if (!variants) continue;
    for (const [key, target] of Object.entries(variants.targets)) {
      if (target !== canonicalModelId) continue;
      const parts = key.split('|');
      const mode = variants.mode ? parts.shift() : undefined;
      const format = variants.format ? parts.shift() : undefined;
      return {
        parentId,
        ...(mode ? { mode } : {}),
        ...(format ? { format } : {}),
      };
    }
  }
  return undefined;
}

export type VariantSelection = {
  /** 可摆出的 Mode 选项(过闸组合里出现过的);少于两项时不出卡。 */
  modeOptions: VariantOption[];
  /** 当前 Mode 下可摆出的 Format 选项;少于两项时不出段。 */
  formatOptions: VariantOption[];
  mode?: string;
  format?: string;
  /** 当前组合的提交目标(父条或影子条)。 */
  targetId: string;
};

/**
 * 按状态值与「过闸的目标集合」解析当前组合。状态跨模型共享,值不合法
 * (别家的档 / 组合没过闸)就落回默认 —— 与 clampQuality 同一种夹取。
 */
export function resolveVariantSelection(
  parentId: string,
  variants: CreateModelVariants,
  availableIds: ReadonlySet<string>,
  modeState: string | undefined,
  formatState: string | undefined
): VariantSelection {
  const reachable = (mode: string | undefined, format: string | undefined) => {
    const target = variants.targets[variantKey(variants, mode, format)];
    return target !== undefined && availableIds.has(target);
  };
  const modeOptions = variants.mode
    ? variants.mode.options.filter((option) =>
        variants.format
          ? variants.format.options.some((f) => reachable(option.value, f.value))
          : reachable(option.value, undefined)
      )
    : [];
  const mode = variants.mode
    ? modeOptions.some((option) => option.value === modeState)
      ? modeState
      : modeOptions.some((option) => option.value === variants.mode!.default)
        ? variants.mode.default
        : modeOptions[0]?.value
    : undefined;
  const formatOptions = variants.format
    ? variants.format.options.filter((option) => reachable(mode, option.value))
    : [];
  const format = variants.format
    ? formatOptions.some((option) => option.value === formatState)
      ? formatState
      : formatOptions.some(
            (option) => option.value === variants.format!.default
          )
        ? variants.format.default
        : formatOptions[0]?.value
    : undefined;
  const target = variants.targets[variantKey(variants, mode, format)];
  return {
    modeOptions,
    formatOptions,
    ...(mode ? { mode } : {}),
    ...(format ? { format } : {}),
    targetId: target && availableIds.has(target) ? target : parentId,
  };
}
