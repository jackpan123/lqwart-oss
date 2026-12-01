/**
 * `buildVideoCreationForms`,两条实现各自与**独立写死**的期望比。
 *
 * 的「Text with Reference」面(Mode / Output 两个浮层逐项读数)。
 *
 * 钉的是三类事:
 *
 *    Normal 默认 Normal;分辨率四档 480p / 720p / 1080p / 4K,默认 720p ——
 *    **1080p 与 4K 只在 Normal 下可选**,480p 两种模式下都在;宽高比七档
 *    参考图 1/15、单张 30 MB。
 *
 * ② **provider-neutral 命令**:两边在重叠的可执行组合(720p / 5s / 16:9 /
 *    音轨开)上必须给出同一个对象;`Auto` 那一档**整键不下发**(它不是端点的
 *    取值);t2v 一律剥掉 imageUrl / imageUrls(端点 schema 没有这两个键,
 *    送了是 422 终态失败,而钱已经扣了);参考图归一到 visualReferences。
 *
 *    1080p=200 / 4k=400、fast 480p=30 / 720p=70,ceil 取整;`mode` 是
 *    `pricingOnly` —— 只进价格,不进中立命令。
 *
 * 兼容性:`/suite/create-video/{model}` 那条动态路由已经在仓库里(Task 10),
 * 所以 `ROUTE_DEEPLINK_MISSING` 不该再出现;但 `mode` 是 pricingOnly ——
 * Normal / Fast 换的是执行语义,而中立命令刻意不带它,精确执行映射仍然缺席,
 * 于是只剩 `ADAPTER_DIALECT_MISSING`,状态是 `adapter-required`:
 * **面板摆得出来(暗发布可预览),内核还不会受理(不可选)**。
 */
import {
  compileDefinitionBundle,
  type DefinitionCompileResult,
  type RegistryPreflightSnapshot,
} from '@/platform/definitions/compiler';
import { DEFINITION_RUNTIME_TARGET } from '@/platform/definitions/runtime-target';
import { describe, expect, it } from 'vitest';

