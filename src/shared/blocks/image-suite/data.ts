import { isToolAvailable, isToolHrefAvailable } from '@/config/tools/availability';

/**
 * Image Suite 工具面数据(工具配置 + 路由/展示常量)。
 *
 *
 * **模型名录不再住这里**:IMAGE_MODELS/EDIT_IMAGE_MODELS 手抄副本已由
 * registry 投影替换(RoutingAsData 兑现)——运行时真相(清单/价格/能力)
 * 从 src/shared/models/model-catalog.ts 查库投影,UI 修饰(文案/徽章/
 * 比例档)在 ./model-decor.ts 装饰表,页面 RSC 取目录后以 props 注入
 * workbench。本文件只剩**工具面配置**与媒体无关常量。
 */

import {
  modeTabThumb,
  suiteCardThumb as suiteThumb,
  suiteTipVideo,
} from './assets';
import { CREATE_RATIOS } from './model-decor';
import type {
  AspectRatio,
  CameraAnglePreset,
  ImageModel,
  ImageToolConfig,
  ToolField,
} from './types';
import { DEFAULT_ANIMATE_MODEL } from './video-decor';

// —— 通用文案(原创) ——
const UPLOAD_LABEL = 'Add an image';
const UPLOAD_HINT = 'Drop a file here, or pick one from your library';

/**
 * 用这对;其余面仍留在上面那对改写常量上,各自复量时再迁。
 */
const REFERENCE_UPLOAD_LABEL = 'Upload or choose an image';
const REFERENCE_UPLOAD_HINT = 'Click or drag to upload / choose from History';

/** Multi View 固定提交给它(canonicalModelId = Nano Banana 2)。 */
const MULTI_VIEW_MODEL = 'gemini-3.1-flash-image';

/** Camera Angle Control 同样钉在这条 i2i 模型上(理由见该面配置的头注)。 */
const CAMERA_ANGLE_MODEL = 'gemini-3.1-flash-image';

/**
 * (10/20 分,mode 随体下发给自家模型);我们没有那条自研模型,兑现成
 * 「档位选路由」:Fast = nano-banana 1(71 分)、Ultra = nano-banana 2
 * (89 分),价签由所选模型现行价投影,与内核实扣同源 —— 切档按钮分数
 */
const CAMERA_ANGLE_MODEL_BY_MODE: Record<string, string> = {
  fast: 'gemini-2.5-flash-image',
  ultra: CAMERA_ANGLE_MODEL,
};

/**
 * 独立 job(各自指令/幂等键/扣费),不是一张 2×2 拼版。
 */
const CAMERA_ANGLE_PRESETS: readonly CameraAnglePreset[] = [
  { angleX: 45, angleY: 0 },
  { angleX: 90, angleY: 0 },
  { angleX: -45, angleY: 0 },
  { angleX: -90, angleY: 0 },
  { angleX: 0, angleY: 45 },
  { angleX: 0, angleY: -45 },
  { angleX: 30, angleY: -45 },
  { angleX: -30, angleY: -45 },
  { angleX: 0, angleY: 0, cameraType: 'close' },
  { angleX: 0, angleY: 0, cameraType: 'wide' },
  { angleX: 0, angleY: 0, cameraMove: 'backward' },
];

/**
 * 9-view reference from one image」—— 产物是**一张**九宫格参考图。
 *
 * 八个 45° 转身 + 一个俯视 = 9,逐格点名而不是笼统说「多个角度」,否则
 * 模型给几个就是几个;一致性与构图约束也必须写全,不然九格会变成九个
 * 不同的主体,那就不是 reference sheet。
 */
const MULTI_VIEW_INSTRUCTION =
  'Create a complete 9-view reference sheet of the subject in this image. ' +
  'Lay the views out as an evenly spaced 3x3 grid: eight of them turn the ' +
  'subject a full circle in 45-degree steps (front, front three-quarter left, ' +
  'left profile, back three-quarter left, back, back three-quarter right, ' +
  'right profile, front three-quarter right), and the ninth is a top-down ' +
  'view. Keep it the same subject in every cell — identical identity, ' +
  'clothing, colours and proportions — with even neutral lighting, a plain ' +
  'uncluttered background, and the whole subject inside each cell.';

/**
 * maxFileSizeBytes = 0x1400000 = 20MB)。副行尾巴由它拼出,数字只有一处。
 */
const MULTI_VIEW_UPLOAD_MAX_MB = 20;
const MULTI_VIEW_UPLOAD_HINT_TAIL = `· JPEG/PNG/WEBP, ${MULTI_VIEW_UPLOAD_MAX_MB} MB max`;

/** Multi View 的比例档(10 档)——档位逐工具配置,不共用 */
const MULTI_VIEW_RATIOS: AspectRatio[] = [
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
];

