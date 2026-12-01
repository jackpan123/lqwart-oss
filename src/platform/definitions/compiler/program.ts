/**
 * 编译器的**共用底座**:索引形状、默认状态、取值域、表达式遍历、issue 构造。
 *
 * 单独一个文件的理由是**扇出**:`validate`(前三个阶段)、`link`(第四个阶段)
 * 与 `compatibility`(后三个阶段)都要用这些东西。塞在其中任何一个里,另外两个
 * 就得反向 import 一个阶段模块 —— 「谁依赖谁」立刻说不清,而这份代码的全部价值
 * 就在于阶段是**有序**的。
 *
 * 这里没有一条业务判断:它只回答「这份定义里有什么」和「在某组取值下会怎样」,
 * 「那算不算错」由阶段模块决定。
 */
import type {
  PricingPredicate,
  PricingRule,
} from '@/shared/contracts/pricing-rule';
import type {
  ConditionExpr,
  DefinitionBundle,
  DefinitionScalar,
  DefinitionValue,
  FieldDefinition,
  ModelDefinition,
  ModelToolBinding,
  ParamExpression,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';
import {
  collectConditionFieldIds,
  evaluateCondition,
} from '@/shared/definitions/condition-expression';

import type {
  DefinitionCompileIssue,
  DefinitionCompileIssueCode,
  DefinitionCompileIssueScope,
  DefinitionCompilePhase,
} from './types';

export const STRUCTURAL_FIELD_KINDS: ReadonlySet<FieldDefinition['kind']> = new Set([
  'model-selector',
  'mode-tabs',
]);

/**
 * 数值轴最多取这么多个采样点,再多就只取 min/default/max。
 *
 * 刻意与 `enumerateStates` 的 256 组上限取同一个数:这样**单根**数值轴仍能被
 * 逐格枚举(1..256 张图不会被抽成三个点),而只要再加一根轴就必然越过上限、
 * 落到「每根轴各扫一遍」的退化枚举上 —— 那正是想要的取舍:轴少时穷举,轴多时
 * 保证成本有界。取 64 的话,一个 min=1/max=100 的张数字段会被抽成 {1,1,100},
 * 中间那些真会被用户选到的档位就再也没被试算过。
 */
const MAX_NUMBER_DOMAIN = 256;

export const escapePointerSegment = (segment: string): string =>
  segment.replace(/~/g, '~0').replace(/\//g, '~1');

export const pointerOf = (segments: readonly PropertyKey[]): string =>
  segments.map((segment) => `/${escapePointerSegment(String(segment))}`).join('');

export function scopeOf(parts: DefinitionCompileIssueScope): DefinitionCompileIssueScope {
  const scope: DefinitionCompileIssueScope = {};
  if (parts.toolId !== undefined) scope.toolId = parts.toolId;
  if (parts.canonicalModelId !== undefined)
    scope.canonicalModelId = parts.canonicalModelId;
  if (parts.bindingId !== undefined) scope.bindingId = parts.bindingId;
  if (parts.fieldId !== undefined) scope.fieldId = parts.fieldId;
  return scope;
}

export function issue(
  code: DefinitionCompileIssueCode,
  severity: DefinitionCompileIssue['severity'],
  phase: DefinitionCompilePhase,
  path: string,
  scope: DefinitionCompileIssueScope,
  message: string,
  remediation?: string
): DefinitionCompileIssue {
  const built: DefinitionCompileIssue = {
    code,
    severity,
    phase,
    path,
    scope: scopeOf(scope),
    message,
  };
  if (remediation !== undefined) built.remediation = remediation;
  return built;
}

export const error = (
  code: DefinitionCompileIssueCode,
  phase: DefinitionCompilePhase,
  path: string,
  scope: DefinitionCompileIssueScope,
  message: string,
  remediation?: string
): DefinitionCompileIssue =>
  issue(code, 'error', phase, path, scope, message, remediation);

export function duplicates<T>(
  items: readonly T[],
  key: (item: T) => string
): Array<{ index: number; key: string }> {
  const seen = new Set<string>();
  const found: Array<{ index: number; key: string }> = [];
  items.forEach((item, index) => {
    const id = key(item);
    if (seen.has(id)) found.push({ index, key: id });
    else seen.add(id);
  });
  return found;
}

/* ------------------------------------------------------------------ *
 * 索引(归一阶段的产物,后面三个阶段都吃它)
 * ------------------------------------------------------------------ */

export interface IndexedField {
  field: FieldDefinition;
  index: number;
  path: string;
}

export interface IndexedTool {
  tool: ToolDefinition;
  index: number;
  path: string;
  fields: Map<string, IndexedField>;
  /** 全部字段在「什么都没动过」时的取值。条件求值与计价矩阵的基线状态。 */
  defaults: Record<string, DefinitionValue>;
}

export interface IndexedBinding {
  binding: ModelToolBinding;
  bindingIndex: number;
  model: ModelDefinition;
  modelIndex: number;
  tool: IndexedTool | undefined;
  path: string;
  scope: DefinitionCompileIssueScope;
  /** 这个绑定可能产出的能力(去重,按声明顺序)。 */
  capabilities: string[];
  /** 命中这个绑定的计价规则。 */
  rules: PricingRule[];
}

export interface NormalizedProgram {
  bundle: DefinitionBundle;
  tools: IndexedTool[];
  bindings: IndexedBinding[];
}

/* ------------------------------------------------------------------ *
 * 状态与取值域(link 与 compatibility 共用)
 * ------------------------------------------------------------------ */

export function defaultStateOf(tool: ToolDefinition): Record<string, DefinitionValue> {
  const state: Record<string, DefinitionValue> = {};
  for (const field of tool.fields) state[field.id] = field.defaultValue;
  return state;
}

/** 一个字段的**有限取值域**;没有有限域(自由文本/媒体/模型选择)时返回 null。 */
export function fieldDomain(field: FieldDefinition): DefinitionValue[] | null {
  switch (field.kind) {
    case 'choice':
    case 'mode-tabs':
      return field.options.map((option) => option.value);
    case 'boolean':
      return [false, true];
    case 'number': {
      if (field.step <= 0 || field.min > field.max) return null;
      const span = Math.floor((field.max - field.min) / field.step) + 1;
      if (span > MAX_NUMBER_DOMAIN) {
        const sampled = [field.min, field.defaultValue, field.max];
        return sampled.filter(
          (value, index) => sampled.indexOf(value) === index
        );
      }
      const values: number[] = [];
      for (let value = field.min; value <= field.max; value += field.step)
        values.push(value);
      return values;
    }
    default:
      return null;
  }
}

/**
 * 可达性探针取值域 —— 比 `fieldDomain` 宽一档。
 *
 * 自由文本与媒体没有有限取值域,但「有没有传参考图」(`count > 0`)这类条件
 * **恰恰**架在它们上面。只拿默认值去试的话,一个完全正常的「有图才显示」字段
 * 会被判成「永远显示不出来」—— 一条纯粹的假警报,而且会挡住整份定义。
 * 所以这里给它们各补两个探针:空的与非空的。
 *
 * 计价矩阵不用这个函数:那边枚举的是**真会进价格的取值**,拿探针值算价等于
 * 编一个不存在的组合出来。
 */
export function probeDomain(field: FieldDefinition): DefinitionValue[] {
  const finite = fieldDomain(field);
  if (finite) return finite;
  switch (field.kind) {
    case 'media':
      // 只有条数会被 `count` 读到,占位项是什么无所谓。
      return [[], [null]];
    case 'prompt':
      return field.defaultValue === '' ? ['', 'x'] : ['', field.defaultValue];
    default:
      return [field.defaultValue];
  }
}

/** 条件缺省 = 恒真;求不出来(引用了不在场的字段/类型不匹配)= 判假。 */
export function conditionHolds(
  condition: ConditionExpr | undefined,
  state: Readonly<Record<string, DefinitionValue>>
): boolean {
  if (condition === undefined) return true;
  const outcome = evaluateCondition(condition, state);
  return outcome.ok ? outcome.value : false;
}

/** 某个档位在给定状态下可选吗(档位级 `enabledWhen`)。 */
export function optionEnabled(
  field: FieldDefinition,
  value: DefinitionValue,
  state: Readonly<Record<string, DefinitionValue>>
): boolean {
  // 分两支写而不是先合并再收窄:`enabledWhen` 只长在 choice 的档位上,
  // 合并之后 TS 看到的是两种档位形状的并集,narrowing 会塌掉。
  if (field.kind === 'choice') {
    const option = field.options.find((candidate) => candidate.value === value);
    return option === undefined
      ? false
      : conditionHolds(option.enabledWhen, state);
  }
  if (field.kind === 'mode-tabs') {
    return field.options.some((candidate) => candidate.value === value);
  }
  return true;
}

/** 这个字段在给定状态下**真的能被用户设成这个值**吗。 */
export function fieldStateReachable(
  field: FieldDefinition,
  state: Readonly<Record<string, DefinitionValue>>
): boolean {
  if (!conditionHolds(field.visibleWhen, state)) return false;
  if (!conditionHolds(field.enabledWhen, state)) return false;
  return optionEnabled(field, state[field.id], state);
}

/**
 * 一个字段身上全部条件门(`visibleWhen` / `enabledWhen` / 档位级 `enabledWhen`)
 * 引用到的字段 id,按首次出现排序。
 *
 * 计价矩阵靠它把「门」也拉进枚举轴:只枚举计价维度本身、把门钉在默认值上的话,
 * 「1080p 只有 detail 模式下才选得到」会被读成「1080p 永远选不到」,于是一条
 * 没配价的档位编出来是绿的 —— 而用户切到 detail 就能选中它。
 */
export function collectFieldConditionRefs(field: FieldDefinition): string[] {
  const refs: string[] = [];
  const take = (condition: ConditionExpr | undefined): void => {
    if (!condition) return;
    for (const fieldId of collectConditionFieldIds(condition)) {
      if (!refs.includes(fieldId)) refs.push(fieldId);
    }
  };

  take(field.visibleWhen);
  take(field.enabledWhen);
  if (field.kind === 'choice') {
    for (const option of field.options) take(option.enabledWhen);
  }
  return refs;
}

/* ------------------------------------------------------------------ *
 * 表达式遍历
 * ------------------------------------------------------------------ */

export function walkParamExpression(
  expression: ParamExpression,
  path: string,
  visit: (node: ParamExpression, nodePath: string) => void
): void {
  visit(expression, path);
  switch (expression.op) {
    case 'first':
      walkParamExpression(expression.value, `${path}/value`, visit);
      return;
    case 'coalesce':
    case 'min':
      expression.values.forEach((child, index) =>
        walkParamExpression(child, `${path}/values/${index}`, visit)
      );
      return;
    case 'allowed-or-first':
    case 'allowed-or-omit':
      walkParamExpression(expression.value, `${path}/value`, visit);
      return;
    case 'if':
      walkParamExpression(expression.then, `${path}/then`, visit);
      if (expression.else !== undefined)
        walkParamExpression(expression.else, `${path}/else`, visit);
      return;
    default:
      return;
  }
}

/** 一棵取参树引用到的字段(含 `if` 条件里的),带各自的 JSON 指针。 */
export function collectExpressionRefs(
  expression: ParamExpression,
  path: string
): Array<{ fieldId: string; path: string }> {
  const refs: Array<{ fieldId: string; path: string }> = [];
  walkParamExpression(expression, path, (node, nodePath) => {
    if (node.op === 'field') refs.push({ fieldId: node.fieldId, path: nodePath });
    if (node.op === 'if') {
      for (const fieldId of collectConditionFieldIds(node.when))
        refs.push({ fieldId, path: `${nodePath}/when` });
    }
  });
  return refs;
}

export function collectExpressionOps(expression: ParamExpression): string[] {
  const ops: string[] = [];
  walkParamExpression(expression, '', (node) => ops.push(node.op));
  return ops;
}

/** 一条计价规则引用到的全部维度名(谓词 + 公式)。 */
export function collectRuleDimensions(rule: PricingRule): Set<string> {
  const dimensions = new Set<string>();
  const walk = (predicate: PricingPredicate): void => {
    if (predicate.op === 'and') {
      for (const child of predicate.predicates) walk(child);
      return;
    }
    dimensions.add(predicate.dimension);
  };
  walk(rule.when);

  switch (rule.formula.kind) {
    case 'rate':
      dimensions.add(rule.formula.quantityDimension);
      break;
    case 'lookup':
      dimensions.add(rule.formula.dimension);
      break;
    default:
      break;
  }
  return dimensions;
}
export function reachableFrom(
  start: string,
  edges: ReadonlyMap<string, Set<string>>
): Set<string> {
  const seen = new Set<string>();
  const queue = [...(edges.get(start) ?? [])];
  while (queue.length > 0) {
    const next = queue.shift() as string;
    if (seen.has(next)) continue;
    seen.add(next);
    for (const child of edges.get(next) ?? []) queue.push(child);
  }
  return seen;
}

/** 在被引用字段的取值域上穷举一遍:有没有**任何**一组值能让条件为真。 */
export function conditionSatisfiable(
  condition: ConditionExpr,
  indexed: IndexedTool
): boolean {
  const referenced = [...collectConditionFieldIds(condition)];
  const axes: Array<{ fieldId: string; values: DefinitionValue[] }> = [];
  for (const fieldId of referenced) {
    const entry = indexed.fields.get(fieldId);
    if (!entry) continue;
    axes.push({ fieldId, values: probeDomain(entry.field) });
  }

  for (const state of enumerateStates(indexed.defaults, axes)) {
    const outcome = evaluateCondition(condition, state);
    if (outcome.ok && outcome.value) return true;
  }
  return false;
}

/** 把「比了一个没有任何档位提供的值」这件事说出来 —— 它是最常见的那种写错。 */
export function describeImpossibleLeaves(
  condition: ConditionExpr,
  indexed: IndexedTool
): string {
  const notes: string[] = [];
  const walk = (node: ConditionExpr): void => {
    switch (node.op) {
      case 'and':
      case 'or':
        node.args.forEach(walk);
        return;
      case 'not':
        walk(node.arg);
        return;
      case 'eq': {
        for (const [operand, other] of [
          [node.left, node.right],
          [node.right, node.left],
        ] as const) {
          if (operand.kind !== 'field' || other.kind !== 'literal') continue;
          const entry = indexed.fields.get(operand.fieldId);
          if (!entry) continue;
          const domain = fieldDomain(entry.field);
          if (!domain || domain.some((value) => value === other.value)) continue;
          notes.push(
            `compares "${operand.fieldId}" to ${JSON.stringify(other.value)}, which no declared option provides`
          );
        }
        return;
      }
      case 'in': {
        if (node.value.kind !== 'field') return;
        const entry = indexed.fields.get(node.value.fieldId);
        if (!entry) return;
        const domain = fieldDomain(entry.field);
        if (!domain) return;
        if (
          node.set.some((candidate) =>
            domain.some((value) => value === candidate)
          )
        )
          return;
        notes.push(
          `restricts "${node.value.fieldId}" to ${JSON.stringify(node.set)}, which no declared option provides`
        );
        return;
      }
      default:
        return;
    }
  };
  walk(condition);
  return notes.length > 0 ? `: ${notes.join('; ')}` : '';
}

/** 笛卡尔积;超过上限就退化成「每根轴各扫一遍,其余取默认」。 */
export function enumerateStates(
  base: Readonly<Record<string, DefinitionValue>>,
  axes: ReadonlyArray<{ fieldId: string; values: DefinitionValue[] }>,
  cap = 256
): Array<Record<string, DefinitionValue>> {
  if (axes.length === 0) return [{ ...base }];

  const total = axes.reduce((size, axis) => size * axis.values.length, 1);
  if (total > cap) {
    const states: Array<Record<string, DefinitionValue>> = [{ ...base }];
    for (const axis of axes) {
      for (const value of axis.values) {
        states.push({ ...base, [axis.fieldId]: value });
      }
    }
    return states;
  }

  let states: Array<Record<string, DefinitionValue>> = [{ ...base }];
  for (const axis of axes) {
    const grown: Array<Record<string, DefinitionValue>> = [];
    for (const state of states) {
      for (const value of axis.values)
        grown.push({ ...state, [axis.fieldId]: value });
    }
    states = grown;
  }
  return states;
}

/** 计价维度取值:标量原样,数组取条数(`count` 语义),别的取不出来。 */
export function dimensionValueOf(
  value: DefinitionValue | undefined
): DefinitionScalar | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.length;
  if (value === null || typeof value !== 'object') return value;
  return undefined;
}
