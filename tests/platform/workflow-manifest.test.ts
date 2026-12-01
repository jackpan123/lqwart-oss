/**
 * LicenseLintGate fixture(蓝图 05-13 AC4):红线/条款/漂移逐条机器可判。
 * 黑名单纪律(拍板 §5-e):FLUX-dev/Fill/Kontext-dev 名称级命中即红,
 * 无视 manifest 自报声明。
 */
import { describe, expect, it } from 'vitest';
import {
  type DepModel,
  lintManifestLicense,
  lintManifestPrecision,
  lintWorkflowManifest,
  WorkflowManifestSchema,
  type WorkflowManifest,
} from '@/shared/contracts/workflow-manifest';

const SHA = 'a'.repeat(64);

const depModel = (over: Partial<DepModel> = {}): DepModel => ({
  name: 'sd_xl_base_1.0.safetensors',
  source: 'hf:stabilityai/stable-diffusion-xl-base-1.0',
  revision: 'deadbeef',
  sha256: SHA,
  license: 'openrail++',
  commercialUse: 'allowed',
  ...over,
});

const manifest = (models: DepModel[]): WorkflowManifest =>
  WorkflowManifestSchema.parse({
    slug: 'fixture-wf',
    canonicalModelId: 'fixture-1.0',
    capability: 'image.t2i',
    mediaType: 'image',
    inputSchema: { prompt: { type: 'string', required: true, node: '6.text' } },
    dependencies: { models, customNodes: [] },
    runtime: {
      gpu: 'L4',
      timeoutSeconds: 600,
      memorySnapshot: false,
      maxContainers: 2,
    },
    benchmark: {
      p95LatencySeconds: null,
      unitCostUsdEst: null,
      goldenSampleRef: 'workflows/fixture-wf/golden/',
    },
  });