/** 档位展示序(workbench 按它过滤出交集);MP 档排在 K 档之后,两组不会同时出现。 */
export const RESOLUTION_TIERS = [
  '1K',
  '2K',
  '3K',
  '4K',
  '1MP',
  '2.3MP',
  '4MP',
] as const;

export const QUALITY_TIERS = ['low', 'medium', 'high'] as const;
/** 输出格式档(同上;default png)。 */
export const OUTPUT_FORMATS = ['png', 'jpeg', 'webp'] as const;

/** Expand Image 等非 Output 卡沿用的旧 5 档(Create Image 已改逐模型档位)。 */
export const OUTPUT_ASPECT_RATIOS: AspectRatio[] = [
  '9:16',
  '3:4',
  '1:1',
  '4:3',
  '16:9',
];

export function ratiosIntersection(models: ImageModel[]): AspectRatio[] {
  if (models.length === 0) return CREATE_RATIOS;
  return models
    .map((model) => model.ratios)
    .reduce((acc, cur) => acc.filter((ratio) => cur.includes(ratio)));
}

/**
 * `create-image:reference:auto`)。仅 create-image 一个工具有它:提交走
 * `create-image:auto` 表单,服务端按规则词表选模
 * (src/platform/kernel/auto-image-model.ts);workbench 用同一函数做
 * 价签/参考图上限的客户端预估。
 */
export const AUTO_MODEL_SLUG = 'auto';
export const AUTO_TAGLINE = 'Picks a suitable model for your prompt';
/** Auto 预解析失败(候选池空)时 UI 兜底展示用的模型(canonicalModelId)。 */
export const AUTO_FALLBACK_MODEL = 'seedream-5.0-pro';

/** 下列默认值是**路由段**(routeSlug),用于补 /suite/{tool}/{model} 的缺省段。 */
export const DEFAULT_CREATE_MODEL = 'byte-plus-seedream-5-pro';
export const DEFAULT_VARIATIONS_MODEL = 'grok-imagine';
/**
 * suite/image-upscale/page.tsx。
 */
export const DEFAULT_UPSCALE_MODEL = 'topaz-lab';
export type EditMode = 'describe' | 'area' | 'annotate';

export const DEFAULT_EDIT_MODEL = 'nano-banana-pro-edit';

export const MULTI_MODEL_SLUG = 'multi-model';

const MODE_TABS_CREATE = {
  kind: 'modeTabs' as const,
  options: [
    {
      value: 'create',
      label: 'Create Image',
      href: '/suite/create-image',
      // 不再复用九宫格那批真实照片。
      thumb: modeTabThumb('create-image'),
    },
    {
      value: 'variations',
      label: 'Image Variations',
      href: '/suite/image-variations',
      thumb: modeTabThumb('image-variations'),
    },
  ],
  active: 'create',
};

/**
 * 与 create-image 那对不同:**没有 href** —— 两个 tab 住同一条路由、同一个
 * 模型,切换只换下面两个上传区的文案(见 `FACE_SWAP_FIELDS`)。贴图同为
 */
const MODE_TABS_FACE_SWAP = {
  kind: 'modeTabs' as const,
  options: [
    { value: 'face', label: 'Swap Face', thumb: modeTabThumb('swap-face') },
    { value: 'head', label: 'Swap Head', thumb: modeTabThumb('swap-head') },
  ],
  active: 'face',
};

/**
 * Face Swap 一个 tab 的字段表。两面只差一个名词(face / head),所以按名词
 * 生成而不是抄两份 —— 抄两份的下场是改一处忘另一处。
 **/
/** 这一面固定提交给它(canonicalModelId = Nano Banana 2)。 */
const FACE_SWAP_MODEL = 'gemini-3.1-flash-image';

/**
 * Generate;我们底下是通用 instruct 模型,这句话就是那面板的语义本身。
 *
 * 措辞按「保留什么」写全(姿态/光线/背景),否则模型会顺手重画整张图 ——
 * 换脸的验收标准恰恰是**除了脸哪儿都别动**。Swap Head 连头发一起换,
 * 所以保留项里没有 hair。
 */
const FACE_SWAP_INSTRUCTION = (part: 'face' | 'head') =>
  part === 'face'
    ? 'Replace the face of the person in the first image with the face from ' +
      'the second image. Keep the first image unchanged otherwise: same pose, ' +
      'hair, body, lighting and background. Blend skin tone and edges so the ' +
      'result looks like a real photograph.'
    : 'Replace the head of the person in the first image with the head from ' +
      'the second image, including hair. Keep the first image unchanged ' +
      'otherwise: same body, pose, clothing, lighting and background. Match ' +
      'the head size, angle and skin tone so the result looks like a real ' +
      'photograph.';

