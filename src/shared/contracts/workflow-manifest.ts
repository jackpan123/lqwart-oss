/**
 * WorkflowManifest 契约 + LicenseLintGate(蓝图 05-13 B.5/B.7,W4 T1+T2)。
 *
 * workflows/{slug}/manifest.yaml 的 zod 单一来源:资产布局、依赖权重的
 * license 声明、registry seed 派生(AC5:manifest = seed 单一源)。本文件
 * 零 IO——YAML 读取在 scripts/workflows/*,契约层保持可被 CI/测试/BFF 复用。
 *
 * license 是构建期门禁,不是策略文档(B.5):非商用权重永不进部署/registry,
 * CI fail 先于 merge。红线目录 2026-07 版 + 2026-08-07 拍板 §5-d/e 增补,
 * 季度复核(卷13 登记)。
 */
import { z } from 'zod';

// —— 依赖声明:每条权重/自定义节点必带 license + commercialUse(缺失即拒)——

export const COMMERCIAL_USE_VALUES = [
  'allowed',
  'forbidden',
  'conditional',
  'region-restricted',
  'review-required',
] as const;
export type CommercialUse = (typeof COMMERCIAL_USE_VALUES)[number];

export const DepModelSchema = z.object({
  name: z.string().min(1),
  source: z.string().min(1), // e.g. hf:stabilityai/stable-diffusion-xl-base-1.0
  revision: z.string().min(1), // 权重 pin(供应链纪律,不可漂移)
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int().positive().optional(),
  license: z.string().min(1),
  commercialUse: z.enum(COMMERCIAL_USE_VALUES),
  /** conditional 必填:条款摘要(以许可证原文为准,不得自行演绎门槛数字)。 */
  condition: z.string().min(1).optional(),
  /** conditional 必填:产品透出位置(如 /settings/license)。 */
  surfacedAt: z.string().min(1).optional(),
  /** region-restricted 必填:被限地区(ISO 区域码,seed 派生 geoBlock)。 */
  regions: z.array(z.string().min(1)).nonempty().optional(),
});
export type DepModel = z.infer<typeof DepModelSchema>;

export const DepNodeSchema = z.object({
  name: z.string().min(1),
  repo: z.string().min(1), // e.g. github:kijai/ComfyUI-WanVideoWrapper
  revision: z.string().min(1),
  license: z.string().min(1),
  commercialUse: z.enum(COMMERCIAL_USE_VALUES),
  condition: z.string().min(1).optional(),
  surfacedAt: z.string().min(1).optional(),
  regions: z.array(z.string().min(1)).nonempty().optional(),
});
export type DepNode = z.infer<typeof DepNodeSchema>;

// —— manifest 主体(形态以 workflows/sdxl-t2i 实际布局为准;node 数组化
// 是 PoC 已登记的规范修订:双编码器需同参写多节点)——

const InputFieldSchema = z.object({
  type: z.string().min(1),
  required: z.boolean().optional(),
  /** workflow_api.json 节点寻址 "<nodeId>.<inputName>";单地址自动归一为数组。 */
  node: z
    .union([z.string().min(1), z.array(z.string().min(1)).nonempty()])
    .transform((v) => (typeof v === 'string' ? [v] : v)),
  values: z.array(z.string()).optional(),
  default: z.unknown().optional(),
});

const RuntimeSchema = z.object({
  gpu: z.string().min(1), // L4 / A10G / A100-40 / ...
  timeoutSeconds: z.number().int().positive(),
  scaledownWindowSeconds: z.number().int().positive().optional(),
  memorySnapshot: z.boolean(),
  maxContainers: z.number().int().positive(), // runaway 上闸(Starter GPU 并发硬顶 10)
});

const BenchmarkSchema = z.object({
  /** 09-03 ColdStartMeasurementProtocol 协议值;实测前为 null(估算不冒充实测)。 */
  p95LatencySeconds: z.number().positive().nullable(),
  unitCostUsdEst: z.number().positive().nullable(),
  goldenSampleRef: z.string().min(1),
});

const SourceSchema = z.object({
  template: z.string().min(1), // 模板库原件 pin(repo@sha:path)
  templateLicense: z.string().min(1),
  conversion: z.string().min(1),
});

