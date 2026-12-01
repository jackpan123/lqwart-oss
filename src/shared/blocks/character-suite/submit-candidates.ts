/**
 * 候选生成的提交面 —— Describe / Build 两条路径共用。
 *
 * 走 create-image 的统一提交总线:formId = `create-image:{canonicalId}`,
 * Idempotency-Key 网络失败保留同键重试、受理成功即弃(与 image workbench
 */

import { creationFormId } from '@/config/tools/form-id';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult } from '@/shared/contracts/jobs';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

const keys: Record<string, string> = {};

export interface CandidateSubmit {
  canonicalId: string;
  prompt: string;
  count: number;
  /** Build 的 Nano Banana Pro 对位请求使用 2K;Describe 不带则走模型默认。 */
  resolutionTier?: '2k';
  /**
   * More like this:选中的候选图作参考(i2i)再生成一批。带图时总线按
   * 注册表切 image.i2i 路由 —— 三个候选模型都声明了 i2i(0003/0020 种子)。
   */
  refs?: string[];
}

export async function submitCandidates(
  input: CandidateSubmit
): Promise<{ jobId: string } | { errorCode: string | null }> {
  const keySlot = input.canonicalId;
  keys[keySlot] ??= crypto.randomUUID();
  try {
    const res = await fetch(
      `/api/forms/creations/${encodeURIComponent(creationFormId('create-image', input.canonicalId))}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': keys[keySlot],
        },
        body: JSON.stringify({
          input: {
            tool: 'create-image',
            prompt: input.prompt,
            aspectRatio: '2:3',
            imageCount: input.count,
            autoEnhancePrompt: false,
            ...(input.resolutionTier
              ? { resolutionTier: input.resolutionTier }
              : {}),
            // 参考图同 image workbench 的随体规则:visualReferences 并进
            // imageUrls,缺一个参考图会被静默丢弃。
            ...(input.refs?.length
              ? { visualReferences: input.refs, imageUrls: input.refs }
              : {}),
          },
        }),
      }
    );
    const payload: unknown = await res.json();
    const ok = SubmitEnvelope.safeParse(payload);
    if (ok.success) {
      delete keys[keySlot];
      return { jobId: ok.data.data.jobId };
    }
    const err = ErrorEnvelope.safeParse(payload);
    // 校验/业务类失败换键重试(同键重发同 payload 才有意义);网络类保留。
    if (err.success) delete keys[keySlot];
    return { errorCode: err.success ? err.data.error.code : null };
  } catch {
    return { errorCode: null };
  }
}

export function submitErrorMessage(code: string | null): string {
  if (code === 'insufficient_credits')
    return 'Not enough credits — top up to generate.';
  if (code === 'unauthenticated') return 'Sign in to create characters.';
  if (code === 'rate_limited') return 'Too fast — try again in a second.';
  return "Generation didn't start. Try again.";
}
