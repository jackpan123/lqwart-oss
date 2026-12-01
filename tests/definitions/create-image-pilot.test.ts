/**
 * GPT Image 2 试点定义 —— 与既有 `buildImageCreationForms` 的**平行对照**。
 *
 * 方法论(任务书 Step 1):两条实现各自与一份**独立写死**的期望对象比;
 * 绝不拿旧表单的输出去喂新定义的断言 —— 那样两边一起错的时候测试是绿的,
 * 而「两边一起错」正是这次要防的事(编译产物将来要替掉旧表单)。
 *
 * 钉的是七件会花钱或会静默错的事:
 *  ① 有参考图 = image.i2i、没有 = image.t2i(选错就是把参考图送给不吃图的端点);
 *  ③ 11 档比例(gpt-image-2 独有 9:21);
 *  ④ 张数 1..8(工具级上限,旧提交体 zod 同款闸);
 *  ⑤ quality / outputFormat 的档位集合 = fal gpt-image 方言真收的那几个值;
 *  ⑥ **不造分辨率档**(gpt 的 fal 分支从不读 resolutionTier,摆着就是假开关);
 *  ⑦ 未知键透传(旧表单是 looseObject,新命令是 passthroughUnknown)。
 *
 * 另外钉住兼容性判定:张数与 quality 都影响观测成本,但可执行的价格矩阵还没
 * 落地,所以这条绑定必须是 `runtime-required / PRICING_RULE_UNSUPPORTED`,
 * 且**不进 publicBindings** —— 编译器把「不能上」写成数据,不是悄悄发出去。
 */
import { describe, expect, it } from 'vitest';

import { compileDefinitionBundle } from '@/platform/definitions/compiler';
import type {
  DefinitionCompileResult,
  RegistryPreflightSnapshot,
} from '@/platform/definitions/compiler';
import { DEFINITION_RUNTIME_TARGET } from '@/platform/definitions/runtime-target';
import { falImageParams } from '@/extensions/ai/fal/images';

