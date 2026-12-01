'use client';

/**
 * 定义驱动工作台的**纯状态层** —— reducer + 三个投影选择器 + 影子试算。
 *
 * 全部是纯函数(没有 clock、没有随机数、没有 IO),React 只在最后那个 20 行的
 * hook 里出现。这样「用户改了一个档位之后面板与价格应该是什么样」这件事能在
 * node 环境里逐条钉死,不必先渲染一个浏览器。
 *
 * 四条形状约束,后面的渲染层与 Task 10 的入口都靠它们:
 *
 * ① **值按 modelId + fieldId 两级存**。一级存法(只按 fieldId)在单模型下永远
 *   看不出毛病;一旦用户在两个模型间来回切,上一个模型的档位会以「这是你刚才
 *   选的」的样子留在另一个模型的面板上 —— 而且看不出来是残留,只有提交被拒时
 *   才发现。
 *
 * ② **提示词跨模型共享**(`sharedValues`)。它是用户写的那句话,不是某个模型的
 *
 * ③ **档位级 `enabledWhen` 失效当场纠正**。normal+4K 切到 fast,4K 那一档
 *   不存在了(试点里 1080p / 4K 只在 Normal 下可选):不纠正的话面板上还写着
 *   4K,而价格会去查一条根本没配的组合 —— 表现是「算不出价」,而不是「档位
 *   不对」,排障时看的地方全错。
 *
 * ④ **一次事件最多一条通知**。四个字段一起被重置也只报一条(列出全部字段名):
 *   四条通知会把面板挤满,用户学会的第一件事就是无视它们。
 *
 * 通知 id 是**内容确定的**(`reset:{modelId}:{fieldIds}`),不带时间戳/随机数:
 * reducer 必须是纯的,同一串 action 在服务端与浏览器要算出同一个 state。代价是
 * 同一次重置连续发生两次只会留一条 —— 那正是我们要的(不叠重复项)。
 */
import { useCallback, useReducer, type Dispatch } from 'react';

import type {
  ChoiceFieldDefinition,
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
  DefinitionScalar,
  DefinitionValue,
  FieldDefinition,
} from '@/shared/contracts/tool-definition';
import { evaluateCondition } from '@/shared/definitions/condition-expression';
import {
  evaluatePricing,
  type PricingResult,
} from '@/shared/definitions/pricing-interpreter';

/* ------------------------------------------------------------------ *
 * 形状
 * ------------------------------------------------------------------ */

/** 一期只有「被重置了」这一种;留成联合是给「已降级 / 已截断」预的位。 */
export type DefinitionFormNoticeKind = 'reset';

export interface DefinitionFormNotice {
  id: string;
  kind: DefinitionFormNoticeKind;
  /**
   * 这条回执属于哪个模型(`null` = 与模型无关)。**显式存一列而不是从 id 里
   * 解析**:id 的格式是我们自己拼的,拿它当结构化数据用,等于给「改一次拼法就
   * 静默改一次归属」留了后门。归属存在这里,是为了切模型时能把上一个模型的回执
   * 收走 —— 「Resolution 已回默认档」出现在一个根本没有这个控件的面板上,用户
   * 只会以为自己刚做的选择又被改了一次。
   */
  modelId: string | null;
  /** 纯文本,由字段 `label` 拼出来 —— **不是** HTML,渲染层按文本节点出。 */
  message: string;
}

export interface DefinitionFormState {
  activeModelId: string;
  /** 模型局部值:`{[modelId]: {[fieldId]: value}}`。 */
  valuesByModel: Record<string, Record<string, DefinitionValue>>;
  /** 跨模型共享的值(当前只有提示词),按 fieldId 存。 */
  sharedValues: Record<string, DefinitionValue>;
  notices: DefinitionFormNotice[];
}

export type DefinitionFormAction =
  | { type: 'setField'; fieldId: string; value: DefinitionValue }
  | { type: 'switchModel'; modelId: string }
  | { type: 'dismissNotice'; id: string };

type ValueMap = Record<string, DefinitionValue>;

/* ------------------------------------------------------------------ *
 * 取数(全部只认自有键)
 * ------------------------------------------------------------------ */