const FACE_SWAP_FIELDS = (part: 'face' | 'head'): ToolField[] => [
  MODE_TABS_FACE_SWAP,
  {
    kind: 'upload',
    title: 'Upload image to edit',
    caption: `This image will have its ${part} replaced`,
    label: REFERENCE_UPLOAD_LABEL,
    hint: REFERENCE_UPLOAD_HINT,
    height: 200,
  },
  {
    kind: 'upload',
    title: `Upload ${part} image`,
    caption: `The ${part} you want to use`,
    label: REFERENCE_UPLOAD_LABEL,
    hint: REFERENCE_UPLOAD_HINT,
    height: 200,
  },
];

export const UPSCALE_TOPAZ_ROUTE = 'topaz-lab';

/**
 * change-background / multi-view 三面 SSR 复核 —— 与 image-upscale 两面
 * 选择器层就挡掉 gif/svg/avif,HEIC/HEIF 额外放行(iPhone 相册)。
 */
export const IMAGE_UPLOAD_ACCEPT = '.jpg,.jpeg,.png,.webp,.heic,.heif';

/**
 * Expand Image 的**固定执行模型**(canonicalModelId)。
 *
 * 此前取「模型池首个有 i2i 能力的」—— 池序是给 create-image 排的,上新
 * 模型/改排序都会让这个面**静默换模型**,生成卡上的模型名、价签、countMax
 * 跟着漂。钉死在当前实际承接它的那条(GPT Image 2);它下架时这个面直接
 * 置灰报缺,不悄悄换人。
 */
export const EXPAND_IMAGE_MODEL = 'gpt-image-2';

/**
 * 3 列卡片网格,每格名 + 一句描述)。value 即下发给 fal
 * `fal-ai/topaz/upscale/image` 的 `model` 枚举值(端点枚举 2026-08-16
 * OpenAPI 实证,见迁移 0030 头注)。
 *
 * 下长出该档专属滑杆(recovery_strength / deblur_strength /
 * denoise_strength / decompression_strength / opacity)—— fal 端点 schema
 * **没有**这几个键(2026-09-01 复核,只有 sharpen/denoise/fix_compression/
 * strength 等通用键),摆了就是「拖得动、不下发」的假杆,故不摆。
 */
export const UPSCALE_PRESET_OPTIONS = [
  {
    value: 'Standard V2',
    label: 'Standard v2',
    description: 'General-purpose upscale that preserves the original look.',
  },
  {
    value: 'High Fidelity V2',
    label: 'High Fidelity v2',
    description: 'Maximum detail recovery for high-quality sources.',
  },
  {
    value: 'Low Resolution V2',
    label: 'Low Res v2',
    description: 'Best for small or low-resolution inputs.',
  },
  {
    value: 'CGI',
    label: 'Art & CGI',
    description: 'Tuned for illustrations, renders, and CGI.',
  },
  {
    value: 'Text Refine',
    label: 'Text & Shapes',
    description: 'Sharpens text, logos, and hard edges.',
  },
] as const;

/**
 * Standard MAX / Redefine / Recovery V2 全在 fal OpenAPI 枚举里,适配器的
 * `out.model = up.preset` 原样透传即可。
 */
export const UPSCALE_WONDER_OPTIONS = [
  {
    value: 'Redefine',
    label: 'Redefine',
    description: 'Generative upscale that reimagines fine detail.',
  },
  {
    value: 'Wonder 3',
    label: 'Wonder 3',
    description: 'Balanced generative enhancement for most images.',
  },
  {
    value: 'Standard MAX',
    label: 'Standard Max',
    description: 'Highest-resolution generative upscale.',
  },
  {
    value: 'Recovery V2',
    label: 'Recovery v2',
    description: 'Recovers detail from degraded or low-quality sources.',
  },
] as const;

/**
 * Bloom Realism 两张卡,但 fal 端点的 `model` 枚举**没有 Bloom**(2026-09-01
 * OpenAPI 复核)—— 摆 Bloom 就是「选得到、跑不了」的假档。这里按端点真值
 * 摆 Redefine + Standard MAX 两档生成式 preset,不硬造。
 */
export const UPSCALE_CREATIVE_OPTIONS = [
  {
    value: 'Redefine',
    label: 'Redefine',
    description: 'Generative upscale that reimagines fine detail.',
  },
  {
    value: 'Standard MAX',
    label: 'Standard Max',
    description: 'Highest-resolution generative upscale.',
  },
] as const;

/**
 * 三组 Preset 的全部端点值 —— 快照恢复只认这张表里的值
 * (0030 前的快照存的是旧卡面文案,原样恢复会显示一个弹层里没有的档)。
 */
