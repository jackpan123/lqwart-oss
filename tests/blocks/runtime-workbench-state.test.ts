/**
 * 影子工作台的**纯状态层**闸 —— reducer + 三个投影选择器 + 影子试算。
 *
 * 这一层要证的是「同一个面板上摆着两个模型」时那些只会在生产里出现的事:
 *
 *   1. 值按 **modelId + fieldId** 两级存。一级存法(只按 fieldId)在单模型下
 *      永远看不出问题,一旦用户来回切模型,上一个模型的档位就会以「这是你刚才
 *      选的」的样子留在另一个模型的面板上,而且**看不出来**是残留;
 *   2. 档位级 `enabledWhen` 失效要**当场纠正**:本夹具里 480p 只在 fast 下可选,
 *      fast+480p 切回 normal 时那一档没了,不纠正的话面板上还写着 480p,价却按
 *      一条根本没配的组合去查 —— 表现是「算不出价」,而不是「档位不对」;
 *      (门的方向是夹具自己的,与试点当下那份定义无关 —— 试点 2026-08-21 复采
 *      后是**反过来的**:1080p / 4K 只在 Normal 下可选,480p / 720p 两模式都在。
 *      这一层钉的是「失效就纠正」这条语义,不是某个具体档位。)
 *   3. 提示词是**跨模型共享**的(它是用户写的那句话,不是某个模型的档位),
 *      切模型不能把它冲掉;
 *   4. 藏起来的字段(`visibleWhen` 为假且 `retainWhenHidden:false`)不进提交
 *      投影 —— 但**留在 state 里**,条件再次成立时用户不必重填。
 *
 * fixture 是自建的 Seedance 形状(不 import 试点定义):试点会随对齐工作改数值
 * (2026-08-21 那轮复采就改了档位与门的方向),而这一层要钉的是**语义**。价格
 * 三档(80/70/30 积分每秒)与试点同源,是为了让 450 → 1200 这个数在两处都能对上。
 */
import { describe, expect, it } from 'vitest';

import {
  createDefinitionFormState,
  definitionFormReducer,
  selectPriceQuote,
  selectSubmissionValues,
  selectVisibleFields,
  type DefinitionFormAction,
  type DefinitionFormState,
} from '@/shared/blocks/runtime-workbench/use-definition-form';
import type { PricingRule } from '@/shared/contracts/pricing-rule';
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
  ConditionExpr,
  FieldDefinition,
  ModelDefinition,
  ModelToolBinding,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';

/* ------------------------------------------------------------------ *
 * fixture:Seedance 形状的 create-video 面 + 一个字段集不同的第二模型
 * ------------------------------------------------------------------ */

const DEFINITION_VERSION = '2026-08-20-state-fixture';
const PRICING_VERSION = 'pilot-v1';

/**
 * 480p 只在 fast 模式下可选 —— **夹具自造的**档位级条件,不是试点当下那条
 * (试点是 1080p / 4K 只在 Normal 下可选)。方向反着写反而更有用:证明这一层
 * 读的是定义里的条件本身,而不是把某个档位的名字写死在实现里。
 */
const FAST_MODE: ConditionExpr = {
  op: 'eq',
  left: { kind: 'field', fieldId: 'mode' },
  right: { kind: 'literal', value: 'fast' },
};

/** 有参考图才露出「参考强度」。 */
const HAS_REFERENCES: ConditionExpr = {
  op: 'gt',
  left: { kind: 'count', fieldId: 'visualReferences' },
  right: { kind: 'literal', value: 0 },
};

