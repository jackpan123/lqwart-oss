/**
 * POST /api/director/agent/sessions/[id]/resume —— **充值后原地续跑**
 * (`agent-contract-08`)。
 *
 * 在这条路由之前:回合跑到一半积分不够,工具只能返回一句
 * `insufficient_credits`,模型自己瞎摸(换便宜引擎 / 干脆收尾),用户充值后
 * 得把整条需求**重说一遍** —— 而重说一遍意味着前面已经花过钱的锚点、分镜、
 * (`transient_user_gate` → `credit_topup_gate` 卡),按 Continue 走专用上行
 * `{type:"transient_gate_resume"}`,回合从断点接着跑。
 *
 * 我们的传输是 HTTP + 事件日志,没有双向帧,于是把两条上行帧做成这一条
 * 小路由的两个 action:
 *
 *   {"action":"credit_gate_resume", "gateId":"gate_…"}   → 复查余额 → 续跑(NDJSON 长流)
 *   {"action":"transient_gate_dismiss","gateId":"gate_…"} → 销账(普通 JSON,**不跑回合、不花钱**)
 *
 * ## 授权链(这条路由能花用户的钱,所以三道闸缺一不可)
 *
 * 1. **便签里真有这件欠账**(`scratchpad.pendingResume`)—— 聊天记录里翻出
 *    来的老卡片点 Continue 不该凭空再跑一棒。属主校验在模型层的 where 里。
 * 2. **gateId 对得上**。用户翻到上上道门点 Continue,续的必须是那道门指的
 *    活;对不上一律拒,而不是"就近续一件"。
 * 3. **此刻的余额真的够**。卡是上一棒落的,余额是现在的 —— 不复查就是
 *    「充了 10 分也能点 Continue」,回合开跑立刻再撞同一堵墙,白扣一轮对话费。
 *
 * 三道闸全过才 `claimDirectorAgentTurn`,抢到锁之后销账再开跑:锁本身保证
 * 同一会话不会有两棒并行,所以"销账在前"不会被连点跑成两棒。
 */
import { z } from 'zod';

import {
  AGENT_GATE_DISMISS_ACTION,
  AgentGateAction,
} from '@/shared/contracts/agent-chat';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { getCreditSummary } from '@/shared/models/credit';
import {
  claimDirectorAgentTurn,
  clearDirectorAgentPendingResume,
  getDirectorAgentSessionById,
  readDirectorAgentPendingResume,
} from '@/shared/models/director-agent';
import { AGENT_TURN_MIN_CREDITS } from '@/shared/models/director-agent-billing';
import { getDirectorAgentConfig } from '@/shared/models/director-agent-turn';
import { getSignUser } from '@/shared/models/user';

import { productLocale, startDirectorAgentTurn } from '../../../turn-stream';

const ResumeInput = z.object({
  action: AgentGateAction,
  /**
   * 哪一道门。给了就必须对得上(见头注第 2 条);不给按"最新那一道"处理
   * —— 兼容以后可能出现的、卡上没有 id 的入口。
   */
  gateId: z.string().max(64).optional(),
  /* 用户界面的产品语言(en / zh),与 messages 路由同一位。 */
  locale: z.string().max(10).optional(),
});

const RESUME_DISPLAY_TEXT = 'Continue';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = ResumeInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      return errorJson('validation', 'unknown gate action');
    }

    const { id } = await params;
    /* 属主校验在模型层的 where 里(别人的会话与不存在同为 null)。 */
    const session = await getDirectorAgentSessionById(user.id, id);
    if (!session || session.status !== 'active') {
      return errorJson('validation', 'session not found');
    }

    // ── 闸 1:便签里真有这件欠账吗 ────────────────────────────────────
    const pending = await readDirectorAgentPendingResume(user.id, session.id);
    if (!pending) {
      return errorJson(
        'not_found',
        'that task is no longer waiting — nothing to continue'
      );
    }
    // ── 闸 2:点的是哪一道门 ─────────────────────────────────────────
    if (parsed.data.gateId && parsed.data.gateId !== pending.gateId) {
      return errorJson(
        'conflict',
        'a newer step is waiting — scroll down to the latest card'
      );
    }

    /* 「不用了」:只销账,**不跑回合、不花一分钱**。这也是为什么它不能做成
       "发一条普通消息" —— 那条消息本身就是一棒,要扣对话费。 */
    if (parsed.data.action === AGENT_GATE_DISMISS_ACTION) {
      const cleared = await clearDirectorAgentPendingResume(
        user.id,
        session.id,
        pending.gateId
      );
      return itemJson({ dismissed: cleared, gateId: pending.gateId });
    }

    const config = await getDirectorAgentConfig();
    if (!config) return errorJson('validation', 'agent not configured');

    // ── 闸 3:此刻的余额真的够吗 ─────────────────────────────────────
    /*
     * 门槛 = 落门那一刻服务端算好的 `resumeAtCredits`(= 这一步的报价 +
     * 回合自留额),与真正的余额闸
     *
     * 只比回合自留额的话,充了 200 分就能续一单要 8,000 分的视频 —— 一开跑
     * 就再撞同一堵墙,门重新落一次,而这一轮对话费已经扣掉了。
     * 老记录(没有 resumeAtCredits)按同一个式子现算,不回落到只比自留额。
     */
    const summary = await getCreditSummary(user.id);
    const needed =
      pending.resumeAtCredits ??
      (pending.requiredCredits ?? 0) + AGENT_TURN_MIN_CREDITS;
    if (summary.availableCredits < needed) {
      return errorJson('insufficient_credits', 'not enough credits yet', {
        details: {
          requiredCredits: needed,
          availableCredits: summary.availableCredits,
        },
      });
    }

    // 回合互斥:与发消息路由同一把锁(双 tab 并发会交错 transcript)。
    const claimed = await claimDirectorAgentTurn(user.id, session.id);
    if (!claimed) {
      return errorJson('conflict', 'the director is already working on a turn');
    }

    /* 销账在抢锁之后:锁保证同一会话只有一棒在跑,所以连点第二下会先卡在
       上面的 409,不会跑成两棒;而先销账能保证这一棒**只被续一次**。 */
    await clearDirectorAgentPendingResume(
      user.id,
      session.id,
      pending.gateId
    ).catch(() => undefined);

    return startDirectorAgentTurn({
      userId: user.id,
      sessionId: session.id,
      storyId: session.storyId,
      sessionLastSeq: session.lastSeq,
      agentModel: session.agentModel,
      autoMode: session.autoMode,
      productionSettings: session.productionSettings,
      source: 'api/director/agent/sessions/:id/resume',
      message: {
        /* 气泡里显示的那一句;模型读的是 `resume` 那份断点指令。 */
        text: RESUME_DISPLAY_TEXT,
        /* 把那张闸卡标成已答(与提问卡同一条通道:user_message 上的
           answersAskId ↔ ui_block 的 askId)。 */
        answersAskId: pending.gateId,
        resume: { gateId: pending.gateId, note: pending.note },
        locale: productLocale(parsed.data.locale),
      },
      onValidationFailed: () => errorJson('validation', 'session not found'),
    });
  } catch (err) {
    console.error('[api/director/agent/sessions/:id/resume] failed', err);
    return errorJson('internal', 'resume failed');
  }
}
