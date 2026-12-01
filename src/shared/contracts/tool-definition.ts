/**
 * 定义层契约 —— 一个工具面(Create Image / Create Video …)长什么样、有哪些
 * 字段、某个模型接进来时字段怎么翻成供应商参数,全部写成**纯 JSON**。
 *
 * 为什么是 JSON 而不是 tsx/回调:同一份定义要发到浏览器渲染面板、在服务端编
 * 译成中立命令、再整批存库做版本比对。写成代码就只有写它的那个进程能用,而且
 * 「这个面到底长什么样」永远只能靠读代码回答。代价是表达力受限(条件与取参都
 * 只有一小撮 op),这是刻意的:能枚举的东西才能被校验、被 diff、被回放。
 *
 * 三条硬约束在这里就闸死,后面 12 个任务不必再各自防一遍:
 * ① 只允许 JSON 值 —— NaN/±Infinity/undefined/Date/Map/Set/函数/bigint 一律拒
 *   (它们能过 TS,但过不了序列化,发到前端就是静默丢字段);
 * ② 数量一律整数 —— 张数、秒数、字节上限、步进不存在半个;
 * ③ id 必须稳定可引用 —— 字段间的 visibleWhen / fieldIds / pricingDimensions
 *   全靠 id 连线,带空格或以数字开头的 id 会在下游变成难查的连线断点。
 *
 * 依赖方向:本文件 → `./pricing-rule`(取值)→ `./definition-primitives`;
 * 公共闸门(id 正则/整数闸/JSON 标量)沉在那个谁都不 import 的叶子里,
 * 见该文件顶部关于 ESM 求值环的说明。
 */
import { z } from 'zod';

import {
  DefinitionScalarSchema,
  identifier,
  nonNegativeInt,
  referenceId,
  type DefinitionScalar,
} from './definition-primitives';
import { PricingRuleSchema, type PricingRule } from './pricing-rule';

/* ------------------------------------------------------------------ *
 * JSON 值
 * ------------------------------------------------------------------ */

/** 标量的定义在 primitives 叶子里(pricing-rule 也要用),但**公开名字从这里
 *  出去** —— 消费方只认 `@/shared/contracts/tool-definition`。 */
export { DefinitionScalarSchema, type DefinitionScalar };

export type DefinitionValue =
  | DefinitionScalar
  | DefinitionValue[]
  | { [key: string]: DefinitionValue };

/**
 * 递归 JSON 值。`z.lazy` + 显式 `z.ZodType<DefinitionValue>` 标注是必须的:
 * 没有标注 TS 推不出自引用类型,`z.infer` 会塌掉。
 *
 * `z.record` 只收普通对象 —— Date/Map/Set 会在这里被拒(不是「解析成空对象」),
 * 这正是「只允许 JSON」那条约束的落点。
 */
export const DefinitionValueSchema: z.ZodType<DefinitionValue> = z.lazy(() =>
  z.union([
    DefinitionScalarSchema,
    z.array(DefinitionValueSchema),
    z.record(z.string(), DefinitionValueSchema),
  ])
);

/* ------------------------------------------------------------------ *
 * 条件表达式(可见性 / 可用性 / 能力路由)
 * ------------------------------------------------------------------ */

export type ConditionValue =
  | { kind: 'literal'; value: DefinitionScalar }
  | { kind: 'field'; fieldId: string }
  | { kind: 'count'; fieldId: string };

export type ConditionExpr =
  | {
      op: 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
      left: ConditionValue;
      right: ConditionValue;
    }
  | { op: 'in'; value: ConditionValue; set: DefinitionScalar[] }
  | { op: 'and' | 'or'; args: ConditionExpr[] }
  | { op: 'not'; arg: ConditionExpr };

export const ConditionValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('literal'), value: DefinitionScalarSchema }),
  z.object({ kind: z.literal('field'), fieldId: identifier() }),
  /** `count` 取的是媒体字段的条数 —— 「有没有参考图」这类判断的唯一写法。 */
  z.object({ kind: z.literal('count'), fieldId: identifier() }),
]);

export const ConditionExprSchema: z.ZodType<ConditionExpr> = z.lazy(() =>
  z.discriminatedUnion('op', [
    z.object({
      // 五个比较 op 同形,合成一支 —— 拆成五支会让 `z.infer` 与手写类型分叉。
      op: z.enum(['eq', 'gt', 'gte', 'lt', 'lte']),
      left: ConditionValueSchema,
      right: ConditionValueSchema,
    }),
    z.object({
      op: z.literal('in'),
      value: ConditionValueSchema,
      // 空集合恒假:这种条件只会让人以为自己配了规则。
      set: z.array(DefinitionScalarSchema).min(1),
    }),
    z.object({
      op: z.enum(['and', 'or']),
      args: z.array(ConditionExprSchema).min(1),
    }),
    z.object({ op: z.literal('not'), arg: ConditionExprSchema }),
  ])
);