export const ALL_UPSCALE_PRESET_VALUES: readonly string[] = [
  ...UPSCALE_PRESET_OPTIONS,
  ...UPSCALE_WONDER_OPTIONS,
  ...UPSCALE_CREATIVE_OPTIONS,
].map((option) => option.value);

/**
 * TOPAZ_FACE_ENHANCE_PARAMS:0–1 / step .01 / 默认 .5)。三档共用 ——
 * Precise 档自 LQW-139 起同样展开。
 */
const TOPAZ_FACE_REVEALS: ToolField[] = [
  {
    kind: 'slider',
    title: 'Face strength',
    min: 0,
    max: 1,
    value: 0.5,
    unit: '',
    step: 0.01,
    readout: 'inline',
    precision: 2,
  },
  {
    kind: 'slider',
    title: 'Face creativity',
    min: 0,
    max: 1,
    value: 0.5,
    unit: '',
    step: 0.01,
    readout: 'inline',
    precision: 2,
  },
];

/**
 * Topaz Generative/Creative 档的 Advanced 折叠区(LQW-58 补齐)。
 *
 * 自上而下:「Describe what you want」→ Auto prompt 开关 → 提示词框(只有清空钮,
 * 上限 1024)→ Creativity 1–6 / Texture 1–5 两根整数杆 → Sharpen / Denoise →
 * Detail 开关 → Subject detection → Face enhancement(打开展开 Face strength /
 * Face creativity 两杆)。提示词走通用 prompt 通道,其余走 `upscale` 节
 * (provider 契约 + executor 白名单 + fal 适配器三层已扩位)。
 *
 * 不摆的:Detail 开关与 Detail strength(fal 的 `detail` 是 Recovery V2 专用的
 * 的专属参数(归 LQW-55)。
 */
const TOPAZ_GENERATIVE_ADVANCED: ToolField = {
  kind: 'advanced',
  title: 'Advanced settings',
  fields: [
    {
      // 值走通用 prompt 通道进提交体(authoredPrompt),topaz 端点的 `prompt`
      // 字段收它;Auto prompt 打开时提交体 prompt 置空、只送 autoprompt。
      kind: 'prompt',
      title: 'Describe what you want',
      placeholder: 'For example: a lighthouse on a cliff in a storm.',
      optional: true,
      maxLength: 1024,
      actions: ['clear'],
      autoPrompt: {
        label: 'Auto prompt',
        placeholder: 'Auto prompt is on — Topaz will generate the prompt.',
      },
    },
    {
      kind: 'slider',
      title: 'Creativity',
      min: 1,
      max: 6,
      value: 3,
      unit: '',
      step: 1,
      readout: 'inline',
      precision: 0,
    },
    {
      kind: 'slider',
      title: 'Texture',
      min: 1,
      max: 5,
      value: 3,
      unit: '',
      step: 1,
      readout: 'inline',
      precision: 0,
    },
    {
      kind: 'slider',
      title: 'Sharpen',
      min: 0,
      max: 1,
      value: 0,
      unit: '',
      step: 0.01,
      readout: 'inline',
      precision: 2,
    },
    {
      kind: 'slider',
      title: 'Denoise',
      min: 0,
      max: 1,
      value: 0,
      unit: '',
      step: 0.01,
      readout: 'inline',
      precision: 2,
    },
    {
      kind: 'segmented',
      title: 'Subject detection',
      options: [
        { value: 'All', label: 'All' },
        { value: 'Foreground', label: 'Foreground' },
        { value: 'Background', label: 'Background' },
      ],
      value: 'All',
    },
    {
      kind: 'switch',
      label: 'Face enhancement',
      value: false,
      reveals: TOPAZ_FACE_REVEALS,
    },
  ],
};

