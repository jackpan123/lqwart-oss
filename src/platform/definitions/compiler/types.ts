/**
 * 编译器的公开形状。
 *
 * 单独一个文件的理由是**依赖方向**:`validate` / `compatibility` / `lower` 三个
 * 阶段都要用这些类型,而 `index` 又要 import 那三个阶段。把类型放在 `index` 里
 * 会让三个阶段反过来 import `index` —— 类型 import 在运行时会被擦掉,不至于炸,
 * 但「谁是入口」这件事会变得没人说得清。公开名字仍从 `./index` 出去。
 *
 * `CompiledClient*` 与 `DefinitionCompatibilityStatus` **不在这里**:它们跟着
 * 产物一起进浏览器包,定义在 `@/shared/contracts/tool-definition`,这里只转出去。
 */
import type {
  CompiledClientArtifact,
  CompiledClientToolDefinition,
  DefinitionCompatibilityStatus,
} from '@/shared/contracts/tool-definition';

export type DefinitionCompileIssueCode =
  | 'REF_SELECTOR_INCOMPLETE'
  | 'DEF_PARSE_INVALID'
  | 'DEF_DUPLICATE_ID'
  | 'DEF_UNKNOWN_CONDITION_REF'
  | 'DEF_CONDITION_CYCLE'
  | 'DEF_INVALID_DEFAULT'
  | 'DEF_PARAM_UNBOUND'
  | 'DEF_CLIENT_SERVER_DRIFT'
  | 'FORM_ID_COLLISION'
  | 'ROUTE_DEEPLINK_MISSING'
  | 'REGISTRY_PRICE_MISSING'
  | 'REGISTRY_ROUTE_MISSING'
  | 'REGISTRY_ROUTE_AMBIGUOUS'
  | 'PRICING_RULE_UNSUPPORTED'
  | 'ADAPTER_DIALECT_MISSING'
  | 'EMIT_NONDETERMINISTIC';

/**
 * issue 的阶段标签,按执行顺序。**八个标签、九步流水线** —— 计价矩阵那一步
 * 没有自己的标签,它报在 `preflight` 下(它和名录预检是同一件事:发车之前
 * 先把定义在真实数据上飞一遍)。
 */
export type DefinitionCompilePhase =
  | 'parse'
  | 'validate'
  | 'normalize'
  | 'link'
  | 'compatibility'
  | 'lower'
  | 'preflight'
  | 'emit';

export interface DefinitionCompileIssueScope {
  toolId?: string;
  canonicalModelId?: string;
  bindingId?: string;
  fieldId?: string;
}

export interface DefinitionCompileIssue {
  code: DefinitionCompileIssueCode;
  /**
   * `error` = 产物不发(定义自身写坏了);`warning` = 产物照发,但相关绑定的
   * 状态被压低。分界线是「这是定义的错,还是当前运行时接不住」。
   */
  severity: 'error' | 'warning';
  phase: DefinitionCompilePhase;
  /** 指向源 bundle 的 RFC 6901 指针,例如 `/tools/0/fields/2/id`。 */
  path: string;
  scope: DefinitionCompileIssueScope;
  message: string;
  remediation?: string;
}

/** 当前运行时**真接得住**的东西。测试注入自己的那一份,不吃签入的常量。 */
export interface DefinitionRuntimeTarget {
  runtimeVersion: string;
  fieldKinds: string[];
  clientRendererKeys: string[];
  serverFallbackRendererKeys: string[];
  parameterOps: string[];
  pricingUnits: Array<'job' | 'image' | 'second'>;
  deepLinkTools: string[];
  adapterDialectKeys: string[];
}

/**
 * 名录的**只读快照**。编译器不连库:连库就有了时序,同一份定义在两个时刻会
 * 编出两份产物。快照由调用方在编译前取好,并且原样存进对账记录。
 */
export interface RegistryPreflightSnapshot {
  snapshotVersion: string;
  /** `shadow-fixture` 的快照永远产不出 `publication:'public'`。 */
  provenance: 'shadow-fixture' | 'release';
  models: Array<{
    canonicalModelId: string;
    status: string;
    capabilities: string[];
    activePrice: null | {
      priceVersionId: string;
      unit: 'job' | 'image' | 'second';
    };
    routes: Array<{
      routeId: string;
      capability: string;
      providerSlug: string;
      providerModelId: string;
      priority: number;
      enabled: boolean;
      adapterDialectKey: string | null;
    }>;
  }>;
}

export interface DefinitionCompatibilityEntry {
  bindingId: string;
  status: DefinitionCompatibilityStatus;
  reasons: DefinitionCompileIssueCode[];
  publication: 'shadow' | 'public' | 'blocked';
}

export interface DefinitionCompatibilityReport {
  compilerVersion: string;
  entries: DefinitionCompatibilityEntry[];
  issues: DefinitionCompileIssue[];
}

/** 上一版产物的**身份面**:用来发现「模型没了但外链还在」。 */
export interface DefinitionIdentitySnapshot {
  toolIds: string[];
  modelIds: string[];
  fieldIdsByTool: Record<string, string[]>;
  bindingIds: string[];
}

export interface DefinitionCompilerContext {
  target: DefinitionRuntimeTarget;
  registry: RegistryPreflightSnapshot;
  previousIdentity?: DefinitionIdentitySnapshot;
}

/**
 * 整份产物 = **客户端那一半**(形状定义在共享契约里,跟着产物进浏览器)
 * **+ 服务端审计面**。刻意用 `extends` 而不是把客户端那几个字段再抄一遍:
 * 抄一遍就有两处「产物长什么样」,而它们迟早会在某个字段上分叉 —— 分叉的表现
 * 是前端按 A 读、编译器按 B 写,谁都不报错。
 */
export interface CompiledDefinitionArtifact extends CompiledClientArtifact {
  server: {
    tools: CompiledClientToolDefinition[];
    auditBindings: string[];
  };
}

export interface DefinitionCompileResult {
  ok: boolean;
  sourceHash: string | null;
  artifact: CompiledDefinitionArtifact | null;
  report: DefinitionCompatibilityReport;
}
