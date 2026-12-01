/**
 * 定义层契约冻结测试(工具/模型侧)。
 *
 * 这两个契约文件是后续 12 个任务的**唯一形状来源**:编译器、运行时名录、
 * 影子计价都按 `z.infer` 出来的类型写。所以这里钉三件事:
 * ① 一份 canonical bundle 能原样进出(且 JSON.stringify 后仍相等 —— 契约里
 *   混进 Date/函数会在这一步暴露);
 * ② 坏输入必须报在**准确的 issue 路径**上(路径漂了,下游 UI 的错误定位就废了);
 *   载荷会在编译期被当成另一种东西。
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import {
  ConditionExprSchema,
  DefinitionBundleSchema,
  DefinitionScalarSchema,
  DefinitionValueSchema,
  FieldDefinitionSchema,
  ModelDefinitionSchema,
  ModelToolBindingSchema,
  ParamExpressionSchema,
  ToolDefinitionSchema,
  type BooleanFieldDefinition,
  type ChoiceFieldDefinition,
  type ConditionExpr,
  type DefinitionBundle,
  type DefinitionScalar,
  type DefinitionValue,
  type FieldDefinition,
  type MediaFieldDefinition,
  type ModelDefinition,
  type ModelSelectorFieldDefinition,
  type ModelToolBinding,
  type ModeTabsFieldDefinition,
  type NumberFieldDefinition,
  type ParamExpression,
  type PromptFieldDefinition,
  type ToolDefinition,
} from '@/shared/contracts/tool-definition';

/* ------------------------------------------------------------------ *
 * fixtures —— 全部按真实形状写(camelCase fieldId、带点的 canonical 模型 id、
 * snake_case 的供应商 paramKey),而不是 'a'/'b' 占位:契约的正则一旦收得太
 * 紧,只有真实值能测出来。
 * ------------------------------------------------------------------ */

const promptField = (): PromptFieldDefinition => ({
  kind: 'prompt',
  id: 'prompt',
  label: 'Prompt',
  paramKey: 'prompt',
  rendererKey: 'prompt-box-v1',
  fallbackRendererKey: 'text-area-v1',
  resetPolicy: 'default',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: '',
  minLength: 0,
  maxLength: 2000,
});

const choiceField = (): ChoiceFieldDefinition => ({
  kind: 'choice',
  id: 'aspectRatio',
  label: 'Aspect ratio',
  paramKey: 'aspect_ratio',
  rendererKey: 'aspect-ratio-grid-v1',
  fallbackRendererKey: 'select-v1',
  visibleWhen: {
    op: 'eq',
    left: { kind: 'field', fieldId: 'mode' },
    right: { kind: 'literal', value: 'text-to-image' },
  },
  resetPolicy: 'default',
  retainWhenHidden: false,
  pricingOnly: false,
  defaultValue: '1:1',
  options: [
    { id: 'square', label: '1:1', value: '1:1' },
    {
      id: 'wide',
      label: '16:9',
      value: '16:9',
      // 档位级可用性:整个控件还在,只是这一档在别的模式下点不动。
      enabledWhen: {
        op: 'eq',
        left: { kind: 'field', fieldId: 'mode' },
        right: { kind: 'literal', value: 'text-to-image' },
      },
    },
  ],
});

const booleanField = (): BooleanFieldDefinition => ({
  kind: 'boolean',
  id: 'generateAudio',
  label: 'Generate audio',
  paramKey: 'generate_audio',
  rendererKey: 'switch-v1',
  fallbackRendererKey: 'switch-v1',
  enabledWhen: {
    op: 'not',
    arg: {
      op: 'eq',
      left: { kind: 'field', fieldId: 'mode' },
      right: { kind: 'literal', value: 'image-to-image' },
    },
  },
  resetPolicy: 'clear',
  retainWhenHidden: false,
  pricingOnly: false,
  defaultValue: false,
});

const numberField = (): NumberFieldDefinition => ({
  kind: 'number',
  id: 'imageCount',
  label: 'Images',
  paramKey: 'num_images',
  rendererKey: 'stepper-v1',
  fallbackRendererKey: 'slider-v1',
  resetPolicy: 'default',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 1,
  min: 1,
  max: 8,
  step: 1,
  unit: 'image',
});

