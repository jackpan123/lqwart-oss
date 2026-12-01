/**
 * World 域的提交面 —— create-pano / create-3d-world / take-photo 三面共用。
 *
 * 走统一提交总线:formId = `{tool}:{canonicalId}`,幂等键纪律与
 * character-suite/submit-candidates 同款(网络失败保留同键重试、受理成功
 * 即弃;校验/业务失败换键)。
 */

import { creationFormId } from '@/config/tools/form-id';
import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { JobSubmitResult } from '@/shared/contracts/jobs';

const SubmitEnvelope = itemEnvelope(JobSubmitResult);

const keys: Record<string, string> = {};

export interface WorldSubmit {
  tool: 'create-pano' | 'create-3d-world' | 'take-photo';
  canonicalId: string;
  prompt?: string;
  imageUrls?: string[];
  aspectRatio?: string;
  /** create-pano 多图时的 Auto Layout 开关(见 world-forms.ts 同名字段注)。 */
  autoLayout?: boolean;
  /**
   * take-photo 的 Auto enhance 开关 —— 三态计价的档位输入之一
   * (world-forms.ts worldShotTier);free 档(关 enhance + 无描述 + 仅截帧)
   * 由 world-cam 免 AI 直存资产,根本不会走到这里。
   */
  autoEnhance?: boolean;
  toolParams?: Record<string, unknown>;
}

export async function submitWorldJob(
  input: WorldSubmit
): Promise<{ jobId: string } | { errorCode: string | null }> {
  const keySlot = `${input.tool}:${input.canonicalId}`;
  keys[keySlot] ??= crypto.randomUUID();
  try {
    const res = await fetch(
      `/api/forms/creations/${encodeURIComponent(
        creationFormId(input.tool, input.canonicalId)
      )}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': keys[keySlot],
        },
        body: JSON.stringify({
          input: {
            tool: input.tool,
            prompt: input.prompt ?? '',
            ...(input.imageUrls?.length ? { imageUrls: input.imageUrls } : {}),
            ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
            ...(typeof input.autoLayout === 'boolean'
              ? { autoLayout: input.autoLayout }
              : {}),
            ...(typeof input.autoEnhance === 'boolean'
              ? { autoEnhance: input.autoEnhance }
              : {}),
            ...(input.toolParams && Object.keys(input.toolParams).length > 0
              ? { toolParams: input.toolParams }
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
    if (err.success) delete keys[keySlot];
    return { errorCode: err.success ? err.data.error.code : null };
  } catch {
    return { errorCode: null };
  }
}

export function worldSubmitErrorMessage(code: string | null): string {
  if (code === 'insufficient_credits')
    return 'Not enough credits — top up to generate.';
  if (code === 'unauthenticated') return 'Sign in to create worlds.';
  if (code === 'rate_limited') return 'Too fast — try again in a second.';
  return "Generation didn't start. Try again.";
}