/**
 * `values['constructor']` 走原型链会摸到一个函数 —— 那既不是「没有值」也不是一个
 * JSON 值,而 fieldId 完全可能就叫 `constructor`(契约的 id 正则放行它)。
 */
const ownValue = <T,>(
  record: Readonly<Record<string, T>>,
  key: string
): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

const isScalar = (value: DefinitionValue): value is DefinitionScalar =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean';

function modelOf(
  definition: CompiledClientToolDefinition,
  modelId: string
): CompiledClientModelDefinition | undefined {
  return definition.models.find(
    (candidate) => candidate.definition.canonicalModelId === modelId
  );
}

/**
 * 一个模型在这个面上真正露出的字段,**按绑定里的顺序**(契约说「顺序即渲染
 * 顺序」)。绑定引用了工具里不存在的 fieldId 时直接跳过 —— 那是编译期该报的
 * 错,运行时再抛一次只会让面板整块白屏。
 */
export function fieldsForModel(
  definition: CompiledClientToolDefinition,
  modelId: string
): FieldDefinition[] {
  const model = modelOf(definition, modelId);
  if (!model) return [];
  const byId = new Map(definition.tool.fields.map((field) => [field.id, field]));
  const fields: FieldDefinition[] = [];
  for (const fieldId of model.binding.fieldIds) {
    const field = byId.get(fieldId);
    if (field) fields.push(field);
  }
  return fields;
}

/**
 * 提示词这类**跨模型共享**的字段。判据取契约自己的语义:`resetPolicy:'retain'`
 * = 「切模型/切模式时原样留着」。再加一道 `kind==='prompt'` 是刻意收窄的:
 * 一个 retain 的**档位**字段在另一个模型上完全可能是非法档,而共享值不走
 * 兼容性检查(它不属于任何一个模型)—— 收窄之前先把这条路堵上。
 */
const isSharedField = (field: FieldDefinition): boolean =>
  field.kind === 'prompt' && field.resetPolicy === 'retain';

/** 结构字段不进提交投影:它们没有 paramKey,永远不会变成供应商参数。 */
const isStructuralField = (field: FieldDefinition): boolean =>
  field.paramKey === null;

/**
 * 当前模型面上的一组值 —— **只含这个模型露出的字段**。
 *
 * 「只含」是关键:4K 那一档的 `enabledWhen` 引用 `mode`,而某些模型根本没有
 * mode 这个控件。把别的模型的值也混进来,条件会拿着一个用户在**另一个面板**上
 * 选的值判出「可选」,于是摆出一个这个模型根本给不出的档位。
 */
export function selectActiveValues(
  state: DefinitionFormState,
  definition: CompiledClientToolDefinition
): ValueMap {
  const modelValues = ownValue(state.valuesByModel, state.activeModelId) ?? {};
  const values: ValueMap = {};
  for (const field of fieldsForModel(definition, state.activeModelId)) {
    const source = isSharedField(field) ? state.sharedValues : modelValues;
    const value = ownValue(source, field.id);
    if (value !== undefined) values[field.id] = value;
  }
  return values;
}

/* ------------------------------------------------------------------ *
 * 校验(切模型时决定「这个值还能不能用」)
 * ------------------------------------------------------------------ */

/**
 * 一个档位此刻能不能选。**渲染层与 reducer 用的是这同一个判据** —— 分成两处写
 * 的话,面板上点得动的档位与 reducer 认为合法的档位迟早会分叉,表现是「点了没
 * 反应」或者「点完自己跳回去」。
 */
export const isChoiceOptionEnabled = (
  option: ChoiceFieldDefinition['options'][number],
  values: Readonly<ValueMap>
): boolean => {
  if (!option.enabledWhen) return true;
  const result = evaluateCondition(option.enabledWhen, values);
  // 算不出来 = 不可选(fail closed)。条件引用了这个模型没有的字段时就是这条路:
  // 判「可选」会让面板摆出一个提交必被拒的档位。
  return result.ok && result.value;
};