import { PILOT_BUNDLE } from '@/config/definitions/pilot';
import type { CreationFormDef } from '@/config/tools/types';
import { buildVideoCreationForms } from '@/config/tools/video-forms';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import type {
  BooleanFieldDefinition,
  ChoiceFieldDefinition,
  DefinitionScalar,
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
import { evaluatePricing } from '@/shared/definitions/pricing-interpreter';
import type { VideoModel } from '@/shared/models/video-catalog';

import registryFixture from '../../content/definitions/pilot/registry-preflight.fixture.json';

/* ------------------------------------------------------------------ *
 * 被测物
 * ------------------------------------------------------------------ */

const TOOL_ID = 'create-video';
const MODEL_ID = 'seedance-2.0';
const BINDING_ID = 'seedance-2-0-create-video';
const PRICING_VERSION = 'pilot-v1';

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
 * 中立命令的最小执行器(与 create-image 试点同款,刻意各写一份:
 * 两份平行对照不共享实现,才不会一起错)
 * ------------------------------------------------------------------ */

/**
 * `passthroughUnknown` = **未声明**的键随体透传;声明过的字段一律由 binding
 * 说了算 —— 直接 spread 整个 input 会把 `mode`(pricingOnly)带进命令。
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
        throw new Error(
          `${entry.target} resolved to undefined but is required`
        );
      }
      delete out[entry.target];
      continue;
    }
    out[entry.target] = outcome.value;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * 旧表单(oracle):装饰表原样出一条 VideoModel
 * ------------------------------------------------------------------ */

const decor = VIDEO_MODEL_DECOR[MODEL_ID];

const legacyModel: VideoModel = {
  ...decor,
  slug: MODEL_ID,
  name: 'Seedance 2.0',
  credits: 26,
  unit: 'second',
  referenceVideo: { maxImages: 9, resolutions: ['720p', '480p'] },
};

const legacyForm = buildVideoCreationForms([], [legacyModel]).find(
  (form) => form.formId === `${TOOL_ID}:${MODEL_ID}`
) as CreationFormDef;

const legacyInput = (input: Record<string, unknown>): Record<string, unknown> =>
  legacyForm.resolve(input).input as Record<string, unknown>;

/* ------------------------------------------------------------------ *
 * 独立期望
 * ------------------------------------------------------------------ */

const BASE_INPUT: Record<string, DefinitionValue> = {
  tool: 'create-video',
  prompt: 'ocean sunrise',
  mode: 'normal',
  duration: 5,
  resolution: '720p',
  aspectRatio: '16:9',
  generateAudio: true,
  visualReferences: [],
};

const BASE_EXPECTED: Record<string, unknown> = {
  tool: 'create-video',
  prompt: 'ocean sunrise',
  duration: 5,
  resolution: '720p',
  aspectRatio: '16:9',
  generateAudio: true,
  generate_audio: true,
};

const REFERENCE_URL = 'https://x/a.png';

const WITH_REFERENCES_EXPECTED: Record<string, unknown> = {
  tool: 'create-video',
  prompt: 'ocean sunrise',
  duration: 5,
  resolution: '720p',
  aspectRatio: '16:9',
  generateAudio: true,
  generate_audio: true,
  visualReferences: [REFERENCE_URL],
};

const ASPECT_ORDER = ['auto', '9:16', '3:4', '1:1', '4:3', '16:9', '21:9'];
/** 端点真认识的那六档(= 展示序去掉 `Auto`)。 */
const ASPECT_ENUM = ['9:16', '3:4', '1:1', '4:3', '16:9', '21:9'];
/**
 * 2026-09-09 随迁移 0084 的分档价放回(账目见 `tests/video-suite/resolution-tier-margin.test.ts`)。
 */
const RESOLUTION_ORDER = ['480p', '720p', '1080p', '4k'];
const DURATIONS = [5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

const MEGABYTE = 1_048_576;

/* ------------------------------------------------------------------ *
 * ① UI 形态
 * ------------------------------------------------------------------ */

describe('Seedance 2.0 试点:UI 形态与采集结论一致', () => {
  it('prompt 必填,但初值是空串(不替用户预填一句提示词)', () => {
    const prompt = fieldOf<PromptFieldDefinition>('prompt');
    expect(prompt.minLength).toBe(1);
    /*
     * 线上旧表单的那个框都是空的 —— 定义里塞一句种子提示词,等于把没人写过的
     * 话当成用户的输入送出去。
     */
    expect(prompt.defaultValue).toBe('');
    // 旧提交体同款闸:t2v 的 prompt 是 min(1),空串直接不受理。
    expect(
      legacyForm.inputSchema.safeParse({ tool: TOOL_ID, prompt: '' }).success
    ).toBe(false);
    expect(
      legacyForm.inputSchema.safeParse({ tool: TOOL_ID, prompt: 'x' }).success
    ).toBe(true);
  });

  it('时长 4–15 步进 1,默认 5 秒', () => {
    const duration = fieldOf<NumberFieldDefinition>('duration');
    expect({
      min: duration.min,
      max: duration.max,
      step: duration.step,
      defaultValue: duration.defaultValue,
      unit: duration.unit,
    }).toEqual({ min: 4, max: 15, step: 1, defaultValue: 5, unit: 's' });
    // 装饰表的档位表首项 = 端点默认 = 我们的默认值。
    expect(decor.durations[0]).toBe(5);
    expect([...decor.durations].sort((a, b) => a - b)).toEqual(
      [...DURATIONS].sort((a, b) => a - b)
    );
  });

  it('分辨率四档(480p / 720p / 1080p / 4K,默认 720p;4k 随 0084 分档价放回)', () => {
    const resolution = fieldOf<ChoiceFieldDefinition>('resolution');
    expect(resolution.options.map((option) => option.value)).toEqual(
      RESOLUTION_ORDER
    );
    expect(resolution.options.map((option) => option.label)).toEqual([
      '480p',
      '720p',
      '1080p',
      '4K',
    ]);
    expect(resolution.defaultValue).toBe('720p');
    // 装饰表是同一个集合(排法不同:那边首项 = 端点默认,这边是展示序)。
    expect([...decor.resolutions].sort()).toEqual([...RESOLUTION_ORDER].sort());
  });

  it('1080p / 4k 只在 Normal 下可选;480p / 720p 两种模式下都在', () => {
    const resolution = fieldOf<ChoiceFieldDefinition>('resolution');
    const enabled = (mode: string): DefinitionScalar[] =>
      resolution.options
        .filter((option) => {
          if (!option.enabledWhen) return true;
          const outcome = evaluateCondition(option.enabledWhen, { mode });
          return outcome.ok && outcome.value;
        })
        .map((option) => option.value);

    expect(enabled('normal')).toEqual(['480p', '720p', '1080p', '4k']);
    expect(enabled('fast')).toEqual(['480p', '720p']);
    // 档位级条件,不是字段级 —— 字段级会把整个控件禁掉。
    expect(resolution.enabledWhen).toBeUndefined();
  });

  it('音轨默认开;宽高比七档以 Auto 打头,端点枚举里没有 Auto', () => {
    expect(fieldOf<BooleanFieldDefinition>('generateAudio').defaultValue).toBe(
      true
    );
    expect(decor.audio).toBe(true);

    const aspect = fieldOf<ChoiceFieldDefinition>('aspectRatio');
    expect(aspect.options.map((option) => option.value)).toEqual(ASPECT_ORDER);
    expect(aspect.options[0]).toMatchObject({ label: 'Auto', value: 'auto' });
    expect(aspect.defaultValue).toBe('16:9');

    /*
     * `Auto` 进面板、**不进** optionSet:收口集合就是端点认识的那六档,
     * `allowed-or-omit` 因此把 Auto 变成「整键不下发」而不是下发一个假值。
     */
    expect(model.optionSets.aspectRatios).toEqual(ASPECT_ENUM);
    expect(model.optionSets.aspectRatios).not.toContain('auto');
    /*
     * 与装饰表是同一个集合 —— 2026-09-09起装饰表也带上
     * `auto`(fal seedance-2.0 t2v 的枚举本来就收 auto,且是端点默认),展示序
     */
    expect([...decor.t2vAspectRatios]).toEqual(ASPECT_ORDER);
    expect(decor.t2vAspectDefault).toBe('16:9');
  });

  it('参考图槽照抄设计稿计数上限(1/15,单张 30MB)', () => {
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
      maxItems: 15,
      maxItemBytes: 30 * MEGABYTE,
      maxTotalBytes: 15 * 30 * MEGABYTE,
    });
  });

  it('mode 是 pricingOnly:进价格、不进命令', () => {
    const mode = fieldOf<ChoiceFieldDefinition>('mode');
    expect(mode.pricingOnly).toBe(true);
    expect(mode.paramKey).toBe('mode');
    expect(mode.options.map((option) => option.value)).toEqual([
      'fast',
      'normal',
    ]);
    expect(mode.options.map((option) => option.label)).toEqual([
      'Fast',
      'Normal',
    ]);
    expect(mode.defaultValue).toBe('normal');
    expect(
      binding.command.bindings.some((entry) => entry.target === 'mode')
    ).toBe(false);
    expect(
      binding.pricingDimensions.find(
        (dimension) => dimension.dimensionId === 'mode'
      )
    ).toEqual({ dimensionId: 'mode', fieldId: 'mode', unit: 'job' });
  });
});