const TOPAZ_UPSCALE_FIELDS: ToolField[] = [
  { kind: 'modelCard' },
  {
    kind: 'upload',
    title: 'Choose what to upscale',
    label: REFERENCE_UPLOAD_LABEL,
    hint: REFERENCE_UPLOAD_HINT,
    accept: IMAGE_UPLOAD_ACCEPT,
  },
  {
    kind: 'segmented',
    title: 'Choose an upscale mode',
    options: [
      { value: 'precise', label: 'Precise' },
      { value: 'generative', label: 'Generative' },
      { value: 'creative', label: 'Creative' },
    ],
    value: 'precise',
    /*
     * 跨档保值(Sharpen / Denoise / Subject detection / Face enhancement 与
     * 两根脸部杆;Generative ↔ Creative 的提示词 / Auto prompt / Creativity /
     * Texture);只有切进 Precise 时清提示词、Creativity 回默认。三档 Preset
     */
    carryAcrossBranches: true,
    resetOnEnter: { precise: ['Describe what you want', 'Creativity'] },
    /*
     * tC/tR 按 mode 互斥渲染),不是共用一份 —— 此前三档共用 Gigapixel
     * 5 档 + Precise 那套 Advanced,切档只换胶囊高亮。
     */
    branches: {
      precise: [
        {
          kind: 'selectCard',
          title: 'Preset',
          value: 'Standard v2',
          options: UPSCALE_PRESET_OPTIONS.map((option) => ({ ...option })),
          icon: 'sparkles',
        },
        {
          kind: 'advanced',
          title: 'Advanced settings',
          fields: [
            {
              kind: 'slider',
              title: 'Sharpen',
              min: 0,
              max: 1,
              value: 0,
              unit: '',
              step: 0.01,
              readout: 'inline',
              precision: 2,
            },
            {
              kind: 'slider',
              title: 'Denoise',
              min: 0,
              max: 1,
              value: 0,
              unit: '',
              step: 0.01,
              readout: 'inline',
              precision: 2,
            },
            {
              kind: 'slider',
              title: 'Fix compression',
              min: 0,
              max: 1,
              value: 0,
              unit: '',
              step: 0.01,
              readout: 'inline',
              precision: 2,
            },
            {
              kind: 'slider',
              title: 'Strength',
              min: 0.01,
              max: 1,
              value: 1,
              unit: '',
              step: 0.01,
              readout: 'inline',
              precision: 2,
            },
            {
              kind: 'segmented',
              title: 'Subject detection',
              options: [
                { value: 'All', label: 'All' },
                { value: 'Foreground', label: 'Foreground' },
                { value: 'Background', label: 'Background' },
              ],
              value: 'All',
            },
            {
              kind: 'switch',
              label: 'Face enhancement',
              value: false,
              reveals: TOPAZ_FACE_REVEALS,
            },
          ],
        },
      ],
      generative: [
        {
          kind: 'selectCard',
          title: 'Preset',
          value: 'Redefine',
          options: UPSCALE_WONDER_OPTIONS.map((option) => ({ ...option })),
          icon: 'sparkles',
          cols: 2,
        },
        TOPAZ_GENERATIVE_ADVANCED,
      ],
      creative: [
        {
          kind: 'selectCard',
          title: 'Preset',
          value: 'Redefine',
          options: UPSCALE_CREATIVE_OPTIONS.map((option) => ({ ...option })),
          icon: 'sparkles',
          cols: 2,
        },
        TOPAZ_GENERATIVE_ADVANCED,
      ],
    },
  },
  {
    /*
     * 滑杆上限 4 = fal 端点 upscale_factor 的真上限(OpenAPI `maximum: 4`,
     * 拖到 8×/16× 提交出的还是 4×,面上写的和实际出的不是一回事(#113
     * 通道,我们换供应商前不摆够不着的刻度。
     */
    kind: 'slider',
    title: 'Upscale factor',
    min: 1,
    max: 4,
    value: 2,
    unit: '×',
    readout: 'block',
  },
];

/**
 * Advanced;Version 段只在 Precise 档出现,Refined / Creative 档带
 * 「Choose an enhancement level」滑杆,Creative 档另带可选提示词框
 */
const HOUSE_UPSCALE_FIELDS: ToolField[] = [
  { kind: 'modelCard' },
  {
    kind: 'upload',
    title: 'Choose what to upscale',
    label: REFERENCE_UPLOAD_LABEL,
    hint: REFERENCE_UPLOAD_HINT,
    accept: IMAGE_UPLOAD_ACCEPT,
  },
  {
    // 第二档在这面叫 `Refined`(Topaz 面同位是 `Generative`)——不是笔误,
    kind: 'segmented',
    title: 'Choose an upscale mode',
    options: [
      { value: 'precise', label: 'Precise' },
      { value: 'refined', label: 'Refined' },
      { value: 'creative', label: 'Creative' },
    ],
    value: 'precise',
    branches: {
      precise: [
        {
          // non_creative_upscale 那支带 appVersion),另两档整段消失。
          kind: 'segmented',
          title: 'Version',
          options: [
            { value: 'fast', label: 'Fast' },
            { value: 'ultra', label: 'Ultra' },
          ],
          value: 'ultra',
        },
      ],
      /*
       * (clarity creativity 0–1,切档重设 .4/.65 —— 切档清分支状态后
       * 各档默认值自然生效)。提交键 enhancementLevel(LQW-60)。
       */
      refined: [
        {
          kind: 'slider',
          title: 'Choose an enhancement level',
          min: 0,
          max: 1,
          value: 0.4,
          unit: '',
          step: 0.01,
          readout: 'none',
        },
      ],
      creative: [
        {
          kind: 'slider',
          title: 'Choose an enhancement level',
          min: 0,
          max: 1,
          value: 0.65,
          unit: '',
          step: 0.01,
          readout: 'none',
        },
        {
          // 「Generate from image」+ 清空,上限 3000(DEFAULT_PROMPT_MAX_CHARACTERS);
          // 值走通用 prompt 通道,clarity 端点的 `prompt` 字段收它(空着才
          // 回落适配器的端点默认词)。
          kind: 'prompt',
          title: 'Describe what you want',
          placeholder: 'For example: a lighthouse on a cliff in a storm.',
          optional: true,
          maxLength: 3000,
          actions: ['generateFromImage', 'clear'],
        },
      ],
    },
  },
];

