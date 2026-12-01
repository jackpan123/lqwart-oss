/**
 * HTTP 信封契约（W2 契约冻结 PR；手册卷7-08 §B.2 原样落地——该章是全书
 * list 端点信封唯一定义源）。服务端 emit 与客户端解析同源校验。
 *
 * 注:`duplicate`（同 Idempotency-Key 同 requestHash → 返回既有 job）
 * **不是错误**——走 itemEnvelope 成功返回既有 job,不入 ErrorCode。
 */
import { z } from 'zod';

// —— 错误 wire 词表（消费 apiConventions §3 outcome,非新造）——
export const ErrorCode = z.enum([
  'unauthenticated', // 401
  'forbidden', // 403（my-access / RBAC 门）
  'not_found', // 404
  'validation', // 400（含游标 token 解码失败）
  'conflict', // 409 同 Idempotency-Key 异 requestHash
  'insufficient_credits', // 402 money 触发器 RAISE
  'accepts_disabled', // 503 kill switch kernel.accept_new_jobs=off
  'model_unavailable', // 422 resolveModel 四因
  'rate_limited', // 429 / 503（含 RSC 预取洪峰）
  'provider_failed', // 502 供应商失败（refused=终态不重试）
  'internal', // 500
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorBody = z.object({
  code: ErrorCode,
  message: z.string(), // 用户可见文案分层由客户端映射
  retryable: z.boolean().optional(), // rate_limited/timeout=true;refused/conflict=false
  retryAfterMs: z.number().int().nonnegative().optional(), // 429/503 退避
  details: z.unknown().optional(), // 结构化补充（如 model_unavailable 四因子码）
});
export type ErrorBody = z.infer<typeof ErrorBody>;

// —— 三形态信封（判别式 = success）——
export const ErrorEnvelope = z.object({
  success: z.literal(false),
  error: ErrorBody,
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;

export const listEnvelope = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ success: z.literal(true), data: z.array(item), hasMore: z.boolean() });

export const itemEnvelope = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ success: z.literal(true), data: item });

export const CountEnvelope = itemEnvelope(
  z.object({ count: z.number().int().nonnegative() }),
);

// —— 游标（解码态:epoch ms + 行 id;wire 为 opaque base64url token）——
export const Cursor = z.object({
  createdAt: z.number().int(),
  id: z.string().min(1),
});
export type Cursor = z.infer<typeof Cursor>;

export const ListQuery = z.object({
  cursor: z.string().min(1).optional(), // 缺省=首页
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListQuery = z.infer<typeof ListQuery>;

// —— CursorableView:任一 list 端点元素必须可游标化 ——
export const CursorableView = z.object({
  id: z.string(),
  createdAt: z.number().int(),
});
export type CursorableView = z.infer<typeof CursorableView>;
