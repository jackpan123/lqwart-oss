/**
 * BFF 信封响应助手（轨A:/api/jobs 系路由共用;SSE 轨可复用）。
 *
 * 词表与形状唯一来源是 `@/shared/contracts/http-envelope`（冻结契约）;
 * 本文件只做「ErrorCode → HTTP 状态码」的运行时映射与 Response 组装,
 * 状态码数值照契约文件内注释词表逐词落地——契约加词时 Record 会在
 * tsc 处失配报错,防止两处漂移。
 */
import type {
  ErrorBody,
  ErrorCode,
  ErrorEnvelope,
} from '@/shared/contracts/http-envelope';

/** ErrorCode → HTTP 状态(http-envelope.ts 注释词表;rate_limited 取 429 主值)。 */
export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation: 400,
  conflict: 409,
  insufficient_credits: 402,
  accepts_disabled: 503,
  model_unavailable: 422,
  rate_limited: 429,
  provider_failed: 502,
  internal: 500,
};

type ErrorExtras = Partial<
  Pick<ErrorBody, 'retryable' | 'retryAfterMs' | 'details'>
>;

/** ErrorEnvelope JSON 响应(状态码由 code 决定,不允许各调用点自报)。 */
export function errorJson(
  code: ErrorCode,
  message: string,
  extras?: ErrorExtras
): Response {
  const envelope = {
    success: false,
    error: { code, message, ...extras },
  } satisfies ErrorEnvelope;
  return Response.json(envelope, {
    status: ERROR_HTTP_STATUS[code],
    headers: { 'cache-control': 'no-store' },
  });
}

/** itemEnvelope 成功响应(200;job 状态类载荷一律 no-store,禁代理缓存)。 */
export function itemJson<T>(data: T): Response {
  return Response.json(
    { success: true as const, data },
    { status: 200, headers: { 'cache-control': 'no-store' } }
  );
}
