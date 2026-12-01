/**
 * 编译流水线的前三个阶段:**parse → validate → normalize**。
 *
 * 分界线是「需要看多远」:
 * - `parse` 只看形状(zod),错在这里就没有可编译的 bundle,后面全免谈;
 * - `validate` 只看**一个对象自己**(id 重不重、默认值在不在范围里);
 * - `normalize` 先把「默认状态」解出来,再回头查这个状态自己合不合法
 *   (默认档在默认状态下被禁掉 = 面板一打开就没有合法值)。
 *
 * 跨对象的连线在 `./link`。这三个阶段的问题一律 `severity:'error'` —— 它们是
 * **定义写坏了**,不是运行时接不住。写坏的定义不发产物:半份产物会被下游当成
 * 能用的东西。
 *
 * 全程无 IO、无时钟、无随机数。错误是**返回值**,不是异常 —— 一份定义里通常
 * 不止一个毛病,抛在第一个上会让人来回编译十次才修完。
 */
import {
  DefinitionBundleSchema,
  type DefinitionBundle,
  type FieldDefinition,
  type ModelDefinition,
  type ModelToolBinding,
  type ToolDefinition,
} from '@/shared/contracts/tool-definition';

import { stripUndefined } from './canonical-json';
import {
  conditionHolds,
  defaultStateOf,
  duplicates,
  error,
  pointerOf,
  scopeOf,
  type IndexedBinding,
  type IndexedField,
  type IndexedTool,
  type NormalizedProgram,
} from './program';
import type { DefinitionCompileIssue } from './types';

/* ------------------------------------------------------------------ *
 * 阶段 1:parse
 * ------------------------------------------------------------------ */

export type ParseOutcome =
  | { ok: true; bundle: DefinitionBundle }
  | { ok: false; issues: DefinitionCompileIssue[] };

export function parseDefinitionBundle(source: unknown): ParseOutcome {
  const parsed = DefinitionBundleSchema.safeParse(source);
  if (parsed.success) return { ok: true, bundle: stripUndefined(parsed.data) };

  return {
    ok: false,
    issues: parsed.error.issues.map((zodIssue) =>
      error(
        'DEF_PARSE_INVALID',
        'parse',
        pointerOf(zodIssue.path),
        {},
        zodIssue.message
      )
    ),
  };
}

/* ------------------------------------------------------------------ *
 * 阶段 2+3:validate / normalize
 * ------------------------------------------------------------------ */

