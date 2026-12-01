/**
 * 定义编译器:兼容性 / 名录预检 / 计价矩阵 三个阶段。
 *
 * 这一层回答的问题不是「定义写对了吗」(那是 validation 那份测试),而是
 * **「这份写对了的定义,当前运行时与名录接得住吗」**。接不住不等于报废:
 * 每个绑定折成一个状态,严重度固定为
 * `unsupported > runtime-required > adapter-required > renderer-required > native`,
 * 只有全绿且出处是 `release` 的才能进 `publicBindings`。
 *
 * 最关键的一条不变量在最后:**坏绑定不会消失**。它留在 `report.entries` 里、
 * 留在 `server.auditBindings` 里,只是不进 `client.publicBindings` —— 编译器
 * 把「不能上」写成数据,而不是把它悄悄删掉。
 */
import { describe, expect, it } from 'vitest';

import type { PricingRule } from '@/shared/contracts/pricing-rule';
import { compileDefinitionBundle } from '@/platform/definitions/compiler';
import type {
  CompiledDefinitionArtifact,
  DefinitionCompatibilityEntry,
  DefinitionCompileIssueCode,
  DefinitionCompileResult,
  DefinitionRuntimeTarget,
  RegistryPreflightSnapshot,
} from '@/platform/definitions/compiler';

import {
  FLASH_BINDING_ID,
  FLASH_MODEL_ID,
  PRO_BINDING_ID,
  PRO_MODEL_ID,
  TOOL_ID,
  bindingLocation,
  clone,
  fixtureContext,
  fixtureRegistry,
  fixtureTarget,
  releaseRegistry,
  validBundle,
} from './fixtures';

/** 任务书 Step 2 点名必须可达的兼容性 reason。 */
const requiredReasons = [
  'ROUTE_DEEPLINK_MISSING',
  'REGISTRY_PRICE_MISSING',
  'REGISTRY_ROUTE_MISSING',
  'REGISTRY_ROUTE_AMBIGUOUS',
  'PRICING_RULE_UNSUPPORTED',
  'ADAPTER_DIALECT_MISSING',
] as const;

interface CompileOptions {
  bundle?: unknown;
  target?: DefinitionRuntimeTarget;
  registry?: RegistryPreflightSnapshot;
}

const compile = (options: CompileOptions = {}): DefinitionCompileResult =>
  compileDefinitionBundle(
    options.bundle ?? validBundle(),
    fixtureContext({
      target: options.target ?? fixtureTarget(),
      registry: options.registry ?? fixtureRegistry(),
    })
  );

const entryOf = (
  result: DefinitionCompileResult,
  bindingId: string
): DefinitionCompatibilityEntry => {
  const entry = result.report.entries.find(
    (candidate) => candidate.bindingId === bindingId
  );
  if (!entry) throw new Error(`no entry for ${bindingId}`);
  return entry;
};

/** 计价矩阵报出来的全部说明文字。 */
const matrixMessages = (result: DefinitionCompileResult): string[] =>
  result.report.issues
    .filter((issue) => issue.code === 'PRICING_RULE_UNSUPPORTED')
    .map((issue) => issue.message);

const artifactOf = (
  result: DefinitionCompileResult
): CompiledDefinitionArtifact => {
  if (!result.artifact)
    throw new Error(
      `expected an artifact; issues: ${JSON.stringify(result.report.issues)}`
    );
  return result.artifact;
};

/** 只改 flash 那个模型的名录行。 */
function patchRegistry(
  mutate: (model: RegistryPreflightSnapshot['models'][number]) => void,
  base: RegistryPreflightSnapshot = fixtureRegistry()
): RegistryPreflightSnapshot {
  const next = clone(base);
  mutate(next.models[0]);
  return next;
}

/* ------------------------------------------------------------------ *
 * 基线
 * ------------------------------------------------------------------ */

