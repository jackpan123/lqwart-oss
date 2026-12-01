/**
 * POST /api/ori/sessions/[id]/proposals/[proposalId]/confirm —— 用户点下
 * 确认卡上那颗粉色主钮(批④)。
 *
 * 进度格。我们把这三件事拆成两半 —— **提交**由 `confirmOriProposal` 走我们
 * 现成的生成链路,**回显**由这里往事件日志追加一条 `ui_block` 事件
 * (payload = `OriGenerationSubmittedBlock`),于是刷新页面/换设备也能看到
 * 追单格,而不是只活在这一次响应里。
 *
 * ## 入参与出参
 *
 * 入参只有 `OriConfirmInput = { quotedCredits }` —— **用户屏幕上看到的那个
 * 数**。要提交什么由服务端从 `ori_generation.form_values` 取(0067),客户端
 * 改不动;它能影响的只有「确不确认」与「它当时看到的价」。服务端重算后不
 * 一致就不提交,回 400 带新价让卡重发:「卡上写 A、账上扣 B」是资金级 bug。
 *
 * 成功:`200 { success:true, data:{ jobId, credits, outputCount, block,
 *        startingBlock, resumeText, event, events } }`
 *   - `startingBlock` / `block` 是刚落进事件日志的占位砖与追单块(批⑦:先砖
 *     后追单,与 Auto 模式同一形态;客户端可以立刻把确认卡收成「卡体 + View」,
 *     不必等下一次轮询);
 *   - `resumeText` 是确认后客户端要回发的那条用户气泡文本(`Create image` /
 *     `Create 4 images`),带 `interaction:{action:'create', proposalId}` 发到
 *     messages 路由,agent 回一句、出图后接力贴砖;
 *   - `events` 是两块对应的 `AgentEvent`(带 seq),客户端按 seq 并进事件流
 *     即可,与轮询到的是同一批,天然去重;`event` = 追单那一条(老形状)。
 *     会话已结束/被删时 events 为空、event 为 null。
 *
 * 失败(`error.details.reason` 恒有,前端按它分支,别去 match 文案):
 *   - 404 `not_found`            —— 卡不在了(或不是你的、会话已删)
 *   - 409 `already_submitted`    —— 已经提交过,`details.jobId` 是既有那一单;
 *                                   双击的第二下走这里,**没有第二次扣费**
 *   - 400 `price_changed`        —— `details.credits` 是重算后的新价
 *   - 402 `insufficient_credits` —— `details.credits` 是这一单要多少
 *   - 400 `invalid_input`        —— 卡的参数不成形/表单已下架,让 Ori 重开一张
 *   - 502 `upstream`             —— 上游受理失败(可重试)
 */