/**
 * 这个值还能不能落在这个字段上。种类不匹配(布尔位上是个字符串)与越界一样按
 * 「不能」处理 —— 这两种都只会在**定义改过版、用户的标签页没刷新**时出现,而
 * 那正是最容易带着一个非法值一路走到提交的场景。
 *
 * `values` **可以不传**,那时只判「值本身成不成立」(种类 / 区间 / 是不是这个
 * 字段的一档),不判档位级条件。切模型时的第一遍就是这么用的:那会儿新模型的
 * 值还没配齐,拿一组残缺的值去判条件,结论取决于绑定里的字段顺序 —— 4K 会
 * 因为 mode 还没搬过来而被判成不可用,纯粹是因为它在字段表里排在前面。条件在
 * 第二遍(`repairChoices`,值已配齐)统一判。
 */
function isValueValidForField(
  field: FieldDefinition,
  value: DefinitionValue,
  values?: Readonly<ValueMap>
): boolean {
  switch (field.kind) {
    case 'prompt':
      return typeof value === 'string' && value.length <= field.maxLength;
    case 'choice': {
      if (!isScalar(value)) return false;
      const option = field.options.find(
        (candidate) => candidate.value === value
      );
      if (option === undefined) return false;
      return values === undefined || isChoiceOptionEnabled(option, values);
    }
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= field.min &&
        value <= field.max &&
        // 步进从 min 起算 —— 4–15 step 3 的合法值是 4/7/10/13,不是 3 的倍数。
        (value - field.min) % field.step === 0
      );
    case 'media':
      return (
        Array.isArray(value) &&
        value.length >= field.minItems &&
        value.length <= field.maxItems
      );
    case 'model-selector':
      return typeof value === 'string';
    case 'mode-tabs':
      return (
        typeof value === 'string' &&
        field.options.some((option) => option.value === value)
      );
    default:
      field satisfies never;
      return false;
  }
}

/* ------------------------------------------------------------------ *
 * 初始化
 * ------------------------------------------------------------------ */

const defaultValueOf = (field: FieldDefinition): DefinitionValue =>
  field.kind === 'media' ? [...field.defaultValue] : field.defaultValue;

function seedModel(
  definition: CompiledClientToolDefinition,
  modelId: string
): { modelValues: ValueMap; sharedValues: ValueMap } {
  const modelValues: ValueMap = {};
  const sharedValues: ValueMap = {};
  for (const field of fieldsForModel(definition, modelId)) {
    if (isSharedField(field)) sharedValues[field.id] = defaultValueOf(field);
    else modelValues[field.id] = defaultValueOf(field);
  }
  return { modelValues, sharedValues };
}

/**
 * 初始 state。`activeModelId` 由服务端(路由解析)给,这里不猜、不回落 ——
 * 快照里没有这个模型时就是一格空面板加一张空报价,而不是悄悄换成另一个模型
 * (那会让用户以为自己在用 A,其实在用 B)。
 */
export function createDefinitionFormState(
  definition: CompiledClientToolDefinition,
  activeModelId: string
): DefinitionFormState {
  const { modelValues, sharedValues } = seedModel(definition, activeModelId);
  return {
    activeModelId,
    valuesByModel: modelOf(definition, activeModelId)
      ? { [activeModelId]: modelValues }
      : {},
    sharedValues,
    notices: [],
  };
}

/* ------------------------------------------------------------------ *
 * reducer
 * ------------------------------------------------------------------ */

const noticeOf = (
  kind: DefinitionFormNoticeKind,
  modelId: string,
  fields: FieldDefinition[],
  message: string
): DefinitionFormNotice => ({
  id: `${kind}:${modelId}:${fields.map((field) => field.id).join('+')}`,
  kind,
  modelId,
  message,
});

/**
 * 换模型时留下的回执:只留与新模型有关的(以及与模型无关的那些)。
 * 回执是**一次事件的回执**,不是状态 —— 切走再切回来也不该把它复活。
 */
const keepNoticesFor = (
  notices: DefinitionFormNotice[],
  modelId: string
): DefinitionFormNotice[] =>
  notices.filter(
    (notice) => notice.modelId === null || notice.modelId === modelId
  );