// 精度定档存证。施工建议 §2 末的门禁:量化权重(fp8/int8/...)对质量的影响
// 无第三方评测,须先做与全精度的 golden-set 对照再定生产精度。本节把那句
// 文档承诺变成可被 lint 校验的字段 —— 见 lintManifestPrecision。
const PrecisionSchema = z.object({
  chosen: z.string().min(1), // 生产采用的精度档,e.g. fp8mixed
  comparedAgainst: z.string().min(1), // 对照基准,e.g. bf16
  evidenceRef: z.string().min(1), // 实验记录路径(仓库相对)
  decidedAt: z.string().min(1),
});

// registry seed 派生节(AC5 单一源):迁移里已 seed 的行必须与本节一致,
// 冲突 → CI 红。credits/effectiveAtMs 是上架决策值(owner 定价),与
// benchmark 实测值语义分离。
const RegistrySeedSchema = z.object({
  family: z.string().min(1),
  displayName: z.string().min(1),
  capabilities: z.record(z.string(), z.boolean()),
  priority: z.number().int().nonnegative().default(50), // Lane2 带 50-89(B.8)
  enabled: z.boolean().default(true),
  pricing: z.object({
    priceVersionId: z.string().min(1), // e.g. pv0-sdxl-1.0(append-only 版本 id)
    credits: z.number().int().positive(),
    unit: z.enum(['job', 'image', 'second']),
    unitCostUsdEst: z.number().positive(),
    effectiveAtMs: z.number().int().positive(), // 显式 epoch-ms,保证 seed 幂等可复现
  }),
});

export const WorkflowManifestSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  canonicalModelId: z.string().min(1),
  capability: z.string().min(1), // e.g. image.t2i / image.i2i
  mediaType: z.enum(['image', 'video', 'audio']),
  inputSchema: z.record(z.string(), InputFieldSchema),
  dependencies: z.object({
    models: z.array(DepModelSchema),
    customNodes: z.array(DepNodeSchema),
  }),
  runtime: RuntimeSchema,
  benchmark: BenchmarkSchema,
  source: SourceSchema.optional(),
  registry: RegistrySeedSchema.optional(),
  /** 量化权重必填(lintManifestPrecision 强制);全精度配方可省。 */
  precision: PrecisionSchema.optional(),
});
export type WorkflowManifest = z.infer<typeof WorkflowManifestSchema>;

// —— LicenseWhitelist:license id → 权威判定(声明与目录漂移 → 红)——

export type LicenseWhitelist = Record<
  string,
  { commercialUse: CommercialUse; note?: string }
>;

/**
 * 红线/白名单目录(B.5 表 + 拍板增补;normalize 后前缀匹配 license id)。
 * LTX-2 口径(§5-g):community license 非 OSI,「<$10M ARR 免费商用」主张
 * 已被否决——condition 文案一律「以许可证原文为准」,不得写门槛数字。
 */
export const LICENSE_WHITELIST: LicenseWhitelist = {
  'apache-2.0': { commercialUse: 'allowed' },
  mit: { commercialUse: 'allowed' },
  'openrail++': { commercialUse: 'allowed', note: 'B.5 whitelist names SDXL explicitly' },
  'flux-dev-non-commercial': { commercialUse: 'forbidden' },
  'cc-by-nc': { commercialUse: 'forbidden', note: 'MMAudio 等,§5-d' },
  'gpl-3.0': {
    commercialUse: 'review-required',
    note: 'RMBG-2.0/BiRefNet SaaS 调用,法务签字前阻断',
  },
  'ltx-2-community': {
    commercialUse: 'conditional',
    note: '非 OSI;条款以许可证原文为准(§5-g),产品透出必需',
  },
  'tencent-hunyuan-community': {
    commercialUse: 'region-restricted',
    note: 'EU/UK/KR 排除',
  },
};

/**
 * 名称级红线(拍板 §5-e「黑名单含 FLUX-dev/Fill/Kontext-dev」+ B.5 红线目录):
 * 命中即红,无视 manifest 自报的 license/commercialUse——防声明造假或搞错。
 * 匹配对象:dep.name + dep.source(+ node.repo),lowercase。
 * 注意 flux-schnell(Apache-2.0)是白名单,pattern 不得误伤。
 */
