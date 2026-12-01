/**
 * 定义编译器的入口 —— 一个**同步、无 IO、确定性**的函数。
 *
 * 九步流水线,固定顺序:
 * `parse → validate → normalize → link → compatibility → lower → preflight →
 *  matrix → emit`
 * (issue 上的 `phase` 只有**八个**标签:`matrix` 那一步报在 `preflight` 下。
 *  `lower` 是纯函数,真正的两次调用发生在 `emit` 那一步 —— 它要拿最终的兼容性
 *  判定,而且必须调**两次**做字节比对;把它排在这里是因为「降级的输入」到这一步
 *  就冻结了。)
 *
 * 三条硬性质,后面 9 个任务都靠它们:
 * ① **错误是返回值**。任何输入都返回一个 result,绝不抛 —— 编译器会在 CI 里、
 *   在脚本里、在后台任务里被调用,一次异常就是一条查不出所以然的红。
 * ② **校验期出错 ⇒ `artifact: null`,但 report 完整**。半份产物比没有产物危险:
 *   它会被下游当成能用的东西。
 * ③ **确定性**。同一份输入编两次,三串字节(整份/客户端面/服务端面)必须一致。
 *   这不是靠"我们没写时钟"来保证的,是靠**降级跑两遍再比字节**自证的 ——
 *   哪天有人往里塞了个时间戳,`EMIT_NONDETERMINISTIC` 会当场把它按住。
 */
import {
  DEFINITION_COMPILER_VERSION,
  canonicalSha256,
  canonicalStringify,
} from './canonical-json';
import { analyzeCompatibility } from './compatibility';
import { linkDefinitionBundle } from './link';
import {
  lowerDefinitionArtifact,
  type DefinitionArtifactLowerer,
} from './lower';
import { error, type NormalizedProgram } from './program';
import type {
  CompiledDefinitionArtifact,
  DefinitionCompatibilityReport,
  DefinitionCompileIssue,
  DefinitionCompileResult,
  DefinitionCompilerContext,
} from './types';
import {
  parseDefinitionBundle,
  validateDefinitionBundle,
} from './validate';

export { DEFINITION_COMPILER_VERSION, canonicalSha256, canonicalStringify };
export { lowerDefinitionArtifact };
export type { DefinitionArtifactLowerer, DefinitionLoweringInput } from './lower';
export type {
  CompiledDefinitionArtifact,
  DefinitionCompatibilityEntry,
  DefinitionCompatibilityReport,
  DefinitionCompileIssue,
  DefinitionCompileIssueCode,
  DefinitionCompileIssueScope,
  DefinitionCompilePhase,
  DefinitionCompileResult,
  DefinitionCompilerContext,
  DefinitionIdentitySnapshot,
  DefinitionRuntimeTarget,
  RegistryPreflightSnapshot,
} from './types';
/** 产物里客户端那一半的形状 —— 定义在共享契约里,这里只转出去。 */
export type {
  CompiledClientArtifact,
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
  DefinitionCompatibilityStatus,
} from '@/shared/contracts/tool-definition';

export interface DefinitionCompileOptions {
  /** 注入点:测试用它证明「不纯的降级会被抓住」。生产永远用默认那个。 */
  lower: DefinitionArtifactLowerer;
}

export function compileDefinitionBundle(
  source: unknown,
  context: DefinitionCompilerContext
): DefinitionCompileResult {
  return compileDefinitionBundleWith(source, context, {
    lower: lowerDefinitionArtifact,
  });
}