/* ------------------------------------------------------------------ *
 * 取参表达式(字段 → 供应商参数)
 * ------------------------------------------------------------------ */

export type ParamExpression =
  | { op: 'literal'; value: DefinitionValue }
  | { op: 'field'; fieldId: string }
  | { op: 'model-value'; key: string }
  | { op: 'first'; value: ParamExpression }
  | { op: 'coalesce' | 'min'; values: ParamExpression[] }
  | {
      op: 'allowed-or-first' | 'allowed-or-omit';
      value: ParamExpression;
      optionSet: string;
    }
  | {
      op: 'if';
      when: ConditionExpr;
      then: ParamExpression;
      else?: ParamExpression;
    };

export const ParamExpressionSchema: z.ZodType<ParamExpression> = z.lazy(() =>
  z.discriminatedUnion('op', [
    z.object({ op: z.literal('literal'), value: DefinitionValueSchema }),
    z.object({ op: z.literal('field'), fieldId: identifier() }),
    /** 取模型自带的常量(maxImages 之类),不是用户输入。 */
    z.object({ op: z.literal('model-value'), key: identifier() }),
    /** 取数组首项 —— 「首图即起始帧」那类语义。 */
    z.object({ op: z.literal('first'), value: ParamExpressionSchema }),
    z.object({
      op: z.enum(['coalesce', 'min']),
      values: z.array(ParamExpressionSchema).min(1),
    }),
    z.object({
      /**
       * 值落在模型的档位集合里就用它,否则回落首档 / 整键省略。
       * 端点枚举外的值是 422 终态失败,而那一单用户已经付过钱了。
       */
      op: z.enum(['allowed-or-first', 'allowed-or-omit']),
      value: ParamExpressionSchema,
      optionSet: identifier(),
    }),
    z.object({
      op: z.literal('if'),
      when: ConditionExprSchema,
      then: ParamExpressionSchema,
      else: ParamExpressionSchema.optional(),
    }),
  ])
);

/* ------------------------------------------------------------------ *
 * 字段
 * ------------------------------------------------------------------ */

export interface FieldDefinitionBase {
  id: string;
  label: string;
  paramKey: string | null;
  rendererKey: string;
  fallbackRendererKey: string;
  visibleWhen?: ConditionExpr;
  enabledWhen?: ConditionExpr;
  resetPolicy: 'default' | 'clear' | 'retain';
  retainWhenHidden: boolean;
  pricingOnly: boolean;
}

export interface PromptFieldDefinition extends FieldDefinitionBase {
  kind: 'prompt';
  defaultValue: string;
  minLength: number;
  maxLength: number;
}

export interface ChoiceFieldDefinition extends FieldDefinitionBase {
  kind: 'choice';
  defaultValue: DefinitionScalar;
  options: Array<{
    id: string;
    label: string;
    value: DefinitionScalar;
    /**
     * 档位级可用性 —— 「480p 只在 fast 模式下可选」这类约束的唯一写法。
     * 写在字段级 `enabledWhen` 上做不到:那会把整个控件禁掉,而不是禁掉其中
     * 一档。编译器按它判默认档是否合法、判计价矩阵里哪些组合根本到不了。
     */
    enabledWhen?: ConditionExpr;
  }>;
}

export interface BooleanFieldDefinition extends FieldDefinitionBase {
  kind: 'boolean';
  defaultValue: boolean;
}