import { OriConfirmInput } from '@/shared/contracts/ori';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { confirmOriProposal } from '@/shared/models/ori-generation';
import { appendOriEvents } from '@/shared/models/ori-session';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; proposalId: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = OriConfirmInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      // 报价必填:没有它就没法做「卡上的价 = 实际下单的价」那道比对,而那道
      // 比对是这条链路唯一的资金护栏。
      return errorJson('validation', 'quotedCredits is required', {
        details: { reason: 'invalid_input' },
      });
    }

    const { id, proposalId: rawProposalId } = await params;
    /* proposalId 是 LLM 的 tool_call_id,原样进路径 —— 解码一次,免得带了
       需要转义的字符时查不到行(与提交总线对 formId 的处理同款)。 */
    const proposalId = decodeURIComponent(rawProposalId);

    /*
     * 同一张卡的最小点击间隔。注意 `buildKey` 把 pathname 也进键,而路径里
     * 带着 proposalId —— 所以这是**逐卡**的 1s 防抖,不是全站提交预算:确认
     * 完 A 卡马上确认 B 卡不会被拦。真正的「不重复付款」防线不在这里,而是
     * 服务端派生的幂等键 + 行状态条件更新(见 ori-generation.ts 头注)。
     */
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.JOBS_SUBMIT_MIN_INTERVAL_MS) || 1000,
      keyPrefix: 'ori-confirm',
      extraKey: `${user.id}|${proposalId}`,
    });
    if (limited) {
      const retryAfterSec = Number(limited.headers.get('retry-after')) || 0;
      return errorJson('rate_limited', 'too fast — that card is on its way', {
        retryable: true,
        ...(retryAfterSec > 0 ? { retryAfterMs: retryAfterSec * 1000 } : {}),
      });
    }

    const outcome = await confirmOriProposal({
      userId: user.id,
      sessionId: id,
      proposalId,
      quotedCredits: parsed.data.quotedCredits,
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
                ...(outcome.credits !== undefined
                  ? { credits: outcome.credits }
                  : {}),
              },
            }
          );
        case 'price_changed':
          /* 400 而不是 409:对用户这是「卡过期了,看一眼新价再点」,不是冲突。
             新价随 details 回去,前端把卡上的数字换掉即可重试。 */
          return errorJson('validation', outcome.message ?? 'price changed', {
            details: {
              reason: 'price_changed',
              ...(outcome.credits !== undefined
                ? { credits: outcome.credits }
                : {}),
            },
          });
        case 'insufficient_credits':
          /* 402 —— 词表里就有这个码,全站(提交总线/工作台)都按它渲染
             「积分不足」那条提示,不该在这条链路上另发明一个 400。 */
          return errorJson(
            'insufficient_credits',
            outcome.message ?? 'not enough credits',
            {
              details: {
                reason: 'insufficient_credits',
                ...(outcome.credits !== undefined
                  ? { credits: outcome.credits }
                  : {}),
              },
            }
          );
        case 'invalid_input':
          return errorJson(
            'validation',
            outcome.message ?? 'this proposal can no longer be submitted',
            { details: { reason: 'invalid_input' } }
          );
        default:
          return errorJson(
            'provider_failed',
            outcome.message ?? 'submission failed',
            { retryable: true, details: { reason: 'upstream' } }
          );
      }
    }

    /*
     * 一刻出现,`generation_submitted` 把 jobId 挂上去 —— Ask 模式的确认收敛
     * 到 Auto 模式已有的「砖 + 接力收尾」机制上,消息列不再需要分两套画。
     * `appendOriEvents` 按 seq 原子分配,同一批落库保证两块相邻;messageId
     * 用**提案那条**的 —— 客户端把 ui_block 贴在同一条 assistant 消息下面,
     * 砖才会出现在原卡的位置而不是另起一段。
     *
     * 落不进去(会话被删/已结束)不回滚也不报错:钱已经花出去、单已经在跑,
     * 把 jobId 交到客户端手上比让这次请求失败重要得多。
     */
    const messageId = outcome.messageId ? { messageId: outcome.messageId } : {};
    const events = await appendOriEvents(user.id, id, [
      { kind: 'ui_block', payload: outcome.startingBlock, ...messageId },
      { kind: 'ui_block', payload: outcome.block, ...messageId },
    ]);
    if (!events) {
      console.warn(
        '[api/ori/sessions/:id/proposals/:proposalId/confirm] submitted but event not appended',
        id,
        outcome.jobId
      );
    }

    return itemJson({
      jobId: outcome.jobId,
      credits: outcome.credits,
      outputCount: outcome.outputCount,
      block: outcome.block,
      startingBlock: outcome.startingBlock,
      /* 客户端确认成功后把它当一条普通用户消息发回来(带 interaction),*/
      resumeText: outcome.resumeText,
      /* `event` 仍是追单那一条(老客户端只认它);砖的事件在 `events[0]`。 */
      event: events?.[1] ?? null,
      events: events ?? [],
    });
  } catch (err) {
    console.error(
      '[api/ori/sessions/:id/proposals/:proposalId/confirm] failed',
      err
    );
    return errorJson('internal', 'confirm failed');
  }
}