import { PILOT_BUNDLE } from '@/config/definitions/pilot';
import { buildImageCreationForms } from '@/config/tools/image-forms';
import type { CreationFormDef } from '@/config/tools/types';
import {
  IMAGE_TOOLS,
  OUTPUT_FORMATS,
  QUALITY_TIERS,
} from '@/shared/blocks/image-suite/data';
import {
  CREATE_MODEL_DECOR,
  CREATE_RATIOS_GPT,
} from '@/shared/blocks/image-suite/model-decor';
import type { ImageModel } from '@/shared/blocks/image-suite/types';
import type {
  ChoiceFieldDefinition,
  DefinitionValue,
  MediaFieldDefinition,
  ModelDefinition,
  ModelToolBinding,
  NumberFieldDefinition,
  PromptFieldDefinition,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';
import { evaluateCondition } from '@/shared/definitions/condition-expression';
import { evaluateParameterExpression } from '@/shared/definitions/parameter-expression';

import registryFixture from '../../content/definitions/pilot/registry-preflight.fixture.json';

/* ------------------------------------------------------------------ *
 * 被测物
 * ------------------------------------------------------------------ */

const TOOL_ID = 'create-image';
const MODEL_ID = 'gpt-image-2';
const BINDING_ID = 'gpt-image-2-create-image';

const tool = PILOT_BUNDLE.tools.find(
  (candidate) => candidate.toolId === TOOL_ID
) as ToolDefinition;
const model = PILOT_BUNDLE.models.find(
  (candidate) => candidate.canonicalModelId === MODEL_ID
) as ModelDefinition;
const binding = model?.bindings.find(
  (candidate) => candidate.bindingId === BINDING_ID
) as ModelToolBinding;

const fieldOf = <T>(fieldId: string): T =>
  tool.fields.find((candidate) => candidate.id === fieldId) as T;

const compiled: DefinitionCompileResult = compileDefinitionBundle(
  PILOT_BUNDLE,
  {
    target: DEFINITION_RUNTIME_TARGET,
    registry: registryFixture as RegistryPreflightSnapshot,
  }
);

/* ------------------------------------------------------------------ *
 * 中立命令 / 能力路由的最小执行器(测试自带,不依赖尚未存在的运行时)
 * ------------------------------------------------------------------ */

/**
 * `passthroughUnknown` = **未声明**的键随体透传;这个工具声明过的字段一律由
 * binding 说了算(直接 spread 整个 input 的话,`pricingOnly` 字段会顺着
 * spread 溜进中立命令 —— 那正是契约明令禁止的事)。
 */
function neutralCommand(
  target: ModelToolBinding,
  owner: ModelDefinition,
  input: Record<string, DefinitionValue>
): Record<string, unknown> {
  const declared = new Set<string>();
  for (const fieldId of target.fieldIds) {
    const field = tool.fields.find((candidate) => candidate.id === fieldId);
    if (!field) continue;
    declared.add(field.id);
    if (field.paramKey) declared.add(field.paramKey);
  }

  const out: Record<string, unknown> = {};
  if (target.command.passthroughUnknown) {
    for (const [key, value] of Object.entries(input)) {
      if (!declared.has(key)) out[key] = value;
    }
  }
  for (const key of target.command.drop) delete out[key];

  for (const entry of target.command.bindings) {
    const outcome = evaluateParameterExpression(entry.expression, {
      values: input,
      modelValues: owner.modelValues,
      optionSets: owner.optionSets,
    });
    if (!outcome.ok) {
      throw new Error(
        `${entry.target}: ${outcome.error.code} at "${outcome.error.path}"`
      );
    }
    if (outcome.value === undefined) {
      if (!entry.omitIfUndefined) {
        throw new Error(`${entry.target} resolved to undefined but is required`);
      }
      delete out[entry.target];
      continue;
    }
    out[entry.target] = outcome.value;
  }
  return out;
}

function capabilityOf(
  target: ModelToolBinding,
  values: Record<string, DefinitionValue>
): string | undefined {
  for (const rule of target.capabilityRules) {
    if (!rule.when) return rule.capability;
    const outcome = evaluateCondition(rule.when, values);
    if (outcome.ok && outcome.value) return rule.capability;
  }
  return undefined;
}

/* ------------------------------------------------------------------ *
 * 旧表单(oracle):名录行自装饰表取,证明对照的是**线上那一份**
 * ------------------------------------------------------------------ */

const decor = CREATE_MODEL_DECOR[MODEL_ID];

const legacyModel: ImageModel = {
  slug: MODEL_ID,
  routeSlug: decor.routeSlug,
  name: 'GPT Image 2',
  tagline: decor.tagline,
  description: "OpenAI's next-gen image model",
  provider: 'OpenAI',
  vendorFilter: 'OpenAI',
  badges: decor.badges,
  featureTags: ['Reference'],
  refImagesMax: decor.refImagesMax,
  refImageMaxMb: decor.refImageMaxMb,
  refTotalMaxMb: decor.refTotalMaxMb,
  autoPolishDefault: decor.autoPolishDefault,
  credits: 5,
  ratios: decor.ratios,
  extras: decor.extras,
};

const legacyForm = buildImageCreationForms([legacyModel], []).find(
  (form) => form.formId === `${TOOL_ID}:${MODEL_ID}`
) as CreationFormDef;

/* ------------------------------------------------------------------ *
 * 独立期望:提交体与两边各自的产物,全部写死
 * ------------------------------------------------------------------ */

const T2I_INPUT: Record<string, DefinitionValue> = {
  tool: 'create-image',
  prompt: 'a paper crane on a windowsill',
  aspectRatio: '3:4',
  imageCount: 2,
  autoEnhancePrompt: true,
  quality: 'high',
  outputFormat: 'webp',
  visualReferences: [],
  clientTraceId: 'unknown-legacy-key',
};

const T2I_EXPECTED: Record<string, unknown> = {
  tool: 'create-image',
  prompt: 'a paper crane on a windowsill',
  aspectRatio: '3:4',
  imageCount: 2,
  autoEnhancePrompt: true,
  quality: 'high',
  outputFormat: 'webp',
  visualReferences: [],
  clientTraceId: 'unknown-legacy-key',
};

const REFERENCE_URL = 'https://media.test/library/ref-a.png';

const I2I_INPUT: Record<string, DefinitionValue> = {
  tool: 'create-image',
  prompt: 'a paper crane on a windowsill',
  aspectRatio: '3:4',
  imageCount: 2,
  autoEnhancePrompt: true,
  quality: 'high',
  outputFormat: 'webp',
  visualReferences: [REFERENCE_URL],
  imageUrls: [REFERENCE_URL],
  clientTraceId: 'unknown-legacy-key',
};

const I2I_EXPECTED: Record<string, unknown> = {
  tool: 'create-image',
  prompt: 'a paper crane on a windowsill',
  aspectRatio: '3:4',
  imageCount: 2,
  autoEnhancePrompt: true,
  quality: 'high',
  outputFormat: 'webp',
  visualReferences: [REFERENCE_URL],
  imageUrls: [REFERENCE_URL],
  clientTraceId: 'unknown-legacy-key',
};

/** 11 档(gpt-image-2 独有 9:21);顺序即 UI 展示序,不是集合。 */
const ELEVEN_RATIOS = [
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
];

/** fal `openai/gpt-image-2` 收的 quality 枚举(provider.ts 值域注 + 方言分支)。 */
const QUALITY_OPTIONS = ['auto', 'low', 'medium', 'high'];
const OUTPUT_FORMAT_OPTIONS = ['png', 'jpeg', 'webp'];

const MEGABYTE = 1_048_576;

/* ------------------------------------------------------------------ *
 * 用例
 * ------------------------------------------------------------------ */

describe('GPT Image 2 试点:UI 定义与装饰表实测值一致', () => {
  it('参考图 16 张 / 单张 50MB / 总量 50MB', () => {
    const references = fieldOf<MediaFieldDefinition>('visualReferences');
    expect({
      accept: references.accept,
      minItems: references.minItems,
      maxItems: references.maxItems,
      maxItemBytes: references.maxItemBytes,
      maxTotalBytes: references.maxTotalBytes,
    }).toEqual({
      accept: ['image/*'],
      minItems: 0,
      maxItems: 16,
      maxItemBytes: 50 * MEGABYTE,
      maxTotalBytes: 50 * MEGABYTE,
    });
    // 同一份独立期望也要压在旧装饰表上 —— 两边都对才叫对齐。
    expect({
      refImagesMax: decor.refImagesMax,
      refImageMaxMb: decor.refImageMaxMb,
      refTotalMaxMb: decor.refTotalMaxMb,
    }).toEqual({ refImagesMax: 16, refImageMaxMb: 50, refTotalMaxMb: 50 });
  });

  it('11 档比例,默认 1:1', () => {
    const aspect = fieldOf<ChoiceFieldDefinition>('aspectRatio');
    expect(aspect.options.map((option) => option.value)).toEqual(ELEVEN_RATIOS);
    expect(aspect.defaultValue).toBe('1:1');
    expect([...CREATE_RATIOS_GPT]).toEqual(ELEVEN_RATIOS);
    // 档位不带条件:gpt 面 11 档全程可选(没有「某档只在某模式下」的门)。
    expect(aspect.options.every((option) => option.enabledWhen === undefined)).toBe(
      true
    );
  });

  it('张数 1..8 步进 1,默认 1', () => {
    const count = fieldOf<NumberFieldDefinition>('imageCount');
    expect({
      min: count.min,
      max: count.max,
      step: count.step,
      defaultValue: count.defaultValue,
      unit: count.unit,
    }).toEqual({ min: 1, max: 8, step: 1, defaultValue: 1, unit: 'image' });

    // 旧侧的同一句话:工具级上限 [1,8] + 提交体 zod 在 9 上闸死。
    const createImage = IMAGE_TOOLS.find((entry) => entry.slug === TOOL_ID);
    expect(createImage?.count).toEqual([1, 8]);
    expect(
      legacyForm.inputSchema.safeParse({ ...T2I_INPUT, imageCount: 8 }).success
    ).toBe(true);
    expect(
      legacyForm.inputSchema.safeParse({ ...T2I_INPUT, imageCount: 9 }).success
    ).toBe(false);
  });

  it('prompt 可为空(旧提交体 default("") —— 空提示词照样能提交)', () => {
    const prompt = fieldOf<PromptFieldDefinition>('prompt');
    expect(prompt.minLength).toBe(0);
    expect(prompt.defaultValue).toBe('');
    expect(
      legacyForm.inputSchema.safeParse({ tool: TOOL_ID, prompt: '' }).success
    ).toBe(true);
  });

  it('quality / outputFormat 的档位 = fal gpt-image 方言真收的值', () => {
    const quality = fieldOf<ChoiceFieldDefinition>('quality');
    const format = fieldOf<ChoiceFieldDefinition>('outputFormat');
    expect(quality.options.map((option) => option.value)).toEqual(
      QUALITY_OPTIONS
    );
    expect(quality.defaultValue).toBe('auto');
    expect(format.options.map((option) => option.value)).toEqual(
      OUTPUT_FORMAT_OPTIONS
    );
    expect(format.defaultValue).toBe('png');

    expect(['auto', ...QUALITY_TIERS]).toEqual(QUALITY_OPTIONS);
    expect([...OUTPUT_FORMATS]).toEqual(OUTPUT_FORMAT_OPTIONS);
    for (const value of QUALITY_OPTIONS) {
      expect(
        falImageParams({
          providerModelId: 'openai/gpt-image-2',
          prompt: 'x',
          aspectRatio: '1:1',
          quality: value,
        })
      ).toMatchObject({ quality: value });
    }
    for (const value of OUTPUT_FORMAT_OPTIONS) {
      expect(
        falImageParams({
          providerModelId: 'openai/gpt-image-2',
          prompt: 'x',
          aspectRatio: '1:1',
          outputFormat: value,
        })
      ).toMatchObject({ output_format: value });
    }
  });

  it('不造分辨率档 —— gpt 的 fal 分支从不读 resolutionTier', () => {
    expect(tool.fields.map((field) => field.id)).not.toContain('resolution');
    expect(tool.fields.map((field) => field.id)).not.toContain('resolutionTier');
    expect(JSON.stringify(binding)).not.toMatch(/resolution/i);
    expect(decor.resolutionTiers).toBeUndefined();
    // 旧表单同样不补 tier(补默认那一支只在模型声明了档集合时才走)。
    expect(legacyForm.resolve(T2I_INPUT).input).not.toHaveProperty(
      'resolutionTier'
    );
    // 方言:送了 tier 也不落地(gpt 分支只翻 image_size / quality / format)。
    expect(
      falImageParams({
        providerModelId: 'openai/gpt-image-2',
        prompt: 'x',
        aspectRatio: '1:1',
        resolutionTier: '4k',
      })
    ).not.toHaveProperty('resolution');
  });
});

describe('GPT Image 2 试点:能力路由与中立命令与旧表单等价', () => {
  it('无参考图 ⇒ image.t2i,两边命令都等于独立期望', () => {
    expect(capabilityOf(binding, T2I_INPUT)).toBe('image.t2i');
    expect(legacyForm.resolve(T2I_INPUT).capability).toBe('image.t2i');

    expect(neutralCommand(binding, model, T2I_INPUT)).toEqual(T2I_EXPECTED);
    expect(legacyForm.resolve(T2I_INPUT).input).toEqual(T2I_EXPECTED);
    expect(legacyForm.resolve(T2I_INPUT).canonicalModelId).toBe(MODEL_ID);
  });

  it('有参考图 ⇒ image.i2i,imageUrls 由参考图派生', () => {
    expect(capabilityOf(binding, I2I_INPUT)).toBe('image.i2i');
    expect(legacyForm.resolve(I2I_INPUT).capability).toBe('image.i2i');

    expect(neutralCommand(binding, model, I2I_INPUT)).toEqual(I2I_EXPECTED);
    expect(legacyForm.resolve(I2I_INPUT).input).toEqual(I2I_EXPECTED);
  });

  it('参考图为空时不下发 imageUrls(空数组会被下游读成「有图」)', () => {
    const command = neutralCommand(binding, model, T2I_INPUT);
    expect(command).not.toHaveProperty('imageUrls');
    expect(command.visualReferences).toEqual([]);
  });

  it('未知键透传(旧表单 looseObject / 新命令 passthroughUnknown)', () => {
    expect(binding.command.passthroughUnknown).toBe(true);
    expect(neutralCommand(binding, model, T2I_INPUT).clientTraceId).toBe(
      'unknown-legacy-key'
    );
    expect(
      (legacyForm.resolve(T2I_INPUT).input as Record<string, unknown>)
        .clientTraceId
    ).toBe('unknown-legacy-key');
  });
});

describe('GPT Image 2 试点:兼容性判定', () => {
  it('编译通过,但这条绑定是 runtime-required / PRICING_RULE_UNSUPPORTED', () => {
    expect(compiled.ok).toBe(true);
    const entry = compiled.report.entries.find(
      (candidate) => candidate.bindingId === BINDING_ID
    );
    expect(entry).toEqual({
      bindingId: BINDING_ID,
      status: 'runtime-required',
      reasons: ['PRICING_RULE_UNSUPPORTED'],
      publication: 'shadow',
    });
  });

  it('张数与 quality 都进计价维度,但一条价格规则都没有', () => {
    expect(binding.pricingDimensions).toEqual([
      { dimensionId: 'imageCount', fieldId: 'imageCount', unit: 'image' },
      { dimensionId: 'quality', fieldId: 'quality', unit: 'job' },
    ]);
    expect(
      PILOT_BUNDLE.pricingRules.filter(
        (rule) => rule.modelId === MODEL_ID
      )
    ).toEqual([]);
    expect(
      compiled.report.issues.some(
        (issue) =>
          issue.code === 'PRICING_RULE_UNSUPPORTED' &&
          issue.severity === 'warning' &&
          issue.scope.bindingId === BINDING_ID
      )
    ).toBe(true);
  });

  it('进影子名单、不进公开名单,但审计面必须留着它', () => {
    const artifact = compiled.artifact;
    expect(artifact?.client.shadowBindings).toContain(BINDING_ID);
    expect(artifact?.client.publicBindings).not.toContain(BINDING_ID);
    expect(artifact?.server.auditBindings).toContain(BINDING_ID);
  });

  it('深链已就位(create-image 的动态路由仓库里真存在)', () => {
    expect(tool.route.modelSegment).toBe(true);
    expect(DEFINITION_RUNTIME_TARGET.deepLinkTools).toContain(TOOL_ID);
    expect(
      compiled.report.entries.find(
        (candidate) => candidate.bindingId === BINDING_ID
      )?.reasons
    ).not.toContain('ROUTE_DEEPLINK_MISSING');
    // 深链段取 referenceSlugs[0](与 model-decor 的 routeSlug 同值)。
    expect(model.referenceSlugs[0]).toBe(decor.routeSlug);
  });
});
