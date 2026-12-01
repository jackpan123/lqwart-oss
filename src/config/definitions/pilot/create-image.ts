/**
 * 试点定义 ①:**Create Image × GPT Image 2**。
 *
 * 这是「工具面 + 模型绑定」写成纯数据的第一份真实样本 —— 不是夹具。所有数值
 * 都有出处,逐条写在下面:
 *
 * - 参考图 16 张 / 单张 50MB / 总量 50MB、Auto Polish 默认开、11 档比例(独有
 *   9:21)、quality + outputFormat 两段:`shared/blocks/image-suite/model-decor`
 * - 张数 1..8:工具级上限(`IMAGE_TOOLS` 的 create-image `count: [1, 8]`),
 *   gpt-image-2 没有更严的 `countMax`;
 * - quality 四档 / outputFormat 三档:fal `openai/gpt-image-2` 端点枚举
 *   (`kernel/provider.ts` 的值域注 + `extensions/ai/fal/images.ts` 的
 *   `gpt-image` 分支 —— 两个键都是**原样转发**);
 * - **没有分辨率档**:那条 fal 分支只送 `image_size` preset,从不读
 *   `resolutionTier`,摆一个 1K/2K/4K 就是假开关(#113 同一条纪律)。
 *
 * 中立命令刻意做成**旧表单的镜像**:`buildImageCreationForms` 的 resolve 对图像
 * 侧是「原样透传 + 张数收口」,所以这里的取参一律 `field`,不加
 * `allowed-or-first` 之类的收口 —— 收口能力当然有,但旧表单没有,加上去就等于
 * 引入一条**没有任何 oracle 验证过**的行为差(线上表单才是现行法)。
 *
 * 影子价:这一版**不配任何计价规则**。张数与 quality 都进 `pricingDimensions`
 * (它们真影响成本),于是编译器的计价矩阵必然报 `PRICING_RULE_UNSUPPORTED`,
 * 价样要等分辨率真的可执行之后才能进来,现在compile 进去只会得到一份自洽但
 * 与执行面对不上的价目表。
 */