export interface NumberFieldDefinition extends FieldDefinitionBase {
  kind: 'number';
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

export interface MediaFieldDefinition extends FieldDefinitionBase {
  kind: 'media';
  defaultValue: DefinitionValue[];
  accept: Array<'image/*' | 'video/*'>;
  minItems: number;
  maxItems: number;
  maxItemBytes: number;
  maxTotalBytes: number;
}

export interface ModelSelectorFieldDefinition extends FieldDefinitionBase {
  kind: 'model-selector';
  paramKey: null;
  defaultValue: string;
}

export interface ModeTabsFieldDefinition extends FieldDefinitionBase {
  kind: 'mode-tabs';
  paramKey: null;
  defaultValue: string;
  options: Array<{ id: string; label: string; value: string }>;
}

export type FieldDefinition =
  | PromptFieldDefinition
  | ChoiceFieldDefinition
  | BooleanFieldDefinition
  | NumberFieldDefinition
  | MediaFieldDefinition
  | ModelSelectorFieldDefinition
  | ModeTabsFieldDefinition;

/** 每个字段都有的那一层。`paramKey` 在这里可空,但只有结构字段真能填 null
 *  —— 收口在下面 `FieldDefinitionSchema` 的 refine 上。 */
const fieldBaseShape = {
  id: identifier(),
  label: z.string().min(1),
  paramKey: identifier().nullable(),
  rendererKey: z.string().min(1),
  /** 渲染器缺席时的降级件 —— 名录里出现新 rendererKey 时旧前端不至于白屏。 */
  fallbackRendererKey: z.string().min(1),
  visibleWhen: ConditionExprSchema.optional(),
  enabledWhen: ConditionExprSchema.optional(),
  /** 切模型/切模式时这个字段怎么处理:回默认 / 清空 / 原样留着。 */
  resetPolicy: z.enum(['default', 'clear', 'retain']),
  retainWhenHidden: z.boolean(),
  /**
   * 这种字段必须喂到某个已声明的 pricingDimension,且它所在的 binding 在拿到
   * 精确执行映射前标 `adapter-required` —— 这两条是编译期的活,不在形状闸里。
   */
  pricingOnly: z.boolean(),
};

const PromptFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('prompt'),
  defaultValue: z.string(),
  minLength: nonNegativeInt(),
  maxLength: nonNegativeInt(),
});

const ChoiceFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('choice'),
  /** 默认值是否在 options 里,由编译器查(那是跨字段的活,不是形状闸)。 */
  defaultValue: DefinitionScalarSchema,
  options: z
    .array(
      z.object({
        id: identifier(),
        label: z.string().min(1),
        value: DefinitionScalarSchema,
        /** 档位级可用性;缺省 = 恒可选。 */
        enabledWhen: ConditionExprSchema.optional(),
      })
    )
    .min(1),
});

const BooleanFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('boolean'),
  defaultValue: z.boolean(),
});

const NumberFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('number'),
  defaultValue: z.number().int(),
  min: z.number().int(),
  max: z.number().int(),
  /** 步进必须 ≥1:0 会让下游的「加一步」原地打转。 */
  step: z.number().int().min(1),
  unit: z.string().min(1).optional(),
});

const MediaFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('media'),
  defaultValue: z.array(DefinitionValueSchema),
  /** 空 accept = 什么都传不上去的上传框。 */
  accept: z.array(z.enum(['image/*', 'video/*'])).min(1),
  minItems: nonNegativeInt(),
  maxItems: nonNegativeInt(),
  maxItemBytes: nonNegativeInt(),
  maxTotalBytes: nonNegativeInt(),
});

const ModelSelectorFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('model-selector'),
  /** 结构字段:选模型这件事本身不是一个供应商参数。 */
  paramKey: z.null(),
  defaultValue: referenceId(),
});

const ModeTabsFieldSchema = z.object({
  ...fieldBaseShape,
  kind: z.literal('mode-tabs'),
  paramKey: z.null(),
  defaultValue: z.string().min(1),
  options: z
    .array(
      z.object({
        id: identifier(),
        label: z.string().min(1),
        value: z.string().min(1),
      })
    )
    .min(1),
});

/** 结构字段:不进中立命令,因此 `paramKey` 恒为 null。 */
const STRUCTURAL_FIELD_KINDS = new Set<FieldDefinition['kind']>([
  'model-selector',
  'mode-tabs',
]);

/**
 * 交互字段必须有 paramKey(哪怕 `pricingOnly`,也要有名字才能连到计价维度);
 * 结构字段必须没有。用 refine 而不是把 `paramKey` 在五支里各收窄一次 —— 那样
 * `z.infer` 会变成 `string`,与手写 interface 的 `string | null` 分叉。
 */
export const FieldDefinitionSchema = z
  .discriminatedUnion('kind', [
    PromptFieldSchema,
    ChoiceFieldSchema,
    BooleanFieldSchema,
    NumberFieldSchema,
    MediaFieldSchema,
    ModelSelectorFieldSchema,
    ModeTabsFieldSchema,
  ])
  .superRefine((field, ctx) => {
    if (!STRUCTURAL_FIELD_KINDS.has(field.kind) && field.paramKey === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['paramKey'],
        message: `field kind "${field.kind}" requires a paramKey`,
      });
    }
  });

