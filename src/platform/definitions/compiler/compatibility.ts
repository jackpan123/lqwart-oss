/**
 * 编译流水线的后三个阶段:**compatibility → preflight → matrix**。
 *
 * 这一层回答的不是「定义写对了吗」(那是 validate/link),而是
 * **「这份写对了的定义,当前运行时与名录接得住吗」**。两件事必须分开:定义写坏
 * 了要拦住不发;运行时暂时接不住只该把这个绑定的状态压低 —— 定义先落地、能力
 * 随后补上,正是这套「暗发布」的全部意义。所以这一层的问题一律
 * `severity:'warning'`,产物照发。
 *
 * 三个阶段各自只看一样东西:
 * - `compatibility`:**运行时目标**(字段种类/渲染器/取参 op/计价单位/深链);
 * - `preflight`:**名录快照**(有没有在售价、有没有唯一可执行路由、有没有方言);
 * - `matrix`:**计价表**(把用户真能摆出来的组合枚举一遍,逐个试算)。
 *
 * 矩阵那步是这里最贵也最值的一步:一条「1080p 没配价」的洞,靠读规则表是看不
 * 出来的 —— 它只在用户恰好选到那个组合时才炸,而那时钱已经扣了。
 */
import type {
  DefinitionCompatibilityStatus,
  DefinitionScalar,
  DefinitionValue,
} from '@/shared/contracts/tool-definition';
import { collectConditionFieldIds } from '@/shared/definitions/condition-expression';
import { evaluatePricing } from '@/shared/definitions/pricing-interpreter';
import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';

import {
  collectExpressionOps,
  collectFieldConditionRefs,
  conditionHolds,
  dimensionValueOf,
  enumerateStates,
  fieldDomain,
  fieldStateReachable,
  issue as buildIssue,
  probeDomain,
  type IndexedBinding,
  type NormalizedProgram,
} from './program';
import type {
  DefinitionCompatibilityEntry,
  DefinitionCompileIssue,
  DefinitionCompileIssueCode,
  DefinitionCompilerContext,
  DefinitionRuntimeTarget,
  RegistryPreflightSnapshot,
} from './types';

/** 严重度顺序。折叠永远取**最严重**的那一档,不是最后算出来的那一档。 */
const STATUS_SEVERITY: Record<DefinitionCompatibilityStatus, number> = {
  native: 0,
  'renderer-required': 1,
  'adapter-required': 2,
  'runtime-required': 3,
  unsupported: 4,
};

/** 每个原因码把状态压到哪一档。 */
const REASON_STATUS: Partial<
  Record<DefinitionCompileIssueCode, DefinitionCompatibilityStatus>
> = {
  DEF_CLIENT_SERVER_DRIFT: 'unsupported',
  ROUTE_DEEPLINK_MISSING: 'runtime-required',
  REGISTRY_PRICE_MISSING: 'runtime-required',
  REGISTRY_ROUTE_MISSING: 'runtime-required',
  REGISTRY_ROUTE_AMBIGUOUS: 'runtime-required',
  PRICING_RULE_UNSUPPORTED: 'runtime-required',
  ADAPTER_DIALECT_MISSING: 'adapter-required',
};

/** 名录相关的原因 —— 只要沾上一条,就不可能是 `public`。 */
const REGISTRY_REASONS: ReadonlySet<DefinitionCompileIssueCode> = new Set([
  'REGISTRY_PRICE_MISSING',
  'REGISTRY_ROUTE_MISSING',
  'REGISTRY_ROUTE_AMBIGUOUS',
  'ADAPTER_DIALECT_MISSING',
  'PRICING_RULE_UNSUPPORTED',
  'ROUTE_DEEPLINK_MISSING',
]);

const warning = (
  code: DefinitionCompileIssueCode,
  phase: 'compatibility' | 'preflight',
  path: string,
  scope: DefinitionCompileIssue['scope'],
  message: string,
  remediation?: string
): DefinitionCompileIssue =>
  buildIssue(code, 'warning', phase, path, scope, message, remediation);

interface BindingAnalysis {
  reasons: Set<DefinitionCompileIssueCode>;
  rendererRequired: boolean;
}

export interface CompatibilityOutcome {
  entries: DefinitionCompatibilityEntry[];
  issues: DefinitionCompileIssue[];
}

/**
 * 把每个绑定折成一条 entry。`blockedBindingIds` 是前四个阶段里**出过错**的
 * 绑定 —— 它们的 publication 直接是 `blocked`,不管兼容性算出来什么。
 */
