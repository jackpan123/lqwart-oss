/**
 * GET   /api/ori/sessions/[id]/proposals/[proposalId] —— 「Change settings」
 *        要预填表单:提案的 formId / 表单值 / 报价(`OriProposalDetail`)。
 * PATCH /api/ori/sessions/[id]/proposals/[proposalId] —— 改完提交:重
 *        safeParse + 重定价 + 条件更新 + **重发一张同 proposalId 的确认卡**。
 *
 * 为什么表单值走服务端往返而不是让客户端直打 `/api/forms/creations`:那会
 * 绕开 `confirmOriProposal` 的三道资金闸(重定价比对、可用额、一张卡只翻一
 * 次)。这里 PATCH 只改**还在 proposed** 的行并把新价写回卡上,客户端拿新卡
 * 上的价走既有的 confirm —— 「卡上写 A、账上扣 B」仍然不可能。
 *
 * 两条都只给卡主本人:不是本人 / 会话不存在 / 已删 → 404 `not_found`
 * (与「别人的提案 id」同一件事,不给探测面)。
 *
 * PATCH 失败(`error.details.reason` 恒有):
 *   - 404 `not_found`
 *   - 409 `already_submitted`(`details.jobId` 是既有那一单)
 *   - 400 `invalid_input`(第一条 zod issue / 换了 tool 前缀 / 外站 URL)
 *   - 422 `unavailable`(resolve 走不通:Auto 候选池为空之类)
 *   - 502 `upstream`(报不出价 / 库写失败,可重试)
 * 成功:`200 { success:true, data:{ block, event } }` —— `block` 是新卡,
 * `event` 是它落进事件日志的那条(会话已结束/被删时为 null)。
 */
import { OriProposalPatchInput } from '@/shared/contracts/ori';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import {
  getOriProposal,
  patchOriProposal,
  proposalDetailOf,
} from '@/shared/models/ori-generation';
import { appendOriEvents } from '@/shared/models/ori-session';
import { getSignUser } from '@/shared/models/user';

type Params = { params: Promise<{ id: string; proposalId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id, proposalId: rawProposalId } = await params;
    /* proposalId 原样进路径 —— 解码一次,与 confirm 路由同款。 */
    const proposalId = decodeURIComponent(rawProposalId);

    const row = await getOriProposal(user.id, id, proposalId);
    if (!row) {
      return errorJson('not_found', 'proposal not found', {
        details: { reason: 'not_found' },
      });
    }
    return itemJson(proposalDetailOf(row));
  } catch (err) {
    console.error(
      '[api/ori/sessions/:id/proposals/:proposalId] GET failed',
      err
    );
    return errorJson('internal', 'proposal lookup failed');
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = OriProposalPatchInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      return errorJson('validation', 'input must be an object of form values', {
        details: { reason: 'invalid_input' },
      });
    }

    const { id, proposalId: rawProposalId } = await params;
    const proposalId = decodeURIComponent(rawProposalId);

    /*
     * 逐卡 1s 防抖(与确认路由同一把闸):每次成功的 PATCH 都会往事件日志
     * 追加一张新卡,不限速的话一个连点/脚本就能把一条会话的日志无限撑大。
     */
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.JOBS_SUBMIT_MIN_INTERVAL_MS) || 1000,
      keyPrefix: 'ori-proposal-patch',
      extraKey: `${user.id}|${proposalId}`,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson(
        'rate_limited',
        'too fast — try that again in a moment',
        {
          retryable: true,
          ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
        }
      );
    }

    const outcome = await patchOriProposal({
      userId: user.id,
      sessionId: id,
      proposalId,
      formId: parsed.data.formId,
      input: parsed.data.input,
    });

    if (!outcome.ok) {
      switch (outcome.reason) {
        case 'not_found':
          return errorJson(
            'not_found',
            outcome.message ?? 'proposal not found',
            { details: { reason: 'not_found' } }
          );
        case 'already_submitted':
          return errorJson(
            'conflict',
            outcome.message ?? 'this generation was already submitted',
            {
              details: {
                reason: 'already_submitted',
                ...(outcome.jobId ? { jobId: outcome.jobId } : {}),
              },
            }
          );
        case 'invalid_input':
          return errorJson(
            'validation',
            outcome.message ?? 'these settings cannot be submitted',
            { details: { reason: 'invalid_input' } }
          );
        case 'unavailable':
          /* 422:词表里 model_unavailable 就是这个意思 —— 表单在、模型这一刻
             走不通(候选池空 / 供应商下线),换一个模型再试。 */
          return errorJson(
            'model_unavailable',
            outcome.message ?? 'that engine is unavailable right now',
            { details: { reason: 'unavailable' } }
          );
        default:
          return errorJson(
            'provider_failed',
            outcome.message ?? 'could not update this proposal',
            { retryable: true, details: { reason: 'upstream' } }
          );
      }
    }

    /*
     * 新卡落进事件日志,messageId 用**提案那条**的 —— 客户端按同 proposalId
     * 只画最新一张,新卡才会出现在原卡的位置而不是另起一段。
     * 落不进去(会话已结束/被删)不回滚:行已经改了,客户端手上有 block,
     * 照样能拿新价去 confirm。
     */
    const events = await appendOriEvents(user.id, id, [
      {
        kind: 'ui_block',
        payload: outcome.block,
        ...(outcome.messageId ? { messageId: outcome.messageId } : {}),
      },
    ]);
    if (!events) {
      console.warn(
        '[api/ori/sessions/:id/proposals/:proposalId] patched but event not appended',
        id,
        proposalId
      );
    }

    return itemJson({ block: outcome.block, event: events?.[0] ?? null });
  } catch (err) {
    console.error(
      '[api/ori/sessions/:id/proposals/:proposalId] PATCH failed',
      err
    );
    return errorJson('internal', 'proposal update failed');
  }
}