const ALL_IMAGE_TOOLS: ImageToolConfig[] = [
  {
    slug: 'create-image',
    label: 'Create Image',
    hasModelRoute: true,
    // 「Select Multiple」态)。此前默认 multi-model,把「点模型=切换」变成了
    defaultModel: DEFAULT_CREATE_MODEL,
    supportsPseudoModels: true,
    // num_images 上限低于 8 由适配器分批兑现,不再是 UI 的天花板。
    count: [1, 8],
    fields: [
      MODE_TABS_CREATE,
      { kind: 'modelCard' },
      {
        kind: 'reference',
        title: 'Describe your image',
        label: 'Add visual references',
        optional: true,
      },
      {
        kind: 'prompt',
        title: '',
        placeholder:
          'What should the picture show? Try: a paper boat on still water at dawn.',
        autoPolish: true,
      },
      { kind: 'selectCard', title: 'Output', value: '1:1 | 1K' },
    ],
  },
  {
    slug: 'image-variations',
    label: 'Image Variations',
    hasModelRoute: true,
    defaultModel: DEFAULT_VARIATIONS_MODEL,
    count: [1, 4],
    fields: [
      { ...MODE_TABS_CREATE, active: 'variations' },
      { kind: 'modelCard' },
      {
        kind: 'upload',
        title: 'Start with an image',
        caption: 'New versions get built from this one.',
        label: UPLOAD_LABEL,
        hint: UPLOAD_HINT,
      },
      {
        kind: 'prompt',
        title: 'Describe your variation',
        placeholder: 'Keep the pose, try a different outfit and season.',
        promptFromImage: true,
      },
      { kind: 'selectCard', title: 'Output', value: '1:1 | 1K' },
    ],
  },
  {
    slug: 'edit-image',
    label: 'Edit Image',
    hasModelRoute: false,
    // 画布式编辑器,不走 field schema(见 edit-image-workbench.tsx)
    fields: [],
  },
  {
    /*
     * 图生视频。它在这份表里的**唯一职责**是给 `Use ⌄ → Image to video`
     * 一个可解析的 href(runAssetFlow → toolBySlug → toolHref);面板是
     * video-suite/workbench.tsx 的 VideoWorkbench,与 edit-image 一样不走
     * field schema。不进 SUITE_CARD_ORDER —— 汇总页那个 3×3 是图像九工具,
     * 视频是另一域。
     */
    slug: 'animate-video',
    label: 'Image to Video',
    hasModelRoute: true,
    defaultModel: DEFAULT_ANIMATE_MODEL,
    fields: [],
  },
  {
    /*
     * ⚠️ 这个面的 UI **不再由下面这份 fields 渲染** —— 2026-08-16 起它是自有
     * 画布工作台(expand-image-workbench.tsx:比例档 × 扩展倍率算出画幅,
     * 源图在画幅里可拖)。fields 留着是因为它还有第二个职责:
     * `WORKBENCH_TOOL_SLUGS`(config/tools/image-forms.ts)以「有没有 fields」
     * 判定哪些工具用通用提交体 `WorkbenchImageInput`,清空它等于把
     * `expand-image:{model}` 整排表单从注册表里摘掉,提交立刻 404。
     * 改这里之前先看那边。
     */
    slug: 'expand-image',
    label: 'Expand Image',
    hasModelRoute: false,
    count: [4, 8],
    fields: [
      {
        kind: 'upload',
        title: 'Choose an image to expand',
        label: UPLOAD_LABEL,
        hint: UPLOAD_HINT,
      },
      { kind: 'selectCard', title: 'Aspect Ratio', value: 'Original' },
      {
        kind: 'prompt',
        title: "Describe how you'd like to fill",
        placeholder: 'Say what belongs in the newly opened space.',
        optional: true,
      },
    ],
  },
  {
    slug: 'image-upscale',
    label: 'Image Upscale',
    hasModelRoute: true,
    defaultModel: DEFAULT_UPSCALE_MODEL,
    fields: TOPAZ_UPSCALE_FIELDS,
    fieldsByModel: {
      [UPSCALE_TOPAZ_ROUTE]: TOPAZ_UPSCALE_FIELDS,
      auto: HOUSE_UPSCALE_FIELDS,
    },
  },
  {
    slug: 'change-image-background',
    label: 'Change Background',
    cardLabel: 'Change Background',
    hasModelRoute: false,
    count: [1, 8],
    /*
     * submitModel,吃池首项 gpt-image-2 —— 池一重排这个面就安静换模型。
     * 钉到同一条(我方 canonical slug = gemini-3-pro-image)。
     */
    submitModel: 'gemini-3-pro-image',
    fields: [
      {
        kind: 'upload',
        title: 'Choose an image',
        label: 'Upload or choose an image',
        hint: UPLOAD_HINT,
        height: 200,
        art: 'photos',
      },
      {
        kind: 'upload',
        title: 'Add new background',
        caption: 'Upload reference image or describe your new background here',
        label: 'Add an image guidance',
        hint: UPLOAD_HINT,
        height: 176,
        art: 'landscape',
        withPrompt: true,
        optional: true,
      },
      {
        kind: 'prompt',
        title: '',
        placeholder:
          'Describe the new background, e.g. a quiet library with tall wooden shelves.',
        maxLength: 2000,
      },
    ],
  },
  {
    slug: 'multi-view',
    label: 'Multi View',
    hasModelRoute: false,
    count: [1, 4],
    /*
     * 东西 —— 一块**裸的** 220/280 投放区(无区块卡、无标题)和一张比例卡;
     * 标题行末尾有 ⓘ;提交条静态内联,不是 sticky 那条。上传区文案与尾巴
     */
    panelLayout: 'inline-submit',
    // 权威:输出是**一张九视图参考图**,不是九张图,也不是随便几个角度。
    tip: {
      text: 'Nine views of one subject from a single image',
      media: suiteThumb('multi-view'),
      video: suiteTipVideo('multi-view'),
    },
    /*
     * 结果卡对 multi-view 专门置空 prompt(`F="multi-view"===j`),产物
     * 详情/卡片同样不展示。
     */
    hidePromptOnResult: true,
    /*
     * 与 face-swap(#204)同一对病因,同一套解法:
     *
     * 1. 没有 Model 卡的面吃**池首项**,而池序是给 create-image 排的 ——
     *    首项 gpt-image-2 拿一张图 + 空 prompt 回 PROVIDER_INVALID。
     *    instruct 模型,不给指令模型无从下手。
     *
     * 指令按「九宫格 + 逐格保持同一主体」写全 —— 少了一致性约束,模型会把
     * 每一格画成不同的人/物,那就不是 reference sheet 了。
     */
    submitModel: MULTI_VIEW_MODEL,
    implicitPrompt: { '': MULTI_VIEW_INSTRUCTION },
    fields: [
      {
        kind: 'upload',
        title: '',
        label: 'Add a reference image',
        hint: UPLOAD_HINT,
        // 尾巴由约束常量拼出(与 maxSizeMb 同源)—— 此前是写死的字符串,
        // 前后端都不校验,「20 MB max」是句空话。
        hintTail: MULTI_VIEW_UPLOAD_HINT_TAIL,
        accept: IMAGE_UPLOAD_ACCEPT,
        maxSizeMb: MULTI_VIEW_UPLOAD_MAX_MB,
        bare: true,
        height: 220,
        heightMd: 280,
        art: 'emblem',
      },
      {
        kind: 'aspectGrid',
        title: 'Aspect ratio',
        options: MULTI_VIEW_RATIOS,
        value: '16:9',
      },
    ],
  },
  {
    slug: 'camera-angle-control',
    label: 'Camera Angle Control',
    tip: {
      text: 'Reframe any shot with precise camera control',
      media: suiteThumb('camera-angle-control'),
      video: suiteTipVideo('camera-angle-control'),
    },
    hasModelRoute: false,
    /*
     * 与 face-swap(#204)/ multi-view(#205)同一病因:这一面没有 Model 卡、
     * 也没有 model 路由段,于是吃**模型池首项** —— 而池序是给 create-image
     * 排的,首项 gpt-image-2 拿一张源图 + 一句机位指令,实测是这一类面
     * 「点了必失败」的固定死法。钉到与那两面同一条 i2i 模型上;Mode 档
     * 在此之上按 CAMERA_ANGLE_MODEL_BY_MODE 二选一。
     */
    submitModel: CAMERA_ANGLE_MODEL,
    submitModelByMode: CAMERA_ANGLE_MODEL_BY_MODE,
    anglePresets: CAMERA_ANGLE_PRESETS,
    fields: [
      {
        // 64 见方的立方体示意图,主文案是 `Upload or choose an image`
        // (不是别处那句 `Add an image`)。传图后换成可拖拽的 3D 机位
        // 立方体(preview: 'cube'),与两根转角杆双向同步。
        kind: 'upload',
        title: 'Choose an image to change the angle',
        label: REFERENCE_UPLOAD_LABEL,
        hint: REFERENCE_UPLOAD_HINT,
        height: 200,
        art: 'cube',
        preview: 'cube',
      },
      {
        // 卡点、上下杆只有 -45/0/+45 三个位置;立方体拖拽按同样的步进取整。
        kind: 'slider',
        title: 'Rotate Right-Left',
        min: -90,
        max: 90,
        value: 0,
        step: 15,
        unit: '°',
        signed: true,
        resettable: true,
      },
      {
        kind: 'slider',
        title: 'Rotate Up-Down',
        min: -45,
        max: 45,
        value: 0,
        step: 45,
        unit: '°',
        signed: true,
        resettable: true,
      },
      {
        kind: 'segmented',
        title: 'Camera Type',
        options: [
          { value: 'default', label: 'Default' },
          { value: 'wide', label: 'Wide-Angle' },
          { value: 'close', label: 'Close-Up' },
        ],
        value: 'default',
      },
      {
        kind: 'segmented',
        title: 'Mode',
        options: [
          { value: 'fast', label: 'Fast' },
          { value: 'ultra', label: 'Ultra' },
        ],
        // 不是首项。
        value: 'ultra',
      },
      { kind: 'checkbox', label: 'Create all angles', value: false },
    ],
  },
  {
    slug: 'face-swap',
    label: 'Face Swap',
    hasModelRoute: false,
    tip: {
      text: 'Swap a face, keep it photo-real',
      media: suiteThumb('face-swap'),
      video: suiteTipVideo('face-swap'),
    },
    /*
     * 换脸这件事逐供应商态度不同(2026-08-16 线上同图同指令三跑实测):
     *   gpt-image-2   → PROVIDER_REFUSED(OpenAI 策略挡换脸)
     *   seedream-4.5  → PROVIDER_INVALID
     *   nano-banana 2 → 出图
     * 这一面没有 Model 卡,不钉死就落到池首项(gpt-image-2),于是点了必失败。
     */
    submitModel: FACE_SWAP_MODEL,
    implicitPrompt: {
      face: FACE_SWAP_INSTRUCTION('face'),
      head: FACE_SWAP_INSTRUCTION('head'),
    },
    fields: FACE_SWAP_FIELDS('face'),
    fieldsByMode: {
      face: FACE_SWAP_FIELDS('face'),
      head: FACE_SWAP_FIELDS('head'),
    },
  },
];