/** 同 id 的旧通知被新的顶掉(而不是叠一条一模一样的)。 */
const withNotice = (
  notices: DefinitionFormNotice[],
  notice: DefinitionFormNotice
): DefinitionFormNotice[] => [
  ...notices.filter((existing) => existing.id !== notice.id),
  notice,
];

const labelsOf = (fields: FieldDefinition[]): string =>
  fields.map((field) => field.label).join(', ');

/**
 * 把当前模型上「档位已经不可选了」的选择字段拉回默认档,直到不动为止。
 *
 * 走到不动点而不是扫一遍:字段 A 的档位条件可能引用字段 B,而 B 自己刚被重置。
 * 一遍扫完的结果取决于绑定里的字段顺序 —— 那等于让「面板对不对」依赖一个没人
 * 当成语义的数组顺序。轮数以字段数封顶(条件图有环时不会转不出来)。
 */
function repairChoices(
  fields: FieldDefinition[],
  values: ValueMap
): { values: ValueMap; reset: FieldDefinition[] } {
  const repaired: ValueMap = { ...values };
  const reset: FieldDefinition[] = [];

  for (let round = 0; round <= fields.length; round += 1) {
    let changed = false;
    for (const field of fields) {
      if (field.kind !== 'choice') continue;
      const current = ownValue(repaired, field.id);
      if (current === undefined) continue;
      if (isValueValidForField(field, current, repaired)) continue;
      /*
       * 默认档自己也不可用时:没有更好的落点,留着它 —— 并且**不算一次重置**。
       * 否则修复会在同一个字段上原地打转(每一轮都「改」成同一个值),还报一条
       * 什么都没改的通知。
       */
      if (current === field.defaultValue) continue;
      repaired[field.id] = field.defaultValue;
      if (!reset.includes(field)) reset.push(field);
      changed = true;
    }
    if (!changed) break;
  }

  return { values: repaired, reset };
}

export function definitionFormReducer(
  state: DefinitionFormState,
  action: DefinitionFormAction,
  definition: CompiledClientToolDefinition
): DefinitionFormState {
  switch (action.type) {
    case 'setField':
      return setField(state, action.fieldId, action.value, definition);
    case 'switchModel':
      return switchModel(state, action.modelId, definition);
    case 'dismissNotice': {
      const notices = state.notices.filter(
        (notice) => notice.id !== action.id
      );
      return notices.length === state.notices.length
        ? state
        : { ...state, notices };
    }
    default:
      action satisfies never;
      return state;
  }
}

function setField(
  state: DefinitionFormState,
  fieldId: string,
  value: DefinitionValue,
  definition: CompiledClientToolDefinition
): DefinitionFormState {
  const fields = fieldsForModel(definition, state.activeModelId);
  const field = fields.find((candidate) => candidate.id === fieldId);
  // 这个模型没有露出的字段:写进去只会在提交投影里凭空多一个键(而端点上
  // 未知字段是 422 终态失败,那一单用户已经付过钱了)。
  if (!field) return state;

  const modelValues = ownValue(state.valuesByModel, state.activeModelId) ?? {};
  const shared = isSharedField(field);
  const sharedValues = shared
    ? { ...state.sharedValues, [fieldId]: value }
    : state.sharedValues;
  const written: ValueMap = shared
    ? { ...modelValues }
    : { ...modelValues, [fieldId]: value };

  // 修复要在「模型值 + 共享值」这组完整的值上判条件,但只有模型值会被写回。
  const { values: repaired, reset } = repairChoices(fields, {
    ...written,
    ...sharedValues,
  });
  const nextModelValues: ValueMap = { ...written };
  for (const resetField of reset) {
    nextModelValues[resetField.id] = repaired[resetField.id]!;
  }

  return {
    ...state,
    sharedValues,
    valuesByModel: {
      ...state.valuesByModel,
      [state.activeModelId]: nextModelValues,
    },
    notices:
      reset.length === 0
        ? state.notices
        : withNotice(
            state.notices,
            noticeOf(
              'reset',
              state.activeModelId,
              reset,
              `${labelsOf(reset)} reset to the default — the previous choice is not available here.`
            )
          ),
  };
}

