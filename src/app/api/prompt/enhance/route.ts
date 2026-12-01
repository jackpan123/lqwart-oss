/**
 * POST /api/prompt/enhance —— 提示词增强(魔法棒 / Auto Polish 共用后端)。
 *
 * 职责链:session 门 → zod → 限流 → fal any-llm 同步调用 → itemEnvelope。
 * FAL key 未配置回 `service_unconfigured`(前端把魔法棒/Auto Polish 显示为
 * 未开通,不留「点了没反应」的死按钮)。
 */
import {
  EnhancePromptRequest,
  PromptTextResult,
} from '@/shared/contracts/prompt-tools';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enhancePrompt, falLlmConfigured } from '@/shared/lib/fal-llm';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getSignUser } from '@/shared/models/user';

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    if (!falLlmConfigured()) {
      // ErrorCode 是冻结词表(http-envelope.ts),不为此新增码 —— 用
      // provider_failed + details.reason 区分「未配置」与「一时失败」。
      return errorJson('provider_failed', 'prompt enhance has been retired', {
        retryable: false,
        details: { reason: 'retired' },
      });
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = EnhancePromptRequest.safeParse(raw);
    if (!parsed.success) {
      return errorJson('validation', 'invalid request body', {
        details: parsed.error.issues,
      });
    }

    // 比生成提交更松的间隔(2s):增强是打字途中的辅助动作,连点场景真实
    // 存在;仍要挡住脚本般的连发 —— 每次都是一次真金 LLM 调用。
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.PROMPT_TOOLS_MIN_INTERVAL_MS) || 2000,
      keyPrefix: 'prompt-enhance',
      extraKey: user.id,
    });
    if (limited) {
      return errorJson('rate_limited', 'too many requests, slow down', {
        retryable: true,
      });
    }

    const text = await enhancePrompt(
      parsed.data.prompt,
      parsed.data.imageUrls ?? []
    );
    return itemJson(PromptTextResult.parse({ text }));
  } catch (err) {
    console.error('[api/prompt/enhance] failed', err);
    return errorJson('internal', 'prompt enhance failed');
  }
}