describe('definition compiler: the reference bundle is native', () => {
  it('classifies every binding as native and shadow-published', () => {
    const result = compile();
    const artifact = artifactOf(result);

    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('native');
    expect(entryOf(result, PRO_BINDING_ID).status).toBe('native');
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toEqual([]);

    expect(artifact.client.shadowBindings).toEqual(
      [FLASH_BINDING_ID, PRO_BINDING_ID].sort()
    );
    expect(artifact.server.auditBindings).toEqual(
      [FLASH_BINDING_ID, PRO_BINDING_ID].sort()
    );
    // 出处是 shadow-fixture —— 全绿也不许公开。
    expect(artifact.client.publicBindings).toEqual([]);
    expect(entryOf(result, FLASH_BINDING_ID).publication).toBe('shadow');
  });

  it('publishes publicly only from a release-provenance registry', () => {
    const result = compile({ registry: releaseRegistry() });

    expect(artifactOf(result).client.publicBindings).toEqual(
      [FLASH_BINDING_ID, PRO_BINDING_ID].sort()
    );
    expect(entryOf(result, FLASH_BINDING_ID).publication).toBe('public');
  });

  it('keeps provider identity and registry rows out of both artifacts', () => {
    const artifact = artifactOf(compile({ registry: releaseRegistry() }));

    for (const side of [artifact.client, artifact.server]) {
      const serialized = JSON.stringify(side);
      for (const secret of [
        'providerSlug',
        'providerModelId',
        'adapterDialectKey',
        'priceVersionId',
        'fal-ai/poster-flash',
        'fal.image.gpt-image',
        'route-flash-t2i',
      ]) {
        expect(serialized).not.toContain(secret);
      }
    }
  });

  it('narrows each client model definition to the binding of that tool', () => {
    const artifact = artifactOf(compile());
    const tool = artifact.client.tools[0];

    expect(tool.tool.toolId).toBe(TOOL_ID);
    expect(tool.models.map((model) => model.binding.bindingId)).toEqual([
      FLASH_BINDING_ID,
      PRO_BINDING_ID,
    ]);
    for (const model of tool.models) {
      expect(model.definition.bindings).toHaveLength(1);
      expect(model.definition.bindings[0].bindingId).toBe(
        model.binding.bindingId
      );
      expect(model.compatibility).toBe('native');
    }
    // 计价规则跟着工具走 —— 影子试算要在浏览器里拿得到。
    expect(tool.pricingRules.map((rule) => rule.ruleId).sort()).toEqual(
      validBundle()
        .pricingRules.map((rule) => rule.ruleId)
        .sort()
    );
  });
});

/* ------------------------------------------------------------------ *
 * 运行时目标
 * ------------------------------------------------------------------ */

describe('definition compiler: runtime target checks', () => {
  it('marks a deep-linked tool the runtime cannot route as runtime-required', () => {
    const target = fixtureTarget();
    target.deepLinkTools = [];

    const result = compile({ target });
    const issue = result.report.issues.find(
      (candidate) => candidate.code === 'ROUTE_DEEPLINK_MISSING'
    );

    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'ROUTE_DEEPLINK_MISSING'
    );
    expect(issue?.phase).toBe('compatibility');
    expect(issue?.severity).toBe('warning');
    expect(issue?.path).toBe('/tools/0/route');
    // warning 不挡产物:runtime-required 仍进影子名单。
    expect(artifactOf(result).client.shadowBindings).toContain(
      FLASH_BINDING_ID
    );
  });

  it('marks an unknown field kind unsupported and drops it from the client', () => {
    const target = fixtureTarget();
    target.fieldKinds = target.fieldKinds.filter((kind) => kind !== 'media');

    const result = compile({ target });
    const artifact = artifactOf(result);

    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('unsupported');
    expect(entryOf(result, FLASH_BINDING_ID).publication).toBe('blocked');
    expect(entryOf(result, PRO_BINDING_ID).status).toBe('native');

    // 不能渲染的绑定既不进影子名单,也不进客户端工具里的模型列表 ——
    // 但它必须留在服务端审计面上,否则「为什么这个模型不见了」永远查不出来。
    expect(artifact.client.shadowBindings).toEqual([PRO_BINDING_ID]);
    expect(artifact.client.publicBindings).toEqual([]);
    expect(
      artifact.client.tools[0].models.map((model) => model.binding.bindingId)
    ).toEqual([PRO_BINDING_ID]);
    expect(artifact.server.auditBindings).toContain(FLASH_BINDING_ID);
    expect(
      artifact.server.tools[0].models.map((model) => model.binding.bindingId)
    ).toEqual([FLASH_BINDING_ID, PRO_BINDING_ID]);
  });

  it('marks an unknown parameter op unsupported', () => {
    const target = fixtureTarget();
    target.parameterOps = target.parameterOps.filter((op) => op !== 'coalesce');

    const result = compile({ target });
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('unsupported');
    expect(entryOf(result, PRO_BINDING_ID).status).toBe('native');
  });

  it('marks an unknown pricing unit unsupported', () => {
    const target = fixtureTarget();
    target.pricingUnits = ['image', 'second'];

    const result = compile({ target });
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('unsupported');
    expect(entryOf(result, PRO_BINDING_ID).status).toBe('native');
  });

  it('falls back to renderer-required when only the client renderer is missing', () => {
    const target = fixtureTarget();
    target.clientRendererKeys = target.clientRendererKeys.filter(
      (key) => key !== 'choice-select'
    );

    const result = compile({ target });
    const entry = entryOf(result, FLASH_BINDING_ID);

    expect(entry.status).toBe('renderer-required');
    // 有登记的服务端降级件 = 没有需要人读的原因码。
    expect(entry.reasons).toEqual([]);
    expect(entryOf(result, PRO_BINDING_ID).status).toBe('native');
    expect(artifactOf(result).client.shadowBindings).toContain(
      FLASH_BINDING_ID
    );
  });
});