export function analyzeCompatibility(
  program: NormalizedProgram,
  context: DefinitionCompilerContext,
  blockedBindingIds: ReadonlySet<string>
): CompatibilityOutcome {
  const issues: DefinitionCompileIssue[] = [];
  const analyses = new Map<string, BindingAnalysis>();
  const analysisOf = (bindingId: string): BindingAnalysis => {
    const existing = analyses.get(bindingId);
    if (existing) return existing;
    const created: BindingAnalysis = {
      reasons: new Set<DefinitionCompileIssueCode>(),
      rendererRequired: false,
    };
    analyses.set(bindingId, created);
    return created;
  };

  /* ---- 阶段 5:运行时目标(工具级) ---- */
  for (const indexed of program.tools) {
    if (!indexed.tool.route.modelSegment) continue;
    if (context.target.deepLinkTools.includes(indexed.tool.toolId)) continue;

    issues.push(
      warning(
        'ROUTE_DEEPLINK_MISSING',
        'compatibility',
        `${indexed.path}/route`,
        { toolId: indexed.tool.toolId },
        `tool "${indexed.tool.toolId}" carries a model segment but the runtime has no deep-link route for it`,
        'ship the dynamic route before publishing this tool'
      )
    );
    for (const binding of program.bindings) {
      if (binding.binding.toolId !== indexed.tool.toolId) continue;
      analysisOf(binding.binding.bindingId).reasons.add('ROUTE_DEEPLINK_MISSING');
    }
  }

  /* ---- 阶段 5/6/7:逐绑定 ---- */
  for (const binding of program.bindings) {
    const analysis = analysisOf(binding.binding.bindingId);
    if (!binding.tool) {
      // 连工具都找不到 —— link 已经报过错;这里只保证 entry 不缺。
      analysis.reasons.add('DEF_CLIENT_SERVER_DRIFT');
      continue;
    }
    issues.push(...checkRuntimeTarget(binding, context.target, analysis));
    issues.push(...runRegistryPreflight(binding, context, analysis));
    issues.push(...runPricingMatrix(binding, analysis));
  }

  const entries = program.bindings.map((binding) => {
    const analysis = analysisOf(binding.binding.bindingId);
    const reasons = [...analysis.reasons].sort();
    const status = foldStatus(reasons, analysis.rendererRequired);
    return {
      bindingId: binding.binding.bindingId,
      status,
      reasons,
      publication: resolvePublication(
        status,
        reasons,
        context.registry.provenance,
        blockedBindingIds.has(binding.binding.bindingId)
      ),
    };
  });

  return { entries, issues };
}

export function foldStatus(
  reasons: readonly DefinitionCompileIssueCode[],
  rendererRequired: boolean
): DefinitionCompatibilityStatus {
  let status: DefinitionCompatibilityStatus = rendererRequired
    ? 'renderer-required'
    : 'native';
  for (const reason of reasons) {
    const candidate = REASON_STATUS[reason];
    if (!candidate) continue;
    if (STATUS_SEVERITY[candidate] > STATUS_SEVERITY[status]) status = candidate;
  }
  return status;
}

function resolvePublication(
  status: DefinitionCompatibilityStatus,
  reasons: readonly DefinitionCompileIssueCode[],
  provenance: RegistryPreflightSnapshot['provenance'],
  blocked: boolean
): DefinitionCompatibilityEntry['publication'] {
  if (blocked || status === 'unsupported') return 'blocked';
  const clean =
    status === 'native' &&
    !reasons.some((reason) => REGISTRY_REASONS.has(reason));
  // `shadow-fixture` 的快照永远不产 public:影子数据不能变成用户看得见的上架。
  return clean && provenance === 'release' ? 'public' : 'shadow';
}

/* ------------------------------------------------------------------ *
 * 阶段 5:运行时目标
 * ------------------------------------------------------------------ */