export function compileDefinitionBundleWith(
  source: unknown,
  context: DefinitionCompilerContext,
  options: DefinitionCompileOptions
): DefinitionCompileResult {
  /* ---- 阶段 1:parse ---- */
  const parsed = parseDefinitionBundle(source);
  if (!parsed.ok) {
    return {
      ok: false,
      sourceHash: null,
      artifact: null,
      report: reportOf([], parsed.issues),
    };
  }
  const sourceHash = canonicalSha256(parsed.bundle);

  /* ---- 阶段 2+3:validate / normalize ---- */
  const validated = validateDefinitionBundle(parsed.bundle);
  const issues: DefinitionCompileIssue[] = [...validated.issues];

  /* ---- 阶段 4:link ---- */
  issues.push(
    ...linkDefinitionBundle(
      validated.program,
      context.target,
      context.previousIdentity
    )
  );

  const errors = issues.filter((candidate) => candidate.severity === 'error');

  /* ---- 阶段 5–8:compatibility / preflight / matrix ---- */
  /*
   * 出错了也照跑:任务书要的是「report 完整」—— 每一个还能被分类的绑定都要有
   * 一条 entry。只在真的少了工具/字段索引时跳过(那些绑定会落 unsupported)。
   */
  const compatibility = analyzeCompatibility(
    validated.program,
    context,
    blockedBindingIds(validated.program, errors)
  );
  issues.push(...compatibility.issues);

  const report = reportOf(compatibility.entries, issues);
  if (errors.length > 0) {
    return { ok: false, sourceHash, artifact: null, report };
  }

  /* ---- 阶段 9:emit(降级两遍,比字节) ---- */
  const loweringInput = {
    program: validated.program,
    target: context.target,
    entries: compatibility.entries,
    sourceHash,
  };
  const first = canonicalStringify(options.lower(loweringInput));
  const second = canonicalStringify(options.lower(loweringInput));
  if (first !== second) {
    return {
      ok: false,
      sourceHash,
      artifact: null,
      report: reportOf(compatibility.entries, [
        ...issues,
        error(
          'EMIT_NONDETERMINISTIC',
          'emit',
          '',
          {},
          'lowering the same input twice produced different bytes',
          'remove the clock, randomness or environment read from the lowering path'
        ),
      ]),
    };
  }

  const draft = JSON.parse(second) as Omit<
    CompiledDefinitionArtifact,
    'artifactHash'
  >;
  return {
    ok: true,
    sourceHash,
    // 产物哈希算的是「除它自己以外的全部内容」,所以最后才盖上去。
    artifact: { ...draft, artifactHash: canonicalSha256(draft) },
    report,
  };
}

/**
 * 出过错的绑定 —— 它们一律 `publication:'blocked'`。
 *
 * 归属规则:错**点了名**某个绑定,就只封那一个;没点名(工具级/模型级的错,
 * 比如选择器指了个不存在的模型)才封它下面的全部绑定。反过来做的话,一个模型
 * 的参数写漏了会把同一个面上另外五个完全正常的模型一起封掉 —— 而报告里没有
 * 任何一条信息能解释它们为什么没了。
 */
function blockedBindingIds(
  program: NormalizedProgram,
  errors: readonly DefinitionCompileIssue[]
): ReadonlySet<string> {
  const blocked = new Set<string>();
  for (const binding of program.bindings) {
    const hit = errors.some((candidate) => {
      if (candidate.scope.bindingId !== undefined)
        return candidate.scope.bindingId === binding.binding.bindingId;
      return (
        candidate.scope.toolId === binding.binding.toolId ||
        candidate.scope.canonicalModelId === binding.model.canonicalModelId
      );
    });
    if (hit) blocked.add(binding.binding.bindingId);
  }
  return blocked;
}

function reportOf(
  entries: DefinitionCompatibilityReport['entries'],
  issues: readonly DefinitionCompileIssue[]
): DefinitionCompatibilityReport {
  return {
    compilerVersion: DEFINITION_COMPILER_VERSION,
    entries,
    issues: sortIssues(issues),
  };
}

/**
 * 排序键:`(toolId, canonicalModelId, bindingId, fieldId, code, path)`,缺席的
 * 作用域按空串排在最前。
 *
 * 为什么非排不可:report 会被存进对账记录并逐版比对。发射顺序取决于阶段的实现
 * 细节(哪个循环先跑),换个实现就会让一份**没变**的报告看起来变了。
 */
function sortIssues(
  issues: readonly DefinitionCompileIssue[]
): DefinitionCompileIssue[] {
  const key = (candidate: DefinitionCompileIssue): string[] => [
    candidate.scope.toolId ?? '',
    candidate.scope.canonicalModelId ?? '',
    candidate.scope.bindingId ?? '',
    candidate.scope.fieldId ?? '',
    candidate.code,
    candidate.path,
  ];

  return [...issues].sort((left, right) => {
    const leftKey = key(left);
    const rightKey = key(right);
    for (let index = 0; index < leftKey.length; index += 1) {
      if (leftKey[index] === rightKey[index]) continue;
      return leftKey[index] < rightKey[index] ? -1 : 1;
    }
    return 0;
  });
}