const mediaField = (): MediaFieldDefinition => ({
  kind: 'media',
  id: 'referenceImages',
  label: 'Reference images',
  paramKey: 'image_urls',
  rendererKey: 'media-tray-v1',
  fallbackRendererKey: 'file-input-v1',
  resetPolicy: 'clear',
  retainWhenHidden: false,
  pricingOnly: false,
  defaultValue: [],
  accept: ['image/*'],
  minItems: 0,
  maxItems: 4,
  maxItemBytes: 10_485_760,
  maxTotalBytes: 41_943_040,
});

const modelSelectorField = (): ModelSelectorFieldDefinition => ({
  kind: 'model-selector',
  id: 'model',
  label: 'Model',
  paramKey: null,
  rendererKey: 'model-selector-v1',
  fallbackRendererKey: 'select-v1',
  resetPolicy: 'retain',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 'gemini-3.1-flash-image',
});

const modeTabsField = (): ModeTabsFieldDefinition => ({
  kind: 'mode-tabs',
  id: 'mode',
  label: 'Mode',
  paramKey: null,
  rendererKey: 'mode-tabs-v1',
  fallbackRendererKey: 'select-v1',
  resetPolicy: 'default',
  retainWhenHidden: true,
  pricingOnly: false,
  defaultValue: 'text-to-image',
  options: [
    { id: 'textToImage', label: 'Text to image', value: 'text-to-image' },
    { id: 'imageToImage', label: 'Image to image', value: 'image-to-image' },
  ],
});

const binding = (): ModelToolBinding => ({
  bindingId: 'nano-banana-create-image',
  toolId: 'create-image',
  capabilityRules: [
    { capability: 'image.t2i' },
    {
      when: {
        op: 'gt',
        left: { kind: 'count', fieldId: 'referenceImages' },
        right: { kind: 'literal', value: 0 },
      },
      capability: 'image.i2i',
    },
  ],
  fieldIds: ['prompt', 'aspectRatio', 'imageCount', 'referenceImages'],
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
      {
        target: 'image_url',
        expression: {
          op: 'if',
          when: {
            op: 'gt',
            left: { kind: 'count', fieldId: 'referenceImages' },
            right: { kind: 'literal', value: 0 },
          },
          then: {
            op: 'first',
            value: { op: 'field', fieldId: 'referenceImages' },
          },
          else: { op: 'literal', value: null },
        },
        omitIfUndefined: true,
      },
    ],
    drop: ['seed'],
  },
  pricingDimensions: [
    { dimensionId: 'imageCount', fieldId: 'imageCount', unit: 'image' },
    { dimensionId: 'job', unit: 'job' },
  ],
});

const toolDefinition = (): ToolDefinition => ({
  definitionVersion: '2026-08-20',
  toolId: 'create-image',
  route: {
    family: 'suite',
    slug: 'image',
    modelSegment: true,
    compatibilitySlugs: ['ai-image-generator'],
  },
  title: 'Create Image',
  capabilities: ['image.t2i', 'image.i2i'],
  selector: {
    selectorId: 'create-image-models',
    defaultModelRef: 'gemini-3.1-flash-image',
    virtualModels: ['auto'],
  },
  fields: [
    promptField(),
    choiceField(),
    booleanField(),
    numberField(),
    mediaField(),
    modelSelectorField(),
    modeTabsField(),
  ],
  layout: {
    shell: 'image-workbench-v1',
    sections: [
      { id: 'primary', slot: 'left-rail', fieldIds: ['mode', 'prompt'] },
      {
        id: 'output',
        slot: 'left-rail',
        fieldIds: ['aspectRatio', 'imageCount'],
      },
    ],
  },
  rendererKeys: ['prompt-box-v1', 'aspect-ratio-grid-v1', 'stepper-v1'],
});

const modelDefinition = (): ModelDefinition => ({
  definitionVersion: '2026-08-20',
  // 带点的真实 canonical id —— 仓库里 `kling-2.5` / `gemini-3.1-flash-image`
  // 这类 id 是既成事实,契约的 id 正则不能把它们判死。
  canonicalModelId: 'gemini-3.1-flash-image',
  referenceSlugs: ['nano-banana-2'],
  display: {
    name: 'Nano Banana 2',
    description: 'Fast multi-reference image model.',
    iconKey: 'nano-banana',
    badges: ['new'],
    flags: ['fast'],
    order: 10,
  },
  mediaType: 'image',
  capabilities: ['image.t2i', 'image.i2i'],
  optionSets: { aspectRatios: ['1:1', '16:9', '9:16'] },
  modelValues: {
    maxImages: 4,
    supportsAudio: false,
    limits: { maxWidth: 1536 },
  },
  bindings: [binding()],
});

