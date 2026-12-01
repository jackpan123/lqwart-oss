/**
 * 定义编译器:解析 / 校验 / 归一 / 连线 四个阶段的**机读**测试。
 *
 * 每个用例都从同一份好 bundle 派生出一份坏 bundle,然后钉死四件事:
 * **code、phase、RFC 6901 path、scope**。只断言「有没有报错」是不够的 ——
 * 下游要靠 path 把红框画在定义 JSON 的正确位置上,path 漂了没人会发现,
 * 直到有人对着一份 300 行的定义找那个报错在哪。
 *
 * 另一条铁律在最后一个 describe 里:**校验期出错 = artifact 必须为 null,
 * 但 report 必须完整**。半成品产物比没有产物危险 —— 它会被下游当成能用的东西。
 */
import { describe, expect, it } from 'vitest';

import { compileDefinitionBundle } from '@/platform/definitions/compiler';
import type {
  DefinitionCompileIssue,
  DefinitionCompileIssueCode,
  DefinitionCompileResult,
} from '@/platform/definitions/compiler';

import {
  FLASH_BINDING_ID,
  FLASH_MODEL_ID,
  PRO_BINDING_ID,
  PRO_MODEL_ID,
  TOOL_ID,
  bundleWithPricingOnlyField,
  clone,
  fixtureContext,
  patchBinding,
  patchField,
  validBundle,
} from './fixtures';

/** 任务书 Step 1 点名必须可达的校验码。 */
const expectedCodes = [
  'DEF_DUPLICATE_ID',
  'DEF_UNKNOWN_CONDITION_REF',
  'DEF_CONDITION_CYCLE',
  'DEF_INVALID_DEFAULT',
  'DEF_PARAM_UNBOUND',
  'DEF_CLIENT_SERVER_DRIFT',
  'FORM_ID_COLLISION',
  'REF_SELECTOR_INCOMPLETE',
] as const;

const compile = (
  bundle: unknown,
  context = fixtureContext()
): DefinitionCompileResult => compileDefinitionBundle(bundle, context);

const issuesWith = (
  result: DefinitionCompileResult,
  code: DefinitionCompileIssueCode
): DefinitionCompileIssue[] =>
  result.report.issues.filter((issue) => issue.code === code);

/** 断言「恰好有这么一条」:code + phase + path 唯一确定一条 issue。 */
function expectIssue(
  result: DefinitionCompileResult,
  expected: {
    code: DefinitionCompileIssueCode;
    phase: DefinitionCompileIssue['phase'];
    path: string;
    scope?: DefinitionCompileIssue['scope'];
    severity?: DefinitionCompileIssue['severity'];
    messageIncludes?: string;
  }
): DefinitionCompileIssue {
  const matches = result.report.issues.filter(
    (issue) =>
      issue.code === expected.code &&
      issue.phase === expected.phase &&
      issue.path === expected.path
  );
  expect(
    matches.map((issue) => `${issue.code} ${issue.phase} ${issue.path}`),
    `expected exactly one ${expected.code} at ${expected.path}; saw ${JSON.stringify(
      result.report.issues.map((issue) => [issue.code, issue.phase, issue.path])
    )}`
  ).toHaveLength(1);

  const issue = matches[0];
  expect(issue.severity).toBe(expected.severity ?? 'error');
  if (expected.scope) expect(issue.scope).toEqual(expected.scope);
  if (expected.messageIncludes)
    expect(issue.message).toContain(expected.messageIncludes);
  return issue;
}