const fields: FieldDefinition[] = [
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
    defaultValue: '',
    minLength: 1,
    maxLength: 20_000,
  },
  {
    kind: 'choice',
    id: 'mode',
    label: 'Mode',
    paramKey: 'mode',
    rendererKey: 'choice-segmented',
    fallbackRendererKey: 'choice-select',
    resetPolicy: 'default',
    retainWhenHidden: true,
    pricingOnly: true,
    defaultValue: 'normal',
    options: [
      { id: 'mode-normal', label: 'Normal', value: 'normal' },
      { id: 'mode-fast', label: 'Fast', value: 'fast' },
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
    options: [
      { id: 'res-720p', label: '720p', value: '720p' },
      { id: 'res-480p', label: '480p', value: '480p', enabledWhen: FAST_MODE },
    ],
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
    options: [
      { id: 'ratio-16-9', label: '16:9', value: '16:9' },
      { id: 'ratio-9-16', label: '9:16', value: '9:16' },
      { id: 'ratio-1-1', label: '1:1', value: '1:1' },
    ],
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
    maxItems: 4,
    maxItemBytes: 1024,
    maxTotalBytes: 4096,
  },
  {
    kind: 'number',
    id: 'referenceStrength',
    label: 'Reference strength',
    paramKey: 'referenceStrength',
    rendererKey: 'number-range',
    fallbackRendererKey: 'number-range',
    /** 有参考图才在场;藏起来时不进提交(但值留着)。 */
    visibleWhen: HAS_REFERENCES,
    resetPolicy: 'default',
    retainWhenHidden: false,
    pricingOnly: false,
    defaultValue: 50,
    min: 0,
    max: 100,
    step: 5,
  },
  {
    /** 第二个模型自己的时长控件 —— 它接不住 `duration`(4–15s)。 */
    kind: 'number',
    id: 'clipSeconds',
    label: 'Clip length',
    paramKey: 'clipSeconds',
    rendererKey: 'number-range',
    fallbackRendererKey: 'number-range',
    resetPolicy: 'default',
    retainWhenHidden: true,
    pricingOnly: false,
    defaultValue: 4,
    min: 2,
    max: 8,
    step: 2,
    unit: 's',
  },
];

