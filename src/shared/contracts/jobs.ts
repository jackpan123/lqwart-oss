/**
 * 提交面契约 zod 单一来源（W2 契约冻结 PR；手册卷5-02 §B4 落地）。
 *
 * ContractFirst 纪律（总执行计划 §3）：任何面改本文件走独立契约变更 PR；
 * UI / BFF 复用同一 schema，不各自解包。zod 校验位于「提交与 accept
 * 之间」（BFF 边界）——内核 acceptJob 仍可被 L1 单测直调，不强依赖 zod
 * 层（卷5-02 契约不变量③）。
 *
 * state 字段刻意为 z.string()：权威值域在 kernel（schema JOB_STATES），
 * 契约层不复制枚举以保持零 schema 依赖（前端 bundle 不拖入 drizzle）。
 */
import { z } from 'zod';

// —— BFF 提交端点契约:W2 直连版（tool-workbench 首个消费方）——
// capability/canonicalModelId 由前端表单选型直传;W3 的 FormRoute registry
// 落地后由 CreationSubmitRequest（requestFormId 查表版）收编本形态。
export const JobSubmitRequest = z.object({
  capability: z.string().min(1),
  canonicalModelId: z.string().min(1),
  input: z.unknown(),
});
export type JobSubmitRequest = z.infer<typeof JobSubmitRequest>;

export const JobSubmitResult = z.object({
  jobId: z.string(),
  state: z.string(), // 初始态 'ACCEPTED';duplicate 时为既有 job 现态
});
export type JobSubmitResult = z.infer<typeof JobSubmitResult>;

// —— BFF 提交端点契约:手册版（卷5-02 §B4 原文冻结,W3 FormRoute 收编时启用）——
export const CreationSubmitRequest = z.object({
  requestFormId: z.string(), // URL 路径段（冒号形,卷5-02 §B3 解析）
  input: z.unknown(), // 归一化 input,由 FormRoute.inputSchema 二次精校
  idempotencyKey: z.string().min(1), // Header: Idempotency-Key（客户端提供）
  // ownerId / createdByUserId 由 session 派生——前端不传
});
export type CreationSubmitRequest = z.infer<typeof CreationSubmitRequest>;

export const CreationSubmitResult = z.object({
  jobId: z.string(), // = historyId ≙ job.id
  state: z.string(),
});
export type CreationSubmitResult = z.infer<typeof CreationSubmitResult>;

// —— 内核 accept 入参契约（accept.ts interface 收敛为本 schema 的 z.infer）——
export const AcceptJobParamsSchema = z.object({
  /** 记账主体类型(团队工作区第二期):缺省 user。organization 时 ownerId = organization.id。 */
  ownerType: z.enum(['user', 'organization']).optional(),
  ownerId: z.string(),
  createdByUserId: z.string(),
  /** Client-supplied Idempotency-Key (§9.1). */
  idempotencyKey: z.string().min(1),
  /** Caller intent, e.g. image.t2i / video.t2v (validated against model capabilities in S9). */
  capability: z.string(),
  /** Registry id, e.g. gemini-3-pro-image — price/route/mediaType derive from it. */
  canonicalModelId: z.string(),
  /** Canonical params (JSON-serializable; never media bytes). */
  input: z.unknown(),
  /** Overall job budget; default 10 minutes (accept.ts DEFAULT_DEADLINE_MS). */
  deadlineMs: z.number().int().positive().optional(),
  /**
   * Tool slug（formId 的 tool 段，ADR 0006 §2.1）。有值 → accept 查
   * tool_provider_override 并按钉死的 provider 解析路由；缺省 → 走
   * model_provider_route 默认优先级（既有行为，旧调用方不受影响）。
   */
  tool: z.string().min(1).optional(),
});
export type AcceptJobParams = z.infer<typeof AcceptJobParamsSchema>;

