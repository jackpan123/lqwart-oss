/**
 * POST /api/director/agent/sessions/[id]/stop —— **真的把跑起来的回合停掉**。
 *
 * 在这条路由之前,前端那颗「停止」只置了个 ref:它停的是**自动接力**
 * (这一棒跑完不再接下一棒),当前这一棒停不掉 —— 用户按下之后 agent 照样
 *
 * 我们的传输层是 HTTP 长流 + 事件日志,没有双向帧,于是把 stop 做成一条
 * 独立的小路由:往会话便签上写 `stopRequestedAt`,正在跑的回合每 5 秒查
 * 一次,读到就 abort 自己(LLM 流与作业轮询器共用同一个 AbortSignal),
 * 落 `stopped` 终态事件、**不挂 autoContinue**(否则客户端转头又接一棒,
 * 停了个寂寞)。
 *
 * 幂等:重复 POST 只是把时间戳往后推,没有副作用。停止请求由下一次
 * `claimDirectorAgentTurn` 在抢锁的同一笔 UPDATE 里清掉 —— 否则用户按过
 * 一次停止之后,下一条消息一开跑就被自己停掉。
 *
 * 回 200 `{ requestedAt }` 表示请求已落库(**不表示回合已经停了**:停止
 * 有最长 STOP_POLL_MS 的延迟,客户端以 `stopped` 事件为准)。
 */
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorAgentSessionById,
  requestDirectorAgentTurnStop,
} from '@/shared/models/director-agent';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    /* 属主校验在模型层的 where 里(别人的会话与不存在同为 null)。 */
    const session = await getDirectorAgentSessionById(user.id, id);
    if (!session || session.status !== 'active') {
      return errorJson('validation', 'session not found');
    }

    const requested = await requestDirectorAgentTurnStop(user.id, session.id);
    if (!requested) return errorJson('validation', 'session not found');

    return itemJson({
      requestedAt: requested.requestedAt,
      /* 便签写下的那一刻服务端还认不认得有回合在跑 —— 只是回执,客户端
         不据此判断成败(真相是随后的 `stopped` 事件)。 */
      turnRunning: session.turnRunning === true,
    });
  } catch (err) {
    console.error('[api/director/agent/sessions/:id/stop] failed', err);
    return errorJson('internal', 'stop failed');
  }
}