/* ------------------------------------------------------------------ *
 * 名录预检
 * ------------------------------------------------------------------ */

describe('definition compiler: registry preflight', () => {
  it('reports a model with no active price', () => {
    const result = compile({
      registry: patchRegistry((model) => {
        model.activePrice = null;
      }),
    });
    const issue = result.report.issues.find(
      (candidate) => candidate.code === 'REGISTRY_PRICE_MISSING'
    );

    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'REGISTRY_PRICE_MISSING'
    );
    expect(issue?.phase).toBe('preflight');
    expect(issue?.severity).toBe('warning');
    expect(issue?.scope).toEqual({
      toolId: TOOL_ID,
      canonicalModelId: FLASH_MODEL_ID,
      bindingId: FLASH_BINDING_ID,
    });
  });

  it('reports a capability with no enabled route', () => {
    const result = compile({
      registry: patchRegistry((model) => {
        model.routes = model.routes.filter(
          (route) => route.capability !== 'image.i2i'
        );
      }),
    });

    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'REGISTRY_ROUTE_MISSING'
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');
  });

  it('reports two enabled routes tied on priority as ambiguous', () => {
    const result = compile({
      registry: patchRegistry((model) => {
        model.routes.push({
          ...model.routes[0],
          routeId: 'route-flash-t2i-twin',
          providerSlug: 'openrouter',
        });
      }),
    });

    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'REGISTRY_ROUTE_AMBIGUOUS'
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');
  });

  it('ignores a disabled lower-priority escape route', () => {
    // 夹具里 flash 的 t2i 带一条未启用的 openrouter 逃生行 —— 它不该判成歧义。
    expect(entryOf(compile(), FLASH_BINDING_ID).reasons).toEqual([]);
  });

  it('reports a selected route with no adapter dialect', () => {
    const result = compile({
      registry: patchRegistry((model) => {
        model.routes[0].adapterDialectKey = null;
      }),
    });

    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'ADAPTER_DIALECT_MISSING'
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('adapter-required');
  });

  it('reports a dialect the runtime does not implement', () => {
    const target = fixtureTarget();
    target.adapterDialectKeys = ['fal.video.generic'];

    const result = compile({ target });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'ADAPTER_DIALECT_MISSING'
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('adapter-required');
  });

  it('reports a model the registry has never heard of', () => {
    const registry = fixtureRegistry();
    registry.models = registry.models.filter(
      (model) => model.canonicalModelId !== FLASH_MODEL_ID
    );

    const result = compile({ registry });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toEqual(
      expect.arrayContaining(['REGISTRY_PRICE_MISSING', 'REGISTRY_ROUTE_MISSING'])
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');
  });
});

/* ------------------------------------------------------------------ *
 * 计价矩阵
 * ------------------------------------------------------------------ */