/* ------------------------------------------------------------------ *
 * 模型 × 工具 绑定
 * ------------------------------------------------------------------ */

export interface ModelToolBinding {
  bindingId: string;
  toolId: string;
  capabilityRules: Array<{ when?: ConditionExpr; capability: string }>;
  fieldIds: string[];
  command: {
    passthroughUnknown: boolean;
    bindings: Array<{
      target: string;
      expression: ParamExpression;
      omitIfUndefined: boolean;
    }>;
    drop: string[];
  };
  pricingDimensions: Array<{
    dimensionId: string;
    fieldId?: string;
    unit: 'job' | 'image' | 'second';
  }>;
}

export const ModelToolBindingSchema = z.object({
  bindingId: identifier(),
  toolId: identifier(),
  /** 按条件路由能力:有参考图走 i2i、没有走 t2i。首条匹配即命中。 */
  capabilityRules: z.array(
    z.object({
      when: ConditionExprSchema.optional(),
      capability: z.string().min(1),
    })
  ),
  /** 这个模型在这个面上真正露出的字段(顺序即渲染顺序)。 */
  fieldIds: z.array(identifier()),
  command: z.object({
    passthroughUnknown: z.boolean(),
    bindings: z.array(
      z.object({
        // 供应商参数名/路径,可能带点或下划线,不套 id 正则。
        target: z.string().min(1),
        expression: ParamExpressionSchema,
        omitIfUndefined: z.boolean(),
      })
    ),
    /** 显式丢弃的键 —— 端点没有这个参数,送了就是 422。 */
    drop: z.array(z.string().min(1)),
  }),
  pricingDimensions: z.array(
    z.object({
      dimensionId: identifier(),
      /** 缺省 = 这个维度不由某个字段决定(整单计价)。 */
      fieldId: identifier().optional(),
      unit: z.enum(['job', 'image', 'second']),
    })
  ),
});

/* ------------------------------------------------------------------ *
 * 模型 / 工具 / bundle
 * ------------------------------------------------------------------ */

export interface ModelDefinition {
  definitionVersion: string;
  canonicalModelId: string;
  referenceSlugs: string[];
  display: {
    name: string;
    description: string;
    iconKey?: string;
    badges: string[];
    flags: string[];
    order: number;
  };
  mediaType: 'image' | 'video' | 'audio';
  capabilities: string[];
  optionSets: Record<string, DefinitionScalar[]>;
  modelValues: Record<string, DefinitionValue>;
  bindings: ModelToolBinding[];
}

export const ModelDefinitionSchema = z.object({
  definitionVersion: z.string().min(1),
  canonicalModelId: referenceId(),
  referenceSlugs: z.array(z.string().min(1)),
  display: z.object({
    name: z.string().min(1),
    description: z.string(),
    iconKey: z.string().min(1).optional(),
    badges: z.array(z.string().min(1)),
    flags: z.array(z.string().min(1)),
    /** 排序位次,允许为负(要把某个模型顶到最前时不必重编全表)。 */
    order: z.number().int(),
  }),
  mediaType: z.enum(['image', 'video', 'audio']),
  capabilities: z.array(z.string().min(1)),
  /**
   * 档位集合:`allowed-or-first` 的收口对象。每个集合至少一档 —— 空集合会让
   * `allowed-or-first` 没有首档可回落,于是静默变成「整键省略」,表现为
   * 「这个参数怎么永远不生效」,而且不报任何错。
   */
  optionSets: z.record(identifier(), z.array(DefinitionScalarSchema).min(1)),
  /** 模型自带常量(maxImages 之类),`model-value` 的取数处。 */
  modelValues: z.record(identifier(), DefinitionValueSchema),
  bindings: z.array(ModelToolBindingSchema),
});

export interface ToolDefinition {
  definitionVersion: string;
  toolId: string;
  route: {
    family: 'suite';
    slug: string;
    modelSegment: boolean;
    compatibilitySlugs: string[];
  };
  title: string;
  capabilities: string[];
  selector: {
    selectorId: string;
    defaultModelRef: string;
    virtualModels: string[];
  };
  fields: FieldDefinition[];
  layout: {
    shell: 'image-workbench-v1' | 'video-workbench-v1';
    sections: Array<{ id: string; slot: string; fieldIds: string[] }>;
  };
  rendererKeys: string[];
}

