/**
 * workflow 图结构一致性(runbook modal-comfyui-poc §4.3 正式化):
 * manifest 注入位 ↔ workflow_api.json ↔ workflow.json 三向防漂移
 * + 真实 workflows/ 资产全量扫描。
 */
import { describe, expect, it } from 'vitest';
import {
  type ApiGraph,
  checkWorkflowGraphs,
  type UiGraph,
} from '@/platform/registry/workflow-graph';
import {
  WorkflowManifestSchema,
  type WorkflowManifest,
} from '@/shared/contracts/workflow-manifest';

const SHA = 'c'.repeat(64);

const manifestWith = (node: string | string[]): WorkflowManifest =>
  WorkflowManifestSchema.parse({
    slug: 'graph-fixture',
    canonicalModelId: 'graphfix-1.0',
    capability: 'image.t2i',
    mediaType: 'image',
    inputSchema: { prompt: { type: 'string', required: true, node } },
    dependencies: {
      models: [
        {
          name: 'w.safetensors',
          source: 'hf:o/w',
          revision: 'r',
          sha256: SHA,
          license: 'apache-2.0',
          commercialUse: 'allowed',
        },
      ],
      customNodes: [],
    },
    runtime: { gpu: 'L4', timeoutSeconds: 600, memorySnapshot: false, maxContainers: 1 },
    benchmark: { p95LatencySeconds: null, unitCostUsdEst: null, goldenSampleRef: 'g/' },
  });

const api: ApiGraph = {
  '6': { class_type: 'CLIPTextEncode', inputs: { text: 'hi', clip: ['4', 1] } },
  '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'w.safetensors' } },
};
const ui: UiGraph = {
  nodes: [
    { id: 6, type: 'CLIPTextEncode' },
    { id: 4, type: 'CheckpointLoaderSimple' },
    { id: 99, type: 'Note' },
  ],
};

describe('checkWorkflowGraphs', () => {
  it('注入位真实存在且为标量位 → 绿', () => {
    const r = checkWorkflowGraphs(manifestWith('6.text'), api, ui);
    expect(r.violations).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('注入位节点不存在 / 输入名不存在 → 红', () => {
    expect(
      checkWorkflowGraphs(manifestWith('42.text'), api, ui).violations[0]
    ).toContain('节点 42 不在');
    expect(
      checkWorkflowGraphs(manifestWith('6.missing'), api, ui).violations[0]
    ).toContain('无输入位');
  });

  it('注入位指向连线位(link)→ 红(不可作参数注入目标)', () => {
    const r = checkWorkflowGraphs(manifestWith('6.clip'), api, ui);
    expect(r.ok).toBe(false);
    expect(r.violations[0]).toContain('连线位');
  });

  it('API 节点在 UI 原件缺失或类型漂移 → 红', () => {
    const drifted: ApiGraph = {
      ...api,
      '7': { class_type: 'CLIPTextEncode', inputs: { text: 'x' } },
    };
    const r = checkWorkflowGraphs(manifestWith('6.text'), drifted, ui);
    expect(r.violations.some((v) => v.includes('不存在于 workflow.json'))).toBe(true);

    const wrongType: UiGraph = {
      nodes: [{ id: 6, type: 'KSampler' }, { id: 4, type: 'CheckpointLoaderSimple' }],
    };
    const r2 = checkWorkflowGraphs(manifestWith('6.text'), api, wrongType);
    expect(r2.violations.some((v) => v.includes('类型漂移'))).toBe(true);
  });

  it('link 引用悬空 → 红', () => {
    const dangling: ApiGraph = {
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'hi', clip: ['404', 0] } },
    };
    const uiOne: UiGraph = { nodes: [{ id: 6, type: 'CLIPTextEncode' }] };
    const r = checkWorkflowGraphs(manifestWith('6.text'), dangling, uiOne);
    expect(r.violations.some((v) => v.includes('引用不存在的节点'))).toBe(true);
  });
});