function switchModel(
  state: DefinitionFormState,
  modelId: string,
  definition: CompiledClientToolDefinition
): DefinitionFormState {
  if (modelId === state.activeModelId) return state;
  const target = modelOf(definition, modelId);
  if (!target) return state;

  // 这个模型这一会话里来过:原样恢复。用户切走再切回来,面板要和他离开时一样。
  if (ownValue(state.valuesByModel, modelId) !== undefined) {
    return {
      ...state,
      activeModelId: modelId,
      notices: keepNoticesFor(state.notices, modelId),
    };
  }

  const previous = ownValue(state.valuesByModel, state.activeModelId) ?? {};
  const fields = fieldsForModel(definition, modelId);
  const values: ValueMap = {};
  const sharedValues: ValueMap = { ...state.sharedValues };
  const reset: FieldDefinition[] = [];

  for (const field of fields) {
    if (isSharedField(field)) {
      // 共享值不属于任何模型,不做兼容性检查;新模型多出一个共享字段时补默认值。
      if (ownValue(sharedValues, field.id) === undefined) {
        sharedValues[field.id] = defaultValueOf(field);
      }
      continue;
    }

    const carried = ownValue(previous, field.id);
    // 第一遍只判值本身(种类 / 区间 / 是不是这个字段的一档);档位级条件留给
    // 下面那一遍 —— 这会儿新模型的值还没配齐,判了也不作数。
    if (carried !== undefined && isValueValidForField(field, carried)) {
      values[field.id] = carried;
      continue;
    }
    values[field.id] = defaultValueOf(field);
    // 上一个模型压根没有这个字段 ⇒ 不是「被重置」,不报。
    if (carried !== undefined) reset.push(field);
  }

  /*
   * 第二遍:值配齐之后统一判档位级条件。放在这里而不是拆进上面那个循环里,是为了
   * 让结论**与字段顺序无关** —— 一个「看着能选、其实这个模型给不出」的档,如果只在
   * 某种字段排列下才出现,是最难查的那一类。
   */
  const { values: repaired, reset: lateReset } = repairChoices(fields, {
    ...values,
    ...sharedValues,
  });
  for (const field of lateReset) {
    values[field.id] = repaired[field.id]!;
    if (!reset.includes(field)) reset.push(field);
  }

  const kept = keepNoticesFor(state.notices, modelId);

  return {
    activeModelId: modelId,
    sharedValues,
    valuesByModel: { ...state.valuesByModel, [modelId]: values },
    notices:
      reset.length === 0
        ? kept
        : withNotice(
            kept,
            noticeOf(
              'reset',
              modelId,
              reset,
              `${labelsOf(reset)} reset to ${target.definition.display.name} defaults.`
            )
          ),
  };
}

/* ------------------------------------------------------------------ *
 * 投影
 * ------------------------------------------------------------------ */

/**
 * 当前模型此刻**该露出来**的字段(按绑定顺序)。
 *
 * `visibleWhen` 算不出来时按「不露」处理:这种情况只会在条件引用了这个模型没有
 * 的字段时发生,而那说明这个控件本来就不属于这个模型的面。
 */
export function selectVisibleFields(
  state: DefinitionFormState,
  definition: CompiledClientToolDefinition
): FieldDefinition[] {
  const values = selectActiveValues(state, definition);
  return fieldsForModel(definition, state.activeModelId).filter((field) => {
    if (!field.visibleWhen) return true;
    const result = evaluateCondition(field.visibleWhen, values);
    return result.ok && result.value;
  });
}

/**
 * 提交投影 —— `{[fieldId]: value}`。三条剪裁:
 *
 *   的高级项);
 * - 空的媒体字段不进(空数组是「没传」,不是一个值 —— 与试点定义里那条
 *   `count > 0` 的取参表达式同义);
 * - 结构字段(model-selector / mode-tabs)不进:它们没有 paramKey。
 *
 * `pricingOnly` 的字段**照进**:剔掉它是绑定层的活(命令编译),在这里剔会让
 * 试算拿不到维度值,于是价格算不出来。
 */
