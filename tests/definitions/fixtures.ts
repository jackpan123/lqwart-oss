/**
 * 编译器测试夹具 —— 一份**独立于试点定义**的小 bundle,外加一个可序列化的
 * 运行时目标与一份 `shadow-fixture` 名录快照。
 *
 * 为什么不拿真实的 GPT Image 2 / Seedance 当夹具:那两份定义是 Task 5 的产物,
 * 会随对标结论反复改。测试若钉在它们身上,每改一次试点参数就有一批编译器测试
 * 变红 —— 而红的原因跟编译器无关。这里的 `poster-lab` 是**为测试造的**:七种
 * 字段各一个、两个模型、两条能力、四条计价规则,刚好把编译器的每条闸门踩到。
 *
 * 所有派生函数都返回**深拷贝**:任何一个用例改坏了自己的 bundle,不会顺着共享
 * 引用污染下一个用例(这类污染的症状是「单跑绿、全跑红」,极难查)。
 */
import type { PricingRule } from '@/shared/contracts/pricing-rule';
import type {
  DefinitionCompilerContext,
  DefinitionRuntimeTarget,
  RegistryPreflightSnapshot,
} from '@/platform/definitions/compiler';
import type {
  BooleanFieldDefinition,
  ChoiceFieldDefinition,
  DefinitionBundle,
  FieldDefinition,
  MediaFieldDefinition,
  ModeTabsFieldDefinition,
  ModelDefinition,
  ModelSelectorFieldDefinition,
  ModelToolBinding,
  NumberFieldDefinition,
  PromptFieldDefinition,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';

/** 深拷贝。夹具全是 JSON,`structuredClone` 与它等价,但这个写法不挑 node 版本。 */
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/* ------------------------------------------------------------------ *
 * 字段
 * ------------------------------------------------------------------ */

const modeField = (): ModeTabsFieldDefinition => ({
  kind: 'mode-tabs',
  id: 'mode',
  label: 'Mode',
  paramKey: null,
  rendererKey: 'mode-tabs',
  fallbackRendererKey: 'mode-tabs',
  resetPolicy: 'default',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 'fast',
  options: [
    { id: 'fast', label: 'Fast', value: 'fast' },
    { id: 'detail', label: 'Detail', value: 'detail' },
  ],
});

const promptField = (): PromptFieldDefinition => ({
  kind: 'prompt',
  id: 'prompt',
  label: 'Prompt',
  paramKey: 'prompt',
  rendererKey: 'prompt-textarea',
  fallbackRendererKey: 'prompt-textarea',
  resetPolicy: 'retain',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 'a folded paper poster',
  minLength: 1,
  maxLength: 1200,
});

const aspectRatioField = (): ChoiceFieldDefinition => ({
  kind: 'choice',
  id: 'aspectRatio',
  label: 'Aspect ratio',
  paramKey: 'aspect_ratio',
  rendererKey: 'choice-segmented',
  fallbackRendererKey: 'choice-select',
  resetPolicy: 'default',
  retainWhenHidden: false,
  pricingOnly: false,
  defaultValue: '1:1',
  options: [
    { id: 'square', label: '1:1', value: '1:1' },
    { id: 'wide', label: '16:9', value: '16:9' },
    {
      id: 'tall',
      label: '9:16',
      value: '9:16',
      // 竖版只在 detail 模式下可选 —— option 级 enabledWhen 的踩点。
      enabledWhen: {
        op: 'eq',
        left: { kind: 'field', fieldId: 'mode' },
        right: { kind: 'literal', value: 'detail' },
      },
    },
  ],
});

const resolutionField = (): ChoiceFieldDefinition => ({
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
  options: [
    { id: 'sd', label: '720p', value: '720p' },
    {
      id: 'hd',
      label: '1080p',
      value: '1080p',
      enabledWhen: {
        op: 'eq',
        left: { kind: 'field', fieldId: 'mode' },
        right: { kind: 'literal', value: 'detail' },
      },
    },
  ],
});

const imageCountField = (): NumberFieldDefinition => ({
  kind: 'number',
  id: 'imageCount',
  label: 'Images',
  paramKey: 'num_images',
  rendererKey: 'number-range',
  fallbackRendererKey: 'number-range',
  resetPolicy: 'default',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 1,
  min: 1,
  max: 4,
  step: 1,
  unit: 'image',
});

const upscaleField = (): BooleanFieldDefinition => ({
  kind: 'boolean',
  id: 'upscale',
  label: 'Upscale',
  paramKey: 'upscale',
  rendererKey: 'boolean-switch',
  fallbackRendererKey: 'boolean-switch',
  visibleWhen: {
    op: 'eq',
    left: { kind: 'field', fieldId: 'mode' },
    right: { kind: 'literal', value: 'detail' },
  },
  resetPolicy: 'default',
  retainWhenHidden: false,
  pricingOnly: false,
  defaultValue: false,
});

const modelField = (): ModelSelectorFieldDefinition => ({
  kind: 'model-selector',
  id: 'model',
  label: 'Model',
  paramKey: null,
  rendererKey: 'model-selector',
  fallbackRendererKey: 'model-selector',
  resetPolicy: 'retain',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 'poster-flash.1',
});

const referencesField = (): MediaFieldDefinition => ({
  kind: 'media',
  id: 'references',
  label: 'Reference images',
  paramKey: 'image_urls',
  rendererKey: 'media-upload',
  fallbackRendererKey: 'media-upload',
  resetPolicy: 'clear',
  retainWhenHidden: false,
  pricingOnly: false,
  defaultValue: [],
  accept: ['image/*'],
  minItems: 0,
  maxItems: 3,
  maxItemBytes: 10_485_760,
  maxTotalBytes: 31_457_280,
});

/** 字段的声明顺序即渲染顺序 —— 编译器必须原样保留(顺序进哈希)。 */
export const FIXTURE_FIELD_ORDER = [
  'mode',
  'prompt',
  'aspectRatio',
  'resolution',
  'imageCount',
  'upscale',
  'model',
  'references',
] as const;

/* ------------------------------------------------------------------ *
 * 工具 / 模型 / 绑定
 * ------------------------------------------------------------------ */

const posterTool = (): ToolDefinition => ({
  definitionVersion: '2026-08-20',
  toolId: 'poster-lab',
  route: {
    family: 'suite',
    slug: 'poster',
    modelSegment: true,
    compatibilitySlugs: ['poster-maker'],
  },
  title: 'Poster Lab',
  capabilities: ['image.t2i', 'image.i2i'],
  selector: {
    selectorId: 'poster-lab-models',
    defaultModelRef: 'poster-flash.1',
    virtualModels: ['auto'],
  },
  fields: [
    modeField(),
    promptField(),
    aspectRatioField(),
    resolutionField(),
    imageCountField(),
    upscaleField(),
    modelField(),
    referencesField(),
  ],
  layout: {
    shell: 'image-workbench-v1',
    sections: [
      { id: 'primary', slot: 'left-rail', fieldIds: ['mode', 'prompt'] },
      {
        id: 'output',
        slot: 'left-rail',
        fieldIds: ['aspectRatio', 'resolution', 'imageCount', 'upscale'],
      },
      { id: 'inputs', slot: 'canvas', fieldIds: ['model', 'references'] },
    ],
  },
  rendererKeys: [
    'mode-tabs',
    'prompt-textarea',
    'choice-segmented',
    'choice-select',
    'number-range',
    'boolean-switch',
    'model-selector',
    'media-upload',
  ],
});

const flashBinding = (): ModelToolBinding => ({
  bindingId: 'poster-flash-poster-lab',
  toolId: 'poster-lab',
  /*
   * 有参考图走 i2i,否则 t2i。**条件规则写在前面** —— 契约的语义是首条匹配即
   * 命中,无条件那条放前面会让后面的分支永远不可达。
   */
  capabilityRules: [
    {
      when: {
        op: 'gt',
        left: { kind: 'count', fieldId: 'references' },
        right: { kind: 'literal', value: 0 },
      },
      capability: 'image.i2i',
    },
    { capability: 'image.t2i' },
  ],
  fieldIds: [
    'mode',
    'prompt',
    'aspectRatio',
    'resolution',
    'imageCount',
    'upscale',
    'model',
    'references',
  ],
  command: {
    passthroughUnknown: false,
    bindings: [
      {
        target: 'prompt',
        expression: { op: 'field', fieldId: 'prompt' },
        omitIfUndefined: false,
      },
      {
        target: 'image_size',
        expression: {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'aspectRatio' },
          optionSet: 'aspectRatios',
        },
        omitIfUndefined: true,
      },
      {
        target: 'resolution',
        expression: {
          op: 'allowed-or-omit',
          value: { op: 'field', fieldId: 'resolution' },
          optionSet: 'resolutions',
        },
        omitIfUndefined: true,
      },
      {
        target: 'num_images',
        expression: {
          op: 'min',
          values: [
            { op: 'field', fieldId: 'imageCount' },
            { op: 'model-value', key: 'maxImages' },
          ],
        },
        omitIfUndefined: false,
      },
      {
        target: 'upscale',
        expression: {
          op: 'if',
          when: {
            op: 'eq',
            left: { kind: 'field', fieldId: 'mode' },
            right: { kind: 'literal', value: 'detail' },
          },
          then: { op: 'field', fieldId: 'upscale' },
          else: { op: 'literal', value: false },
        },
        omitIfUndefined: true,
      },
      {
        target: 'image_url',
        expression: {
          op: 'coalesce',
          values: [
            { op: 'first', value: { op: 'field', fieldId: 'references' } },
            { op: 'literal', value: null },
          ],
        },
        omitIfUndefined: true,
      },
    ],
    drop: ['seed'],
  },
  pricingDimensions: [
    { dimensionId: 'imageCount', fieldId: 'imageCount', unit: 'image' },
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
  ],
});