export function validateDefinitionBundle(bundle: DefinitionBundle): {
  program: NormalizedProgram;
  issues: DefinitionCompileIssue[];
} {
  const issues: DefinitionCompileIssue[] = [];

  for (const duplicate of duplicates(bundle.tools, (tool) => tool.toolId)) {
    issues.push(
      error(
        'DEF_DUPLICATE_ID',
        'validate',
        `/tools/${duplicate.index}/toolId`,
        { toolId: duplicate.key },
        `duplicate tool id "${duplicate.key}"`
      )
    );
  }
  for (const duplicate of duplicates(
    bundle.models,
    (model) => model.canonicalModelId
  )) {
    issues.push(
      error(
        'DEF_DUPLICATE_ID',
        'validate',
        `/models/${duplicate.index}/canonicalModelId`,
        { canonicalModelId: duplicate.key },
        `duplicate model id "${duplicate.key}"`
      )
    );
  }
  for (const duplicate of duplicates(
    bundle.pricingRules,
    (rule) => rule.ruleId
  )) {
    const rule = bundle.pricingRules[duplicate.index];
    issues.push(
      error(
        'DEF_DUPLICATE_ID',
        'validate',
        `/pricingRules/${duplicate.index}/ruleId`,
        { toolId: rule.toolId, canonicalModelId: rule.modelId },
        `duplicate pricing rule id "${duplicate.key}"`
      )
    );
  }

  // 绑定 id 是全局唯一的:它是产物里三张名单(public/shadow/audit)的主键。
  const allBindings: Array<{
    model: ModelDefinition;
    modelIndex: number;
    binding: ModelToolBinding;
    bindingIndex: number;
  }> = [];
  bundle.models.forEach((model, modelIndex) => {
    model.bindings.forEach((binding, bindingIndex) => {
      allBindings.push({ model, modelIndex, binding, bindingIndex });
    });
  });
  for (const duplicate of duplicates(
    allBindings,
    (entry) => entry.binding.bindingId
  )) {
    const entry = allBindings[duplicate.index];
    issues.push(
      error(
        'DEF_DUPLICATE_ID',
        'validate',
        `/models/${entry.modelIndex}/bindings/${entry.bindingIndex}/bindingId`,
        {
          toolId: entry.binding.toolId,
          canonicalModelId: entry.model.canonicalModelId,
          bindingId: duplicate.key,
        },
        `duplicate binding id "${duplicate.key}"`
      )
    );
  }

  const tools: IndexedTool[] = bundle.tools.map((tool, index) => {
    const toolPath = `/tools/${index}`;
    const fields = new Map<string, IndexedField>();

    tool.fields.forEach((field, fieldIndex) => {
      const fieldPath = `${toolPath}/fields/${fieldIndex}`;
      if (fields.has(field.id)) {
        issues.push(
          error(
            'DEF_DUPLICATE_ID',
            'validate',
            `${fieldPath}/id`,
            { toolId: tool.toolId, fieldId: field.id },
            `duplicate field id "${field.id}" in tool "${tool.toolId}"`
          )
        );
      } else {
        fields.set(field.id, { field, index: fieldIndex, path: fieldPath });
      }
      issues.push(...validateField(tool, field, fieldPath));
    });

    return {
      tool,
      index,
      path: toolPath,
      fields,
      defaults: defaultStateOf(tool),
    };
  });

  // 归一:默认状态解出来之后,回头查这个状态自己合不合法。
  for (const indexed of tools) {
    for (const field of indexed.tool.fields) {
      const entry = indexed.fields.get(field.id);
      if (!entry || entry.field !== field) continue;
      issues.push(...validateDefaultState(indexed, entry));
    }
  }

  const toolsById = new Map(tools.map((entry) => [entry.tool.toolId, entry]));
  const bindings: IndexedBinding[] = allBindings.map((entry) => {
    const capabilities: string[] = [];
    for (const rule of entry.binding.capabilityRules) {
      if (!capabilities.includes(rule.capability))
        capabilities.push(rule.capability);
    }
    return {
      binding: entry.binding,
      bindingIndex: entry.bindingIndex,
      model: entry.model,
      modelIndex: entry.modelIndex,
      tool: toolsById.get(entry.binding.toolId),
      path: `/models/${entry.modelIndex}/bindings/${entry.bindingIndex}`,
      scope: scopeOf({
        toolId: entry.binding.toolId,
        canonicalModelId: entry.model.canonicalModelId,
        bindingId: entry.binding.bindingId,
      }),
      capabilities,
      rules: bundle.pricingRules.filter(
        (rule) =>
          rule.modelId === entry.model.canonicalModelId &&
          rule.toolId === entry.binding.toolId &&
          capabilities.includes(rule.capability)
      ),
    };
  });

  return { program: { bundle, tools, bindings }, issues };
}

