/**
 * 影子计价观测 —— 在**真实受理路径旁边**把 v2(定义层规则)的报价算一遍,只
 * 产出一条可记录的观测,绝不参与任何资金判定。
 *
 * 为什么值得在资金路径上加这么一段:v2 的价目表要上线,唯一诚实的验证方式是
 * 拿真实流量试算 —— 但「试算」和「计价」之间只隔一个赋值。所以这个模块被写成
 * 三条硬约束的形状,让「不小心改了账」在结构上做不到:
 *
 * ① **纯函数,只吃调用方给的值**。不查库、不读注册表、不回看已落库的作业行:
 *   输入就是受理当下的那几个标量 + 归一化输入,输出就是一个观测对象。它没有
 *   任何可以写回去的把手。
 * ② **不抛**。整个函数体裹在 try/catch 里,任何异常(产物坏了、解释器越界、
 *   crypto 不可用)都收敛成 `evaluation_error`,并且**不带错误文本** —— 错误
 *   文本里常常原样嵌着输入。内核那侧还有一层 catch,但把「不抛」写进本模块的
 *   契约里,是为了让调用点那层 catch 永远是冗余的而不是唯一的。
 * ③ **只有白名单里的维度能出去**。观测里出现的用户数据仅限:绑定声明过的
 *   `pricingDimensions`(挡位/秒数这类枚举与整数),以及它们的哈希指纹。
 *   prompt、参考图 URL(签名 URL 泄漏 = 泄漏对象读权限)、客户端自报的价钱
 *   一律进不来 —— 观测的去处是 Cloud Logging,那里的留存期与可见面比数据库宽。
 *
 * 维度抽取的语义(与工作台那一侧同源):按绑定声明的每个 `pricingDimensions`
 * 找到工具字段,用 `paramKey ?? id` 去归一化输入里取值;**键不在场就取字段的
 * 默认值** —— 老链路的 create-video 输入压根没有 `mode` 这个键,评审拍板的
 * 默认档是 `normal`,这条默认正是 v1/v2 差价的来源之一。取到的值必须过字段
 * 类型闸(枚举必须在 options 里、数字必须是落在 [min,max] 且踩着 step 的整数),
 * 不合法就是 `invalid_dimensions`,绝不「猜一个最近的档」。
 */
import { requestHash } from '@/platform/kernel/ids';

import serverArtifactJson from '@/config/definitions/generated/pilot-v1.server.json';
import type {
  CompiledClientToolDefinition,
  DefinitionScalar,
  FieldDefinition,
  ModelToolBinding,
  ToolDefinition,
} from '@/shared/contracts/tool-definition';
import { evaluatePricing } from '@/shared/definitions/pricing-interpreter';

import type { CompiledDefinitionArtifact } from './compiler';

/**
 * 观测的状态。每一档都是「算不出价」的一个具体原因,而不是一个笼统的失败 ——
 * 暗发布期看的就是这张分布表:`definition_not_found` 多 = 定义还没覆盖到那条
 * 流量,`invalid_dimensions` 多 = 老链路的输入方言与定义对不上。
 */
export type ShadowPricingStatus =
  | 'quoted'
  | 'definition_not_found'
  | 'rule_not_found'
  | 'invalid_dimensions'
  | 'evaluation_error';

export interface ShadowPricingObservation {
  event: 'pricing_shadow_v2';
  status: ShadowPricingStatus;
  canonicalModelId: string;
  tool: string | null;
  capability: string;
  /**
   * 受理的幂等键 —— **观测的去重键**。影子在事务之前求值,所以一次重放
   * (最终 `outcome: 'duplicate'`,一分钱都不收)照样会产出一条 `quoted`
   * 观测;没有这个键的话,聚合出来的「v2 会多收多少」会把重放算进去。
   * 它是调用方给的不透明串(已经原样落在 job 行上),不是令牌/正文/prompt。
   */
  idempotencyKey: string;
  definitionVersion: string | null;
  pricingVersion: string | null;
  ruleId: string | null;
  /** v1(注册表 model_price)那一侧的真相:钉在作业上的价目版本与实收积分。 */
  v1PriceVersion: string;
  v1Credits: number;
  v2FinalCredits: number | null;
  /** v2 − v1。负数 = v2 更便宜;暗发布期这个数就是「上线会多收/少收多少」。 */
  deltaCredits: number | null;
  /** 只对已抽出的维度取指纹 —— 用来把同形状的观测聚类,不用来还原输入。 */
  dimensionsFingerprint: string | null;
}