const proBinding = (): ModelToolBinding => ({
  bindingId: 'poster-pro-poster-lab',
  toolId: 'poster-lab',
  capabilityRules: [{ capability: 'image.t2i' }],
  fieldIds: ['mode', 'prompt', 'aspectRatio', 'imageCount', 'model'],
  command: {
    passthroughUnknown: false,
    bindings: [
      {
        target: 'prompt',
        expression: { op: 'field', fieldId: 'prompt' },
        omitIfUndefined: false,
      },
      {
        target: 'image_size',
        expression: {
          op: 'allowed-or-first',
          value: { op: 'field', fieldId: 'aspectRatio' },
          optionSet: 'aspectRatios',
        },
        omitIfUndefined: true,
      },
      {
        target: 'num_images',
        expression: {
          op: 'min',
          values: [
            { op: 'field', fieldId: 'imageCount' },
            { op: 'model-value', key: 'maxImages' },
          ],
        },
        omitIfUndefined: false,
      },
    ],
    drop: [],
  },
  pricingDimensions: [
    { dimensionId: 'imageCount', fieldId: 'imageCount', unit: 'image' },
  ],
});

const flashModel = (): ModelDefinition => ({
  definitionVersion: '2026-08-20',
  canonicalModelId: 'poster-flash.1',
  referenceSlugs: ['poster-flash'],
  display: {
    name: 'Poster Flash',
    description: 'Fast poster model.',
    iconKey: 'poster-flash',
    badges: ['new'],
    flags: ['fast'],
    order: 10,
  },
  mediaType: 'image',
  capabilities: ['image.t2i', 'image.i2i'],
  optionSets: {
    aspectRatios: ['1:1', '16:9', '9:16'],
    resolutions: ['720p', '1080p'],
  },
  modelValues: { maxImages: 4 },
  bindings: [flashBinding()],
});

