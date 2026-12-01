/**
 * 编译流水线的第四个阶段:**link** —— 跨对象的连线。
 *
 * 前三个阶段只看「一个对象自己对不对」;这里看的是**引用**:条件引用的字段在
 * 不在、条件之间有没有成环、每个露出的字段有没有归宿(进命令还是进计价)、
 * 表单 id 会不会撞、选择器指向的模型是不是真绑在这个工具上、上一版的模型 id
 * 有没有人认领。
 *
 * 这一层的问题仍然一律 `severity:'error'`:引用断了不是「运行时接不住」,是
 * 定义自己前后矛盾。
 */
import {
  collectConditionFieldIds,
} from '@/shared/definitions/condition-expression';
import type { ConditionExpr } from '@/shared/contracts/tool-definition';

import {
  STRUCTURAL_FIELD_KINDS,
  collectExpressionRefs,
  collectRuleDimensions,
  conditionSatisfiable,
  describeImpossibleLeaves,
  error,
  reachableFrom,
  type IndexedBinding,
  type IndexedTool,
  type NormalizedProgram,
} from './program';
import type {
  DefinitionCompileIssue,
  DefinitionIdentitySnapshot,
  DefinitionRuntimeTarget,
} from './types';

/* ------------------------------------------------------------------ *
 * 阶段 4:link
 * ------------------------------------------------------------------ */

export function linkDefinitionBundle(
  program: NormalizedProgram,
  target: DefinitionRuntimeTarget,
  previousIdentity?: DefinitionIdentitySnapshot
): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];

  for (const indexed of program.tools) {
    issues.push(...linkTool(program, indexed, target));
  }
  for (const binding of program.bindings) {
    issues.push(...linkBinding(binding));
  }
  issues.push(...linkFormIds(program));
  issues.push(...linkPreviousIdentity(program, previousIdentity));

  return issues;
}