export interface ShadowPricingInput {
  canonicalModelId: string;
  tool?: string;
  capability: string;
  /** 受理的幂等键,原样带进观测做去重键(重放/重复提交不该被计入聚合)。 */
  idempotencyKey: string;
  /** 受理当下的归一化输入。本模块只按白名单读它的几个键,从不整体转出。 */
  normalizedInput: unknown;
  v1PriceVersion: string;
  v1Credits: number;
}

/**
 * JSON import 的字面量类型(全是 string)对不上契约里的联合类型,过一手
 * unknown —— 与 `@/shared/models/runtime-catalog` 同款姿态,产物形状由编译期
 * 契约测试与 emit 测试保证,不在这条热路径上重新校验一遍。
 */
const SERVER_ARTIFACT =
  serverArtifactJson as unknown as CompiledDefinitionArtifact;

/**
 * `tool` 是唯一一个原样进观测的自由字符串(受理参数里它就是调用方给的 slug)。
 * 观测的去处是日志,所以按「真实 toolId 的字符集」收窄再放行:定义层的 toolId
 * 是 identifier(字母开头 + 字母/数字/`_`/`-`),这条正则是它的超集(另放行
 * `.` 与 `:`,与 canonical 模型 id、能力名同款字符),长度封 64 —— 合法工具
 * 一个都不会被误伤,而调用方塞进来的自由文本或整段 JSON 只会得到 null。
 */
const SAFE_TOOL_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

const safeToolId = (tool: string | undefined): string | null =>
  typeof tool === 'string' && SAFE_TOOL_PATTERN.test(tool) ? tool : null;

/**
 * `artifact` 参数只为测试注入 fixture 而存在(要构造出 `rule_not_found` /
 * 结构损坏这些分支,只能换一份产物);生产调用点一律省略它。
 */
export async function buildShadowPricingObservation(
  input: ShadowPricingInput,
  artifact: CompiledDefinitionArtifact = SERVER_ARTIFACT
): Promise<ShadowPricingObservation> {
  // 每一条返回路径都从这份骨架出发:v1 那几个字段任何时候都填得出来,
  // v2 那几个字段默认为 null(「没算出来」是显式的 null,不是缺字段)。
  const toolId = safeToolId(input.tool);
  const observation: ShadowPricingObservation = {
    event: 'pricing_shadow_v2',
    status: 'evaluation_error',
    canonicalModelId: input.canonicalModelId,
    tool: toolId,
    capability: input.capability,
    idempotencyKey: input.idempotencyKey,
    definitionVersion: null,
    pricingVersion: null,
    ruleId: null,
    v1PriceVersion: input.v1PriceVersion,
    v1Credits: input.v1Credits,
    v2FinalCredits: null,
    deltaCredits: null,
    dimensionsFingerprint: null,
  };
  const settle = (status: ShadowPricingStatus): ShadowPricingObservation => ({
    ...observation,
    status,
  });

  try {
    observation.definitionVersion =
      typeof artifact?.definitionVersion === 'string'
        ? artifact.definitionVersion
        : null;

    // 老链路可以完全不带 tool(受理参数里它是可选的),形状不合法的也当没带。
    // 没有 tool 就没有面,也就没有绑定 —— 如实报「没找到定义」,不去猜哪个面
    // 用了这个模型。
    if (toolId === null) return settle('definition_not_found');

    const compiled = findCompiledTool(artifact, toolId);
    if (!compiled) return settle('definition_not_found');

    const binding = findBinding(
      compiled,
      input.canonicalModelId,
      input.capability
    );
    if (!binding) return settle('definition_not_found');

    const extracted = extractDimensions(
      compiled.tool,
      binding,
      input.normalizedInput
    );
    if (!extracted.ok) return settle('invalid_dimensions');
    const { dimensions } = extracted;

    // 指纹只覆盖「身份 + 已声明维度」。requestHash 用的是递归排序的
    // stableStringify,所以键序不同的同一组维度指纹相同。
    observation.dimensionsFingerprint = await requestHash({
      modelId: input.canonicalModelId,
      tool: toolId,
      capability: input.capability,
      dimensions,
    });

    const rules = compiled.pricingRules;
    // 计价版本不是调用方能选的:它就写在这批规则上。一条都没有 = 这个
    // 模型/工具/能力在 v2 里还没有价目,归到 rule_not_found。
    const pricingVersion = rules.find(
      (rule) =>
        rule.modelId === input.canonicalModelId &&
        rule.toolId === toolId &&
        rule.capability === input.capability
    )?.pricingVersion;
    if (pricingVersion === undefined) return settle('rule_not_found');
    observation.pricingVersion = pricingVersion;

    const result = evaluatePricing(rules, {
      modelId: input.canonicalModelId,
      toolId,
      capability: input.capability,
      pricingVersion,
      dimensions,
    });
    if (!result.ok) {
      // 维度不可用是「输入这一侧」的问题,没命中/歧义是「规则这一侧」的问题
      // —— 分开归档,暗发布期这两张分布表要用不同的修法。
      return settle(
        result.error.code === 'PRICING_DIMENSION_INVALID'
          ? 'invalid_dimensions'
          : 'rule_not_found'
      );
    }

    return {
      ...observation,
      status: 'quoted',
      pricingVersion: result.quote.pricingVersion,
      ruleId: result.quote.ruleId,
      v2FinalCredits: result.quote.finalCredits,
      deltaCredits: result.quote.finalCredits - input.v1Credits,
    };
  } catch {
    /*
     * 产物结构损坏、解释器越界、crypto 不可用 —— 全部收敛成一条观测。刻意
     * 不带 error.message:错误文本里经常原样嵌着触发它的那个值。
     */
    return settle('evaluation_error');
  }
}

