/**
 * 降级(lowering)—— 把校验过的 bundle + 兼容性判定,摊成**两面产物**。
 *
 * 两面的区别不是「多一点少一点」,是**受众**:
 * - `client` 只装呈现所需的东西(工具面、字段、条件、计价规则、中立映射),
 *   而且**只装接得住的绑定**。它会整份发到浏览器 —— 供应商 slug、端点 id、
 *   方言键、名录行一律不在这里出现,不是因为它们是密钥,是因为它们一旦进了
 *   浏览器就等于对外公开了我们的供给结构。
 * - `server` 装**每一个通过形状校验的绑定**,包括当前接不住的那些,连同它们的
 *   兼容性状态。它是审计面:没有它,「这个模型怎么在前台不见了」永远查不出来。
 *
 * 上层就是靠这条性质来自证确定性的(调两次、比字节),所以这里不许读时钟、
 * 不许排序时依赖环境、不许把 Set/Map 直接塞进产物。
 */
import type {
  CompiledClientModelDefinition,
  CompiledClientToolDefinition,
  DefinitionCompatibilityStatus,
} from '@/shared/contracts/tool-definition';

import { DEFINITION_COMPILER_VERSION } from './canonical-json';
import type { NormalizedProgram } from './program';
import type {
  CompiledDefinitionArtifact,
  DefinitionCompatibilityEntry,
  DefinitionRuntimeTarget,
} from './types';

/** 客户端拿得到的四档状态。`unsupported` 不在其中 —— 它连壳都不发。 */
const CLIENT_STATUSES: ReadonlySet<DefinitionCompatibilityStatus> = new Set([
  'native',
  'renderer-required',
  'adapter-required',
  'runtime-required',
]);

export interface DefinitionLoweringInput {
  program: NormalizedProgram;
  target: DefinitionRuntimeTarget;
  entries: readonly DefinitionCompatibilityEntry[];
  sourceHash: string;
}

/**
 * 产物**不含** `artifactHash`:那个值是「除它自己以外的全部内容」的哈希,
 * 只能由上层在比对完两次降级之后再盖上去。
 */
export type DefinitionArtifactLowerer = (
  input: DefinitionLoweringInput
) => Omit<CompiledDefinitionArtifact, 'artifactHash'>;

export const lowerDefinitionArtifact: DefinitionArtifactLowerer = (input) => {
  const { program, target, entries, sourceHash } = input;
  const entryById = new Map(entries.map((entry) => [entry.bindingId, entry]));

  const clientTools: CompiledClientToolDefinition[] = [];
  const serverTools: CompiledClientToolDefinition[] = [];
  const clientBindingIds: string[] = [];
  const publicBindingIds: string[] = [];
  const auditBindingIds: string[] = [];

  for (const indexed of program.tools) {
    const toolId = indexed.tool.toolId;
    const pricingRules = program.bundle.pricingRules.filter(
      (rule) => rule.toolId === toolId
    );

    const clientModels: CompiledClientModelDefinition[] = [];
    const serverModels: CompiledClientModelDefinition[] = [];

    for (const binding of program.bindings) {
      if (binding.binding.toolId !== toolId) continue;
      const entry = entryById.get(binding.binding.bindingId);
      if (!entry) continue;

      const compiled: CompiledClientModelDefinition = {
        // 模型定义收窄到**这一个工具的那一条绑定**:同一个模型接在三个面上时,
        // 三个面各拿各的,前端不必再自己挑(挑错了就是把 i2i 的字段画在 t2i 上)。
        definition: { ...binding.model, bindings: [binding.binding] },
        binding: binding.binding,
        compatibility: entry.status,
      };

      serverModels.push(compiled);
      auditBindingIds.push(binding.binding.bindingId);

      if (!CLIENT_STATUSES.has(entry.status)) continue;
      clientModels.push(compiled);
      clientBindingIds.push(binding.binding.bindingId);
      if (entry.publication === 'public')
        publicBindingIds.push(binding.binding.bindingId);
    }

    serverTools.push({ tool: indexed.tool, models: serverModels, pricingRules });
    // 一个模型都接不住的工具面不发到客户端:那是一块点不动的空壳。
    if (clientModels.length > 0)
      clientTools.push({ tool: indexed.tool, models: clientModels, pricingRules });
  }

  return {
    compilerVersion: DEFINITION_COMPILER_VERSION,
    runtimeVersion: target.runtimeVersion,
    definitionVersion: program.bundle.manifestVersion,
    sourceHash,
    client: {
      tools: clientTools,
      // 三张名单都是**集合**,按 id 排序:它们的用途是「在不在里面」,
      // 保留发射顺序只会让「模型换了个位置」看起来像名单变了。
      publicBindings: [...publicBindingIds].sort(),
      shadowBindings: [...clientBindingIds].sort(),
    },
    server: {
      tools: serverTools,
      auditBindings: [...auditBindingIds].sort(),
    },
  };
};