/** 单个字段自己的默认值/范围闸(不看别的字段)。 */
function validateField(
  tool: ToolDefinition,
  field: FieldDefinition,
  path: string
): DefinitionCompileIssue[] {
  const issues: DefinitionCompileIssue[] = [];
  const scope = { toolId: tool.toolId, fieldId: field.id };
  const invalid = (suffix: string, message: string): void => {
    issues.push(
      error('DEF_INVALID_DEFAULT', 'validate', `${path}/${suffix}`, scope, message)
    );
  };

  switch (field.kind) {
    case 'prompt': {
      if (field.minLength > field.maxLength)
        invalid(
          'maxLength',
          `maxLength ${field.maxLength} is below minLength ${field.minLength}`
        );
      /*
       * **只比上限**。`defaultValue` 是输入框的**初值**,不是一次提交;
       * `minLength` 是**提交时**的要求(表单 reducer 与内核受理各闸一道)。
       * 把初值也拿去比下限的话,每一个「必填」的输入框都被迫带上一句我们替
       * 用户写好的话 —— 用户没写过的提示词就这么被当成他的输入送出去了,
       */
      const length = field.defaultValue.length;
      if (length > field.maxLength)
        invalid(
          'defaultValue',
          `default of ${length} characters exceeds maxLength ${field.maxLength}`
        );
      return issues;
    }

    case 'number': {
      if (field.min > field.max)
        invalid('max', `max ${field.max} is below min ${field.min}`);
      if (field.step <= 0) invalid('step', `step must be positive`);
      if (field.defaultValue < field.min || field.defaultValue > field.max)
        invalid(
          'defaultValue',
          `default ${field.defaultValue} is outside [${field.min}, ${field.max}]`
        );
      else if (
        field.step > 0 &&
        (field.defaultValue - field.min) % field.step !== 0
      )
        invalid(
          'defaultValue',
          `default ${field.defaultValue} is off the declared step of ${field.step}`
        );
      return issues;
    }

    case 'choice':
    case 'mode-tabs': {
      for (const duplicate of duplicates(field.options, (option) => option.id)) {
        issues.push(
          error(
            'DEF_DUPLICATE_ID',
            'validate',
            `${path}/options/${duplicate.index}/id`,
            scope,
            `duplicate option id "${duplicate.key}" in field "${field.id}"`
          )
        );
      }
      const values = field.options.map((option) => option.value);
      if (!values.some((value) => value === field.defaultValue))
        invalid(
          'defaultValue',
          `default ${JSON.stringify(field.defaultValue)} is not one of the declared options`
        );
      return issues;
    }

    case 'media': {
      if (field.minItems > field.maxItems)
        invalid(
          'maxItems',
          `maxItems ${field.maxItems} is below minItems ${field.minItems}`
        );
      if (field.defaultValue.length > field.maxItems)
        invalid(
          'defaultValue',
          `default carries ${field.defaultValue.length} items, above maxItems ${field.maxItems}`
        );
      return issues;
    }

    default:
      return issues;
  }
}

/** 默认状态下的档位可用性 —— 「面板一打开就没有合法值」必须在编译期抓住。 */
function validateDefaultState(
  indexed: IndexedTool,
  entry: IndexedField
): DefinitionCompileIssue[] {
  const field = entry.field;
  if (field.kind !== 'choice') return [];

  const scope = { toolId: indexed.tool.toolId, fieldId: field.id };
  const issues: DefinitionCompileIssue[] = [];
  const enabled = field.options.filter((option) =>
    conditionHolds(option.enabledWhen, indexed.defaults)
  );

  if (enabled.length === 0) {
    issues.push(
      error(
        'DEF_INVALID_DEFAULT',
        'normalize',
        `${entry.path}/options`,
        scope,
        `no option of "${field.id}" is enabled in the default state`
      )
    );
    return issues;
  }

  const chosen = field.options.find(
    (option) => option.value === field.defaultValue
  );
  // 默认值不在档位里已经由 `validateField` 报过了,这里只管「在,但被禁掉」。
  if (chosen !== undefined && !conditionHolds(chosen.enabledWhen, indexed.defaults)) {
    issues.push(
      error(
        'DEF_INVALID_DEFAULT',
        'normalize',
        `${entry.path}/defaultValue`,
        scope,
        `default option "${chosen.id}" is disabled in the default state`
      )
    );
  }
  return issues;
}