const proModel = (): ModelDefinition => ({
  definitionVersion: '2026-08-20',
  canonicalModelId: 'poster-pro.2',
  referenceSlugs: ['poster-pro'],
  display: {
    name: 'Poster Pro',
    description: 'Slower, sharper poster model.',
    badges: [],
    flags: [],
    order: 20,
  },
  mediaType: 'image',
  capabilities: ['image.t2i'],
  optionSets: { aspectRatios: ['1:1', '16:9'] },
  modelValues: { maxImages: 2 },
  bindings: [proBinding()],
});

const pricingRules = (): PricingRule[] => [
  {
    pricingVersion: '2026-08-20',
    ruleId: 'poster-flash-t2i-sd',
    modelId: 'poster-flash.1',
    toolId: 'poster-lab',
    capability: 'image.t2i',
    priority: 100,
    exclusiveGroup: 'base',
    when: { op: 'eq', dimension: 'resolution', value: '720p' },
    formula: {
      kind: 'rate',
      creditsPerUnit: 4,
      quantityDimension: 'imageCount',
    },
    rounding: 'ceil',
  },
  {
    pricingVersion: '2026-08-20',
    ruleId: 'poster-flash-t2i-hd',
    modelId: 'poster-flash.1',
    toolId: 'poster-lab',
    capability: 'image.t2i',
    priority: 100,
    exclusiveGroup: 'base',
    when: { op: 'eq', dimension: 'resolution', value: '1080p' },
    formula: {
      kind: 'rate',
      creditsPerUnit: 8,
      quantityDimension: 'imageCount',
    },
    rounding: 'ceil',
  },
  {
    pricingVersion: '2026-08-20',
    ruleId: 'poster-flash-i2i',
    modelId: 'poster-flash.1',
    toolId: 'poster-lab',
    capability: 'image.i2i',
    priority: 100,
    exclusiveGroup: 'base',
    when: { op: 'in', dimension: 'resolution', values: ['720p', '1080p'] },
    formula: {
      kind: 'rate',
      creditsPerUnit: 6,
      quantityDimension: 'imageCount',
    },
    rounding: 'ceil',
  },
  {
    pricingVersion: '2026-08-20',
    ruleId: 'poster-pro-t2i',
    modelId: 'poster-pro.2',
    toolId: 'poster-lab',
    capability: 'image.t2i',
    priority: 50,
    exclusiveGroup: 'base',
    when: { op: 'gte', dimension: 'imageCount', value: 1 },
    formula: {
      kind: 'rate',
      creditsPerUnit: 10,
      quantityDimension: 'imageCount',
    },
    rounding: 'ceil',
  },
];