export const RED_LINE_PATTERNS: { pattern: RegExp; reason: string }[] = [
  {
    pattern: /flux[-_.\s]?(1[-_.\s]?)?dev/,
    reason: 'FLUX-dev 权重 non-commercial(自托管服务形态被禁,§5-e)',
  },
  {
    pattern: /flux[-_.\s]?(1[-_.\s]?)?fill/,
    reason: 'FLUX Fill non-commercial(§5-e;iedit.outpaint 改 Qwen 外扩或供应商)',
  },
  {
    pattern: /kontext[-_.\s]?dev/,
    reason: 'FLUX Kontext-dev non-commercial(§5-e;商用须 BFL 授权,API 形态不走 manifest)',
  },
  { pattern: /insightface/, reason: 'InsightFace 非商用红线(B.5)' },
  { pattern: /reactor/, reason: 'ReActor GPL+非商用(B.5)' },
  { pattern: /infiniteyou/, reason: 'InfiniteYou 非商用(B.5)' },
  { pattern: /idm[-_.\s]?vton/, reason: 'IDM-VTON 非商用(B.5)' },
  {
    pattern: /mmaudio/,
    reason: 'MMAudio 权重 CC-BY-NC(§5-d,v2a 走供应商,不进自建)',
  },
];

export interface LintResult {
  ok: boolean;
  violations: string[];
}

const normalizeLicenseId = (license: string): string =>
  license.trim().toLowerCase();

/**
 * 目录查找:精确命中优先,其次「家族 + 版本后缀」命中(cc-by-nc-4.0 →
 * cc-by-nc)。前缀之后必须是纯版本形态(`-4.0`/`.1` 等数字点划)——
 * review 修正:裸 startsWith 会让 `apache-2.0-noncommercial-addendum`
 * 之类「基础协议+收紧附加条款」误命中 apache-2.0 白名单条目。
 */
const VERSION_SUFFIX = /^([-.][0-9][0-9.]*)?$/; // 空或纯数字点划版本,如 -4.0

function whitelistEntryFor(
  license: string,
  wl: LicenseWhitelist
): LicenseWhitelist[string] | undefined {
  const id = normalizeLicenseId(license);
  if (wl[id]) return wl[id];
  for (const key of Object.keys(wl)) {
    if (id.startsWith(key) && VERSION_SUFFIX.test(id.slice(key.length))) {
      return wl[key];
    }
  }
  return undefined;
}

/**
 * LicenseLintGate(B.5 五条规则 + 名称红线 + 目录漂移):
 *  R1 缺 license/commercialUse → 红(由 zod required 承担,见 lintWorkflowManifest)
 *  R2 commercialUse=forbidden → 红
 *  R3 conditional 缺 condition 或缺 surfacedAt(产品透出)→ 红
 *  R4 region-restricted 缺 regions → 红(seed 派生 geoBlock 需要)
 *  R5 review-required → 红(法务签字前阻断)
 *  R6 名称命中红线 pattern → 红(无视声明)
 *  R7 声明与 LICENSE_WHITELIST 目录不一致 → 红(声明漂移)
 *  R8 自报 allowed 但目录无背书 → 红(未知 license 不得自证商用友好)
 */