function checkRuntimeTarget(
  indexed: IndexedBinding,
  target: DefinitionRuntimeTarget,
  analysis: BindingAnalysis
): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];
  const tool = indexed.tool;
  if (!tool) return issues;

  for (const fieldId of indexed.binding.fieldIds) {
    const entry = tool.fields.get(fieldId);
    if (!entry) continue;

    if (!target.fieldKinds.includes(entry.field.kind)) {
      analysis.reasons.add('DEF_CLIENT_SERVER_DRIFT');
      issues.push(
        warning(
          'DEF_CLIENT_SERVER_DRIFT',
          'compatibility',
          `${entry.path}/kind`,
          { ...indexed.scope, fieldId },
          `runtime ${target.runtimeVersion} cannot render field kind "${entry.field.kind}"`
        )
      );
    }
    if (!target.clientRendererKeys.includes(entry.field.rendererKey)) {
      // 有登记的服务端降级件(link 已经证过),所以这不是一条需要人读的原因,
      // 只是把状态压到 renderer-required。
      analysis.rendererRequired = true;
    }
  }

  indexed.binding.command.bindings.forEach((commandBinding, commandIndex) => {
    for (const op of collectExpressionOps(commandBinding.expression)) {
      if (target.parameterOps.includes(op)) continue;
      analysis.reasons.add('DEF_CLIENT_SERVER_DRIFT');
      issues.push(
        warning(
          'DEF_CLIENT_SERVER_DRIFT',
          'compatibility',
          `${indexed.path}/command/bindings/${commandIndex}/expression`,
          indexed.scope,
          `runtime ${target.runtimeVersion} does not implement parameter op "${op}"`
        )
      );
    }
  });

  indexed.binding.pricingDimensions.forEach((dimension, dimensionIndex) => {
    if (target.pricingUnits.includes(dimension.unit)) return;
    analysis.reasons.add('DEF_CLIENT_SERVER_DRIFT');
    issues.push(
      warning(
        'DEF_CLIENT_SERVER_DRIFT',
        'compatibility',
        `${indexed.path}/pricingDimensions/${dimensionIndex}/unit`,
        indexed.scope,
        `runtime ${target.runtimeVersion} does not meter in "${dimension.unit}"`
      )
    );
  });

  return issues;
}

/* ------------------------------------------------------------------ *
 * 阶段 7:名录预检
 * ------------------------------------------------------------------ */

function runRegistryPreflight(
  indexed: IndexedBinding,
  context: DefinitionCompilerContext,
  analysis: BindingAnalysis
): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];
  const modelId = indexed.model.canonicalModelId;
  const registryModel = context.registry.models.find(
    (candidate) => candidate.canonicalModelId === modelId
  );

  const capabilityPath = (capability: string): string => {
    const position = indexed.binding.capabilityRules.findIndex(
      (rule) => rule.capability === capability
    );
    return position < 0
      ? indexed.path
      : `${indexed.path}/capabilityRules/${position}`;
  };

  if (!registryModel) {
    analysis.reasons.add('REGISTRY_PRICE_MISSING');
    analysis.reasons.add('REGISTRY_ROUTE_MISSING');
    issues.push(
      warning(
        'REGISTRY_PRICE_MISSING',
        'preflight',
        indexed.path,
        indexed.scope,
        `registry snapshot ${context.registry.snapshotVersion} has no model "${modelId}"`
      ),
      warning(
        'REGISTRY_ROUTE_MISSING',
        'preflight',
        indexed.path,
        indexed.scope,
        `registry snapshot ${context.registry.snapshotVersion} has no route for "${modelId}"`
      )
    );
    return issues;
  }

  if (registryModel.activePrice === null) {
    analysis.reasons.add('REGISTRY_PRICE_MISSING');
    issues.push(
      warning(
        'REGISTRY_PRICE_MISSING',
        'preflight',
        indexed.path,
        indexed.scope,
        `model "${modelId}" carries no active price row`
      )
    );
  }

  for (const capability of indexed.capabilities) {
    if (!registryModel.capabilities.includes(capability)) {
      analysis.reasons.add('REGISTRY_ROUTE_MISSING');
      issues.push(
        warning(
          'REGISTRY_ROUTE_MISSING',
          'preflight',
          capabilityPath(capability),
          indexed.scope,
          `model "${modelId}" does not advertise capability "${capability}"`
        )
      );
      continue;
    }

    /*
     * 交给名录那支已经生产验证过的选路函数,而不是在这里再写一遍「谁赢」——
     * 两份实现迟早会在「同优先级并列算不算歧义」这种细节上分叉,而分叉的表现
     * 是「编译期说能跑,受理时说没有路由」。constraints 传 null:能力已经在
     * 上一行按等值过滤过了,不需要再走一次 JSON 约束匹配。
     */
    const resolution = resolveCapabilityRoute(
      registryModel.routes
        .filter((route) => route.enabled && route.capability === capability)
        .map((route) => ({
          constraints: null,
          priority: route.priority,
          routeId: route.routeId,
          adapterDialectKey: route.adapterDialectKey,
        })),
      capability
    );

    if (resolution.outcome === 'none') {
      analysis.reasons.add('REGISTRY_ROUTE_MISSING');
      issues.push(
        warning(
          'REGISTRY_ROUTE_MISSING',
          'preflight',
          capabilityPath(capability),
          indexed.scope,
          `no enabled route serves "${modelId}" on capability "${capability}"`
        )
      );
      continue;
    }
    if (resolution.outcome === 'ambiguous') {
      analysis.reasons.add('REGISTRY_ROUTE_AMBIGUOUS');
      issues.push(
        warning(
          'REGISTRY_ROUTE_AMBIGUOUS',
          'preflight',
          capabilityPath(capability),
          indexed.scope,
          `two enabled routes tie on priority for "${modelId}" on capability "${capability}"`
        )
      );
      continue;
    }

    const dialect = resolution.route.adapterDialectKey;
    if (dialect !== null && context.target.adapterDialectKeys.includes(dialect))
      continue;

    analysis.reasons.add('ADAPTER_DIALECT_MISSING');
    issues.push(
      warning(
        'ADAPTER_DIALECT_MISSING',
        'preflight',
        capabilityPath(capability),
        indexed.scope,
        dialect === null
          ? `the selected route for "${capability}" declares no adapter dialect`
          : `the runtime does not implement adapter dialect "${dialect}"`
      )
    );
  }

  /*
   * pricingOnly 字段只影响价格、不进中立命令 —— 也就是说「它到底怎么改变这一
   * 单的执行」还没有写下来。在拿到精确映射之前这个绑定不能当成能跑。
   */
  const pricingOnlyFieldId = indexed.binding.fieldIds.find(
    (fieldId) => indexed.tool?.fields.get(fieldId)?.field.pricingOnly === true
  );
  if (pricingOnlyFieldId !== undefined) {
    analysis.reasons.add('ADAPTER_DIALECT_MISSING');
    issues.push(
      warning(
        'ADAPTER_DIALECT_MISSING',
        'preflight',
        indexed.path,
        { ...indexed.scope, fieldId: pricingOnlyFieldId },
        `field "${pricingOnlyFieldId}" is pricingOnly, so this binding has no exact execution mapping yet`
      )
    );
  }

  return issues;
}