export const ToolDefinitionSchema = z.object({
  definitionVersion: z.string().min(1),
  toolId: identifier(),
  route: z.object({
    family: z.literal('suite'),
    slug: identifier(),
    /** 路由里是否带模型段(/suite/image/{model})。 */
    modelSegment: z.boolean(),
    /** 老路径:必须继续 200,不能因为改定义就把外链打死。 */
    compatibilitySlugs: z.array(identifier()),
  }),
  title: z.string().min(1),
  capabilities: z.array(z.string().min(1)),
  selector: z.object({
    selectorId: identifier(),
    defaultModelRef: referenceId(),
    /** 'auto' 这类虚拟条目:它不是一个真模型,由选择器展开。 */
    virtualModels: z.array(referenceId()),
  }),
  fields: z.array(FieldDefinitionSchema),
  layout: z.object({
    shell: z.enum(['image-workbench-v1', 'video-workbench-v1']),
    sections: z.array(
      z.object({
        id: identifier(),
        slot: z.string().min(1),
        fieldIds: z.array(identifier()),
      })
    ),
  }),
  /** 这个面用到的渲染器全集 —— 前端可据此提前判断有没有缺件。 */
  rendererKeys: z.array(z.string().min(1)),
});

export interface DefinitionBundle {
  manifestVersion: string;
  tools: ToolDefinition[];
  models: ModelDefinition[];
  pricingRules: PricingRule[];
}

export const DefinitionBundleSchema = z.object({
  manifestVersion: z.string().min(1),
  tools: z.array(ToolDefinitionSchema),
  models: z.array(ModelDefinitionSchema),
  pricingRules: z.array(PricingRuleSchema),
});

/* ------------------------------------------------------------------ *
 * 编译产物(客户端可见的那一半)
 * ------------------------------------------------------------------ */

/**
 * 一个绑定接得住的程度。**定义在这里而不是编译器里**,因为下面两个形状要跟着
 * 产物一起进浏览器包 —— 客户端 import 一个 `src/platform/**` 的类型会把整条
 * 服务端依赖链(node:crypto 等)拖进构建。
 *
 * - `native`:当前运行时直接能跑。
 * - `renderer-required`:客户端缺渲染器,但有登记在册的服务端降级件。
 * - `adapter-required`:执行映射还没落地(供应商方言缺席)。
 * - `runtime-required`:名录/计价/路由这一侧还差东西。
 * - `unsupported`:当前运行时根本接不住,不进客户端产物。
 */
export type DefinitionCompatibilityStatus =
  | 'native'
  | 'renderer-required'
  | 'adapter-required'
  | 'runtime-required'
  | 'unsupported';

/** 一个模型在**某一个工具面**上的样子:定义已收窄到那一条绑定。 */
export interface CompiledClientModelDefinition {
  definition: ModelDefinition;
  binding: ModelToolBinding;
  compatibility: DefinitionCompatibilityStatus;
}

export interface CompiledClientToolDefinition {
  tool: ToolDefinition;
  models: CompiledClientModelDefinition[];
  pricingRules: PricingRule[];
}

/**
 * **客户端产物**的整体形状 —— 也就是 `*.client.json` 那份文件。
 *
 * 定义在这里而不是在编译器/CLI 里,理由与上面两个形状同源:读它的是 RSC 与
 * 浏览器代码,那条链上不能出现 `src/platform/**`(node:crypto),更不该出现一个
 * **CLI 模块**(那样「产物长什么样」这件事就只有跑过那条命令的人知道)。
 *
 * 版本头留在客户端这一半是刻意的:拿到这份 JSON 的进程要能自己回答「这是哪一版
 * 编译器、为哪一版运行时、按哪一版定义编出来的」。少了 `runtimeVersion`,一份为
 * 1.1 运行时编的产物被 1.0 的前端读进去,表现只是「某个控件不见了」,没有报错。
 *
 * 服务端那一面(含当前接不住的绑定与名录判定)**不在**这个形状里:它一旦进了
 * 浏览器就等于把我们的供给结构对外公开了。
 */
export interface CompiledClientArtifact {
  compilerVersion: string;
  runtimeVersion: string;
  definitionVersion: string;
  /** 源 bundle 的规范化哈希 —— 「产物是不是这份定义编的」由它回答。 */
  sourceHash: string;
  /** 产物自身(除这个字段以外的全部内容)的哈希。 */
  artifactHash: string;
  client: {
    tools: CompiledClientToolDefinition[];
    /** 可以对用户露出的绑定;影子出处的快照永远编不出非空的这一张。 */
    publicBindings: string[];
    /** 客户端拿得到的全部绑定(含只在暗处发布的那些)。 */
    shadowBindings: string[];
  };
}
