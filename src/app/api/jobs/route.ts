/**
 * POST /api/jobs —— 轨A BFF 提交面(W2 直连版;手册卷5-02 §B4 的
 * JobSubmitRequest 形态,W3 FormRoute 收编)。
 *
 * 职责链:session 门 → Idempotency-Key 必填 → zod 校验(契约单一来源,
 * 不各自解包)→ 限流 → platform-api /rpc/jobs.accept → 冻结映射表转
 * HTTP 信封。ownerId = createdByUserId = session user(前端不传身份,
 * 卷5-02 契约不变量)。
 *
 * 上游 status → 信封映射(冻结;状态码照 http-envelope.ts 注释词表):
 *   202 accepted / 200 duplicate → 200 itemEnvelope(JobSubmitResult)
 *     (duplicate 不是错误——同键同哈希返回既有 job,契约文件头注)
 *   402 → insufficient_credits   409 → conflict
 *   422 → model_unavailable(reason 入 error.details)
 *   503 → accepts_disabled       其余(含 env 未配置抛错)→ 500 internal
 */
import { formRouteForPair } from '@/shared/blocks/tools/form-route';
import { JobSubmitRequest } from '@/shared/contracts/jobs';
import { acceptUpstreamToEnvelope } from '@/shared/lib/accept-envelope';
import { errorJson } from '@/shared/lib/bff-envelope';
import { submitJob } from '@/shared/lib/platform-client';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const idempotencyKey = request.headers.get('Idempotency-Key');
    if (!idempotencyKey) {
      return errorJson('validation', 'Idempotency-Key header is required');
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = JobSubmitRequest.safeParse(raw);
    // input 必填镜像上游 jobs.accept 的必填校验(z.unknown() 收 undefined,
    // 此处补门,免得缺 input 走到上游 400 再被映成 500 internal)。
    if (!parsed.success || parsed.data.input === undefined) {
      return errorJson('validation', 'invalid request body', {
        details: parsed.success
          ? [{ path: ['input'], message: 'input is required' }]
          : parsed.error.issues,
      });
    }

    const submittedInput = parsed.data.input;
    const tags =
      submittedInput && typeof submittedInput === 'object'
        ? (submittedInput as Record<string, unknown>).toolParams
        : undefined;
    if (
      tags &&
      typeof tags === 'object' &&
      Object.keys(tags).some((key) => key.startsWith('director'))
    ) {
      return errorJson(
        'validation',
        'Director generation requires /api/forms/creations/{formId} so its shot specification and references are validated'
      );
    }

    // 白名单门(LQW-145):旧端点只收 ToolWorkbench 在 FORM_ROUTES 登记的
    // 对;其余(如面上已退役的 veo-3.1、wan-ref2v、ltx retake)走表单总线,
    // 那里有逐表单的计费秒数规范化。直打本端点曾可 duration:1 少收。
    const route = formRouteForPair(
      parsed.data.capability,
      parsed.data.canonicalModelId
    );
    if (!route) {
      return errorJson('validation', 'use /api/forms/creations/{formId}', {
        details: {
          capability: parsed.data.capability,
          canonicalModelId: parsed.data.canonicalModelId,
        },
      });
    }
    // 视频参数由服务端按 FORM_ROUTES 覆盖,客户端传什么都不作数。
    const rawInput = parsed.data.input;
    const isPlainObject =
      typeof rawInput === 'object' &&
      rawInput !== null &&
      !Array.isArray(rawInput);
    if (route.video && !isPlainObject) {
      return errorJson('validation', 'invalid request body', {
        details: [{ path: ['input'], message: 'input must be an object' }],
      });
    }
    const input = route.video
      ? {
          ...(rawInput as Record<string, unknown>),
          duration: route.video.durationSeconds,
          resolution: route.video.resolution,
          generate_audio: route.video.generateAudio,
        }
      : rawInput;

    // 同一身份最小间隔限流(有 Upstash 凭据走 Redis 共享原子限流,
    // env 不齐或 Redis 故障退回进程内 Map —— 轨B3)。
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.JOBS_SUBMIT_MIN_INTERVAL_MS) || 1000,
      keyPrefix: 'jobs-submit',
      extraKey: user.id,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too many submissions, slow down', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    // 记账 / 归属主体 = 当前工作区(团队工作区第二期);createdByUserId 仍是本人。
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };
    const upstream = await submitJob({
      ownerType: owner.ownerType,

      ownerId: owner.ownerId,
      createdByUserId: user.id,
      idempotencyKey,
      capability: parsed.data.capability,
      canonicalModelId: parsed.data.canonicalModelId,
      input,
    });

    // 上游 status → 信封的冻结映射抽到了 accept-envelope.ts,与
    // /api/forms/creations/[formId] 总线共用一份(改词表只改那一处)。
    return acceptUpstreamToEnvelope(upstream);
  } catch (err) {
    console.error('[api/jobs] submit failed', err);
    return errorJson('internal', 'job submission failed');
  }
}
