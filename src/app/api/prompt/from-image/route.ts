/**
 * POST /api/prompt/from-image —— 图生提示词(Image to Prompt 小工具后端)。
 *
 * 同 /api/prompt/enhance 的职责链;输入是一张公开可达的图 URL(资产库/
 * 上传历史里的图都在公开媒体域上),输出一段可直接复用的英文 prompt。
 */
import {
  PromptFromImageRequest,
  PromptTextResult,
} from '@/shared/contracts/prompt-tools';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { falLlmConfigured, promptFromImage } from '@/shared/lib/fal-llm';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getSignUser } from '@/shared/models/user';

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    if (!falLlmConfigured()) {
      // 同 enhance:冻结词表内表达「未配置」。
      return errorJson('provider_failed', 'image to prompt has been retired', {
        retryable: false,
        details: { reason: 'retired' },
      });
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = PromptFromImageRequest.safeParse(raw);
    if (!parsed.success) {
      return errorJson('validation', 'invalid request body', {
        details: parsed.error.issues,
      });
    }

    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.PROMPT_TOOLS_MIN_INTERVAL_MS) || 2000,
      keyPrefix: 'prompt-from-image',
      extraKey: user.id,
    });
    if (limited) {
      return errorJson('rate_limited', 'too many requests, slow down', {
        retryable: true,
      });
    }

    const text = await promptFromImage(parsed.data.imageUrl);
    return itemJson(PromptTextResult.parse({ text }));
  } catch (err) {
    console.error('[api/prompt/from-image] failed', err);
    return errorJson('internal', 'image to prompt failed');
  }
}