const validBundle = (): DefinitionBundle => ({
  manifestVersion: '2026-08-20.1',
  tools: [toolDefinition()],
  models: [modelDefinition()],
  pricingRules: [
    {
      pricingVersion: '2026-08-20',
      ruleId: 'nano-banana-base',
      modelId: 'gemini-3.1-flash-image',
      toolId: 'create-image',
      capability: 'image.t2i',
      priority: 100,
      exclusiveGroup: 'base',
      when: { op: 'eq', dimension: 'job', value: 1 },
      formula: {
        kind: 'rate',
        creditsPerUnit: 3,
        quantityDimension: 'imageCount',
      },
      rounding: 'ceil',
    },
  ],
});

/** 把 bundle 的**第一个工具的第一个字段**换成 `{...base, ...patch}`。 */
function bundleWithField(
  patch: Record<string, unknown>,
  base: FieldDefinition = promptField()
): unknown {
  const bundle = validBundle();
  const [tool, ...restTools] = bundle.tools;
  return {
    ...bundle,
    tools: [
      { ...tool, fields: [{ ...base, ...patch }, ...tool.fields.slice(1)] },
      ...restTools,
    ],
  };
}

describe('definition contract: round trips', () => {
  it('parses a canonical bundle unchanged and stays JSON-only', () => {
    const parsed = DefinitionBundleSchema.parse(validBundle());

    expect(parsed).toEqual(validBundle());
    // JSON 往返相等 = 契约里没有 Date/函数/undefined 这类「能过 zod 但过不了
    // 序列化」的东西;这批定义要发到浏览器,序列化是硬要求。
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);
  });

  it('parses each interactive field kind with stable ids and JSON defaults', () => {
    const fields = [
      promptField(),
      choiceField(),
      booleanField(),
      numberField(),
      mediaField(),
      modelSelectorField(),
      modeTabsField(),
    ];

    for (const field of fields) {
      const parsed = FieldDefinitionSchema.parse(field);
      expect(parsed).toEqual(field);
    }

    expect(FieldDefinitionSchema.parse(promptField())).toMatchObject({
      id: 'prompt',
      defaultValue: '',
    });
    expect(FieldDefinitionSchema.parse(choiceField())).toMatchObject({
      id: 'aspectRatio',
      defaultValue: '1:1',
    });
    expect(FieldDefinitionSchema.parse(booleanField())).toMatchObject({
      id: 'generateAudio',
      defaultValue: false,
    });
    expect(FieldDefinitionSchema.parse(numberField())).toMatchObject({
      id: 'imageCount',
      defaultValue: 1,
    });
  });

  it('parses nested condition and param expressions', () => {
    const condition: ConditionExpr = {
      op: 'and',
      args: [
        {
          op: 'in',
          value: { kind: 'field', fieldId: 'aspectRatio' },
          set: ['1:1', '16:9'],
        },
        {
          op: 'not',
          arg: {
            op: 'gte',
            left: { kind: 'count', fieldId: 'referenceImages' },
            right: { kind: 'literal', value: 2 },
          },
        },
      ],
    };
    expect(ConditionExprSchema.parse(condition)).toEqual(condition);

    const expression: ParamExpression = {
      op: 'if',
      when: condition,
      then: {
        op: 'coalesce',
        values: [
          { op: 'field', fieldId: 'aspectRatio' },
          { op: 'model-value', key: 'defaultAspectRatio' },
          { op: 'literal', value: { fallback: ['1:1'] } },
        ],
      },
      else: {
        op: 'allowed-or-omit',
        value: { op: 'field', fieldId: 'aspectRatio' },
        optionSet: 'aspectRatios',
      },
    };
    expect(ParamExpressionSchema.parse(expression)).toEqual(expression);
  });

  it('parses tool, model and binding schemas standalone', () => {
    expect(ToolDefinitionSchema.parse(toolDefinition())).toEqual(
      toolDefinition()
    );
    expect(ModelDefinitionSchema.parse(modelDefinition())).toEqual(
      modelDefinition()
    );
    expect(ModelToolBindingSchema.parse(binding())).toEqual(binding());
  });
});