/* ------------------------------------------------------------------ *
 * ② provider-neutral 命令
 * ------------------------------------------------------------------ */

describe('Seedance 2.0 试点:中立命令与旧表单在重叠组合上等价', () => {
  it('720p / 5s / 16:9 / 音轨开 —— 两边都等于独立期望', () => {
    expect(neutralCommand(binding, model, BASE_INPUT)).toEqual(BASE_EXPECTED);
    expect(
      legacyInput({
        tool: 'create-video',
        prompt: 'ocean sunrise',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        generateAudio: true,
      })
    ).toEqual(BASE_EXPECTED);
    expect(legacyForm.resolve(BASE_INPUT).capability).toBe('video.t2v');
    expect(binding.capabilityRules).toEqual([{ capability: 'video.t2v' }]);
  });

  it('mode 不出现在中立命令里(pricingOnly)', () => {
    expect(neutralCommand(binding, model, BASE_INPUT)).not.toHaveProperty(
      'mode'
    );
  });

  it('试点保留中立参考图,实际表单经独立 ref2v 能力传递供应商参考图', () => {
    const input = {
      ...BASE_INPUT,
      visualReferences: [REFERENCE_URL],
      imageUrls: [REFERENCE_URL],
    };
    const command = neutralCommand(binding, model, input);
    expect(command).toEqual(WITH_REFERENCES_EXPECTED);
    expect(command).not.toHaveProperty('imageUrl');
    expect(command).not.toHaveProperty('imageUrls');

    // The executable form now routes references through ref2v. The dark pilot
    // remains provider-neutral and adapter-required; it is not an execution oracle.
    const legacy = legacyInput({
      tool: 'create-video',
      prompt: 'ocean sunrise',
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      generateAudio: true,
      imageUrls: [REFERENCE_URL],
    });
    expect(legacy).toEqual({
      ...BASE_EXPECTED,
      toolParams: { referenceImageUrls: [REFERENCE_URL] },
    });
    expect(legacy).not.toHaveProperty('imageUrl');
    expect(legacy).not.toHaveProperty('imageUrls');
    expect(binding.command.drop).toEqual(['imageUrl', 'imageUrls']);
  });

  it('参考图为空 ⇒ 不落 visualReferences:生产提交体上与旧表单一致', () => {
    // 线上 t2v 工作台从不带 visualReferences(它送 imageUrls),两边同款结论。
    expect(neutralCommand(binding, model, BASE_INPUT)).not.toHaveProperty(
      'visualReferences'
    );
    expect(
      legacyInput({
        tool: 'create-video',
        prompt: 'ocean sunrise',
        duration: 5,
      })
    ).not.toHaveProperty('visualReferences');
  });

  it('显式空参考图不会污染任一命令或触发 ref2v', () => {
    const explicitlyEmpty: Record<string, DefinitionValue> = {
      ...BASE_INPUT,
      visualReferences: [],
    };
    expect(legacyInput(explicitlyEmpty)).not.toHaveProperty('visualReferences');
    expect(legacyInput(explicitlyEmpty)).not.toHaveProperty('toolParams');
    expect(legacyForm.resolve(explicitlyEmpty).capability).toBe('video.t2v');
    expect(neutralCommand(binding, model, explicitlyEmpty)).not.toHaveProperty(
      'visualReferences'
    );
  });

  it('档位外的时长夹回首档、档位外的比例整键省略(与旧表单同款收口)', () => {
    const strayDuration = neutralCommand(binding, model, {
      ...BASE_INPUT,
      duration: 99,
    });
    expect(strayDuration.duration).toBe(5);
    expect(
      legacyInput({
        tool: 'create-video',
        prompt: 'ocean sunrise',
        duration: 99,
        resolution: '720p',
      })
    ).toMatchObject({ duration: 5 });

    const strayAspect = neutralCommand(binding, model, {
      ...BASE_INPUT,
      aspectRatio: '2:1',
    });
    expect(strayAspect).not.toHaveProperty('aspectRatio');
    expect(
      legacyInput({
        tool: 'create-video',
        prompt: 'ocean sunrise',
        duration: 5,
        resolution: '720p',
        aspectRatio: '2:1',
      })
    ).not.toHaveProperty('aspectRatio');
  });

  it('Auto 那一档整键不下发,16:9 照常下发(两边同款)', () => {
    const auto = neutralCommand(binding, model, {
      ...BASE_INPUT,
      aspectRatio: 'auto',
    });
    expect(auto).not.toHaveProperty('aspectRatio');
    // 旧表单 2026-09-09 起把 'auto' 当真档下发(fal 枚举收它、且它就是端点默认)——
    // 与试点「整键不下发 ⇒ 端点默认 auto」是同一个结果,两边仍等价。
    expect(
      legacyInput({
        tool: 'create-video',
        prompt: 'ocean sunrise',
        duration: 5,
        resolution: '720p',
        aspectRatio: 'auto',
      })
    ).toMatchObject({ aspectRatio: 'auto' });

    // 而枚举里的档位照常下发(证明上一条不是「这个键从来不发」)。
    expect(
      neutralCommand(binding, model, { ...BASE_INPUT, aspectRatio: '16:9' })
    ).toMatchObject({ aspectRatio: '16:9' });
    expect(
      neutralCommand(binding, model, { ...BASE_INPUT, aspectRatio: '21:9' })
    ).toMatchObject({ aspectRatio: '21:9' });
  });

  it('1080p / 4k 两边都放行;档外的 8k 两边都夹回默认档', () => {
    for (const resolution of ['1080p', '4k']) {
      expect(
        legacyInput({
          tool: 'create-video',
          prompt: 'ocean sunrise',
          resolution,
        })
      ).toMatchObject({ resolution });
      expect(
        neutralCommand(binding, model, { ...BASE_INPUT, resolution })
      ).toMatchObject({ resolution });
    }

    // 档位外的分辨率夹回端点默认(= 两边档位表的首项 720p)。
    for (const outside of ['8k']) {
      expect(
        neutralCommand(binding, model, { ...BASE_INPUT, resolution: outside })
      ).toMatchObject({ resolution: '720p' });
    }
    expect(
      legacyInput({
        tool: 'create-video',
        prompt: 'ocean sunrise',
        resolution: '8k',
      })
    ).toMatchObject({ resolution: '720p' });
    expect(model.optionSets.resolutions[0]).toBe('720p');
  });
});

