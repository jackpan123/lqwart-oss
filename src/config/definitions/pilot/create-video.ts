/**
 * 试点定义 ②:**Create Video × Seedance 2.0**,外加六条影子计价规则。
 *
 * 面 —— Mode / Output 两个浮层逐项读数;旧 `video-decor` 只作交叉验证。
 *
 * - 模式两档 **Fast | Normal**(顺序即展示序),默认 **Normal**;
 * - 分辨率 **480p / 720p / 1080p / 4K**,默认 720p —— 其中 **1080p 与 4K 只在
 *   Normal 下可选**(Fast 那一面只露 480p / 720p),写成档位级 `enabledWhen`;
 *   480p 两种模式下都在(早前那版把它写成 fast 专属,是采漏了);
 *   **不是端点枚举里的值**:选它就整键不下发,由端点自己的默认收口 —— 正是
 *   `allowed-or-omit` 的语义,与旧表单 `cappedAspect` 同款结论;
 * - 时长 4–15、默认 5(`video-decor` 那条 `durations` 首项 = 端点默认);
 *   音轨开关端点真有,默认开;
 * - 参考图 **1/15、单张 30 MB、每边 300–6000 px**(浮层底下那行小字);
 * - `mode`(Normal / Fast)是**影子价专用**档位:它改的是价钱,而「它到底
 *   怎么改变这一单的执行」还没有写下来,所以 `pricingOnly: true` —— 不进中立
 *   命令,并且让编译器把这条绑定压到 adapter-required。
 *
 * Auto Polish 开关、Camera movement 选择器。条数会改计费单元(整单 → 按条),
 * 另两个还没有对应的执行/计价映射 —— 半抄进来就是点得动、却算不出价也发不
 * 出去的控件。等接线那一期连同价目表一起补。
 *
 * 中立命令是旧 `createVideoForm(...).resolve()` 的镜像:
 *  - `imageUrl` / `imageUrls` 两个键**显式丢弃**(t2v 端点 schema 里没有它们,
 *    未知字段是 422 终态失败,而那一单用户已经付过钱了),参考图归一到
 *    `visualReferences`;
 *  - 时长/分辨率用 `allowed-or-first` 收口到模型档位、宽高比用
 *    `allowed-or-omit`(枚举外的值**不下发**而不是替用户猜一档)——这三条
 *  - `generate_audio`(snake_case)与中性的 `generateAudio` 同时下发,与旧
 *
 * 兼容性:`/suite/create-video/{model}` 那条动态路由已经在仓库里,运行时目标
 * 也登记了它,所以 `ROUTE_DEEPLINK_MISSING` 不再出现;`mode` 是 pricingOnly ——
 * Normal / Fast 换的是执行语义而中立命令刻意不带它,于是产物上**只剩一条**
 * `ADAPTER_DIALECT_MISSING`,状态 `adapter-required`。那是「运行时还差精确执行
 * 映射」,不是定义写坏了 —— 产物照发,只是进影子名单(摆得出、还不可选)。
 */