/** 一份**全绿**的 bundle:七种字段、两个绑定、两条能力,状态应为 native。 */
export const validBundle = (): DefinitionBundle => ({
  manifestVersion: '2026-08-20.1',
  tools: [posterTool()],
  models: [flashModel(), proModel()],
  pricingRules: pricingRules(),
});

export const FLASH_BINDING_ID = 'poster-flash-poster-lab';
export const PRO_BINDING_ID = 'poster-pro-poster-lab';
export const TOOL_ID = 'poster-lab';
export const FLASH_MODEL_ID = 'poster-flash.1';
export const PRO_MODEL_ID = 'poster-pro.2';

/* ------------------------------------------------------------------ *
 * 运行时目标 / 名录快照
 * ------------------------------------------------------------------ */

/** 测试自带的目标 —— 不用签入的 `DEFINITION_RUNTIME_TARGET`,免得改常量连累测试。 */
export const fixtureTarget = (): DefinitionRuntimeTarget => ({
  runtimeVersion: '1.0.0-fixture',
  fieldKinds: [
    'prompt',
    'choice',
    'boolean',
    'number',
    'media',
    'model-selector',
    'mode-tabs',
  ],
  clientRendererKeys: [
    'prompt-textarea',
    'choice-segmented',
    'choice-select',
    'boolean-switch',
    'number-range',
    'media-upload',
    'model-selector',
    'mode-tabs',
  ],
  serverFallbackRendererKeys: [
    'prompt-textarea',
    'choice-segmented',
    'choice-select',
    'boolean-switch',
    'number-range',
    'media-upload',
    'model-selector',
    'mode-tabs',
  ],
  parameterOps: [
    'literal',
    'field',
    'model-value',
    'first',
    'coalesce',
    'min',
    'allowed-or-first',
    'allowed-or-omit',
    'if',
  ],
  pricingUnits: ['job', 'image', 'second'],
  deepLinkTools: ['poster-lab'],
  adapterDialectKeys: ['fal.image.gpt-image', 'fal.video.generic'],
});