/* ------------------------------------------------------------------ *
 * 阶段 8:计价矩阵
 * ------------------------------------------------------------------ */

function runPricingMatrix(
  indexed: IndexedBinding,
  analysis: BindingAnalysis
): DefinitionCompileIssue[] {
  const tool = indexed.tool;
  if (!tool) return [];

  const unsupported = (message: string): DefinitionCompileIssue => {
    analysis.reasons.add('PRICING_RULE_UNSUPPORTED');
    return warning(
      'PRICING_RULE_UNSUPPORTED',
      'preflight',
      indexed.path,
      indexed.scope,
      message
    );
  };

  if (indexed.rules.length === 0) {
    return [
      unsupported(
        `no pricing rule covers model "${indexed.model.canonicalModelId}" on tool "${indexed.binding.toolId}"`
      ),
    ];
  }

  const versions = [...new Set(indexed.rules.map((rule) => rule.pricingVersion))].sort();
  if (versions.length > 1) {
    /*
     * 一个绑定只能有一个 pricingVersion:那正是客户端与内核都要传的那一个。
     * 混着两版的话,同一组参数在两处会挑到不同的规则 —— 用户看到 350、账上
     * 扣了 400,而两边的代码都"没错"。
     */
    return [
      unsupported(
        `pricing rules disagree on pricingVersion (${versions.join(', ')})`
      ),
    ];
  }
  const pricingVersion = versions[0];

  const axes = matrixAxes(indexed, tool);
  const states = enumerateStates(tool.defaults, axes);

  const failures = new Map<string, DefinitionCompileIssue>();
  for (const state of states) {
    if (!isStateReachable(axes, tool, state)) continue;

    const capability = capabilityFor(indexed, state);
    if (capability === undefined) {
      /*
       * 一组用户真摆得出来、却没有任何能力规则认领的取值。以前这里是
       * `continue` —— 于是「这个组合根本提交不了」被当成「这个组合不用配价」
       * 悄悄咽掉了,而用户点下去只会看到一个没有归因的失败。
       */
      const key = 'CAPABILITY_UNCOVERED';
      if (failures.has(key)) continue;
      failures.set(
        key,
        unsupported(
          `no capability rule covers the reachable state ${JSON.stringify(stateDigest(axes, state))}`
        )
      );
      continue;
    }

    const dimensions: Record<string, DefinitionScalar> = {};
    for (const dimension of indexed.binding.pricingDimensions) {
      if (dimension.fieldId === undefined) continue;
      const value = dimensionValueOf(state[dimension.fieldId]);
      if (value === undefined) continue;
      dimensions[dimension.dimensionId] = value;
    }

    const quote = evaluatePricing(indexed.rules, {
      modelId: indexed.model.canonicalModelId,
      toolId: indexed.binding.toolId,
      capability,
      pricingVersion,
      dimensions,
    });
    if (quote.ok) continue;

    // 同一种错只报一条:八个组合报八条一模一样的话,真正有用的信息会被淹掉。
    const key = `${quote.error.code}:${quote.error.dimension ?? ''}`;
    if (failures.has(key)) continue;
    failures.set(
      key,
      unsupported(
        `${quote.error.code}${quote.error.dimension ? ` on dimension "${quote.error.dimension}"` : ''} for capability "${capability}" at ${JSON.stringify(dimensions)}`
      )
    );
  }

  return [...failures.values()];
}

