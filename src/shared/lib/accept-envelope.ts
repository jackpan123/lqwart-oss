/**
 * platform-api /rpc/jobs.accept 的上游响应 → BFF HTTP 信封,单一映射源。
 *
 * 原先内联在 /api/jobs/route.ts;/api/forms/creations/[formId] 总线落地后
 * 两个提交面共用这一份(映射表冻结,词表照 http-envelope.ts 注释):
 *   202 accepted / 200 duplicate → 200 itemEnvelope(JobSubmitResult)
 *     (duplicate 不是错误——同键同哈希返回既有 job)
 *   402 → insufficient_credits   409 → conflict
 *   422 → model_unavailable(reason 入 error.details)
 *   503 → accepts_disabled       其余 → 500 internal
 */
import { JobSubmitResult } from '@/shared/contracts/jobs';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import type { UpstreamResponse } from '@/shared/lib/platform-client';

export function acceptUpstreamToEnvelope(upstream: UpstreamResponse): Response {
  switch (upstream.status) {
    case 202: // accepted
    case 200: {
      // duplicate:同为成功面
      const body = upstream.body as { jobId?: unknown; state?: unknown };
      // 只透出契约字段(acceptMs/enqueued/duplicate 是内部观测面,不出网)。
      const result = JobSubmitResult.parse({
        jobId: body?.jobId,
        state: body?.state,
      });
      return itemJson(result);
    }
    case 402:
      return errorJson('insufficient_credits', 'not enough credits', {
        retryable: false,
      });
    case 409:
      return errorJson(
        'conflict',
        'Idempotency-Key already used with a different request',
        { retryable: false }
      );
    case 422: {
      const body = upstream.body as { result?: { reason?: unknown } } | null;
      const reason = body?.result?.reason;
      return errorJson('model_unavailable', 'model is not available', {
        retryable: false,
        ...(reason !== undefined ? { details: { reason } } : {}),
      });
    }
    case 503:
      return errorJson(
        'accepts_disabled',
        'job submission is temporarily paused',
        { retryable: true }
      );
    default:
      return errorJson('internal', 'job submission failed');
  }
}