/** resolveModel 四因子码（accept.ts model_unavailable.reason 的 wire 词表）。 */
export const ModelUnavailableReason = z.enum([
  'MODEL_NOT_FOUND',
  'MODEL_NOT_LIVE',
  'NO_ACTIVE_PRICE',
  'NO_ENABLED_ROUTE',
  'AMBIGUOUS_ENABLED_ROUTES',
  // S9:模型 capabilities 声明里明确不含所请求的能力(如 i2i-only 模型收
  // 到 image.t2i)——受理期即拒,不再放行到执行期必败。
  'CAPABILITY_UNSUPPORTED',
]);
export type ModelUnavailableReason = z.infer<typeof ModelUnavailableReason>;

// —— 内核 accept 结果契约（wire 判别集;kernel 侧联合保留 drizzle 行类型,
//    见 accept.ts AcceptJobResult——那是进程内形态,本 schema 是 HTTP 面）——
export const AcceptJobResultSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('accepted'), job: z.unknown() }),
  z.object({ outcome: z.literal('duplicate'), job: z.unknown() }),
  z.object({ outcome: z.literal('conflict') }),
  z.object({ outcome: z.literal('insufficient_credits') }),
  z.object({ outcome: z.literal('accepts_disabled') }),
  z.object({
    outcome: z.literal('model_unavailable'),
    reason: ModelUnavailableReason,
  }),
]);
export type AcceptJobResultWire = z.infer<typeof AcceptJobResultSchema>;

// —— /rpc/jobs.get 读面契约（以 readJobBundle 实际形状为基冻结,
//    services/platform-api/src/app.ts readJobBundle 是唯一产出方）——
// enqueuedAt: timestamp 列,进程内为 Date、HTTP JSON 后为 ISO 字符串,两态都收。
export const JobBundle = z.object({
  job: z.object({
    id: z.string(),
    /** 记账主体类型(团队工作区第二期);旧 platform-api 窗口期不带 → 缺省 user。 */
    ownerType: z.enum(['user', 'organization']).optional().default('user'),
    ownerId: z.string(),
    state: z.string(),
    errorCode: z.string().nullable(),
    /**
     * 供应商原话(最新一次 attempt 的 `job_attempt.error_message`)。
     *
     * `errorCode` 只分类(`PROVIDER_INVALID` / `PROVIDER_FAILED` …),这一句才
     * 说清到底哪里不对。**`.nullish()` 是刻意的**:两个服务分开部署,新 BFF
     * 会先于新 platform-api 上线,那段窗口里这个字段不存在 —— 写成必填会让
     * 整个 JobBundle 校验失败,把一次「多一行错误详情」的改动变成读面全挂。
     */
    providerMessage: z.string().nullish(),
    attemptCount: z.number().int().nullable(),
    currentInstanceId: z.string().nullable(),
  }),
  reservation: z
    .object({
      id: z.string(),
      state: z.string(),
      credits: z.number().int(),
    })
    .nullable(),
  dispatch: z
    .object({
      state: z.string(),
      generation: z.number().int(),
      attempts: z.number().int().nullable(),
      taskName: z.string().nullable(),
      enqueuedAt: z.union([z.string(), z.number(), z.date()]).nullable(),
      lastError: z.string().nullable(),
    })
    .nullable(),
  assets: z.array(
    z.object({
      r2Key: z.string(),
      contentType: z.string(),
      bytes: z.number().nullable(),
    }),
  ),
});
export type JobBundle = z.infer<typeof JobBundle>;

// —— 产物读面契约(GET /rpc/assets.signed → BFF /api/jobs/:id/assets)——
// r2Key 是内部寻址,**照样出网**:前端用它做 React key 与下载文件名派生,
// 且它本身不构成越权面(签名 URL 才是访问凭证,BFF 已按属主门控)。
export const JobAsset = z.object({
  r2Key: z.string(),
  contentType: z.string(),
  bytes: z.number().nullable(),
  /** 短时预签名 GET URL;过期后重新拉本端点即可换新。 */
  url: z.string().url(),
});
export type JobAsset = z.infer<typeof JobAsset>;

export const JobAssetsResult = z.object({
  assets: z.array(JobAsset),
  expiresInSeconds: z.number().int().positive(),
});
export type JobAssetsResult = z.infer<typeof JobAssetsResult>;