/** 只按精确 toolId 找 —— 兼容 slug 那类模糊匹配会把观测归到错误的面上。 */
function findCompiledTool(
  artifact: CompiledDefinitionArtifact,
  toolId: string
): CompiledClientToolDefinition | undefined {
  return artifact.server.tools.find(
    (candidate) => candidate.tool.toolId === toolId
  );
}

/** 模型 + 能力都要对上:同一个模型在同一个面上可能按能力分叉成两条绑定。 */
function findBinding(
  compiled: CompiledClientToolDefinition,
  canonicalModelId: string,
  capability: string
): ModelToolBinding | undefined {
  const model = compiled.models.find(
    (candidate) => candidate.definition.canonicalModelId === canonicalModelId
  );
  if (!model) return undefined;
  const supported = model.binding.capabilityRules.some(
    (rule) => rule.capability === capability
  );
  return supported ? model.binding : undefined;
}

type DimensionExtraction =
  | { ok: true; dimensions: Record<string, DefinitionScalar> }
  | { ok: false };

function extractDimensions(
  tool: ToolDefinition,
  binding: ModelToolBinding,
  normalizedInput: unknown
): DimensionExtraction {
  /*
   * 输入不是普通对象就没有「键在不在场」可言。这里**不**退化成「全部取默认」:
   * 那会凭空报出一个价,而这一单在 v1 那侧走的是完全不同的兜底(billableSeconds
   * 在读不到 duration 时按上限计),两边对不上却显示成一条正常观测。
   */
  if (
    typeof normalizedInput !== 'object' ||
    normalizedInput === null ||
    Array.isArray(normalizedInput)
  ) {
    return { ok: false };
  }
  const record = normalizedInput as Record<string, unknown>;

  const dimensions: Record<string, DefinitionScalar> = {};
  for (const dimension of binding.pricingDimensions) {
    /*
     * 没挂字段的维度(整单计价那一档)不由输入决定,这里没有可读之处 ——
     * 跳过而不是编一个值。真有规则引用了它,解释器会报 PRICING_DIMENSION_INVALID
     * (维度不在场是错,不是谓词为假),照样 fail closed。
     */
    if (dimension.fieldId === undefined) continue;

    const field = tool.fields.find(
      (candidate) => candidate.id === dimension.fieldId
    );
    if (!field) return { ok: false };

    const key = field.paramKey ?? field.id;
    const raw = Object.prototype.hasOwnProperty.call(record, key)
      ? record[key]
      : undefined;
    const value = raw === undefined ? field.defaultValue : raw;

    const scalar = coerceFieldScalar(field, value);
    if (scalar === undefined) return { ok: false };
    dimensions[dimension.dimensionId] = scalar;
  }

  return { ok: true, dimensions };
}

/**
 * 字段类型闸:值必须真的是这个字段能取的值,否则整次抽取作废。
 *
 * prompt / media / 结构字段即使被声明成计价维度也一律拒绝 —— 它们的值是自由
 * 文本与 URL,进了维度就等于进了指纹和日志。真要按 prompt 长度计价,那得先有
 * 一个「长度」维度,而不是把 prompt 本身塞进来。
 */
function coerceFieldScalar(
  field: FieldDefinition,
  value: unknown
): DefinitionScalar | undefined {
  switch (field.kind) {
    case 'choice':
      // 严格相等比对档位取值:'5' 与 5 是两回事,不做隐式转换。
      return field.options.some((option) => option.value === value)
        ? (value as DefinitionScalar)
        : undefined;

    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;

    case 'number': {
      if (typeof value !== 'number' || !Number.isInteger(value))
        return undefined;
      if (value < field.min || value > field.max) return undefined;
      // 踩不到步进的值在面板上根本选不出来,当成方言噪音拒掉。
      if ((value - field.min) % field.step !== 0) return undefined;
      return value;
    }

    default:
      return undefined;
  }
}