/**
 * 枚举轴 = 计价维度字段 **+ 它们的条件闭包 + 能力路由条件引用到的字段**。
 *
 * 只拿计价维度当轴、其余钉在默认值上,会让两类洞静默消失:
 * ① 「1080p 只在 detail 模式下可选」——`mode` 钉在 fast,于是 1080p 那一格被
 *   判成永远到不了,少配一条价编出来是绿的;
 * ② 「有参考图就走 i2i」——参考图字段钉在空数组,于是 i2i 那条车道**整条**
 *   没被试算过,而它恰恰是另一套价钱。
 * 两者的共同点是:被钉住的那个字段用户随手就能改。所以把门也拉进轴里,
 * 沿 `visibleWhen` / `enabledWhen` / 档位级 `enabledWhen` 递归取闭包。
 *
 * 取值:有有限档位的取档位,没有的(媒体/自由文本)取 `probeDomain` 的探针
 * (空 / 非空各一个)—— 能力路由看的是条数,两个探针就够翻面。
 * 组合数仍受 `enumerateStates` 的 256 上限约束,越界退化成逐轴扫描。
 */
function matrixAxes(
  indexed: IndexedBinding,
  tool: NonNullable<IndexedBinding['tool']>
): Array<{ fieldId: string; values: DefinitionValue[] }> {
  const closure = new Set<string>();
  const queue: string[] = [];
  const enqueue = (fieldId: string): void => {
    if (closure.has(fieldId)) return;
    closure.add(fieldId);
    queue.push(fieldId);
  };

  for (const dimension of indexed.binding.pricingDimensions) {
    if (dimension.fieldId !== undefined) enqueue(dimension.fieldId);
  }
  for (const rule of indexed.binding.capabilityRules) {
    if (!rule.when) continue;
    for (const fieldId of collectConditionFieldIds(rule.when)) enqueue(fieldId);
  }

  while (queue.length > 0) {
    const fieldId = queue.shift() as string;
    const entry = tool.fields.get(fieldId);
    if (!entry) continue;
    for (const referenced of collectFieldConditionRefs(entry.field))
      enqueue(referenced);
  }

  // 按字段声明顺序出轴:枚举顺序决定「先撞上哪个洞」,不能取决于 Set 的插入序。
  const axes: Array<{ fieldId: string; values: DefinitionValue[] }> = [];
  for (const [fieldId, entry] of tool.fields) {
    if (!closure.has(fieldId)) continue;
    const values = fieldDomain(entry.field) ?? probeDomain(entry.field);
    if (values.length > 0) axes.push({ fieldId, values });
  }
  return axes;
}

/** 这组取值用户真摆得出来吗(字段可见、可用,选中的档位没被禁掉)。 */
function isStateReachable(
  axes: ReadonlyArray<{ fieldId: string; values: DefinitionValue[] }>,
  tool: NonNullable<IndexedBinding['tool']>,
  state: Readonly<Record<string, DefinitionValue>>
): boolean {
  for (const axis of axes) {
    const entry = tool.fields.get(axis.fieldId);
    if (!entry) continue;
    if (!fieldStateReachable(entry.field, state)) return false;
  }
  return true;
}

/** 报错信息里只带**枚举轴上**的取值 —— 整个默认状态会把真正的线索淹掉。 */
function stateDigest(
  axes: ReadonlyArray<{ fieldId: string; values: DefinitionValue[] }>,
  state: Readonly<Record<string, DefinitionValue>>
): Record<string, DefinitionValue> {
  const digest: Record<string, DefinitionValue> = {};
  for (const axis of axes) digest[axis.fieldId] = state[axis.fieldId];
  return digest;
}

/** 首条匹配即命中 —— 与契约里 `capabilityRules` 的语义一致。 */
function capabilityFor(
  indexed: IndexedBinding,
  state: Readonly<Record<string, DefinitionValue>>
): string | undefined {
  for (const rule of indexed.binding.capabilityRules) {
    if (conditionHolds(rule.when, state)) return rule.capability;
  }
  return undefined;
}