export const IMAGE_TOOLS: ImageToolConfig[] = ALL_IMAGE_TOOLS.filter((tool) =>
  isToolAvailable(tool.slug)
).map((tool) => ({ ...tool, fields: tool.fields.map((field) => field.kind === 'modeTabs' ? { ...field, options: field.options.filter((option) => !option.href || isToolHrefAvailable(option.href)) } : field) }));

export const toolBySlug = (slug: string) =>
  IMAGE_TOOLS.find((tool) => tool.slug === slug);

/**
 * 产物上要不要藏 prompt(见 ImageToolConfig.hidePromptOnResult)。判据按
 */
export const isPromptHiddenTool = (
  toolSlug: string | null | undefined
): boolean =>
  Boolean(
    toolSlug &&
      IMAGE_TOOLS.some(
        (tool) => tool.slug === toolSlug && tool.hidePromptOnResult
      )
  );

export const SUITE_CARD_ORDER = [
  'create-image',
  'image-variations',
  'edit-image',
  'expand-image',
  'image-upscale',
  'change-image-background',
  'multi-view',
  'camera-angle-control',
  'face-swap',
] as const;

/**
 * 工具面内嵌的静态缩略图(edit-image 空态卡、expand-image 拖放区)—— 映射在
 * ./assets.ts,按 tool slug 键。
 *
 * 这里原先直接借 /home 营销页的 `SUITE_IMAGES`(另一个界面的素材集),九个
 * slug 里只有五个能对上同名槽位,其余靠别名硬凑,结果九张里四张贴错、两组
 * 共用同一张图。缺槽位时仍返回 null,调用方退化为纯色块而不是坏 URL。
 *
 * 汇总页九宫格**不再走这里**:它要的是 poster + hover 演示片一对,查表在
 * `ai-tools/assets.ts` 的 `suiteToolMedia`(与目录页同一批素材)。
 */
export { suiteCardThumb } from './assets';