import type { PricingRule } from '@/shared/contracts/pricing-rule';
import type {
  ModelDefinition,
  ModelToolBinding,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';

/**
 * 缓存标签与产物文件名才换。
 */
const DEFINITION_VERSION = '2026-08-21';

/** 一个绑定只能有一个计价版本 —— 客户端试算与内核受理都要传它。 */
export const PILOT_PRICING_VERSION = 'pilot-v1';

/**
 * 端点认识的六档宽高比 —— `allowed-or-omit` 的收口集合。
 *
 * 面板上那个 `Auto` **不在这里**:试点把它当「这一位别下发」,端点默认就是
 * auto(2026-09-09 复核 fal seedance-2.0 t2v 枚举:auto 也是真档,旧表单从那天起
 * `t2vAspectRatios` 同序,装饰表多带一个打头的 auto)。
 */
const ASPECT_RATIOS = ['9:16', '3:4', '1:1', '4:3', '16:9', '21:9'] as const;

const ASPECT_RATIO_OPTIONS = ['auto', ...ASPECT_RATIOS] as const;

/** 档位表首项 = 端点默认(5s);`allowed-or-first` 的回落对象就是它。 */
const DURATIONS = [5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/**
 * 端点认识的四档分辨率。**首项 = 端点默认(720p)**,因为 `allowed-or-first`
 * 的回落对象就是首项 —— 这个集合的顺序是回落语义,不是展示序(展示序在
 */
/*
 * `4k` 曾于 2026-09-04 摘掉:fal 按 token 计价、4k 是 $0.008/1000 tokens = $1.5552/秒,
 * 单价 460 分/秒(= $1.3012/秒)摊上去是负毛利。2026-09-09 迁移 0084 给 seedance 家族
 * 按档定价(4k 2299 分·秒,毛利 76%)后放回;装饰表(video-decor.ts 的 'seedance-2.0')
 * 同批放回,两边靠本文件的测试互相对账。
 */
const RESOLUTIONS = ['720p', '480p', '1080p', '4k'];

const RESOLUTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
  { value: '4k', label: '4K' },
];

const MEGABYTE = 1_048_576;

const MAX_REFERENCES = 15;
const MAX_REFERENCE_BYTES = 30 * MEGABYTE;

/** 只在 Normal 模式下可选 —— 1080p / 4k 两档的档位级条件(fast 端点只收 480p / 720p)。 */
const NORMAL_MODE = {
  op: 'eq' as const,
  left: { kind: 'field' as const, fieldId: 'mode' },
  right: { kind: 'literal' as const, value: 'normal' },
};

/** Normal 专属的那两档。 */
const NORMAL_ONLY_RESOLUTIONS = new Set(['1080p', '4k']);

export const createVideoTool: ToolDefinition = {
  definitionVersion: DEFINITION_VERSION,
  toolId: 'create-video',
  route: {
    family: 'suite',
    slug: 'create-video',
    /** 带模型段;那条动态路由已在仓库里,也已登记进运行时目标,编译器不再报缺。 */
    modelSegment: true,
    compatibilitySlugs: [],
  },
  title: 'Text to Video',
  capabilities: ['video.t2v'],
  selector: {
    selectorId: 'create-video-model',
    defaultModelRef: 'seedance-2.0',
    virtualModels: [],
  },
  fields: [
    {
      kind: 'prompt',
      id: 'prompt',
      label: 'Describe your video',
      paramKey: 'prompt',
      rendererKey: 'prompt-textarea',
      fallbackRendererKey: 'prompt-textarea',
      resetPolicy: 'retain',
      retainWhenHidden: true,
      pricingOnly: false,
      /*
       * 必填(旧提交体 `z.string().min(1)`):文生视频没有源图,空提示词就是
       * 拿用户的积分换一段噪声。
       *
       * 但**初值是空串**:`minLength` 是提交时的要求,不是「面板一打开就得
       * 先填满」。给一句我们替用户写的种子提示词,等于把没人写过的话当成
       */
      defaultValue: '',
      minLength: 1,
      maxLength: 20_000,
    },
    {
      kind: 'choice',
      id: 'mode',
      label: 'Mode',
      /** 有名字才能连到计价维度;但它**不进**中立命令(pricingOnly)。 */
      paramKey: 'mode',
      rendererKey: 'choice-segmented',
      fallbackRendererKey: 'choice-select',
      resetPolicy: 'default',
      retainWhenHidden: true,
      pricingOnly: true,
      defaultValue: 'normal',
      options: [
        { id: 'mode-fast', label: 'Fast', value: 'fast' },
        { id: 'mode-normal', label: 'Normal', value: 'normal' },
      ],
    },
    {
      kind: 'number',
      id: 'duration',
      label: 'Duration',
      paramKey: 'duration',
      rendererKey: 'number-range',
      fallbackRendererKey: 'number-range',
      resetPolicy: 'default',
      retainWhenHidden: true,
      pricingOnly: false,
      defaultValue: 5,
      min: 4,
      max: 15,
      step: 1,
      unit: 's',
    },
    {
      kind: 'choice',
      id: 'resolution',
      label: 'Resolution',
      paramKey: 'resolution',
      rendererKey: 'choice-select',
      fallbackRendererKey: 'choice-select',
      resetPolicy: 'default',
      retainWhenHidden: false,
      pricingOnly: false,
      defaultValue: '720p',
      /*
       * 档位级条件,不是字段级 —— 字段级 `enabledWhen` 会把整个控件禁掉,
       * 而这里要禁的只是其中两档(Fast 面上 1080p / 4K 是灰的)。编译器按它判
       * 「哪些组合根本到不了」,fast × {1080p} 那一格因此不必配价;剩下
       * 六格(normal 四档 + fast 两档)则每一格都必须有价。
       */
      options: RESOLUTION_OPTIONS.map(({ value, label }) => ({
        id: `res-${value}`,
        label,
        value,
        ...(NORMAL_ONLY_RESOLUTIONS.has(value)
          ? { enabledWhen: NORMAL_MODE }
          : {}),
      })),
    },
    {
      kind: 'choice',
      id: 'aspectRatio',
      label: 'Aspect ratio',
      paramKey: 'aspectRatio',
      rendererKey: 'choice-segmented',
      fallbackRendererKey: 'choice-select',
      resetPolicy: 'default',
      retainWhenHidden: false,
      pricingOnly: false,
      defaultValue: '16:9',
      /*
       * 首档 `Auto` 是「这一位别下发」,不是端点的一个取值 —— 所以它进 options
       * 而**不进** `optionSets.aspectRatios`,由 `allowed-or-omit` 把它变成整键
       * 省略。写成一个假的 `auto` 值下发,端点只会 422。
       */
      options: ASPECT_RATIO_OPTIONS.map((ratio) => ({
        id: `ratio-${ratio.replace(':', '-')}`,
        label: ratio === 'auto' ? 'Auto' : ratio,
        value: ratio,
      })),
    },
    {
      kind: 'boolean',
      id: 'generateAudio',
      label: 'Audio',
      paramKey: 'generateAudio',
      rendererKey: 'boolean-switch',
      fallbackRendererKey: 'boolean-switch',
      resetPolicy: 'default',
      retainWhenHidden: true,
      pricingOnly: false,
      defaultValue: true,
    },
    {
      kind: 'media',
      id: 'visualReferences',
      label: 'Add visual references',
      paramKey: 'visualReferences',
      rendererKey: 'media-upload',
      fallbackRendererKey: 'media-upload',
      resetPolicy: 'clear',
      retainWhenHidden: false,
      pricingOnly: false,
      defaultValue: [],
      accept: ['image/*'],
      minItems: 0,
      maxItems: MAX_REFERENCES,
      maxItemBytes: MAX_REFERENCE_BYTES,
      /*
       * 30 MB max, 300–6000 px per side」),而契约要求这个字段必填 —— 取
       * 「张数 × 单张」这个隐含上限(15 × 30 MB),而不是编一个更严的数把合法
       * 上传挡在门外。
       */
      maxTotalBytes: MAX_REFERENCES * MAX_REFERENCE_BYTES,
    },
  ],
  layout: {
    shell: 'video-workbench-v1',
    sections: [
      {
        id: 'composer',
        slot: 'left-rail',
        fieldIds: ['visualReferences', 'prompt'],
      },
      { id: 'audio', slot: 'left-rail-half', fieldIds: ['generateAudio'] },
      {
        id: 'output',
        slot: 'output-popover',
        fieldIds: ['mode', 'aspectRatio', 'resolution', 'duration'],
      },
    ],
  },
  rendererKeys: [
    'prompt-textarea',
    'choice-segmented',
    'choice-select',
    'number-range',
    'boolean-switch',
    'media-upload',
  ],
};

const seedance2CreateVideo: ModelToolBinding = {
  bindingId: 'seedance-2-0-create-video',
  toolId: 'create-video',
  /** 这一面只有文生视频一条车道(带图那条是 animate-video,不在本试点)。 */
  capabilityRules: [{ capability: 'video.t2v' }],
  fieldIds: [
    'prompt',
    'mode',
    'duration',
    'resolution',
    'aspectRatio',
    'generateAudio',
    'visualReferences',
  ],
  command: {
    passthroughUnknown: true,
    bindings: [
      {
        target: 'tool',
        expression: { op: 'literal', value: 'create-video' },
        omitIfUndefined: false,
      },
      {
        target: 'prompt',
        expression: { op: 'field', fieldId: 'prompt' },
        omitIfUndefined: false,
      },
      {
        /** 档位外的秒数回落首档(= 端点默认 5s),与旧表单 `cappedParams` 同义。 */
        target: 'duration',
        expression: {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'duration' },
          optionSet: 'durations',
        },
        omitIfUndefined: false,
      },
      {
        target: 'resolution',
        expression: {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'resolution' },
          optionSet: 'resolutions',
        },
        omitIfUndefined: false,
      },
      {
        /*
         * 枚举外的比例**整键省略**(不夹到首档):端点自己的默认就是 16:9,
         * 少送一个键比替用户猜一档更诚实 —— 旧表单同款结论。
         */
        target: 'aspectRatio',
        expression: {
          op: 'allowed-or-omit',
          value: { op: 'field', fieldId: 'aspectRatio' },
          optionSet: 'aspectRatios',
        },
        omitIfUndefined: true,
      },
      {
        target: 'generateAudio',
        expression: { op: 'field', fieldId: 'generateAudio' },
        omitIfUndefined: false,
      },
      {
        /** 端点方言键(snake_case);旧表单的 `audioParam` 就发这一个。 */
        target: 'generate_audio',
        expression: { op: 'field', fieldId: 'generateAudio' },
        omitIfUndefined: false,
      },
      {
        /*
         * 参考图为空 ⇒ **不落这个键**。
         *
         * ⚠️ 与旧表单是**故意的分叉**,登记在案(与 1080p 那条同一性质):
         * 定义里的字段恒有值(默认 `[]`),没有「这个键不在」这个状态;旧表单
         * 分得出来 —— 上游**从没送过**这个键才不落它,显式送一个 `[]` 会原样
         * 保留。取「空数组 = 不落键」的理由是生产路径:线上 t2v 工作台的提交体
         * 从不带 `visualReferences`(它送 `imageUrls`),于是两边在**真实提交**
         * 那时新命令少一个空键。
         */
        target: 'visualReferences',
        expression: {
          op: 'if',
          when: {
            op: 'gt',
            left: { kind: 'count', fieldId: 'visualReferences' },
            right: { kind: 'literal', value: 0 },
          },
          then: { op: 'field', fieldId: 'visualReferences' },
        },
        omitIfUndefined: true,
      },
    ],
    /** t2v 端点没有这两个键 —— 上游忘了换键时由这里兜住(送了就是 422)。 */
    drop: ['imageUrl', 'imageUrls'],
  },
  pricingDimensions: [
    { dimensionId: 'mode', fieldId: 'mode', unit: 'job' },
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
    { dimensionId: 'duration', fieldId: 'duration', unit: 'second' },
  ],
};