function linkTool(
  program: NormalizedProgram,
  indexed: IndexedTool,
  target: DefinitionRuntimeTarget
): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];
  const tool = indexed.tool;
  const toolScope = { toolId: tool.toolId };

  /* ---- 条件引用 + 依赖图 ---- */
  const edges = new Map<string, Set<string>>();
  for (const [fieldId, entry] of indexed.fields) {
    const referenced = new Set<string>();
    const conditions: Array<{ condition: ConditionExpr; path: string }> = [];
    if (entry.field.visibleWhen)
      conditions.push({
        condition: entry.field.visibleWhen,
        path: `${entry.path}/visibleWhen`,
      });
    if (entry.field.enabledWhen)
      conditions.push({
        condition: entry.field.enabledWhen,
        path: `${entry.path}/enabledWhen`,
      });
    if (entry.field.kind === 'choice') {
      entry.field.options.forEach((option, optionIndex) => {
        if (option.enabledWhen)
          conditions.push({
            condition: option.enabledWhen,
            path: `${entry.path}/options/${optionIndex}/enabledWhen`,
          });
      });
    }

    for (const { condition, path } of conditions) {
      for (const referencedId of collectConditionFieldIds(condition)) {
        referenced.add(referencedId);
        if (!indexed.fields.has(referencedId)) {
          issues.push(
            error(
              'DEF_UNKNOWN_CONDITION_REF',
              'link',
              path,
              { toolId: tool.toolId, fieldId },
              `condition references field "${referencedId}", which tool "${tool.toolId}" does not declare`
            )
          );
        }
      }
    }
    edges.set(fieldId, referenced);
  }

  /* ---- 条件环 ---- */
  const cyclic = new Set<string>();
  const reachable = new Map<string, Set<string>>();
  for (const fieldId of indexed.fields.keys()) {
    reachable.set(fieldId, reachableFrom(fieldId, edges));
  }
  for (const [fieldId, targets] of reachable) {
    if (targets.has(fieldId)) cyclic.add(fieldId);
  }
  for (const fieldId of cyclic) {
    const entry = indexed.fields.get(fieldId);
    if (!entry) continue;
    const members = [...cyclic]
      .filter(
        (candidate) =>
          candidate === fieldId ||
          (reachable.get(fieldId)?.has(candidate) === true &&
            reachable.get(candidate)?.has(fieldId) === true)
      )
      .sort();
    issues.push(
      error(
        'DEF_CONDITION_CYCLE',
        'link',
        entry.path,
        { toolId: tool.toolId, fieldId },
        `condition cycle across ${members.join(', ')}`
      )
    );
  }

  /* ---- 可达性:永远显示不出来的字段 ---- */
  for (const [fieldId, entry] of indexed.fields) {
    if (cyclic.has(fieldId)) continue;
    for (const key of ['visibleWhen', 'enabledWhen'] as const) {
      const condition = entry.field[key];
      if (!condition) continue;
      if (
        [...collectConditionFieldIds(condition)].some(
          (referencedId) => !indexed.fields.has(referencedId)
        )
      )
        continue;
      if (conditionSatisfiable(condition, indexed)) continue;
      issues.push(
        error(
          'DEF_UNKNOWN_CONDITION_REF',
          'link',
          `${entry.path}/${key}`,
          { toolId: tool.toolId, fieldId },
          `${key} can never be true${describeImpossibleLeaves(condition, indexed)}`
        )
      );
    }

    if (entry.field.kind === 'choice') {
      entry.field.options.forEach((option, optionIndex) => {
        if (!option.enabledWhen) return;
        if (
          [...collectConditionFieldIds(option.enabledWhen)].some(
            (referencedId) => !indexed.fields.has(referencedId)
          )
        )
          return;
        if (conditionSatisfiable(option.enabledWhen, indexed)) return;
        issues.push(
          error(
            'DEF_UNKNOWN_CONDITION_REF',
            'link',
            `${entry.path}/options/${optionIndex}/enabledWhen`,
            { toolId: tool.toolId, fieldId },
            `option "${option.id}" can never be enabled${describeImpossibleLeaves(option.enabledWhen, indexed)}`
          )
        );
      });
    }

  }

  /* ---- 渲染器降级件(与可达性无关,cyclic 字段也要查) ---- */
  for (const [fieldId, entry] of indexed.fields) {
    const field = entry.field;
    if (target.clientRendererKeys.includes(field.rendererKey)) continue;
    if (target.serverFallbackRendererKeys.includes(field.fallbackRendererKey))
      continue;
    issues.push(
      error(
        'DEF_CLIENT_SERVER_DRIFT',
        'link',
        `${entry.path}/fallbackRendererKey`,
        { toolId: tool.toolId, fieldId },
        `renderer "${field.rendererKey}" is not in the runtime target and its fallback "${field.fallbackRendererKey}" is not registered either`,
        'register the renderer on the client or point fallbackRendererKey at a registered server renderer'
      )
    );
  }

  /* ---- 布局引用 ---- */
  tool.layout.sections.forEach((section, sectionIndex) => {
    section.fieldIds.forEach((fieldId, position) => {
      if (indexed.fields.has(fieldId)) return;
      issues.push(
        error(
          'DEF_CLIENT_SERVER_DRIFT',
          'link',
          `${indexed.path}/layout/sections/${sectionIndex}/fieldIds/${position}`,
          { toolId: tool.toolId, fieldId },
          `layout section "${section.id}" places undeclared field "${fieldId}"`
        )
      );
    });
  });

  /* ---- 选择器 ---- */
  const boundModelIds = program.bundle.models
    .filter((model) =>
      model.bindings.some((binding) => binding.toolId === tool.toolId)
    )
    .map((model) => model.canonicalModelId);

  if (boundModelIds.length === 0) {
    issues.push(
      error(
        'REF_SELECTOR_INCOMPLETE',
        'link',
        `${indexed.path}/selector`,
        toolScope,
        `tool "${tool.toolId}" has no bound model`
      )
    );
  } else if (!boundModelIds.includes(tool.selector.defaultModelRef)) {
    issues.push(
      error(
        'REF_SELECTOR_INCOMPLETE',
        'link',
        `${indexed.path}/selector/defaultModelRef`,
        toolScope,
        `default model "${tool.selector.defaultModelRef}" is not bound to tool "${tool.toolId}"`
      )
    );
  }

  const modelIds = new Set(
    program.bundle.models.map((model) => model.canonicalModelId)
  );
  tool.selector.virtualModels.forEach((virtual, position) => {
    if (!modelIds.has(virtual)) return;
    issues.push(
      error(
        'REF_SELECTOR_INCOMPLETE',
        'link',
        `${indexed.path}/selector/virtualModels/${position}`,
        toolScope,
        `virtual model "${virtual}" collides with a real model id`
      )
    );
  });

  for (const [fieldId, entry] of indexed.fields) {
    if (entry.field.kind !== 'model-selector') continue;
    if (entry.field.defaultValue === tool.selector.defaultModelRef) continue;
    issues.push(
      error(
        'REF_SELECTOR_INCOMPLETE',
        'link',
        `${entry.path}/defaultValue`,
        { toolId: tool.toolId, fieldId },
        `model selector defaults to "${entry.field.defaultValue}" while the selector defaults to "${tool.selector.defaultModelRef}"`
      )
    );
  }

  return issues;
}