describe('LicenseLintGate(AC4)', () => {
  it('SDXL(openrail++/allowed)→ 绿', () => {
    const r = lintManifestLicense(manifest([depModel()]));
    expect(r.ok).toBe(true);
    expect(r.violations).toEqual([]);
  });

  it('Wan(apache-2.0/allowed)→ 绿', () => {
    const r = lintManifestLicense(
      manifest([
        depModel({
          name: 'wan2.1_vace_14B_fp16.safetensors',
          source: 'hf:Wan-AI/Wan2.1-VACE-14B',
          license: 'apache-2.0',
        }),
      ])
    );
    expect(r.ok).toBe(true);
  });

  it('FLUX-dev → 名称红线 + forbidden 双红(即使声明造假也拦)', () => {
    const honest = lintManifestLicense(
      manifest([
        depModel({
          name: 'flux1-dev.safetensors',
          source: 'hf:black-forest-labs/FLUX.1-dev',
          license: 'flux-dev-non-commercial',
          commercialUse: 'forbidden',
        }),
      ])
    );
    expect(honest.ok).toBe(false);
    expect(honest.violations.some((v) => v.startsWith('[red-line]'))).toBe(true);
    expect(honest.violations.some((v) => v.startsWith('[forbidden]'))).toBe(true);

    // 声明造假(自报 allowed + 假 license id):名称红线仍拦
    const forged = lintManifestLicense(
      manifest([
        depModel({
          name: 'flux1-dev.safetensors',
          source: 'hf:black-forest-labs/FLUX.1-dev',
          license: 'apache-2.0',
          commercialUse: 'allowed',
        }),
      ])
    );
    expect(forged.ok).toBe(false);
    expect(forged.violations.some((v) => v.startsWith('[red-line]'))).toBe(true);
  });

  it.each([
    ['flux1-fill-dev.safetensors', 'hf:black-forest-labs/FLUX.1-Fill-dev'],
    ['flux1-kontext-dev.safetensors', 'hf:black-forest-labs/FLUX.1-Kontext-dev'],
    ['insightface antelopev2', 'github:deepinsight/insightface'],
    ['mmaudio_large_44k.pth', 'hf:hkchengrex/MMAudio'],
  ])('%s → 名称红线红(§5-e/§5-d 黑名单)', (name, source) => {
    const r = lintManifestLicense(
      manifest([depModel({ name, source, commercialUse: 'forbidden' })])
    );
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.startsWith('[red-line]'))).toBe(true);
  });

  it('flux-schnell(Apache-2.0 白名单)不被 FLUX pattern 误伤', () => {
    const r = lintManifestLicense(
      manifest([
        depModel({
          name: 'flux1-schnell.safetensors',
          source: 'hf:black-forest-labs/FLUX.1-schnell',
          license: 'apache-2.0',
        }),
      ])
    );
    expect(r.ok).toBe(true);
  });

  it('conditional 缺 condition/surfacedAt → 红;齐备 → 绿', () => {
    const missing = lintManifestLicense(
      manifest([
        depModel({ name: 'ltx-2.safetensors', license: 'ltx-2-community', commercialUse: 'conditional' }),
      ])
    );
    expect(missing.ok).toBe(false);
    expect(missing.violations.filter((v) => v.startsWith('[conditional]'))).toHaveLength(2);

    const complete = lintManifestLicense(
      manifest([
        depModel({
          name: 'ltx-2.safetensors',
          license: 'ltx-2-community',
          commercialUse: 'conditional',
          condition: '非 OSI community license,条款以许可证原文为准(§5-g)',
          surfacedAt: '/settings/license',
        }),
      ])
    );
    expect(complete.ok).toBe(true);
  });

  it('region-restricted 缺 regions → 红;带 regions → 绿(geoBlock 可派生)', () => {
    const missing = lintManifestLicense(
      manifest([
        depModel({
          name: 'hunyuan_video.safetensors',
          license: 'tencent-hunyuan-community',
          commercialUse: 'region-restricted',
        }),
      ])
    );
    expect(missing.ok).toBe(false);
    expect(missing.violations.some((v) => v.startsWith('[region]'))).toBe(true);

    const complete = lintManifestLicense(
      manifest([
        depModel({
          name: 'hunyuan_video.safetensors',
          license: 'tencent-hunyuan-community',
          commercialUse: 'region-restricted',
          regions: ['EU', 'UK', 'KR'],
        }),
      ])
    );
    expect(complete.ok).toBe(true);
  });

  it('review-required(RMBG GPL-3.0 SaaS)→ 法务签字前恒红', () => {
    const r = lintManifestLicense(
      manifest([
        depModel({
          name: 'rmbg-2.0.safetensors',
          license: 'gpl-3.0',
          commercialUse: 'review-required',
        }),
      ])
    );
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.startsWith('[review]'))).toBe(true);
  });

  it('声明与目录漂移(cc-by-nc-4.0 自报 allowed)→ 红', () => {
    const r = lintManifestLicense(
      manifest([
        depModel({ name: 'some-nc-model.pth', license: 'cc-by-nc-4.0', commercialUse: 'allowed' }),
      ])
    );
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.startsWith('[drift]'))).toBe(true);
  });

  it('R8:未知 license 自报 allowed → 红(不得自证商用友好);其余分类不需背书', () => {
    const unlisted = lintManifestLicense(
      manifest([
        depModel({ name: 'x.pth', license: 'some-new-license-1.0', commercialUse: 'allowed' }),
      ])
    );
    expect(unlisted.ok).toBe(false);
    expect(unlisted.violations.some((v) => v.startsWith('[unlisted]'))).toBe(true);

    // conditional 有自身条款约束(R3),不因目录缺席额外判红
    const conditionalUnlisted = lintManifestLicense(
      manifest([
        depModel({
          name: 'y.pth',
          license: 'some-new-license-1.0',
          commercialUse: 'conditional',
          condition: '以许可证原文为准',
          surfacedAt: '/settings/license',
        }),
      ])
    );
    expect(conditionalUnlisted.ok).toBe(true);
  });

  it('目录前缀匹配限版本后缀:apache-2.0-noncommercial-addendum 不误命中白名单(review 修正)', () => {
    const r = lintManifestLicense(
      manifest([
        depModel({
          name: 'z.safetensors',
          license: 'apache-2.0-noncommercial-addendum',
          commercialUse: 'allowed',
        }),
      ])
    );
    // 不命中 apache-2.0 条目 → 无 drift 掩护 → 落 R8 红
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.startsWith('[unlisted]'))).toBe(true);
  });

  it('缺 license/commercialUse → schema 红(R1:声明缺失即拒,非默认放行)', () => {
    const raw = {
      slug: 'fixture-wf',
      canonicalModelId: 'fixture-1.0',
      capability: 'image.t2i',
      mediaType: 'image',
      inputSchema: {},
      dependencies: {
        models: [{ name: 'x.safetensors', source: 'hf:x/x', revision: 'r', sha256: SHA }],
        customNodes: [],
      },
      runtime: { gpu: 'L4', timeoutSeconds: 600, memorySnapshot: false, maxContainers: 1 },
      benchmark: { p95LatencySeconds: null, unitCostUsdEst: null, goldenSampleRef: 'g/' },
    };
    const r = lintWorkflowManifest(raw);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.includes('license'))).toBe(true);
    expect(r.violations.some((v) => v.includes('commercialUse'))).toBe(true);
  });

  it('customNodes 同受门禁(ReActor 节点 → 红)', () => {
    const m = WorkflowManifestSchema.parse({
      slug: 'fixture-wf',
      canonicalModelId: 'fixture-1.0',
      capability: 'image.t2i',
      mediaType: 'image',
      inputSchema: {},
      dependencies: {
        models: [],
        customNodes: [
          {
            name: 'comfyui-reactor-node',
            repo: 'github:Gourieff/comfyui-reactor-node',
            revision: 'main',
            license: 'gpl-3.0',
            commercialUse: 'forbidden',
          },
        ],
      },
      runtime: { gpu: 'L4', timeoutSeconds: 600, memorySnapshot: false, maxContainers: 1 },
      benchmark: { p95LatencySeconds: null, unitCostUsdEst: null, goldenSampleRef: 'g/' },
    });
    const r = lintManifestLicense(m);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.includes('customNode'))).toBe(true);
  });

  it('inputSchema.node 单地址归一为数组(PoC 规范修订)', () => {
    const m = manifest([depModel()]);
    expect(m.inputSchema.prompt.node).toEqual(['6.text']);
  });
});

