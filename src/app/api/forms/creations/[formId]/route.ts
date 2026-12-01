/**
 * POST /api/forms/creations/{formId} —— 全站统一生成提交总线。
 *
 * 服务端 creationForms[formId].resolve(values) 派发。lqwart 侧 formId 单一格式
 * `{tool}:{model}`,注册表在 src/config/tools。
 *
 * 职责链 = /api/jobs 同款门,中间多两道闸:
 *   session 门 → Idempotency-Key 必填 → **formId 查表(未注册→400)**
 *   → **inputSchema 校验(loose:已知键定形,未知键透传给 executor 白名单)**
 *   → 限流 → resolve() 定 capability/canonicalModelId → platform-api
 *   /rpc/jobs.accept → acceptUpstreamToEnvelope 冻结映射。
 *
 * 前端只带 formId + input,不再自带 capability/model 路由脑子(原 /api/jobs
 * 直连形态被本总线收编;旧端点保留向后兼容)。
 */
import { AutoModelUnavailableError } from '@/platform/kernel/auto-image-model';

import { resolveCreationForm } from '@/config/tools';
import { acceptUpstreamToEnvelope } from '@/shared/lib/accept-envelope';
import { errorJson } from '@/shared/lib/bff-envelope';
import { submitJob } from '@/shared/lib/platform-client';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getCreditSummary } from '@/shared/models/credit';
import { hasActiveDirectorProduction } from '@/shared/models/director-production-run';
import {
  prepareDirectorShotGeneration,
  ShotSpecError,
} from '@/shared/models/director-shot-spec';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

/** 主体当前可用积分;读不到回 undefined(Auto 按不回落走,不挡提交)。 */
async function readAvailableCredits(
  owner: Parameters<typeof getCreditSummary>[0]
): Promise<number | undefined> {
  try {
    return (await getCreditSummary(owner)).availableCredits;
  } catch (err) {
    console.error('[api/forms/creations] read credits failed', err);
    return undefined;
  }
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ formId: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }

    const idempotencyKey = request.headers.get('Idempotency-Key');
    if (!idempotencyKey) {
      return errorJson('validation', 'Idempotency-Key header is required');
    }

    const { formId } = await ctx.params;
    const decodedFormId = decodeURIComponent(formId);
    const form = await resolveCreationForm(decodedFormId);
    if (!form) {
      // 未注册 = 客户端拼错或工具已下架;400 而非 404,让前端按提交错误呈现。
      return errorJson('validation', 'unknown creation form', {
        details: { formId },
      });
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const body =
      raw && typeof raw === 'object' ? (raw as { input?: unknown }) : {};
    let formInput = body.input;
    let directorStoryId: string | null = null;
    if (formInput && typeof formInput === 'object') {
      const input = formInput as Record<string, unknown>;
      const tags = input.toolParams as Record<string, unknown> | undefined;
      if (
        tags &&
        Object.keys(tags).some((key) => key.startsWith('directorCanvas'))
      )
        return errorJson(
          'validation',
          'Canvas generations must use the saved canvas execution endpoint.'
        );
      if (typeof tags?.directorStoryId === 'string')
        directorStoryId = tags.directorStoryId;
      if (tags?.directorShotId || tags?.directorShotSpecRevisionId) {
        if (
          typeof tags.directorShotId !== 'string' ||
          typeof tags.directorStoryId !== 'string'
        )
          return errorJson(
            'validation',
            'A shot generation needs its story and shot IDs'
          );
        formInput = (
          await prepareDirectorShotGeneration({
            userId: user.id,
            storyId: tags.directorStoryId,
            shotId: tags.directorShotId,
            tool: form.tool,
            input,
            inputSchema: form.inputSchema,
            referenceImages: form.referenceImages,
          })
        ).input;
      }
    }
    const parsed = form.inputSchema.safeParse(formInput);
    if (!parsed.success) {
      return errorJson('validation', 'invalid form input', {
        details: parsed.error.issues,
      });
    }
    const productionConflict = () =>
      errorJson(
        'conflict',
        'This story has an active production run. Cancel the run before generating manually.',
        { retryable: false, details: { reason: 'DIRECTOR_PRODUCTION_ACTIVE' } }
      );
    if (
      directorStoryId &&
      (await hasActiveDirectorProduction(user.id, directorStoryId))
    )
      return productionConflict();

    // 同一身份最小间隔限流(与 /api/jobs 同参同前缀:总线与旧端点共享预算,
    // 不给绕道的人双倍额度)。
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
    /*
     * Auto 档的预算回落(2026-09-15 上线就绪度实测:见面礼 40 分,Auto 默认
     * 落 89 分的 nano-banana-2,新用户首单必被拒):把主体当前可用积分交给
     * resolve,买不起时换成买得起的模型。只有 auto 表单消费,其余表单不多
     * 查一次余额;读余额失败按「不给预算」走,行为与引入前一致。
     */
    const availableCredits =
      form.model === 'auto' ? await readAvailableCredits(owner) : undefined;

    let route;
    try {
      route = form.resolve(parsed.data as Record<string, unknown>, {
        availableCredits,
      });
    } catch (err) {
      // Auto 候选池为空(如带参考图但全池无 i2i 模型):这是可预期的
      // 「无供给」而非服务器故障 —— 按 model_unavailable 走 422,前端已有
      // 同码人话文案;其余 resolve 异常仍走 500 兜底。
      if (err instanceof AutoModelUnavailableError) {
        return errorJson('model_unavailable', 'no eligible model for Auto');
      }
      throw err;
    }
    const upstream = await submitJob({
      ownerType: owner.ownerType,

      ownerId: owner.ownerId,
      createdByUserId: user.id,
      idempotencyKey,
      capability: route.capability,
      canonicalModelId: route.canonicalModelId,
      input: route.input,
      // ADR 0006:tool 级供应商覆盖 —— formId 的 tool 段随受理透传,
      // accept 据此查 tool_provider_override 并钉供应商(缺省走模型默认路由)。
      tool: decodedFormId.split(':')[0],
      // 长任务面的 deadline 覆盖(world 的 create-3d-world 20min);缺省不传。
      ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
    });

    // A run can start after the preflight. The kernel still provides the atomic
    // guard; identify this conflict without changing ordinary idempotency errors.
    if (
      upstream.status === 409 &&
      directorStoryId &&
      (await hasActiveDirectorProduction(user.id, directorStoryId))
    )
      return productionConflict();
    return acceptUpstreamToEnvelope(upstream);
  } catch (err) {
    if (err instanceof ShotSpecError) return errorJson(err.code, err.message);
    console.error('[api/forms/creations] submit failed', err);
    return errorJson('internal', 'job submission failed');
  }
}