/* ------------------------------------------------------------------ *
 * ③ 影子价
 * ------------------------------------------------------------------ */

describe('Seedance 2.0 试点:影子价六格', () => {
  const quote = (
    mode: string,
    resolution: string,
    duration: number
  ): number => {
    const outcome = evaluatePricing(PILOT_BUNDLE.pricingRules, {
      modelId: MODEL_ID,
      toolId: TOOL_ID,
      capability: 'video.t2v',
      pricingVersion: PRICING_VERSION,
      dimensions: { mode, resolution, duration },
    });
    if (!outcome.ok) throw new Error(outcome.error.code);
    return outcome.quote.finalCredits;
  };

  it('5 秒那一单逐格等于设计稿读数', () => {
    // Normal 四档:175 / 400 / 1000 / 2000。
    expect(quote('normal', '480p', 5)).toBe(175);
    expect(quote('normal', '720p', 5)).toBe(400);
    expect(quote('normal', '1080p', 5)).toBe(1000);
    expect(quote('normal', '4k', 5)).toBe(2000);
    // Fast 两档:150 / 350。
    expect(quote('fast', '480p', 5)).toBe(150);
    expect(quote('fast', '720p', 5)).toBe(350);
  });

  it('价随秒数线性(每秒价 = 5 秒报价 ÷ 5)', () => {
    expect(quote('normal', '720p', 15)).toBe(1200); // 80/s
    expect(quote('normal', '480p', 4)).toBe(140); // 35/s
    expect(quote('normal', '1080p', 10)).toBe(2000); // 200/s
    expect(quote('normal', '4k', 15)).toBe(6000); // 400/s
    expect(quote('fast', '480p', 12)).toBe(360); // 30/s
    expect(quote('fast', '720p', 4)).toBe(280); // 70/s
  });

  it('用户真摆得出来的每一格都有价(mode × resolution × 每一秒)', () => {
    for (const mode of ['normal', 'fast']) {
      for (const resolution of RESOLUTION_ORDER) {
        // fast 那一面只有 480p / 720p —— 另两档摆不出来。
        if (mode === 'fast' && (resolution === '1080p' || resolution === '4k'))
          continue;
        for (const duration of DURATIONS) {
          expect(quote(mode, resolution, duration)).toBeGreaterThan(0);
        }
      }
    }
    // 编译器的计价矩阵也必须一条洞都没扫出来。
    expect(
      compiled.report.issues.filter(
        (issue) =>
          issue.code === 'PRICING_RULE_UNSUPPORTED' &&
          issue.scope.bindingId === BINDING_ID
      )
    ).toEqual([]);
  });

  it('六条规则同版本、同互斥组、ceil 取整', () => {
    const rules = PILOT_BUNDLE.pricingRules.filter(
      (rule) => rule.modelId === MODEL_ID
    );
    expect(rules).toHaveLength(6);
    expect(rules.map((rule) => rule.ruleId)).toEqual([
      'seedance-2-0-normal-480p',
      'seedance-2-0-normal-720p',
      'seedance-2-0-normal-1080p',
      'seedance-2-0-normal-4k',
      'seedance-2-0-fast-480p',
      'seedance-2-0-fast-720p',
    ]);
    // 同优先级 —— 互斥靠谓词,不靠数组顺序。
    expect(new Set(rules.map((rule) => rule.priority)).size).toBe(1);
    for (const rule of rules) {
      expect(rule.pricingVersion).toBe(PRICING_VERSION);
      expect(rule.toolId).toBe(TOOL_ID);
      expect(rule.capability).toBe('video.t2v');
      expect(rule.exclusiveGroup).toBe('seedance-2.0-base');
      expect(rule.rounding).toBe('ceil');
    }
    expect(rules.map((rule) => rule.formula)).toEqual([
      { kind: 'rate', creditsPerUnit: 35, quantityDimension: 'duration' },
      { kind: 'rate', creditsPerUnit: 80, quantityDimension: 'duration' },
      { kind: 'rate', creditsPerUnit: 200, quantityDimension: 'duration' },
      { kind: 'rate', creditsPerUnit: 400, quantityDimension: 'duration' },
      { kind: 'rate', creditsPerUnit: 30, quantityDimension: 'duration' },
      { kind: 'rate', creditsPerUnit: 70, quantityDimension: 'duration' },
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * ④ 兼容性判定
 * ------------------------------------------------------------------ */

describe('Seedance 2.0 试点:兼容性判定', () => {
  it('adapter-required:深链已就位,只剩 pricingOnly 没有精确执行映射', () => {
    expect(compiled.ok).toBe(true);
    const entry = compiled.report.entries.find(
      (candidate) => candidate.bindingId === BINDING_ID
    );
    expect(entry).toEqual({
      bindingId: BINDING_ID,
      status: 'adapter-required',
      // 只剩这一条 —— 深链那条必须真的消失,而不是被状态盖住。
      reasons: ['ADAPTER_DIALECT_MISSING'],
      publication: 'shadow',
    });
    // 动态路由已在仓库里(Task 10),运行时目标也登记了它。
    expect(tool.route.modelSegment).toBe(true);
    expect(DEFINITION_RUNTIME_TARGET.deepLinkTools).toContain(TOOL_ID);
    expect(
      compiled.report.issues.filter(
        (issue) => issue.code === 'ROUTE_DEEPLINK_MISSING'
      )
    ).toEqual([]);
    // 深链段 = referenceSlugs[0](装饰表的 routeSlug)。
    expect(model.referenceSlugs[0]).toBe('byte-plus-seedance-2');
    expect(decor.routeSlug).toBe('byte-plus-seedance-2');
  });

  it('进影子名单、不进公开名单,审计面留着它', () => {
    /*
     * `adapter-required` **不是**「可以公开了」:深链补上之后影子面能摆出这个
     * 模型,但内核仍然没有 mode 的精确执行映射 —— 放进公开名单等于让用户点一个
     * 提交必被拒的模型。「影子 UI 支持」与「精确生成支持」是两件事。
     */
    const artifact = compiled.artifact;
    expect(artifact?.client.shadowBindings).toContain(BINDING_ID);
    expect(artifact?.client.publicBindings).not.toContain(BINDING_ID);
    expect(artifact?.client.publicBindings).toEqual([]);
    expect(artifact?.server.auditBindings).toContain(BINDING_ID);
  });
});
