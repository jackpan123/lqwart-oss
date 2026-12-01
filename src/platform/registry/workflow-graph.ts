/**
 * workflow_api.json ↔ workflow.json ↔ manifest 结构一致性(runbook
 * modal-comfyui-poc §4.3 待办正式化,W4 工具链)。
 *
 * 定位:workflow_api.json 是 UI 原件的 API 格式派生物(links 表驱动转换、
 * 折叠 PrimitiveNode/Note),部署冒烟仍是语义权威;本校验器抓**结构级
 * 漂移**——手编 API 图错节点/错地址、manifest 参数注入位失配——不做全量
 * UI→API 语义转换(该转换器待首个真实第二用例时评估,登记 W4-3)。
 */
import type { WorkflowManifest } from '@/shared/contracts/workflow-manifest';

/** ComfyUI API 格式:{ "<nodeId>": { class_type, inputs } }。 */
export interface ApiGraph {
  [nodeId: string]: {
    class_type: string;
    inputs: Record<string, unknown>;
  };
}

/** ComfyUI UI 格式(校验只消费 nodes 的 id/type;subgraph 见下)。 */
export interface UiGraph {
  nodes: { id: number; type: string }[];
  /** ComfyUI Subgraph 特性(2511 官方模板起):子图节点也算 UI 原件。 */
  definitions?: {
    subgraphs?: { id: string; nodes: { id: number; type: string }[] }[];
  };
}

const isLinkRef = (v: unknown): v is [string, number] =>
  Array.isArray(v) &&
  v.length === 2 &&
  typeof v[0] === 'string' &&
  typeof v[1] === 'number';

/** UI 折叠期转换会把 PrimitiveNode/Note 等吸收进目标节点,只减不增。 */
const UI_ONLY_TYPES = new Set(['PrimitiveNode', 'Note', 'MarkdownNote', 'Reroute']);

export function checkWorkflowGraphs(
  manifest: WorkflowManifest,
  apiGraph: ApiGraph,
  uiGraph: UiGraph
): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  // 顶层 + 全部子图节点并入(子图 id 空间独立,撞顶层 id 时后到覆盖——
  // 校验目的仅「API 节点在 UI 原件可寻同 id 同 type」,官方模板未见撞号)。
  const allUiNodes = [
    ...uiGraph.nodes,
    ...(uiGraph.definitions?.subgraphs ?? []).flatMap((sg) => sg.nodes),
  ];
  const uiById = new Map(allUiNodes.map((n) => [String(n.id), n]));

  // ① manifest.inputSchema 参数注入位必须真实存在且是标量位(非 link)
  for (const [field, spec] of Object.entries(manifest.inputSchema)) {
    for (const addr of spec.node) {
      const dot = addr.indexOf('.');
      const nodeId = dot < 0 ? addr : addr.slice(0, dot);
      const inputKey = dot < 0 ? '' : addr.slice(dot + 1);
      const node = apiGraph[nodeId];
      if (!node) {
        violations.push(
          `[inject] ${manifest.slug}.inputSchema.${field}: 节点 ${nodeId} 不在 workflow_api.json`
        );
        continue;
      }
      if (!inputKey || !(inputKey in node.inputs)) {
        violations.push(
          `[inject] ${manifest.slug}.inputSchema.${field}: ${nodeId}(${node.class_type}) 无输入位 "${inputKey}"`
        );
        continue;
      }
      if (isLinkRef(node.inputs[inputKey])) {
        violations.push(
          `[inject] ${manifest.slug}.inputSchema.${field}: ${addr} 是节点连线位,不可作参数注入目标`
        );
      }
    }
  }

  // ② API 图每节点须能在 UI 原件中找到同 id 同 type 的对应(防手编漂移)
  for (const [nodeId, node] of Object.entries(apiGraph)) {
    const uiNode = uiById.get(nodeId);
    if (!uiNode) {
      violations.push(
        `[derive] ${manifest.slug}: API 节点 ${nodeId}(${node.class_type}) 不存在于 workflow.json`
      );
    } else if (uiNode.type !== node.class_type) {
      violations.push(
        `[derive] ${manifest.slug}: 节点 ${nodeId} 类型漂移 API=${node.class_type} ≠ UI=${uiNode.type}`
      );
    }
  }

  // ③ API 图内 link 引用闭合(引用的节点必须在图内)
  for (const [nodeId, node] of Object.entries(apiGraph)) {
    for (const [key, val] of Object.entries(node.inputs)) {
      if (isLinkRef(val) && !apiGraph[val[0]]) {
        violations.push(
          `[link] ${manifest.slug}: ${nodeId}.${key} 引用不存在的节点 ${val[0]}`
        );
      }
    }
  }

  // ④ 折叠只减不增:可折叠类型之外的 UI 计算节点数应 ≥ API 节点数
  // (subgraph 占位节点的 type 是子图 uuid,非计算节点,一并排除)
  const subgraphIds = new Set(
    (uiGraph.definitions?.subgraphs ?? []).map((sg) => sg.id)
  );
  const uiComputeCount = allUiNodes.filter(
    (n) => !UI_ONLY_TYPES.has(n.type) && !subgraphIds.has(n.type)
  ).length;
  if (Object.keys(apiGraph).length > uiComputeCount) {
    violations.push(
      `[derive] ${manifest.slug}: API 节点数 ${Object.keys(apiGraph).length} > UI 计算节点数 ${uiComputeCount}(折叠只减不增)`
    );
  }

  return { ok: violations.length === 0, violations };
}