describe('definition contract: rejections', () => {
  it('reports the exact issue path for malformed fields', () => {
    const invalidCases = [
      {
        name: 'id with spaces',
        patch: { id: 'Prompt With Spaces' },
        base: promptField() as FieldDefinition,
        issuePath: ['tools', 0, 'fields', 0, 'id'],
      },
      {
        name: 'NaN default on a string prompt',
        patch: { id: 'prompt', defaultValue: Number.NaN },
        base: promptField() as FieldDefinition,
        issuePath: ['tools', 0, 'fields', 0, 'defaultValue'],
      },
      {
        name: 'choice with no options',
        patch: { id: 'quality', options: [] },
        base: choiceField() as FieldDefinition,
        issuePath: ['tools', 0, 'fields', 0, 'options'],
      },
    ] as const;

    for (const { name, patch, base, issuePath } of invalidCases) {
      const parsed = DefinitionBundleSchema.safeParse(
        bundleWithField(patch, base)
      );
      expect(parsed.success, name).toBe(false);
      expect(
        parsed.error?.issues.map((issue) => issue.path),
        name
      ).toContainEqual(issuePath);
    }
  });

  it('allows paramKey:null only on structural fields', () => {
    expect(FieldDefinitionSchema.safeParse(modelSelectorField()).success).toBe(
      true
    );
    expect(FieldDefinitionSchema.safeParse(modeTabsField()).success).toBe(true);

    for (const base of [
      promptField(),
      choiceField(),
      booleanField(),
      numberField(),
      mediaField(),
    ] as FieldDefinition[]) {
      const parsed = DefinitionBundleSchema.safeParse(
        bundleWithField({ paramKey: null }, base)
      );
      expect(parsed.success, base.kind).toBe(false);
      expect(
        parsed.error?.issues.map((issue) => issue.path),
        base.kind
      ).toContainEqual(['tools', 0, 'fields', 0, 'paramKey']);
    }

    // 结构字段反过来也不许带 paramKey —— 它们不进中立命令。
    expect(
      FieldDefinitionSchema.safeParse({
        ...modelSelectorField(),
        paramKey: 'model',
      }).success
    ).toBe(false);
  });

  it('rejects non-JSON and non-finite values everywhere', () => {
    for (const scalar of ['1:1', 7, -2.5, true, null]) {
      expect(DefinitionScalarSchema.parse(scalar)).toEqual(scalar);
    }

    const rejected: unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined,
      () => 'nope',
      new Date('2026-08-20T00:00:00.000Z'),
      new Map([['a', 1]]),
      new Set([1]),
      BigInt(10),
    ];
    for (const value of rejected) {
      expect(DefinitionScalarSchema.safeParse(value).success).toBe(false);
      expect(DefinitionValueSchema.safeParse(value).success).toBe(false);
      // 递归:同样的东西藏在数组/对象里也必须被拒。
      expect(DefinitionValueSchema.safeParse([value]).success).toBe(false);
      expect(DefinitionValueSchema.safeParse({ nested: value }).success).toBe(
        false
      );
    }

    expect(DefinitionValueSchema.parse({ a: [1, 'x', { b: null }] })).toEqual({
      a: [1, 'x', { b: null }],
    });
  });

  it('rejects a non-finite number nested inside modelValues', () => {
    const bundle = validBundle();
    const parsed = DefinitionBundleSchema.safeParse({
      ...bundle,
      models: [
        {
          ...bundle.models[0],
          modelValues: {
            maxImages: 4,
            limits: { maxWidth: Number.POSITIVE_INFINITY },
          },
        },
      ],
    });

    expect(parsed.success).toBe(false);
    expect(
      parsed.error?.issues.some(
        (issue) =>
          issue.path.slice(0, 4).join('.') === 'models.0.modelValues.limits'
      )
    ).toBe(true);
  });

  it('requires integers for counts, limits and ordering', () => {
    const fractional = [
      { patch: { step: 1.5 }, base: numberField(), key: 'step' },
      { patch: { max: 8.5 }, base: numberField(), key: 'max' },
      { patch: { maxItems: 2.5 }, base: mediaField(), key: 'maxItems' },
      {
        patch: { maxTotalBytes: -1 },
        base: mediaField(),
        key: 'maxTotalBytes',
      },
      { patch: { maxLength: 10.5 }, base: promptField(), key: 'maxLength' },
    ] as const;

    for (const { patch, base, key } of fractional) {
      const parsed = DefinitionBundleSchema.safeParse(
        bundleWithField(patch, base as FieldDefinition)
      );
      expect(parsed.success, key).toBe(false);
      expect(
        parsed.error?.issues.map((issue) => issue.path),
        key
      ).toContainEqual(['tools', 0, 'fields', 0, key]);
    }

    const bundle = validBundle();
    const parsed = DefinitionBundleSchema.safeParse({
      ...bundle,
      models: [
        {
          ...bundle.models[0],
          display: { ...bundle.models[0].display, order: 1.5 },
        },
      ],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual([
      'models',
      0,
      'display',
      'order',
    ]);
  });

  it('rejects unknown enum members and empty option sets', () => {
    expect(
      FieldDefinitionSchema.safeParse({ ...promptField(), kind: 'textarea' })
        .success
    ).toBe(false);
    expect(
      FieldDefinitionSchema.safeParse({ ...promptField(), resetPolicy: 'keep' })
        .success
    ).toBe(false);
    expect(
      FieldDefinitionSchema.safeParse({ ...mediaField(), accept: ['audio/*'] })
        .success
    ).toBe(false);
    expect(
      FieldDefinitionSchema.safeParse({ ...modeTabsField(), options: [] })
        .success
    ).toBe(false);
    expect(
      ToolDefinitionSchema.safeParse({
        ...toolDefinition(),
        layout: { ...toolDefinition().layout, shell: 'audio-workbench-v1' },
      }).success
    ).toBe(false);
  });

  it('rejects an empty option set on a model', () => {
    // 空档位集合让 `allowed-or-first` 没有首档可回落 —— 它会静默变成「整键
    // 省略」,表现为「这个参数怎么永远不生效」,而且一声不吭。
    const bundle = validBundle();
    const parsed = DefinitionBundleSchema.safeParse({
      ...bundle,
      models: [{ ...bundle.models[0], optionSets: { aspectRatios: [] } }],
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual([
      'models',
      0,
      'optionSets',
      'aspectRatios',
    ]);
  });

  it('rejects a malformed option-level enabledWhen on the option path', () => {
    const parsed = DefinitionBundleSchema.safeParse(
      bundleWithField(
        {
          options: [
            { id: 'square', label: '1:1', value: '1:1' },
            {
              id: 'wide',
              label: '16:9',
              value: '16:9',
              enabledWhen: { op: 'nope' },
            },
          ],
        },
        choiceField()
      )
    );

    expect(parsed.success).toBe(false);
    expect(
      parsed.error?.issues.some(
        (issue) =>
          issue.path.slice(0, 6).join('.') ===
          'tools.0.fields.0.options.1'
      )
    ).toBe(true);
  });

  it('accepts dotted model references but not slashed ones', () => {
    // 带点是既成事实（seedream-5.0-lite / veo-3.1-lite）；斜杠形的供应商端点 id
    // （fal-ai/…）不是 canonical id，放行它只会让两种 id 在名录里混着长。
    expect(
      ModelDefinitionSchema.safeParse({
        ...modelDefinition(),
        canonicalModelId: 'seedream-5.0-lite',
      }).success
    ).toBe(true);
    expect(
      ModelDefinitionSchema.safeParse({
        ...modelDefinition(),
        canonicalModelId: 'fal-ai/seedream-5.0-lite',
      }).success
    ).toBe(false);
  });
});

describe('definition contract: schema and type stay in lockstep', () => {
  it('infers exactly the exported interfaces', () => {
    expectTypeOf<
      z.infer<typeof DefinitionBundleSchema>
    >().toEqualTypeOf<DefinitionBundle>();
    expectTypeOf<
      z.infer<typeof ToolDefinitionSchema>
    >().toEqualTypeOf<ToolDefinition>();
    expectTypeOf<
      z.infer<typeof ModelDefinitionSchema>
    >().toEqualTypeOf<ModelDefinition>();
    expectTypeOf<
      z.infer<typeof ModelToolBindingSchema>
    >().toEqualTypeOf<ModelToolBinding>();
    expectTypeOf<
      z.infer<typeof FieldDefinitionSchema>
    >().toEqualTypeOf<FieldDefinition>();
    expectTypeOf<
      z.infer<typeof ConditionExprSchema>
    >().toEqualTypeOf<ConditionExpr>();
    expectTypeOf<
      z.infer<typeof ParamExpressionSchema>
    >().toEqualTypeOf<ParamExpression>();
    expectTypeOf<
      z.infer<typeof DefinitionValueSchema>
    >().toEqualTypeOf<DefinitionValue>();
    expectTypeOf<
      z.infer<typeof DefinitionScalarSchema>
    >().toEqualTypeOf<DefinitionScalar>();
  });
});