describe('definition compiler: the reference bundle compiles clean', () => {
  it('emits an artifact with no error-severity issues', () => {
    const result = compile(validBundle());

    expect(
      result.report.issues.filter((issue) => issue.severity === 'error')
    ).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.artifact).not.toBeNull();
    expect(result.sourceHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('definition compiler: parse phase', () => {
  it('reports DEF_PARSE_INVALID on the RFC 6901 pointer of the zod issue', () => {
    const result = compile(patchField(validBundle(), 'prompt', { id: 'has spaces' }));

    expectIssue(result, {
      code: 'DEF_PARSE_INVALID',
      phase: 'parse',
      path: '/tools/0/fields/1/id',
    });
    expect(result.ok).toBe(false);
    expect(result.artifact).toBeNull();
    // 解析都没过,就没有「被解析出来的 bundle」可哈希。
    expect(result.sourceHash).toBeNull();
  });

  it('rejects a non-object source without throwing', () => {
    for (const source of [null, undefined, 42, 'bundle', []]) {
      const result = compile(source);
      expect(result.ok).toBe(false);
      expect(result.artifact).toBeNull();
      expect(result.report.issues[0].code).toBe('DEF_PARSE_INVALID');
      expect(result.report.issues[0].phase).toBe('parse');
    }
  });

  it('rejects an empty option set at the shape gate', () => {
    // `ModelDefinition.optionSets` 的每个档位集合都是 `.min(1)`:空集合会让
    // `allowed-or-first` 静默回落成「整键省略」,表现为「这个参数怎么永远不生效」。
    const bundle = clone(validBundle());
    bundle.models[0].optionSets.resolutions = [];

    expectIssue(compile(bundle), {
      code: 'DEF_PARSE_INVALID',
      phase: 'parse',
      path: '/models/0/optionSets/resolutions',
    });
  });
});

describe('definition compiler: duplicate ids', () => {
  it('reports a duplicate field id inside one tool', () => {
    const bundle = clone(validBundle());
    bundle.tools[0].fields = [
      ...bundle.tools[0].fields,
      clone(bundle.tools[0].fields[1]),
    ];

    expectIssue(compile(bundle), {
      code: 'DEF_DUPLICATE_ID',
      phase: 'validate',
      path: '/tools/0/fields/8/id',
      scope: { toolId: TOOL_ID, fieldId: 'prompt' },
    });
  });

  it('reports duplicate option ids inside one field', () => {
    const bundle = clone(validBundle());
    const aspectRatio = bundle.tools[0].fields[2];
    if (aspectRatio.kind !== 'choice') throw new Error('fixture drifted');
    aspectRatio.options[1].id = 'square';

    expectIssue(compile(bundle), {
      code: 'DEF_DUPLICATE_ID',
      phase: 'validate',
      path: '/tools/0/fields/2/options/1/id',
      scope: { toolId: TOOL_ID, fieldId: 'aspectRatio' },
    });
  });

  it('reports duplicate tool, model, binding and rule ids', () => {
    const duplicatedTool = clone(validBundle());
    duplicatedTool.tools = [
      duplicatedTool.tools[0],
      clone(duplicatedTool.tools[0]),
    ];
    expectIssue(compile(duplicatedTool), {
      code: 'DEF_DUPLICATE_ID',
      phase: 'validate',
      path: '/tools/1/toolId',
      scope: { toolId: TOOL_ID },
    });

    const duplicatedModel = clone(validBundle());
    duplicatedModel.models[1].canonicalModelId = FLASH_MODEL_ID;
    expect(
      issuesWith(compile(duplicatedModel), 'DEF_DUPLICATE_ID').map(
        (issue) => issue.path
      )
    ).toContain('/models/1/canonicalModelId');

    const duplicatedBinding = clone(validBundle());
    duplicatedBinding.models[1].bindings[0].bindingId = FLASH_BINDING_ID;
    expect(
      issuesWith(compile(duplicatedBinding), 'DEF_DUPLICATE_ID').map(
        (issue) => issue.path
      )
    ).toContain('/models/1/bindings/0/bindingId');

    const duplicatedRule = clone(validBundle());
    duplicatedRule.pricingRules[1].ruleId =
      duplicatedRule.pricingRules[0].ruleId;
    expectIssue(compile(duplicatedRule), {
      code: 'DEF_DUPLICATE_ID',
      phase: 'validate',
      path: '/pricingRules/1/ruleId',
      scope: { toolId: TOOL_ID, canonicalModelId: FLASH_MODEL_ID },
    });
  });
});

describe('definition compiler: defaults and ranges', () => {
  it('reports an inverted numeric range and an out-of-range default', () => {
    const result = compile(
      patchField(validBundle(), 'imageCount', { min: 4, max: 1 })
    );

    expectIssue(result, {
      code: 'DEF_INVALID_DEFAULT',
      phase: 'validate',
      path: '/tools/0/fields/4/max',
      scope: { toolId: TOOL_ID, fieldId: 'imageCount' },
      messageIncludes: 'max',
    });
    expectIssue(result, {
      code: 'DEF_INVALID_DEFAULT',
      phase: 'validate',
      path: '/tools/0/fields/4/defaultValue',
      scope: { toolId: TOOL_ID, fieldId: 'imageCount' },
    });
  });

  it('reports a default that is off the declared step', () => {
    const result = compile(
      patchField(validBundle(), 'imageCount', {
        min: 1,
        max: 9,
        step: 4,
        defaultValue: 6,
      })
    );

    expectIssue(result, {
      code: 'DEF_INVALID_DEFAULT',
      phase: 'validate',
      path: '/tools/0/fields/4/defaultValue',
      scope: { toolId: TOOL_ID, fieldId: 'imageCount' },
      messageIncludes: 'step',
    });
  });

  it('reports a choice default that no option provides', () => {
    expectIssue(compile(patchField(validBundle(), 'resolution', { defaultValue: '4k' })), {
      code: 'DEF_INVALID_DEFAULT',
      phase: 'validate',
      path: '/tools/0/fields/3/defaultValue',
      scope: { toolId: TOOL_ID, fieldId: 'resolution' },
    });
  });

  it('reports a default option that is disabled in the default state', () => {
    // 1080p 只在 detail 下可选,却被设成了默认 —— 面板一开就停在一个点不动的档。
    expectIssue(
      compile(patchField(validBundle(), 'resolution', { defaultValue: '1080p' })),
      {
        code: 'DEF_INVALID_DEFAULT',
        phase: 'normalize',
        path: '/tools/0/fields/3/defaultValue',
        scope: { toolId: TOOL_ID, fieldId: 'resolution' },
        messageIncludes: 'disabled',
      }
    );
  });

  it('reports a field whose whole option set is disabled in the default state', () => {
    // 两个档位都被关掉 = 语义上的空档位集合(形状闸拦不住这一种)。
    const bundle = clone(validBundle());
    const resolution = bundle.tools[0].fields[3];
    if (resolution.kind !== 'choice') throw new Error('fixture drifted');
    resolution.options[0].enabledWhen = {
      op: 'eq',
      left: { kind: 'field', fieldId: 'mode' },
      right: { kind: 'literal', value: 'detail' },
    };

    const result = compile(bundle);
    expectIssue(result, {
      code: 'DEF_INVALID_DEFAULT',
      phase: 'normalize',
      path: '/tools/0/fields/3/options',
      scope: { toolId: TOOL_ID, fieldId: 'resolution' },
      messageIncludes: 'no option',
    });
    // 「一个档都没有」已经把「默认档被禁」包含了 —— 同一个因不报两条。
    expect(
      issuesWith(result, 'DEF_INVALID_DEFAULT').map((entry) => entry.path)
    ).toEqual(['/tools/0/fields/3/options']);
  });

  it('reports a prompt default that is longer than maxLength', () => {
    expectIssue(compile(patchField(validBundle(), 'prompt', { maxLength: 5 })), {
      code: 'DEF_INVALID_DEFAULT',
      phase: 'validate',
      path: '/tools/0/fields/1/defaultValue',
      scope: { toolId: TOOL_ID, fieldId: 'prompt' },
      messageIncludes: 'maxLength',
    });
  });

  it('accepts a prompt default below minLength —— 初值不是一次提交', () => {
    /*
     * `minLength` 是**提交时**的要求(必填),`defaultValue` 是输入框的初值。
     * 拿初值去比下限的话,「必填的提示词」这条再普通不过的定义就编不出来 ——
     * 除非我们替用户往框里先写一句话,然后把它当成用户的输入送出去。
     */
    const result = compile(
      patchField(validBundle(), 'prompt', { minLength: 1, defaultValue: '' })
    );

    expect(issuesWith(result, 'DEF_INVALID_DEFAULT')).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('still reports an inverted prompt length range', () => {
    expectIssue(
      compile(
        patchField(validBundle(), 'prompt', { minLength: 40, maxLength: 10 })
      ),
      {
        code: 'DEF_INVALID_DEFAULT',
        phase: 'validate',
        path: '/tools/0/fields/1/maxLength',
        scope: { toolId: TOOL_ID, fieldId: 'prompt' },
        messageIncludes: 'below minLength',
      }
    );
  });
});

describe('definition compiler: condition references', () => {
  it('reports an unknown fieldId in visibleWhen', () => {
    expectIssue(
      compile(
        patchField(validBundle(), 'upscale', {
          visibleWhen: {
            op: 'eq',
            left: { kind: 'field', fieldId: 'nope' },
            right: { kind: 'literal', value: 'detail' },
          },
        })
      ),
      {
        code: 'DEF_UNKNOWN_CONDITION_REF',
        phase: 'link',
        path: '/tools/0/fields/5/visibleWhen',
        scope: { toolId: TOOL_ID, fieldId: 'upscale' },
        messageIncludes: 'nope',
      }
    );
  });

  it('reports a field that no state can reveal', () => {
    // 'turbo' 不是 mode 的任何一个档位 —— 这个字段永远不会出现在面板上。
    const unreachableValue = compile(
      patchField(validBundle(), 'upscale', {
        visibleWhen: {
          op: 'eq',
          left: { kind: 'field', fieldId: 'mode' },
          right: { kind: 'literal', value: 'turbo' },
        },
      })
    );
    expectIssue(unreachableValue, {
      code: 'DEF_UNKNOWN_CONDITION_REF',
      phase: 'link',
      path: '/tools/0/fields/5/visibleWhen',
      scope: { toolId: TOOL_ID, fieldId: 'upscale' },
      messageIncludes: 'turbo',
    });

    const constantFalse = compile(
      patchField(validBundle(), 'upscale', {
        visibleWhen: {
          op: 'eq',
          left: { kind: 'literal', value: 1 },
          right: { kind: 'literal', value: 2 },
        },
      })
    );
    expectIssue(constantFalse, {
      code: 'DEF_UNKNOWN_CONDITION_REF',
      phase: 'link',
      path: '/tools/0/fields/5/visibleWhen',
      messageIncludes: 'never',
    });
  });

  it('reports a condition cycle on every field in the cycle', () => {
    let bundle = patchField(validBundle(), 'aspectRatio', {
      visibleWhen: {
        op: 'eq',
        left: { kind: 'field', fieldId: 'resolution' },
        right: { kind: 'literal', value: '720p' },
      },
    });
    bundle = patchField(bundle, 'resolution', {
      visibleWhen: {
        op: 'eq',
        left: { kind: 'field', fieldId: 'aspectRatio' },
        right: { kind: 'literal', value: '1:1' },
      },
    });

    const result = compile(bundle);
    expect(
      issuesWith(result, 'DEF_CONDITION_CYCLE').map((issue) => issue.path)
    ).toEqual(['/tools/0/fields/2', '/tools/0/fields/3']);
    expectIssue(result, {
      code: 'DEF_CONDITION_CYCLE',
      phase: 'link',
      path: '/tools/0/fields/2',
      scope: { toolId: TOOL_ID, fieldId: 'aspectRatio' },
      messageIncludes: 'resolution',
    });
  });
});

describe('definition compiler: parameter binding', () => {
  it('reports a visible field that no command expression consumes', () => {
    const bundle = patchBinding(validBundle(), FLASH_BINDING_ID, (binding) => {
      binding.command.bindings = binding.command.bindings.filter(
        (entry) => entry.target !== 'prompt'
      );
    });

    expectIssue(compile(bundle), {
      code: 'DEF_PARAM_UNBOUND',
      phase: 'link',
      path: '/models/0/bindings/0/fieldIds/1',
      scope: {
        toolId: TOOL_ID,
        canonicalModelId: FLASH_MODEL_ID,
        bindingId: FLASH_BINDING_ID,
        fieldId: 'prompt',
      },
    });
  });

  it('reports a pricing dimension with no declared field source', () => {
    const bundle = patchBinding(validBundle(), FLASH_BINDING_ID, (binding) => {
      delete binding.pricingDimensions[1].fieldId;
    });

    expectIssue(compile(bundle), {
      code: 'DEF_PARAM_UNBOUND',
      phase: 'link',
      path: '/models/0/bindings/0/pricingDimensions/1',
      scope: {
        toolId: TOOL_ID,
        canonicalModelId: FLASH_MODEL_ID,
        bindingId: FLASH_BINDING_ID,
      },
      messageIncludes: 'resolution',
    });
  });

  it('reports a pricing dimension whose field is not declared on the tool', () => {
    const bundle = patchBinding(validBundle(), FLASH_BINDING_ID, (binding) => {
      binding.pricingDimensions[1].fieldId = 'ghost';
    });

    expectIssue(compile(bundle), {
      code: 'DEF_PARAM_UNBOUND',
      phase: 'link',
      path: '/models/0/bindings/0/pricingDimensions/1',
      scope: {
        toolId: TOOL_ID,
        canonicalModelId: FLASH_MODEL_ID,
        bindingId: FLASH_BINDING_ID,
        fieldId: 'ghost',
      },
    });
  });

  it('accepts a pricingOnly field that a pricing rule consumes', () => {
    const result = compile(
      bundleWithPricingOnlyField({ consumedByPricing: true })
    );

    expect(issuesWith(result, 'DEF_PARAM_UNBOUND')).toEqual([]);
    expect(result.ok).toBe(true);

    // pricingOnly 的绑定拿不到精确执行映射,必须落 adapter-required。
    const entry = result.report.entries.find(
      (candidate) => candidate.bindingId === FLASH_BINDING_ID
    );
    expect(entry?.status).toBe('adapter-required');
    expect(entry?.reasons).toContain('ADAPTER_DIALECT_MISSING');
  });

  it('reports a pricingOnly field that no pricing rule consumes', () => {
    expectIssue(
      compile(bundleWithPricingOnlyField({ consumedByPricing: false })),
      {
        code: 'DEF_PARAM_UNBOUND',
        phase: 'link',
        path: '/models/0/bindings/0/fieldIds/8',
        scope: {
          toolId: TOOL_ID,
          canonicalModelId: FLASH_MODEL_ID,
          bindingId: FLASH_BINDING_ID,
          fieldId: 'styleBoost',
        },
        messageIncludes: 'pricingOnly',
      }
    );
  });

  it('reports a pricingOnly field that leaks into the neutral command', () => {
    expectIssue(
      compile(
        bundleWithPricingOnlyField({
          consumedByPricing: true,
          alsoInCommand: true,
        })
      ),
      {
        code: 'DEF_CLIENT_SERVER_DRIFT',
        phase: 'link',
        path: '/models/0/bindings/0/command/bindings/6/expression',
        scope: {
          toolId: TOOL_ID,
          canonicalModelId: FLASH_MODEL_ID,
          bindingId: FLASH_BINDING_ID,
          fieldId: 'styleBoost',
        },
        messageIncludes: 'pricingOnly',
      }
    );
  });
});

describe('definition compiler: client/server drift', () => {
  it('reports a command expression reaching a field the binding does not expose', () => {
    const bundle = patchBinding(validBundle(), PRO_BINDING_ID, (binding) => {
      binding.command.bindings.push({
        target: 'resolution',
        expression: { op: 'field', fieldId: 'resolution' },
        omitIfUndefined: true,
      });
    });

    expectIssue(compile(bundle), {
      code: 'DEF_CLIENT_SERVER_DRIFT',
      phase: 'link',
      path: '/models/1/bindings/0/command/bindings/3/expression',
      scope: {
        toolId: TOOL_ID,
        canonicalModelId: PRO_MODEL_ID,
        bindingId: PRO_BINDING_ID,
        fieldId: 'resolution',
      },
    });
  });

  it('reports fieldIds naming a field the tool never declared', () => {
    const bundle = patchBinding(validBundle(), PRO_BINDING_ID, (binding) => {
      binding.fieldIds.push('ghost');
    });

    expectIssue(compile(bundle), {
      code: 'DEF_CLIENT_SERVER_DRIFT',
      phase: 'link',
      path: '/models/1/bindings/0/fieldIds/5',
      scope: {
        toolId: TOOL_ID,
        canonicalModelId: PRO_MODEL_ID,
        bindingId: PRO_BINDING_ID,
        fieldId: 'ghost',
      },
    });
  });

  it('reports a custom renderer whose fallback the server cannot render', () => {
    expectIssue(
      compile(
        patchField(validBundle(), 'prompt', {
          rendererKey: 'fancy-prompt-v9',
          fallbackRendererKey: 'fancy-prompt-v9',
        })
      ),
      {
        code: 'DEF_CLIENT_SERVER_DRIFT',
        phase: 'link',
        path: '/tools/0/fields/1/fallbackRendererKey',
        scope: { toolId: TOOL_ID, fieldId: 'prompt' },
        messageIncludes: 'fancy-prompt-v9',
      }
    );
  });

  it('reports a layout section pointing at an undeclared field', () => {
    const bundle = clone(validBundle());
    bundle.tools[0].layout.sections[0].fieldIds.push('ghost');

    expectIssue(compile(bundle), {
      code: 'DEF_CLIENT_SERVER_DRIFT',
      phase: 'link',
      path: '/tools/0/layout/sections/0/fieldIds/2',
      scope: { toolId: TOOL_ID, fieldId: 'ghost' },
    });
  });
});

describe('definition compiler: form ids and selectors', () => {
  it('reports two bindings that collapse onto one form id', () => {
    const bundle = clone(validBundle());
    const twin = clone(bundle.models[0].bindings[0]);
    twin.bindingId = 'poster-flash-poster-lab-twin';
    bundle.models[0].bindings.push(twin);

    expectIssue(compile(bundle), {
      code: 'FORM_ID_COLLISION',
      phase: 'link',
      path: '/models/0/bindings/1',
      scope: {
        toolId: TOOL_ID,
        canonicalModelId: FLASH_MODEL_ID,
        bindingId: 'poster-flash-poster-lab-twin',
      },
      messageIncludes: `${TOOL_ID}:${FLASH_MODEL_ID}`,
    });
  });

  it('reports a default model the tool never binds', () => {
    const bundle = clone(validBundle());
    bundle.tools[0].selector.defaultModelRef = 'poster-ghost.9';

    expectIssue(compile(bundle), {
      code: 'REF_SELECTOR_INCOMPLETE',
      phase: 'link',
      path: '/tools/0/selector/defaultModelRef',
      scope: { toolId: TOOL_ID },
      messageIncludes: 'poster-ghost.9',
    });
  });

  it('reports a tool with no bound model at all', () => {
    const bundle = clone(validBundle());
    bundle.models = [];

    expectIssue(compile(bundle), {
      code: 'REF_SELECTOR_INCOMPLETE',
      phase: 'link',
      path: '/tools/0/selector',
      scope: { toolId: TOOL_ID },
    });
  });

  it('reports a virtual model that shadows a real model id', () => {
    const bundle = clone(validBundle());
    bundle.tools[0].selector.virtualModels = [PRO_MODEL_ID];

    expectIssue(compile(bundle), {
      code: 'REF_SELECTOR_INCOMPLETE',
      phase: 'link',
      path: '/tools/0/selector/virtualModels/0',
      scope: { toolId: TOOL_ID },
      messageIncludes: PRO_MODEL_ID,
    });
  });
});

describe('definition compiler: previous identity', () => {
  const previousIdentity = {
    toolIds: [TOOL_ID],
    modelIds: [FLASH_MODEL_ID, PRO_MODEL_ID, 'poster-legacy.0'],
    fieldIdsByTool: { [TOOL_ID]: ['prompt'] },
    bindingIds: [FLASH_BINDING_ID, PRO_BINDING_ID],
  };

  it('reports a retired model id with no compatibility mapping', () => {
    expectIssue(compile(validBundle(), fixtureContext({ previousIdentity })), {
      code: 'ROUTE_DEEPLINK_MISSING',
      phase: 'link',
      path: '/models',
      scope: { canonicalModelId: 'poster-legacy.0' },
      messageIncludes: 'poster-legacy.0',
    });
  });

  it('accepts a retired model id that a surviving model claims as a slug', () => {
    const bundle = clone(validBundle());
    bundle.models[0].referenceSlugs.push('poster-legacy.0');

    const result = compile(bundle, fixtureContext({ previousIdentity }));
    expect(issuesWith(result, 'ROUTE_DEEPLINK_MISSING')).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describe('definition compiler: every required code is reachable', () => {
  it('produces each of the mandated validation codes from some bad bundle', () => {
    const seen = new Set<DefinitionCompileIssueCode>();

    const badBundles: unknown[] = [
      (() => {
        const bundle = clone(validBundle());
        bundle.tools[0].fields = [
          ...bundle.tools[0].fields,
          clone(bundle.tools[0].fields[1]),
        ];
        return bundle;
      })(),
      patchField(validBundle(), 'upscale', {
        visibleWhen: {
          op: 'eq',
          left: { kind: 'field', fieldId: 'nope' },
          right: { kind: 'literal', value: 1 },
        },
      }),
      (() => {
        let bundle = patchField(validBundle(), 'aspectRatio', {
          visibleWhen: {
            op: 'eq',
            left: { kind: 'field', fieldId: 'resolution' },
            right: { kind: 'literal', value: '720p' },
          },
        });
        bundle = patchField(bundle, 'resolution', {
          visibleWhen: {
            op: 'eq',
            left: { kind: 'field', fieldId: 'aspectRatio' },
            right: { kind: 'literal', value: '1:1' },
          },
        });
        return bundle;
      })(),
      patchField(validBundle(), 'resolution', { defaultValue: '4k' }),
      patchBinding(validBundle(), FLASH_BINDING_ID, (binding) => {
        binding.command.bindings = binding.command.bindings.filter(
          (entry) => entry.target !== 'prompt'
        );
      }),
      patchBinding(validBundle(), PRO_BINDING_ID, (binding) => {
        binding.fieldIds.push('ghost');
      }),
      (() => {
        const bundle = clone(validBundle());
        const twin = clone(bundle.models[0].bindings[0]);
        twin.bindingId = 'poster-flash-poster-lab-twin';
        bundle.models[0].bindings.push(twin);
        return bundle;
      })(),
      (() => {
        const bundle = clone(validBundle());
        bundle.tools[0].selector.defaultModelRef = 'poster-ghost.9';
        return bundle;
      })(),
    ];

    for (const bundle of badBundles) {
      for (const issue of compile(bundle).report.issues) seen.add(issue.code);
    }

    for (const code of expectedCodes) expect([...seen]).toContain(code);
  });
});

describe('definition compiler: an error keeps the report but drops the artifact', () => {
  it('returns artifact:null with a complete, sorted report', () => {
    const bundle = patchBinding(validBundle(), FLASH_BINDING_ID, (binding) => {
      binding.command.bindings = binding.command.bindings.filter(
        (entry) => entry.target !== 'prompt'
      );
    });

    const result = compile(bundle);

    expect(result.ok).toBe(false);
    expect(result.artifact).toBeNull();
    // 解析过了 —— 源哈希照样算得出来,对账时能定位到究竟是哪一版定义编不出来。
    expect(result.sourceHash).toMatch(/^[0-9a-f]{64}$/);

    // report 仍然覆盖**每一个**能分类的绑定,而不是在第一个错误处收工。
    expect(result.report.entries.map((entry) => entry.bindingId).sort()).toEqual(
      [FLASH_BINDING_ID, PRO_BINDING_ID].sort()
    );
    const flash = result.report.entries.find(
      (entry) => entry.bindingId === FLASH_BINDING_ID
    );
    expect(flash?.publication).toBe('blocked');
    // 点了名的那一个才封:同一个面上另一个模型没毛病,不该被连坐。
    const pro = result.report.entries.find(
      (entry) => entry.bindingId === PRO_BINDING_ID
    );
    expect(pro?.publication).toBe('shadow');
    expect(pro?.status).toBe('native');

    const sortKey = (issue: DefinitionCompileIssue): string =>
      [
        issue.scope.toolId ?? '',
        issue.scope.canonicalModelId ?? '',
        issue.scope.bindingId ?? '',
        issue.scope.fieldId ?? '',
        issue.code,
        issue.path,
      ].join(' ');
    const keys = result.report.issues.map(sortKey);
    expect(keys).toEqual([...keys].sort());
  });
});