function linkBinding(indexed: IndexedBinding): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];
  const { binding, tool, path, scope } = indexed;

  if (!tool) {
    return [
      error(
        'DEF_CLIENT_SERVER_DRIFT',
        'link',
        `${path}/toolId`,
        scope,
        `binding targets tool "${binding.toolId}", which the bundle does not declare`
      ),
    ];
  }

  /* ---- fieldIds 必须都是这个工具声明过的字段 ---- */
  const exposed = new Set<string>();
  binding.fieldIds.forEach((fieldId, position) => {
    if (!tool.fields.has(fieldId)) {
      issues.push(
        error(
          'DEF_CLIENT_SERVER_DRIFT',
          'link',
          `${path}/fieldIds/${position}`,
          { ...scope, fieldId },
          `binding exposes field "${fieldId}", which tool "${binding.toolId}" does not declare`
        )
      );
      return;
    }
    exposed.add(fieldId);
  });

  /* ---- 中立命令的取参表达式 ---- */
  const consumed = new Set<string>();
  binding.command.bindings.forEach((commandBinding, commandIndex) => {
    const refs = collectExpressionRefs(
      commandBinding.expression,
      `${path}/command/bindings/${commandIndex}/expression`
    );
    for (const ref of refs) {
      const declared = tool.fields.get(ref.fieldId);
      if (!declared) {
        issues.push(
          error(
            'DEF_UNKNOWN_CONDITION_REF',
            'link',
            ref.path,
            { ...scope, fieldId: ref.fieldId },
            `command expression references field "${ref.fieldId}", which tool "${binding.toolId}" does not declare`
          )
        );
        continue;
      }
      if (!exposed.has(ref.fieldId)) {
        issues.push(
          error(
            'DEF_CLIENT_SERVER_DRIFT',
            'link',
            ref.path,
            { ...scope, fieldId: ref.fieldId },
            `command expression reaches field "${ref.fieldId}", which this binding does not expose`
          )
        );
        continue;
      }
      if (declared.field.pricingOnly) {
        issues.push(
          error(
            'DEF_CLIENT_SERVER_DRIFT',
            'link',
            ref.path,
            { ...scope, fieldId: ref.fieldId },
            `field "${ref.fieldId}" is pricingOnly and must not reach the neutral command`
          )
        );
        continue;
      }
      consumed.add(ref.fieldId);
    }
  });

  /* ---- 能力路由条件 ---- */
  binding.capabilityRules.forEach((rule, ruleIndex) => {
    if (!rule.when) return;
    for (const fieldId of collectConditionFieldIds(rule.when)) {
      if (!tool.fields.has(fieldId)) {
        issues.push(
          error(
            'DEF_UNKNOWN_CONDITION_REF',
            'link',
            `${path}/capabilityRules/${ruleIndex}/when`,
            { ...scope, fieldId },
            `capability rule references field "${fieldId}", which tool "${binding.toolId}" does not declare`
          )
        );
      } else if (!exposed.has(fieldId)) {
        issues.push(
          error(
            'DEF_CLIENT_SERVER_DRIFT',
            'link',
            `${path}/capabilityRules/${ruleIndex}/when`,
            { ...scope, fieldId },
            `capability rule reaches field "${fieldId}", which this binding does not expose`
          )
        );
      }
    }
  });

  /* ---- 计价维度 ---- */
  const pricedFieldIds = new Set<string>();
  binding.pricingDimensions.forEach((dimension, dimensionIndex) => {
    const dimensionPath = `${path}/pricingDimensions/${dimensionIndex}`;
    if (dimension.fieldId === undefined) {
      issues.push(
        error(
          'DEF_PARAM_UNBOUND',
          'link',
          dimensionPath,
          scope,
          `pricing dimension "${dimension.dimensionId}" names no field source`,
          'every pricing dimension must read from a declared field so the shadow quote and the kernel see the same input'
        )
      );
      return;
    }
    const declared = tool.fields.get(dimension.fieldId);
    if (!declared) {
      issues.push(
        error(
          'DEF_PARAM_UNBOUND',
          'link',
          dimensionPath,
          { ...scope, fieldId: dimension.fieldId },
          `pricing dimension "${dimension.dimensionId}" reads field "${dimension.fieldId}", which tool "${binding.toolId}" does not declare`
        )
      );
      return;
    }
    if (!exposed.has(dimension.fieldId)) {
      issues.push(
        error(
          'DEF_CLIENT_SERVER_DRIFT',
          'link',
          dimensionPath,
          { ...scope, fieldId: dimension.fieldId },
          `pricing dimension "${dimension.dimensionId}" reads field "${dimension.fieldId}", which this binding does not expose`
        )
      );
      return;
    }
    pricedFieldIds.add(dimension.fieldId);
  });

  /* ---- 每个交互字段都要有归宿 ---- */
  const consumedDimensions = new Set<string>();
  for (const rule of indexed.rules)
    for (const dimension of collectRuleDimensions(rule))
      consumedDimensions.add(dimension);

  binding.fieldIds.forEach((fieldId, position) => {
    const declared = tool.fields.get(fieldId);
    if (!declared) return;
    const field = declared.field;
    if (STRUCTURAL_FIELD_KINDS.has(field.kind)) return;

    if (field.pricingOnly) {
      const dimension = binding.pricingDimensions.find(
        (candidate) => candidate.fieldId === fieldId
      );
      if (dimension && consumedDimensions.has(dimension.dimensionId)) return;
      issues.push(
        error(
          'DEF_PARAM_UNBOUND',
          'link',
          `${path}/fieldIds/${position}`,
          { ...scope, fieldId },
          `field "${fieldId}" is pricingOnly but no pricing rule of this binding consumes its dimension`
        )
      );
      return;
    }

    if (consumed.has(fieldId) || pricedFieldIds.has(fieldId)) return;
    issues.push(
      error(
        'DEF_PARAM_UNBOUND',
        'link',
        `${path}/fieldIds/${position}`,
        { ...scope, fieldId },
        `field "${fieldId}" is exposed but no command expression consumes it`,
        'bind it to a provider parameter, mark it pricingOnly, or drop it from fieldIds'
      )
    );
  });

  return issues;
}