describe('definition compiler: pricing matrix', () => {
  it('reports a reachable combination with no matching rule', () => {
    const bundle = validBundle();
    bundle.pricingRules = bundle.pricingRules.filter(
      (rule) => rule.ruleId !== 'poster-flash-t2i-sd'
    );

    const result = compile({ bundle });
    const issue = result.report.issues.find(
      (candidate) => candidate.code === 'PRICING_RULE_UNSUPPORTED'
    );

    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');
    expect(issue?.phase).toBe('preflight');
    expect(issue?.severity).toBe('warning');
    expect(issue?.message).toContain('PRICING_RULE_NOT_FOUND');
  });

  it('sweeps the gate of a gated option instead of pinning it at its default', () => {
    /*
     * 1080p 只在 detail 模式下可选,而 mode 的默认值是 fast。把 mode 钉在默认值
     * 上的话,1080p 那一格会被判成「永远到不了」,少配一条价编出来是绿的 ——
     * 而用户点一下 Detail 就能选中它。所以 mode 必须跟着进枚举轴。
     */
    const bundle = validBundle();
    bundle.pricingRules = bundle.pricingRules.filter(
      (rule) => rule.ruleId !== 'poster-flash-t2i-hd'
    );

    const result = compile({ bundle });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(matrixMessages(result).join(' ')).toContain('PRICING_RULE_NOT_FOUND');

    // 默认模式本来就是 detail 时同样报 —— 结论不该取决于默认值落在哪一档。
    const detailDefault = clone(bundle);
    const mode = detailDefault.tools[0].fields[0];
    if (mode.kind !== 'mode-tabs') throw new Error('fixture drifted');
    mode.defaultValue = 'detail';
    expect(
      entryOf(compile({ bundle: detailDefault }), FLASH_BINDING_ID).reasons
    ).toContain('PRICING_RULE_UNSUPPORTED');
  });

  it('prices a capability that only a non-pricing field can reach', () => {
    /*
     * 参考图字段不是计价维度,但它决定走 t2i 还是 i2i,而两条车道是两套价钱。
     * 把它钉在空数组上的话,i2i **整条**没被试算过。
     */
    const bundle = validBundle();
    bundle.pricingRules = bundle.pricingRules.filter(
      (rule) => rule.ruleId !== 'poster-flash-i2i'
    );

    const result = compile({ bundle });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(matrixMessages(result).join(' ')).toContain('image.i2i');
    // 基线夹具里 i2i 的规则在,同一条车道就该是绿的。
    expect(entryOf(compile(), FLASH_BINDING_ID).status).toBe('native');
  });

  it('still skips a joint combination the option gate rules out', () => {
    /*
     * mode 进计价维度之后,规则表就能按 (mode, resolution) 逐格配价 ——
     * 于是「(fast, 1080p) 没配价」这件事本身可观测:它是用户摆不出来的一格,
     * 不该报。把 1080p 的门拆掉,同一份规则表立刻不够用。
     */
    const gated = clone(validBundle());
    const location = bindingLocation(gated, FLASH_BINDING_ID);
    const binding =
      gated.models[location.modelIndex].bindings[location.bindingIndex];
    binding.capabilityRules = [{ capability: 'image.t2i' }];
    binding.pricingDimensions.push({
      dimensionId: 'mode',
      fieldId: 'mode',
      unit: 'job',
    });

    const cell = (
      ruleId: string,
      modeValue: string,
      resolution: string,
      credits: number
    ): PricingRule => ({
      pricingVersion: '2026-08-20',
      ruleId,
      modelId: FLASH_MODEL_ID,
      toolId: TOOL_ID,
      capability: 'image.t2i',
      priority: 100,
      exclusiveGroup: 'base',
      when: {
        op: 'and',
        predicates: [
          { op: 'eq', dimension: 'mode', value: modeValue },
          { op: 'eq', dimension: 'resolution', value: resolution },
        ],
      },
      formula: { kind: 'fixed', credits },
      rounding: 'ceil',
    });

    gated.pricingRules = [
      cell('poster-flash-fast-sd', 'fast', '720p', 4),
      cell('poster-flash-detail-sd', 'detail', '720p', 6),
      cell('poster-flash-detail-hd', 'detail', '1080p', 12),
      // (fast, 1080p) 故意不配 —— 那一格用户摆不出来。
      ...gated.pricingRules.filter((rule) => rule.modelId === PRO_MODEL_ID),
    ];
    expect(entryOf(compile({ bundle: gated }), FLASH_BINDING_ID).status).toBe(
      'native'
    );

    const ungated = clone(gated);
    const resolution = ungated.tools[0].fields[3];
    if (resolution.kind !== 'choice') throw new Error('fixture drifted');
    delete resolution.options[1].enabledWhen;
    expect(
      entryOf(compile({ bundle: ungated }), FLASH_BINDING_ID).reasons
    ).toContain('PRICING_RULE_UNSUPPORTED');
  });

  it('reports a reachable state that no capability rule covers', () => {
    // 只留「有参考图才走 i2i」这一条 —— 没传参考图的那一半状态无人认领。
    const bundle = clone(validBundle());
    const location = bindingLocation(bundle, FLASH_BINDING_ID);
    const binding =
      bundle.models[location.modelIndex].bindings[location.bindingIndex];
    binding.capabilityRules = [binding.capabilityRules[0]];

    const result = compile({ bundle });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(entryOf(result, FLASH_BINDING_ID).status).toBe('runtime-required');

    const uncovered = matrixMessages(result).find((message) =>
      message.includes('no capability rule')
    );
    expect(uncovered).toBeDefined();
    // 报错要说清是**哪一组取值**没人认领,否则没法回去改。
    expect(uncovered).toContain('references');
  });

  it('reports a binding with no pricing rule at all', () => {
    const bundle = validBundle();
    bundle.pricingRules = bundle.pricingRules.filter(
      (rule) => rule.modelId !== FLASH_MODEL_ID
    );

    const result = compile({ bundle });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(matrixMessages(result).join(' ')).toContain('no pricing rule');
  });

  it('reports rules that disagree on pricingVersion', () => {
    const bundle = validBundle();
    bundle.pricingRules[1].pricingVersion = '2026-09-01';

    const result = compile({ bundle });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(matrixMessages(result).join(' ')).toContain('pricingVersion');
  });

  it('reports two rules that tie on priority for one reachable state', () => {
    const bundle = validBundle();
    bundle.pricingRules[2] = {
      ...bundle.pricingRules[2],
      capability: 'image.t2i',
      priority: bundle.pricingRules[0].priority,
    };

    const result = compile({ bundle });
    expect(entryOf(result, FLASH_BINDING_ID).reasons).toContain(
      'PRICING_RULE_UNSUPPORTED'
    );
    expect(matrixMessages(result).join(' ')).toContain(
      'PRICING_RULE_AMBIGUOUS'
    );
  });
});

