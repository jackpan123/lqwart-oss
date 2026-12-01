/**
 * POST /api/prompt/shot-plan —— Smart Shot 的分镜导演词(同步、免积分)。
 *
 * 职责链与 enhance 同款:session 门 → zod → 限流 → fal any-llm → envelope。
 * 产物两段文字(videoPrompt / sheetPrompt),各自的**扣费动作**在下游 job
 * (sheet 预览图走 create-image、最终视频走 create-video),这一步不碰积分。
 */
import { ShotPlanRequest, ShotPlanResult } from '@/shared/contracts/prompt-tools';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { falLlmConfigured, generateShotPlan } from '@/shared/lib/fal-llm';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getSignUser } from '@/shared/models/user';

export async function POST(request: Request) {
  try {
    const user = await getSignUser();
    if (!user) {
      return errorJson('unauthenticated', 'sign in required');
    }
    if (!falLlmConfigured()) {
      return errorJson('provider_failed', 'shot plan has been retired', {
        retryable: false,
        details: { reason: 'retired' },
      });
    }

    const raw: unknown = await request.json().catch(() => undefined);
    const parsed = ShotPlanRequest.safeParse(raw);
    if (!parsed.success) {
      return errorJson('validation', 'invalid request body', {
        details: parsed.error.issues,
      });
    }

    // 比 enhance 更长的间隔(5s):这是一次更贵的长输出调用,且没有
    // 「打字途中连点」的正当场景 —— 一次预约就是一份完整分镜。
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.PROMPT_TOOLS_MIN_INTERVAL_MS) || 5000,
      keyPrefix: 'prompt-shot-plan',
      extraKey: user.id,
    });
    if (limited) {
      return errorJson('rate_limited', 'too many requests, slow down', {
        retryable: true,
      });
    }

    const plan = await generateShotPlan(
      parsed.data.scene,
      parsed.data.quality,
      parsed.data.durationSeconds,
      parsed.data.imageUrls ?? []
    );
    return itemJson(ShotPlanResult.parse(plan));
  } catch (err) {
    console.error('[api/prompt/shot-plan] failed', err);
    /*
     * 失败原因带进 details(2026-08-18 线上排障加的):第一版只回一句
     * 「shot plan failed」,LLM 输出协议炸没炸只能靠猜 —— 与 #253
     * 「把供应商说的话带回来」同一条纪律。UI 文案不变,details 给排障用。
     */
    return errorJson('internal', 'shot plan failed', {
      details: {
        reason: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
      },
    });
  }
}