export const seedance2Model: ModelDefinition = {
  definitionVersion: DEFINITION_VERSION,
  canonicalModelId: 'seedance-2.0',
  referenceSlugs: ['byte-plus-seedance-2'],
  display: {
    name: 'Seedance 2.0',
    description: 'Multi-shot video with sound',
    iconKey: 'bytedance',
    badges: [],
    flags: [],
    order: 2,
  },
  mediaType: 'video',
  /** 只声明本试点真接线的那条:i2v(animate-video 面)不在这份 bundle 里。 */
  capabilities: ['video.t2v'],
  optionSets: {
    durations: DURATIONS,
    resolutions: RESOLUTIONS,
    aspectRatios: [...ASPECT_RATIOS],
  },
  modelValues: {},
  bindings: [seedance2CreateVideo],
};

/* ------------------------------------------------------------------ *
 * 影子计价:六格,单位是**积分/秒**
 *
 * 计价的原子:
 *
 *   Normal:480p 175 分 → 35/s、720p 400 → 80/s、1080p 1000 → 200/s、4K 2000 → 400/s
 *   Fast :480p 150 分 → 30/s、720p 350 → 70/s
 *
 * fast × {1080p, 4K} 两格用户摆不出来(那两档只在 Normal 下可选),所以不配价
 * —— 编译器的计价矩阵会自己证明这一点;反过来,**能摆出来的六格一格都不能缺**。
 *
 * 六条同优先级、同互斥组:谓词互斥,任一组维度上恰好命中一条(并列命中会被
 * 解释器判 `PRICING_RULE_AMBIGUOUS`,那是配置真歧义,不能靠数组顺序糊过去)。
 * ------------------------------------------------------------------ */