export const fixtureRegistry = (): RegistryPreflightSnapshot => ({
  snapshotVersion: '2026-08-20T00:00:00.000Z',
  provenance: 'shadow-fixture',
  models: [
    {
      canonicalModelId: FLASH_MODEL_ID,
      status: 'live',
      capabilities: ['image.t2i', 'image.i2i'],
      activePrice: { priceVersionId: 'pv-poster-flash-1', unit: 'image' },
      routes: [
        {
          routeId: 'route-flash-t2i',
          capability: 'image.t2i',
          providerSlug: 'fal',
          providerModelId: 'fal-ai/poster-flash',
          priority: 50,
          enabled: true,
          adapterDialectKey: 'fal.image.gpt-image',
        },
        {
          routeId: 'route-flash-i2i',
          capability: 'image.i2i',
          providerSlug: 'fal',
          providerModelId: 'fal-ai/poster-flash/edit',
          priority: 50,
          enabled: true,
          adapterDialectKey: 'fal.image.gpt-image',
        },
        {
          // 休眠逃生行:同能力、更低优先级、未启用 —— 不该被判成歧义。
          routeId: 'route-flash-t2i-backup',
          capability: 'image.t2i',
          providerSlug: 'openrouter',
          providerModelId: 'poster/flash',
          priority: 100,
          enabled: false,
          adapterDialectKey: null,
        },
      ],
    },
    {
      canonicalModelId: PRO_MODEL_ID,
      status: 'live',
      capabilities: ['image.t2i'],
      activePrice: { priceVersionId: 'pv-poster-pro-1', unit: 'image' },
      routes: [
        {
          routeId: 'route-pro-t2i',
          capability: 'image.t2i',
          providerSlug: 'fal',
          providerModelId: 'fal-ai/poster-pro',
          priority: 50,
          enabled: true,
          adapterDialectKey: 'fal.image.gpt-image',
        },
      ],
    },
  ],
});

/** 同一份数据,只把出处换成 `release` —— 只有它能产出 `publication:'public'`。 */
export const releaseRegistry = (): RegistryPreflightSnapshot => ({
  ...fixtureRegistry(),
  provenance: 'release',
});

export const fixtureContext = (
  overrides: Partial<DefinitionCompilerContext> = {}
): DefinitionCompilerContext => ({
  target: fixtureTarget(),
  registry: fixtureRegistry(),
  ...overrides,
});

/* ------------------------------------------------------------------ *
 * 派生器 —— 从好 bundle 造坏 bundle(全部返回深拷贝)
 * ------------------------------------------------------------------ */

export const fieldIndexOf = (fieldId: string): number =>
  FIXTURE_FIELD_ORDER.indexOf(fieldId as (typeof FIXTURE_FIELD_ORDER)[number]);