/* ------------------------------------------------------------------ *
 * 折叠顺序与完备性
 * ------------------------------------------------------------------ */

describe('definition compiler: status folding', () => {
  it('keeps the fixed severity order when several reasons pile up', () => {
    const unsupportedTarget = fixtureTarget();
    unsupportedTarget.fieldKinds = unsupportedTarget.fieldKinds.filter(
      (kind) => kind !== 'media'
    );
    const noPrice = patchRegistry((model) => {
      model.activePrice = null;
    });

    // unsupported 盖过 runtime-required
    expect(
      entryOf(
        compile({ target: unsupportedTarget, registry: noPrice }),
        FLASH_BINDING_ID
      ).status
    ).toBe('unsupported');

    // runtime-required 盖过 adapter-required
    const noPriceNoDialect = patchRegistry((model) => {
      model.activePrice = null;
      model.routes[0].adapterDialectKey = null;
    });
    expect(
      entryOf(compile({ registry: noPriceNoDialect }), FLASH_BINDING_ID).status
    ).toBe('runtime-required');

    // adapter-required 盖过 renderer-required
    const rendererTarget = fixtureTarget();
    rendererTarget.clientRendererKeys =
      rendererTarget.clientRendererKeys.filter((key) => key !== 'choice-select');
    const noDialect = patchRegistry((model) => {
      model.routes[0].adapterDialectKey = null;
    });
    expect(
      entryOf(
        compile({ target: rendererTarget, registry: noDialect }),
        FLASH_BINDING_ID
      ).status
    ).toBe('adapter-required');

    // renderer-required 盖过 native
    expect(
      entryOf(compile({ target: rendererTarget }), FLASH_BINDING_ID).status
    ).toBe('renderer-required');
  });

  it('reaches every mandated compatibility reason', () => {
    const seen = new Set<DefinitionCompileIssueCode>();

    const deepLinkTarget = fixtureTarget();
    deepLinkTarget.deepLinkTools = [];

    const missingRule = validBundle();
    missingRule.pricingRules = missingRule.pricingRules.filter(
      (rule) => rule.ruleId !== 'poster-flash-t2i-sd'
    );

    const runs: CompileOptions[] = [
      { target: deepLinkTarget },
      {
        registry: patchRegistry((model) => {
          model.activePrice = null;
        }),
      },
      {
        registry: patchRegistry((model) => {
          model.routes = [];
        }),
      },
      {
        registry: patchRegistry((model) => {
          model.routes.push({
            ...model.routes[0],
            routeId: 'route-flash-t2i-twin',
          });
        }),
      },
      { bundle: missingRule },
      {
        registry: patchRegistry((model) => {
          model.routes[0].adapterDialectKey = null;
        }),
      },
    ];

    for (const run of runs) {
      const result = compile(run);
      for (const issue of result.report.issues) seen.add(issue.code);
      for (const entry of result.report.entries)
        for (const reason of entry.reasons) seen.add(reason);
    }

    for (const reason of requiredReasons) expect([...seen]).toContain(reason);
  });

  it('keeps a bad binding in the report and the audit list, out of the public list', () => {
    const result = compile({
      registry: {
        ...patchRegistry((model) => {
          model.activePrice = null;
        }),
        provenance: 'release',
      },
    });
    const artifact = artifactOf(result);

    expect(entryOf(result, FLASH_BINDING_ID).publication).toBe('shadow');
    expect(artifact.client.publicBindings).toEqual([PRO_BINDING_ID]);
    expect(artifact.client.shadowBindings).toContain(FLASH_BINDING_ID);
    expect(artifact.server.auditBindings).toContain(FLASH_BINDING_ID);
  });
});