const tool: ToolDefinition = {
  definitionVersion: DEFINITION_VERSION,
  toolId: 'create-video',
  route: {
    family: 'suite',
    slug: 'create-video',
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
  fields,
  layout: {
    shell: 'video-workbench-v1',
    sections: [
      {
        id: 'composer',
        slot: 'left-rail',
        fieldIds: ['visualReferences', 'prompt', 'referenceStrength'],
      },
      { id: 'audio', slot: 'left-rail-half', fieldIds: ['generateAudio'] },
      {
        id: 'output',
        slot: 'output-popover',
        fieldIds: [
          'mode',
          'aspectRatio',
          'resolution',
          'duration',
          'clipSeconds',
        ],
      },
    ],
  },
  rendererKeys: [
    'prompt-textarea',
    'choice-segmented',
    'choice-select',
    'boolean-switch',
    'number-range',
    'media-upload',
  ],
};

const compiledModel = (
  canonicalModelId: string,
  name: string,
  binding: ModelToolBinding
): CompiledClientModelDefinition => {
  const definition: ModelDefinition = {
    definitionVersion: DEFINITION_VERSION,
    canonicalModelId,
    referenceSlugs: [canonicalModelId],
    display: {
      name,
      description: '',
      badges: [],
      flags: [],
      order: 1,
    },
    mediaType: 'video',
    capabilities: ['video.t2v'],
    optionSets: { resolutions: ['720p', '480p'] },
    modelValues: {},
    bindings: [binding],
  };
  return { definition, binding, compatibility: 'adapter-required' };
};

const seedanceBinding: ModelToolBinding = {
  bindingId: 'seedance-2-0-create-video',
  toolId: 'create-video',
  capabilityRules: [{ capability: 'video.t2v' }],
  fieldIds: [
    'prompt',
    'mode',
    'duration',
    'resolution',
    'aspectRatio',
    'generateAudio',
    'visualReferences',
    'referenceStrength',
  ],
  command: { passthroughUnknown: true, bindings: [], drop: [] },
  pricingDimensions: [
    { dimensionId: 'mode', fieldId: 'mode', unit: 'job' },
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
    { dimensionId: 'duration', fieldId: 'duration', unit: 'second' },
  ],
};

/** 第二个模型:没有 `mode`、没有参考图,时长走自己的 `clipSeconds`。 */
const luminaBinding: ModelToolBinding = {
  bindingId: 'lumina-1-0-create-video',
  toolId: 'create-video',
  capabilityRules: [{ capability: 'video.t2v' }],
  fieldIds: [
    'prompt',
    'clipSeconds',
    'resolution',
    'aspectRatio',
    'generateAudio',
  ],
  command: { passthroughUnknown: true, bindings: [], drop: [] },
  pricingDimensions: [
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
    { dimensionId: 'clipSeconds', fieldId: 'clipSeconds', unit: 'second' },
  ],
};

/**
 * 第三个模型:字段表里 `resolution` **排在 `mode` 前面**。它只为一件事存在 ——
 * 证明「切模型之后哪些值还留着」与绑定里的字段顺序无关。
 */
const orbitBinding: ModelToolBinding = {
  bindingId: 'orbit-1-0-create-video',
  toolId: 'create-video',
  capabilityRules: [{ capability: 'video.t2v' }],
  fieldIds: [
    'prompt',
    'resolution',
    'mode',
    'duration',
    'aspectRatio',
    'generateAudio',
  ],
  command: { passthroughUnknown: true, bindings: [], drop: [] },
  pricingDimensions: [
    { dimensionId: 'mode', fieldId: 'mode', unit: 'job' },
    { dimensionId: 'resolution', fieldId: 'resolution', unit: 'job' },
    { dimensionId: 'duration', fieldId: 'duration', unit: 'second' },
  ],
};

const seedanceRate = (
  ruleId: string,
  mode: string,
  resolution: string,
  creditsPerSecond: number
): PricingRule => ({
  pricingVersion: PRICING_VERSION,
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

const pricingRules: PricingRule[] = [
  seedanceRate('seedance-2-0-normal-720p', 'normal', '720p', 80),
  seedanceRate('seedance-2-0-fast-720p', 'fast', '720p', 70),
  seedanceRate('seedance-2-0-fast-480p', 'fast', '480p', 30),
  {
    pricingVersion: PRICING_VERSION,
    ruleId: 'lumina-1-0-720p',
    modelId: 'lumina-1.0',
    toolId: 'create-video',
    capability: 'video.t2v',
    priority: 100,
    exclusiveGroup: 'lumina-1.0-base',
    when: { op: 'eq', dimension: 'resolution', value: '720p' },
    formula: {
      kind: 'rate',
      creditsPerUnit: 40,
      quantityDimension: 'clipSeconds',
    },
    rounding: 'ceil',
  },
];

const toolDefinition: CompiledClientToolDefinition = {
  tool,
  models: [
    compiledModel('seedance-2.0', 'Seedance 2.0', seedanceBinding),
    compiledModel('lumina-1.0', 'Lumina 1.0', luminaBinding),
    compiledModel('orbit-1.0', 'Orbit 1.0', orbitBinding),
  ],
  pricingRules,
};

/* ------------------------------------------------------------------ *
 * 助手
 * ------------------------------------------------------------------ */

const reduce = (
  state: DefinitionFormState,
  ...actions: DefinitionFormAction[]
): DefinitionFormState =>
  actions.reduce(
    (accumulated, action) =>
      definitionFormReducer(accumulated, action, toolDefinition),
    state
  );

const initial = () => createDefinitionFormState(toolDefinition, 'seedance-2.0');

const setField = (fieldId: string, value: unknown): DefinitionFormAction => ({
  type: 'setField',
  fieldId,
  value: value as never,
});

const creditsOf = (state: DefinitionFormState): number => {
  const result = selectPriceQuote(state, toolDefinition);
  if (!result.ok) throw new Error(`expected a quote, got ${result.error.code}`);
  return result.quote.listCredits;
};

/* ------------------------------------------------------------------ *
 * 用例
 * ------------------------------------------------------------------ */

describe('createDefinitionFormState', () => {
  it('seeds the active model from field defaults and parks the prompt in sharedValues', () => {
    const state = initial();

    expect(state.activeModelId).toBe('seedance-2.0');
    expect(state.notices).toEqual([]);
    // 提示词是用户写的那句话,不属于任何一个模型 —— 它不进 valuesByModel。
    expect(state.sharedValues).toEqual({ prompt: '' });
    expect(Object.keys(state.valuesByModel)).toEqual(['seedance-2.0']);
    expect(state.valuesByModel['seedance-2.0']).toEqual({
      mode: 'normal',
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
      visualReferences: [],
      referenceStrength: 50,
    });
    // 另一个模型的字段一个都不能出现在这一格里。
    expect(state.valuesByModel['seedance-2.0']).not.toHaveProperty(
      'clipSeconds'
    );
  });

  it('projects the default session and prices it at the normal 720p rate', () => {
    const state = initial();

    expect(selectSubmissionValues(state, toolDefinition)).toEqual({
      prompt: '',
      mode: 'normal',
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
    });
    // 80 分/秒 × 5 秒。
    expect(creditsOf(state)).toBe(400);
  });
});

describe('definitionFormReducer — a fast 15s Seedance session', () => {
  const session = () =>
    reduce(
      initial(),
      setField('prompt', 'camera circles the subject'),
      setField('mode', 'fast'),
      setField('duration', 15)
    );

  it('projects exactly the visible, non-empty field values', () => {
    expect(selectSubmissionValues(session(), toolDefinition)).toEqual({
      prompt: 'camera circles the subject',
      mode: 'fast',
      duration: 15,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
    });
  });

  it('resets a choice whose option lost its condition and reprices in one step', () => {
    const fast480 = reduce(session(), setField('resolution', '480p'));
    // fast + 480p = 30 分/秒 × 15 秒。
    expect(creditsOf(fast480)).toBe(450);
    expect(fast480.notices).toEqual([]);

    const backToNormal = reduce(fast480, setField('mode', 'normal'));

    // 480p 只在 fast 下存在 —— 切回 normal 必须当场回默认档,而不是留一个
    // 摆得出来、查不到价的组合。
    expect(backToNormal.valuesByModel['seedance-2.0']?.resolution).toBe('720p');
    expect(backToNormal.notices).toHaveLength(1);
    expect(backToNormal.notices[0]?.kind).toBe('reset');
    expect(backToNormal.notices[0]?.message).toContain('Resolution');
    // normal + 720p = 80 分/秒 × 15 秒。
    expect(creditsOf(backToNormal)).toBe(1200);
  });

  it('keeps hidden stale values in state but omits them from the projection', () => {
    const withReference = reduce(
      session(),
      setField('visualReferences', [{ url: 'https://media.example/a.png' }]),
      setField('referenceStrength', 80)
    );

    expect(selectSubmissionValues(withReference, toolDefinition)).toMatchObject(
      {
        visualReferences: [{ url: 'https://media.example/a.png' }],
        referenceStrength: 80,
      }
    );

    const cleared = reduce(withReference, setField('visualReferences', []));

    // 藏起来 + retainWhenHidden:false ⇒ 不进提交……
    const projected = selectSubmissionValues(cleared, toolDefinition);
    expect(projected).not.toHaveProperty('referenceStrength');
    // 空媒体字段同样不进提交(空数组是「没传」,不是一个值)。
    expect(projected).not.toHaveProperty('visualReferences');
    // ……但值留在 state 里,再加一张图不必重填。
    expect(cleared.valuesByModel['seedance-2.0']?.referenceStrength).toBe(80);
    expect(
      selectVisibleFields(cleared, toolDefinition).map((field) => field.id)
    ).not.toContain('referenceStrength');
  });
});

describe('definitionFormReducer — switching models', () => {
  const seedanceSession = () =>
    reduce(
      initial(),
      setField('prompt', 'camera circles the subject'),
      setField('mode', 'fast'),
      setField('duration', 15),
      setField('resolution', '480p'),
      setField('mode', 'normal')
    );

  it('carries compatible values, defaults the rest and keeps the shared prompt', () => {
    const lumina = reduce(seedanceSession(), {
      type: 'switchModel',
      modelId: 'lumina-1.0',
    });

    expect(lumina.activeModelId).toBe('lumina-1.0');
    expect(selectSubmissionValues(lumina, toolDefinition)).toEqual({
      // 提示词跨模型共享。
      prompt: 'camera circles the subject',
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
      // 这个模型自己的时长控件用它自己的默认值(接不住 15s)。
      clipSeconds: 4,
    });
    // 上一个模型的字段不能漏到这一格里。
    expect(lumina.valuesByModel['lumina-1.0']).not.toHaveProperty('duration');
    expect(lumina.valuesByModel['lumina-1.0']).not.toHaveProperty('mode');
    // 40 分/秒 × 4 秒。
    expect(creditsOf(lumina)).toBe(160);
  });

  it('restores the first model session on the way back', () => {
    const roundTrip = reduce(
      seedanceSession(),
      { type: 'switchModel', modelId: 'lumina-1.0' },
      setField('clipSeconds', 8),
      { type: 'switchModel', modelId: 'seedance-2.0' }
    );

    expect(roundTrip.activeModelId).toBe('seedance-2.0');
    expect(selectSubmissionValues(roundTrip, toolDefinition)).toEqual({
      prompt: 'camera circles the subject',
      mode: 'normal',
      duration: 15,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
    });
    expect(creditsOf(roundTrip)).toBe(1200);
    // 第二个模型那一格照样留着,再切回去不必重填。
    expect(roundTrip.valuesByModel['lumina-1.0']?.clipSeconds).toBe(8);
  });

  it('files exactly one notice listing every field the target model reset', () => {
    /*
     * 手搭的 state:一次「定义改过版」之后还活着的会话 —— 上一个模型那一格里
     * 存着按现在的定义已经不合法的值。这条路径在真人操作下摆不出来,但它是
     * 生产里最先炸的那一条(改了档位表、用户的标签页没刷新)。
     */
    const stale: DefinitionFormState = {
      activeModelId: 'seedance-2.0',
      sharedValues: { prompt: 'camera circles the subject' },
      valuesByModel: {
        'seedance-2.0': {
          mode: 'fast',
          duration: 15,
          // 走了档位表之外的比例
          aspectRatio: '21:9',
          // 布尔字段里塞了字符串(种类不匹配)
          generateAudio: 'yes',
          // 超出 2–8 的秒数(clipSeconds 曾经挂在这个模型上)
          clipSeconds: 99,
          resolution: '480p',
          visualReferences: [],
          referenceStrength: 50,
        },
      },
      notices: [],
    };

    const lumina = reduce(stale, {
      type: 'switchModel',
      modelId: 'lumina-1.0',
    });

    expect(lumina.valuesByModel['lumina-1.0']).toEqual({
      // 480p 在没有 `mode` 的模型上判不出可用 ⇒ 回默认档
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
      clipSeconds: 4,
    });

    // 一次切换 = 一条通知,而不是四条。
    expect(lumina.notices).toHaveLength(1);
    const [notice] = lumina.notices;
    expect(notice?.kind).toBe('reset');
    for (const label of [
      'Clip length',
      'Resolution',
      'Aspect ratio',
      'Audio',
    ]) {
      expect(notice?.message).toContain(label);
    }
    // 提示词不在被重置的名单里。
    expect(notice?.message).not.toContain('Describe your video');
    expect(lumina.sharedValues.prompt).toBe('camera circles the subject');
  });

  it('keeps a carried option valid regardless of the target field order', () => {
    /*
     * `orbit-1.0` 把 `resolution` 排在 `mode` 前面。480p 的可用性取决于 mode,
     * 而 mode 也是这一次搬过去的值之一 —— 判定必须在**值配齐之后**做,否则
     * 「用户的选择留不留得住」就成了字段表顺序的函数。
     */
    const fast480 = reduce(
      initial(),
      setField('mode', 'fast'),
      setField('resolution', '480p'),
      setField('duration', 15)
    );

    const orbit = reduce(fast480, {
      type: 'switchModel',
      modelId: 'orbit-1.0',
    });

    expect(orbit.valuesByModel['orbit-1.0']).toMatchObject({
      mode: 'fast',
      resolution: '480p',
      duration: 15,
    });
    // 什么都没被重置 ⇒ 一条通知都不该多出来。
    expect(orbit.notices).toEqual(fast480.notices);
  });

  it('ignores unknown models, unknown fields and no-op switches', () => {
    const base = initial();

    expect(reduce(base, { type: 'switchModel', modelId: 'seedance-2.0' })).toBe(
      base
    );
    expect(reduce(base, { type: 'switchModel', modelId: 'nope-9.9' })).toBe(
      base
    );
    // 这个模型的绑定里没有 clipSeconds —— 写进去只会在提交投影里凭空多一个键。
    expect(reduce(base, setField('clipSeconds', 6))).toBe(base);
  });

  it('drops the notices that belong to the model you just left', () => {
    const withNotice = reduce(
      initial(),
      setField('mode', 'fast'),
      setField('resolution', '480p'),
      setField('mode', 'normal')
    );
    expect(withNotice.notices).toHaveLength(1);
    expect(withNotice.notices[0]?.modelId).toBe('seedance-2.0');

    /*
     * 「Resolution 已回默认档」是 Seedance 那一面的回执。跟着跑到另一个模型的
     * 面板上,用户只会以为自己刚做的选择又被改了一次 —— 而那个面板上根本没有
     * 这个控件。
     */
    const lumina = reduce(withNotice, {
      type: 'switchModel',
      modelId: 'lumina-1.0',
    });
    expect(lumina.notices).toEqual([]);

    // 回执是一次事件的回执,不是状态:切回来也不复活。
    const back = reduce(lumina, {
      type: 'switchModel',
      modelId: 'seedance-2.0',
    });
    expect(back.notices).toEqual([]);
    // 值照样是恢复的(收走的只有回执)。
    expect(back.valuesByModel['seedance-2.0']).toEqual(
      withNotice.valuesByModel['seedance-2.0']
    );
  });

  it('dismisses one notice by id and leaves the values alone', () => {
    const withNotice = reduce(
      initial(),
      setField('mode', 'fast'),
      setField('resolution', '480p'),
      setField('mode', 'normal')
    );
    expect(withNotice.notices).toHaveLength(1);

    const dismissed = reduce(withNotice, {
      type: 'dismissNotice',
      id: withNotice.notices[0]!.id,
    });

    expect(dismissed.notices).toEqual([]);
    expect(dismissed.valuesByModel).toEqual(withNotice.valuesByModel);
  });
});

describe('selectVisibleFields / selectPriceQuote', () => {
  it('lists the active binding fields in order and drops the ones another model owns', () => {
    expect(
      selectVisibleFields(initial(), toolDefinition).map((field) => field.id)
    ).toEqual([
      'prompt',
      'mode',
      'duration',
      'resolution',
      'aspectRatio',
      'generateAudio',
      'visualReferences',
      // referenceStrength 要有参考图才在场;clipSeconds 属于另一个模型。
    ]);
  });

  it('reports a pricing error as a value when a dimension has no rule', () => {
    /*
     * 影子面上「算不出价」是常态(名录还没配、组合根本没配价),它必须是一个
     * **返回值**:把它抛出去,整块面板就在用户改一个档位时白屏了。
     */
    const unpriced = selectPriceQuote(initial(), {
      ...toolDefinition,
      pricingRules: [],
    });

    expect(unpriced.ok).toBe(false);
    if (!unpriced.ok)
      expect(unpriced.error.code).toBe('PRICING_RULE_NOT_FOUND');
  });

  it('quotes an unknown active model as unpriced instead of throwing', () => {
    const orphan: DefinitionFormState = {
      activeModelId: 'not-in-this-tool',
      sharedValues: {},
      valuesByModel: {},
      notices: [],
    };

    expect(selectVisibleFields(orphan, toolDefinition)).toEqual([]);
    expect(selectSubmissionValues(orphan, toolDefinition)).toEqual({});
    expect(selectPriceQuote(orphan, toolDefinition).ok).toBe(false);
  });
});