export function selectSubmissionValues(
  state: DefinitionFormState,
  definition: CompiledClientToolDefinition
): ValueMap {
  const values = selectActiveValues(state, definition);
  const visible = new Set(
    selectVisibleFields(state, definition).map((field) => field.id)
  );
  const submission: ValueMap = {};

  for (const field of fieldsForModel(definition, state.activeModelId)) {
    if (isStructuralField(field)) continue;
    if (!visible.has(field.id) && !field.retainWhenHidden) continue;
    const value = ownValue(values, field.id);
    if (value === undefined) continue;
    if (field.kind === 'media' && Array.isArray(value) && value.length === 0)
      continue;
    submission[field.id] = value;
  }

  return submission;
}

/**
 * 这一面此刻按哪条能力走。首条匹配即命中(与契约里 `capabilityRules` 的语义
 * 一致);一条都不匹配时回空串 —— 它匹配不到任何计价规则,于是报价是
 * `PRICING_RULE_NOT_FOUND`,而不是悄悄按另一条能力的价卖。
 */
function capabilityOf(
  model: CompiledClientModelDefinition,
  values: Readonly<ValueMap>
): string {
  for (const rule of model.binding.capabilityRules) {
    if (!rule.when) return rule.capability;
    const result = evaluateCondition(rule.when, values);
    if (result.ok && result.value) return rule.capability;
  }
  return '';
}

/**
 * 影子试算。**错误是返回值**:把它抛出去,用户改一个档位就能让整块面板白屏,
 * 而影子面上「这个组合还没配价」本来就是常态。
 */
export function selectPriceQuote(
  state: DefinitionFormState,
  definition: CompiledClientToolDefinition
): PricingResult {
  const model = modelOf(definition, state.activeModelId);
  if (!model) return { ok: false, error: { code: 'PRICING_RULE_NOT_FOUND' } };

  const submission = selectSubmissionValues(state, definition);
  const capability = capabilityOf(model, selectActiveValues(state, definition));

  const dimensions: Record<string, DefinitionScalar> = {};
  for (const dimension of model.binding.pricingDimensions) {
    if (dimension.fieldId === undefined) continue;
    const value = ownValue(submission, dimension.fieldId);
    // 非标量(媒体数组之类)不当维度值:解释器会把它当「维度不在场」报出来,
    // 那比塞一个它没法比较的东西进去更早、更准。
    if (value === undefined || !isScalar(value)) continue;
    dimensions[dimension.dimensionId] = value;
  }

  /*
   * 计价版本取**这个模型这一面上**第一条规则的版本。契约那边一条绑定只有一个
   * 计价版本(试点头注里写死的),所以这里不需要挑;取不到规则就直接回
   * NOT_FOUND —— 传一个空版本进去只会让解释器报同一件事,绕一圈而已。
   */
  const rule = definition.pricingRules.find(
    (candidate) =>
      candidate.modelId === state.activeModelId &&
      candidate.toolId === definition.tool.toolId &&
      candidate.capability === capability
  );
  if (!rule) return { ok: false, error: { code: 'PRICING_RULE_NOT_FOUND' } };

  return evaluatePricing(definition.pricingRules, {
    modelId: state.activeModelId,
    toolId: definition.tool.toolId,
    capability,
    pricingVersion: rule.pricingVersion,
    dimensions,
  });
}

/* ------------------------------------------------------------------ *
 * hook(薄薄一层)
 * ------------------------------------------------------------------ */

export interface DefinitionFormApi {
  state: DefinitionFormState;
  dispatch: Dispatch<DefinitionFormAction>;
}

/**
 * `useReducer` 的一层薄封装 —— 只负责把定义闭进 reducer 里。业务语义一条都不在
 * 这里(全在上面那些纯函数里),所以这层不需要测试。
 */
export function useDefinitionForm(
  definition: CompiledClientToolDefinition,
  activeModelId: string
): DefinitionFormApi {
  const reducer = useCallback(
    (state: DefinitionFormState, action: DefinitionFormAction) =>
      definitionFormReducer(state, action, definition),
    [definition]
  );
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    createDefinitionFormState(definition, activeModelId)
  );
  return { state, dispatch };
}