import type {
  ModelDefinition,
  ModelToolBinding,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';

/** 定义版本 = 采集/复核日期。改形状必须改它,否则产物哈希变了却说不清为什么。 */
const DEFINITION_VERSION = '2026-08-20';

/**
 * 档位 id 不能带冒号(契约的标识符正则),所以用 `ratio-9-21` 这种可读形。
 */
const ASPECT_RATIOS = [
  '9:21',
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
] as const;

/** fal 端点真收的 quality 枚举(含 `auto`;UI 现在只摆后三档)。 */
const QUALITY_VALUES = ['auto', 'low', 'medium', 'high'] as const;

/** 同上,output_format 三档。 */
const OUTPUT_FORMAT_VALUES = ['png', 'jpeg', 'webp'] as const;

const MEGABYTE = 1_048_576;

export const createImageTool: ToolDefinition = {
  definitionVersion: DEFINITION_VERSION,
  toolId: 'create-image',
  route: {
    family: 'suite',
    slug: 'create-image',
    /** `/suite/create-image/{routeSlug}` 那条动态路由仓库里真存在。 */
    modelSegment: true,
    compatibilitySlugs: [],
  },
  title: 'Create Image',
  capabilities: ['image.t2i', 'image.i2i'],
  selector: {
    selectorId: 'create-image-model',
    defaultModelRef: 'gpt-image-2',
    /** `auto` 是选择器展开的虚拟条目,不是一条真模型;本期不建模它的选模策略。 */
    virtualModels: ['auto'],
  },
  fields: [
    {
      kind: 'prompt',
      id: 'prompt',
      label: 'Prompt',
      paramKey: 'prompt',
      rendererKey: 'prompt-textarea',
      fallbackRendererKey: 'prompt-textarea',
      resetPolicy: 'retain',
      retainWhenHidden: true,
      pricingOnly: false,
      /*
       * 空提示词照样能提交(旧提交体是 `z.string().default('')`)——
       * 换背景/参考图那类用法本来就可以不写字。所以 minLength 是 0。
       */
      defaultValue: '',
      minLength: 0,
      /*
       * 只为挡住「粘贴了一整本书」那种输入,不表达任何端点约束。
       */
      maxLength: 20_000,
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
      /** 16 张 / 单张 50MB / **总量**也是 50MB(gpt 面副行独有的 total 段)。 */
      maxItems: 16,
      maxItemBytes: 50 * MEGABYTE,
      maxTotalBytes: 50 * MEGABYTE,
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
      defaultValue: '1:1',
      options: ASPECT_RATIOS.map((ratio) => ({
        id: `ratio-${ratio.replace(':', '-')}`,
        label: ratio,
        value: ratio,
      })),
    },
    {
      kind: 'number',
      id: 'imageCount',
      label: 'Number of images',
      paramKey: 'imageCount',
      rendererKey: 'number-range',
      fallbackRendererKey: 'number-range',
      resetPolicy: 'default',
      retainWhenHidden: true,
      pricingOnly: false,
      defaultValue: 1,
      min: 1,
      /** 工具级上限;端点装不下的张数由适配器拆批兑现,不在定义层收窄。 */
      max: 8,
      step: 1,
      unit: 'image',
    },
    {
      kind: 'choice',
      id: 'quality',
      label: 'Quality',
      paramKey: 'quality',
      rendererKey: 'choice-segmented',
      fallbackRendererKey: 'choice-select',
      resetPolicy: 'default',
      retainWhenHidden: false,
      pricingOnly: false,
      defaultValue: 'auto',
      options: QUALITY_VALUES.map((value) => ({
        id: `quality-${value}`,
        label: `${value.charAt(0).toUpperCase()}${value.slice(1)}`,
        value,
      })),
    },
    {
      kind: 'choice',
      id: 'outputFormat',
      label: 'Output format',
      paramKey: 'outputFormat',
      rendererKey: 'choice-select',
      fallbackRendererKey: 'choice-select',
      resetPolicy: 'default',
      retainWhenHidden: false,
      pricingOnly: false,
      defaultValue: 'png',
      options: OUTPUT_FORMAT_VALUES.map((value) => ({
        id: `format-${value}`,
        label: value.toUpperCase(),
        value,
      })),
    },
    {
      kind: 'boolean',
      id: 'autoEnhancePrompt',
      label: 'Auto polish',
      paramKey: 'autoEnhancePrompt',
      rendererKey: 'boolean-switch',
      fallbackRendererKey: 'boolean-switch',
      resetPolicy: 'default',
      retainWhenHidden: true,
      pricingOnly: false,
      defaultValue: true,
    },
  ],
  layout: {
    shell: 'image-workbench-v1',
    sections: [
      {
        id: 'composer',
        slot: 'left-rail',
        fieldIds: ['visualReferences', 'prompt'],
      },
      {
        id: 'output',
        slot: 'output-popover',
        fieldIds: [
          'aspectRatio',
          'imageCount',
          'quality',
          'outputFormat',
          'autoEnhancePrompt',
        ],
      },
    ],
  },
  rendererKeys: [
    'prompt-textarea',
    'media-upload',
    'choice-segmented',
    'choice-select',
    'number-range',
    'boolean-switch',
  ],
};

const gptImage2CreateImage: ModelToolBinding = {
  bindingId: 'gpt-image-2-create-image',
  toolId: 'create-image',
  /*
   * 旧表单同款)。**条件那条必须写在前面**:契约是首条匹配即命中,无条件的
   * 兜底放前面会让 i2i 那支永远不可达 —— 而 i2i 走的是另一个端点。
   */
  capabilityRules: [
    {
      when: {
        op: 'gt',
        left: { kind: 'count', fieldId: 'visualReferences' },
        right: { kind: 'literal', value: 0 },
      },
      capability: 'image.i2i',
    },
    { capability: 'image.t2i' },
  ],
  fieldIds: [
    'prompt',
    'visualReferences',
    'aspectRatio',
    'imageCount',
    'quality',
    'outputFormat',
    'autoEnhancePrompt',
  ],
  command: {
    /** 旧提交体是 looseObject:未知键透传,不静默丢字段。 */
    passthroughUnknown: true,
    bindings: [
      { target: 'tool', expression: { op: 'literal', value: 'create-image' }, omitIfUndefined: false },
      { target: 'prompt', expression: { op: 'field', fieldId: 'prompt' }, omitIfUndefined: false },
      { target: 'aspectRatio', expression: { op: 'field', fieldId: 'aspectRatio' }, omitIfUndefined: false },
      { target: 'imageCount', expression: { op: 'field', fieldId: 'imageCount' }, omitIfUndefined: false },
      { target: 'quality', expression: { op: 'field', fieldId: 'quality' }, omitIfUndefined: false },
      { target: 'outputFormat', expression: { op: 'field', fieldId: 'outputFormat' }, omitIfUndefined: false },
      { target: 'autoEnhancePrompt', expression: { op: 'field', fieldId: 'autoEnhancePrompt' }, omitIfUndefined: false },
      /** 参考图恒随体(空数组也发)—— 工作台就是这么送的。 */
      { target: 'visualReferences', expression: { op: 'field', fieldId: 'visualReferences' }, omitIfUndefined: false },
      {
        /*
         * 适配器只消费 `imageUrls`(fal 收 image_urls)。**空的时候整键省略**:
         * 送一个空数组下去,下游「有没有图」的判断会读成「有」,于是一单
         * t2i 被路由到 /edit 端点。`if` 没有 else 支 = 条件不成立时求值成
         * undefined,配 `omitIfUndefined` 就是「不落这个键」。
         */
        target: 'imageUrls',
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
    drop: [],
  },
  /*
   * 两个维度都真影响成本(张数按张、quality 按档),但这一版一条价格规则都
   * 没有 —— 编译器因此把这条绑定判成 runtime-required。声明在这里而不是等
   * 价格到位再补:维度是**定义的一部分**,先声明才能在矩阵里被扫到。
   */
  pricingDimensions: [
    { dimensionId: 'imageCount', fieldId: 'imageCount', unit: 'image' },
    { dimensionId: 'quality', fieldId: 'quality', unit: 'job' },
  ],
};

export const gptImage2Model: ModelDefinition = {
  definitionVersion: DEFINITION_VERSION,
  canonicalModelId: 'gpt-image-2',
  /** 深链段取首项(= 装饰表的 routeSlug);其余项是历史 id 的认领位。 */
  referenceSlugs: ['gpt-image-2'],
  display: {
    name: 'GPT Image 2',
    description: "OpenAI's next-gen image model",
    iconKey: 'openai',
    badges: ['Reference'],
    flags: ['New'],
    order: 0,
  },
  mediaType: 'image',
  capabilities: ['image.t2i', 'image.i2i'],
  /*
   * 空的:这条绑定的取参一律 `field`,没有 `allowed-or-*` 要收口的对象。
   * 与其摆一份没有消费方的档位集合,不如空着 —— 名录里的死数据比缺数据难查。
   */
  optionSets: {},
  modelValues: {},
  bindings: [gptImage2CreateImage],
};