/** 把第一个工具的某个字段替换成 `{...field, ...patch}`。 */
export function patchField(
  bundle: DefinitionBundle,
  fieldId: string,
  patch: Record<string, unknown>
): DefinitionBundle {
  const next = clone(bundle);
  next.tools[0].fields = next.tools[0].fields.map((field) =>
    field.id === fieldId
      ? ({ ...field, ...patch } as unknown as FieldDefinition)
      : field
  );
  return next;
}

/** 按 bindingId 定位 `(modelIndex, bindingIndex)` 并给出它的 JSON 指针。 */
export function bindingLocation(
  bundle: DefinitionBundle,
  bindingId: string
): { modelIndex: number; bindingIndex: number; path: string } {
  for (const [modelIndex, model] of bundle.models.entries()) {
    for (const [bindingIndex, binding] of model.bindings.entries()) {
      if (binding.bindingId === bindingId) {
        return {
          modelIndex,
          bindingIndex,
          path: `/models/${modelIndex}/bindings/${bindingIndex}`,
        };
      }
    }
  }
  throw new Error(`fixture has no binding ${bindingId}`);
}

/** 就地改一个绑定(拿到的是深拷贝里的那个对象,随便改)。 */
export function patchBinding(
  bundle: DefinitionBundle,
  bindingId: string,
  mutate: (binding: ModelToolBinding) => void
): DefinitionBundle {
  const next = clone(bundle);
  const { modelIndex, bindingIndex } = bindingLocation(next, bindingId);
  mutate(next.models[modelIndex].bindings[bindingIndex]);
  return next;
}

/** 把 flash 绑定改成「有一个 pricingOnly 字段」的形状,并按需给它配计价规则。 */
export function bundleWithPricingOnlyField(options: {
  /** 是否让某条计价规则真的消费这个维度。false = 悬空的 pricingOnly。 */
  consumedByPricing: boolean;
  /** 是否把它也塞进中立命令(那是 client/server 漂移)。 */
  alsoInCommand?: boolean;
}): DefinitionBundle {
  const next = clone(validBundle());
  const boost: ChoiceFieldDefinition = {
    kind: 'choice',
    id: 'styleBoost',
    label: 'Style boost',
    paramKey: 'style_boost',
    rendererKey: 'choice-segmented',
    fallbackRendererKey: 'choice-select',
    resetPolicy: 'default',
    retainWhenHidden: false,
    pricingOnly: true,
    defaultValue: 'low',
    options: [
      { id: 'low', label: 'Low', value: 'low' },
      { id: 'high', label: 'High', value: 'high' },
    ],
  };
  next.tools[0].fields = [...next.tools[0].fields, boost];
  next.tools[0].layout.sections[1].fieldIds.push('styleBoost');

  const { modelIndex, bindingIndex } = bindingLocation(next, FLASH_BINDING_ID);
  const binding = next.models[modelIndex].bindings[bindingIndex];
  binding.fieldIds = [...binding.fieldIds, 'styleBoost'];
  binding.pricingDimensions = [
    ...binding.pricingDimensions,
    { dimensionId: 'styleBoost', fieldId: 'styleBoost', unit: 'job' },
  ];

  if (options.alsoInCommand) {
    binding.command.bindings.push({
      target: 'style_boost',
      expression: { op: 'field', fieldId: 'styleBoost' },
      omitIfUndefined: true,
    });
  }

  if (options.consumedByPricing) {
    next.pricingRules = [
      {
        pricingVersion: '2026-08-20',
        ruleId: 'poster-flash-t2i-boost',
        modelId: FLASH_MODEL_ID,
        toolId: TOOL_ID,
        capability: 'image.t2i',
        priority: 200,
        exclusiveGroup: 'base',
        when: { op: 'eq', dimension: 'styleBoost', value: 'high' },
        formula: {
          kind: 'rate',
          creditsPerUnit: 9,
          quantityDimension: 'imageCount',
        },
        rounding: 'ceil',
      },
      ...next.pricingRules,
    ];
  }

  return next;
}