/** `${toolId}:${canonicalModelId}` 是表单 id —— 两个绑定撞上就没人分得清谁是谁。 */
function linkFormIds(program: NormalizedProgram): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];
  const seen = new Set<string>();

  for (const indexed of program.bindings) {
    const formId = `${indexed.binding.toolId}:${indexed.model.canonicalModelId}`;
    if (seen.has(formId)) {
      issues.push(
        error(
          'FORM_ID_COLLISION',
          'link',
          indexed.path,
          indexed.scope,
          `binding collides on form id "${formId}"`
        )
      );
      continue;
    }
    seen.add(formId);
  }
  return issues;
}

/** 上一版有、这一版没有的模型 id:必须有活着的模型认领它,否则外链会打死。 */
function linkPreviousIdentity(
  program: NormalizedProgram,
  previousIdentity?: DefinitionIdentitySnapshot
): DefinitionCompileIssue[] {
  if (!previousIdentity) return [];

  const current = new Set(
    program.bundle.models.map((model) => model.canonicalModelId)
  );
  const claimed = new Set<string>();
  for (const model of program.bundle.models)
    for (const slug of model.referenceSlugs) claimed.add(slug);

  return previousIdentity.modelIds
    .filter((modelId) => !current.has(modelId) && !claimed.has(modelId))
    .map((modelId) =>
      error(
        'ROUTE_DEEPLINK_MISSING',
        'link',
        '/models',
        { canonicalModelId: modelId },
        `model "${modelId}" left the bundle without a compatibility mapping`,
        'keep the old id in referenceSlugs of the model that replaces it'
      )
    );
}