const rateRule = (
  ruleId: string,
  mode: string,
  resolution: string,
  creditsPerSecond: number
): PricingRule => ({
  pricingVersion: PILOT_PRICING_VERSION,
  ruleId,
  modelId: 'seedance-2.0',
  toolId: 'create-video',
  capability: 'video.t2v',
  priority: 100,
  exclusiveGroup: 'seedance-2.0-base',
  when: {
    op: 'and',
    predicates: [
      { op: 'eq', dimension: 'mode', value: mode },
      { op: 'eq', dimension: 'resolution', value: resolution },
    ],
  },
  formula: {
    kind: 'rate',
    creditsPerUnit: creditsPerSecond,
    quantityDimension: 'duration',
  },
  rounding: 'ceil',
});

export const seedanceNormal480 = rateRule(
  'seedance-2-0-normal-480p',
  'normal',
  '480p',
  35
);
export const seedanceNormal720 = rateRule(
  'seedance-2-0-normal-720p',
  'normal',
  '720p',
  80
);
export const seedanceNormal1080 = rateRule(
  'seedance-2-0-normal-1080p',
  'normal',
  '1080p',
  200
);
export const seedanceNormal4k = rateRule(
  'seedance-2-0-normal-4k',
  'normal',
  '4k',
  400
);
export const seedanceFast480 = rateRule(
  'seedance-2-0-fast-480p',
  'fast',
  '480p',
  30
);
export const seedanceFast720 = rateRule(
  'seedance-2-0-fast-720p',
  'fast',
  '720p',
  70
);