export function lintManifestLicense(
  m: WorkflowManifest,
  wl: LicenseWhitelist = LICENSE_WHITELIST
): LintResult {
  const violations: string[] = [];
  const deps: { kind: string; dep: DepModel | DepNode; haystack: string }[] = [
    ...m.dependencies.models.map((dep) => ({
      kind: 'model',
      dep,
      haystack: `${dep.name} ${dep.source}`.toLowerCase(),
    })),
    ...m.dependencies.customNodes.map((dep) => ({
      kind: 'customNode',
      dep,
      haystack: `${dep.name} ${dep.repo}`.toLowerCase(),
    })),
  ];

  for (const { kind, dep, haystack } of deps) {
    const label = `${m.slug}/${kind}:${dep.name}`;

    for (const { pattern, reason } of RED_LINE_PATTERNS) {
      if (pattern.test(haystack)) {
        violations.push(`[red-line] ${label}: ${reason}`);
      }
    }

    switch (dep.commercialUse) {
      case 'forbidden':
        violations.push(`[forbidden] ${label}: 非商用权重不得进部署/registry`);
        break;
      case 'conditional':
        if (!dep.condition)
          violations.push(`[conditional] ${label}: 缺 condition 条款摘要`);
        if (!dep.surfacedAt)
          violations.push(
            `[conditional] ${label}: 缺 surfacedAt 产品透出登记(条款未透出即拒)`
          );
        break;
      case 'region-restricted':
        if (!dep.regions?.length)
          violations.push(
            `[region] ${label}: 缺 regions 被限地区(无法派生 geoBlock 即拒)`
          );
        break;
      case 'review-required':
        violations.push(`[review] ${label}: 法务签字前阻断(B.5)`);
        break;
      case 'allowed':
        break;
    }

    const entry = whitelistEntryFor(dep.license, wl);
    if (entry && entry.commercialUse !== dep.commercialUse) {
      violations.push(
        `[drift] ${label}: 声明 commercialUse=${dep.commercialUse} 与目录 ${entry.commercialUse}(license=${dep.license})不一致`
      );
    }
    // R8(review 修正):自报 allowed 必须有目录背书——未知 license id
    // 声明 allowed 若静默放行,「防自报造假」防线对目录外条目失效。
    // 其余分类不需要背书:各自的规则(R2-R5)已构成约束。
    if (!entry && dep.commercialUse === 'allowed') {
      violations.push(
        `[unlisted] ${label}: license "${dep.license}" 不在 LICENSE_WHITELIST,自报 allowed 需目录背书(加条目或改分类)`
      );
    }
  }

  return { ok: violations.length === 0, violations };
}

/**
 * 量化标记:命中即视为「降档权重」。前边界要求非字母数字,避免 `point8`
 * 之类误命中 int8;后不设边界,因为 `fp8mixed`/`fp8_scaled` 都要算。
 */
const QUANTIZED_WEIGHT =
  /(^|[^a-z0-9])(fp8|fp4|int8|int4|nf4|nvfp4|mxfp8|gguf|awq|gptq)/i;

/**
 * PrecisionEvidenceGate:**依赖里出现量化权重,就必须附对照证据。**
 *
 * 来由是施工建议 §2 末的门禁——「精度降档对质量的影响无第三方评测,
 * 须做 bf16 vs fp8 的 golden-set 对照后再定生产精度」。那是一句文档承诺,
 * 靠人记得;本规则把它变成不可绕过的构建门,后续 Wan / ACE-Step 等家族
 * 自动继承,不必各自重新约定。
 *
 * 只校验声明完整性(零 IO 原则);`evidenceRef` 指向的文件是否真实存在,
 * 由脚本层 scripts/workflows/lint.ts 检查——那里才有文件系统。
 */
export function lintManifestPrecision(m: WorkflowManifest): LintResult {
  const quantized = m.dependencies.models.filter((dep) =>
    QUANTIZED_WEIGHT.test(dep.name)
  );
  if (quantized.length === 0) return { ok: true, violations: [] };

  if (!m.precision) {
    return {
      ok: false,
      violations: [
        `[precision] 依赖含量化权重(${quantized
          .map((d) => d.name)
          .join(', ')}),必须声明 precision 节并附 bf16 对照证据` +
          `(施工建议 §2 末门禁)`,
      ],
    };
  }

  const violations: string[] = [];
  if (m.precision.chosen === m.precision.comparedAgainst) {
    violations.push(
      `[precision] chosen 与 comparedAgainst 相同(${m.precision.chosen}),不构成对照`
    );
  }
  return { ok: violations.length === 0, violations };
}

/**
 * 完整 lint 入口:unknown → zod safeParse(R1 缺声明在此拒)→ license 规则
 * → precision 规则。CI/脚本一律走本入口;单条规则函数供已 parse 对象复用。
 */
export function lintWorkflowManifest(
  raw: unknown,
  wl: LicenseWhitelist = LICENSE_WHITELIST
): LintResult & { manifest?: WorkflowManifest } {
  const parsed = WorkflowManifestSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      violations: parsed.error.issues.map(
        (i) => `[schema] ${i.path.join('.')}: ${i.message}`
      ),
    };
  }
  const license = lintManifestLicense(parsed.data, wl);
  const precision = lintManifestPrecision(parsed.data);
  const violations = [...license.violations, ...precision.violations];
  return { ok: violations.length === 0, violations, manifest: parsed.data };
}