/**
 * PrecisionEvidenceGate:施工建议 §2 末「量化降档须先做全精度对照」的
 * 机器化。W4 Qwen 的对照见 docs/runbooks/qwen-precision-ab.md。
 */
describe('PrecisionEvidenceGate', () => {
  const precision = {
    chosen: 'fp8mixed',
    comparedAgainst: 'bf16',
    evidenceRef: 'docs/runbooks/qwen-precision-ab.md',
    decidedAt: '2026-08-08',
  };
  const withPrecision = (models: DepModel[], p: unknown = precision) =>
    WorkflowManifestSchema.parse({
      ...manifest(models),
      ...(p === undefined ? {} : { precision: p }),
    });

  it('全精度依赖无需 precision 节 → 绿(向后兼容 sdxl-t2i)', () => {
    const r = lintManifestPrecision(manifest([depModel()]));
    expect(r.ok).toBe(true);
  });

  it('fp16 不是量化标记 → 不触发', () => {
    const r = lintManifestPrecision(
      manifest([depModel({ name: 'wan2.1_vace_14B_fp16.safetensors' })])
    );
    expect(r.ok).toBe(true);
  });

  it('含 fp8 权重但缺 precision 节 → 红', () => {
    const r = lintManifestPrecision(
      manifest([depModel({ name: 'qwen_image_edit_2511_fp8mixed.safetensors' })])
    );
    expect(r.ok).toBe(false);
    expect(r.violations[0]).toContain('fp8mixed');
  });

  it.each([
    'qwen_image_edit_2511_fp8mixed.safetensors',
    'qwen_2.5_vl_7b_fp8_scaled.safetensors',
    'model_int8_convrot.safetensors',
    'flux1-dev-nf4.safetensors',
    'model-Q4_K_M.gguf',
    'llama_awq.safetensors',
    'vl_7b_nvfp4.safetensors',
  ])('量化标记 %s 被识别', (name) => {
    expect(lintManifestPrecision(manifest([depModel({ name })])).ok).toBe(false);
  });

  it('point8 之类不误命中 int8(前边界)', () => {
    const r = lintManifestPrecision(
      manifest([depModel({ name: 'checkpoint8_final.safetensors' })])
    );
    expect(r.ok).toBe(true);
  });

  it('声明齐全 → 绿', () => {
    const r = lintManifestPrecision(
      withPrecision([
        depModel({ name: 'qwen_image_edit_2511_fp8mixed.safetensors' }),
      ])
    );
    expect(r.ok).toBe(true);
  });

  it('chosen 与 comparedAgainst 相同 → 红(不构成对照)', () => {
    const r = lintManifestPrecision(
      withPrecision(
        [depModel({ name: 'qwen_image_edit_2511_fp8mixed.safetensors' })],
        { ...precision, comparedAgainst: 'fp8mixed' }
      )
    );
    expect(r.ok).toBe(false);
    expect(r.violations[0]).toContain('不构成对照');
  });

  it('完整入口串联 license 与 precision 两类 violation', () => {
    const r = lintWorkflowManifest(
      manifest([
        depModel({
          name: 'flux1-fill-dev-fp8.safetensors',
          license: 'apache-2.0',
          commercialUse: 'allowed',
        }),
      ])
    );
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.includes('[precision]'))).toBe(true);
    expect(r.violations.some((v) => v.includes('[red-line]'))).toBe(true);
  });
});
