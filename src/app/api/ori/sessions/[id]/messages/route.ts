/**
 * POST /api/ori/sessions/[id]/messages —— 给 Agent Ori 发一条消息并跑一个
 * 回合(批③b)。事件边跑边落 ori_event,客户端用快照 GET 的 `?after=`
 * 轮询直播;终点恒有 awaiting_user_input(失败也收尾)。
 *
 * 传输壳与 Director 那条 messages 路由逐条同款 —— 那是本仓库唯一经生产实证
 * 的长回合形态,不是复制粘贴省事:
 *
 *   {"type":"accepted","lastSeq":N,"sessionId":"ori_…"}  ← 立刻,首字节不迟到
 *   {"type":"ping"}                                        ← 每 15s,纯保活
 *   {"type":"done","lastSeq":M}                            ← 收尾(失败带 error)
 *
 * 一个几分钟**不吐任何字节**的响应会被边缘掐断,所以抢锁成功后只吐
 * NDJSON;抢锁**之前**的所有拒绝仍是普通 JSON 信封(客户端要立刻拿到
 * 409/402/validation),客户端按 content-type 分流。流只表示「回合还活着」,
 * **事件真相恒来自快照轮询** —— 流断了轮询照样能看到终点事件。
 *
 * ## Ori 独有的一件事:会话懒创建
 *
 * 发出第一条消息地址才变成 /suite/chat/{id}。所以 `[id]` 允许是字面量
 * `new` —— 这条路径先建会话再跑回合,并把新 id 写进 `accepted` 帧,客户端
 * 据此改地址、把后续轮询指到真会话上。
 */
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { z } from 'zod';

import {
  AGENT_CONTINUE_TEXT,
  AgentBrainModelId,
  AgentChatAttachment,
  AgentChatReference,
} from '@/shared/contracts/agent-chat';
import { OriMessageInteraction, type OriSession } from '@/shared/contracts/ori';
import { errorJson } from '@/shared/lib/bff-envelope';
import { AGENT_TURN_MIN_CREDITS } from '@/shared/models/agent-turn-billing';
import { getAllConfigs } from '@/shared/models/config';
import { getCreditSummary } from '@/shared/models/credit';
import { runOriAgentTurn } from '@/shared/models/ori-agent-turn';
import {
  claimOriTurn,
  createOriSession,
  getOriSession,
  releaseOriTurn,
} from '@/shared/models/ori-session';
import { getSignUser } from '@/shared/models/user';

const encoder = new TextEncoder();

/** 保活帧间隔;与 jobs 事件流同一口径(客户端看门狗按 2x 设)。 */
const HEARTBEAT_MS = 15_000;

/** `[id]` 的这个字面量 = 还没有会话,这一条消息顺手把它建出来。 */
const LAZY_SESSION_ID = 'new';

/**
 * 把回合挂到请求之外,客户端断开也不杀它。
 *
 * workerd 上响应流被 cancel 会连带回收 isolate;`ctx.waitUntil` 是官方的
 * 「响应结束后继续跑」出口(`getCloudflareContext` 本仓库已在
 * `src/core/db/postgres.ts:1` 用着)。非 workerd 环境(本地 node / 单测)
 * 拿不到 ctx —— 那里进程本来就不会被回收,静默跳过即可。
 * 失败一律吞掉:保活是尽力而为,**绝不能因此让请求挂掉**。
 */
function keepTurnAliveAfterDisconnect(work: Promise<unknown>): void {
  try {
    const { ctx } = getCloudflareContext() as {
      ctx?: { waitUntil?: (p: Promise<unknown>) => void };
    };
    ctx?.waitUntil?.(work.catch(() => undefined));
  } catch {
    // 非 workerd:没有 ctx,回合本来就活到进程结束。
  }
}

const MessageInput = z.object({
  text: z.string().trim().min(1).max(4000),
  /* composer 的 @ 引用与附件,随消息进事件日志 + 注入模型上下文。 */
  references: z.array(AgentChatReference).max(20).optional(),
  attachments: z.array(AgentChatAttachment).max(8).optional(),
  /*
   * 这条消息是在回答哪张提问卡。纯回显标记 —— 只是原样落进 user_message
   * 的 payload,让客户端把那张卡标成已答;不查表、不授权,所以给个长度
   * 上限就够(id 形如 `ask_<uuid>`)。
   */
  answersAskId: z.string().max(64).optional(),
  /*
   * 下面两个**只在懒创建那条路径上生效**(已有会话请走 PATCH 改偏好)。
   * 空态的 composer 上就摆着运行模式钮和模型选择器,而那时还没有会话可
   * PATCH —— 不把这两样随第一条消息带上来,用户在空态选的 "Run to the end"
   * 会被默认的 Check with me first 静默吃掉。
   */
  agentModel: AgentBrainModelId.optional(),
  autoModeEnabled: z.boolean().optional(),
  /*
   * 这是客户端自动接力发出来的隐藏消息(批⑤ Auto 模式的收尾棒),不是人
   * 打的字。**必须是显式标志**,不能只看文本等于哨兵串:真有用户在输入框里
   * 打 `[continue]` 的话,只认文本会把他那条消息从聊天记录里抹掉、内容也被
   * 换成收尾指令,还白占一格接力额度(Director 路由的契约审查实锤)。
   * 服务端仍然同时要求哨兵文本 —— 两个条件都满足才当接力。
   */
  autoContinue: z.boolean().optional(),
  /*
   * 批⑦:这条消息是「点了确认卡」的回执气泡(`Create image` / `Create with
   * changes`),不是一句新需求。原样落进 user_message 的 payload(客户端照常
   * 画右侧气泡),回合引擎据此给模型一段「这单已经下了」的上下文、不挂
   * propose_generation —— 否则模型会把这三个字当成新需求再提一张卡。
   * 不查表不授权:proposalId 对不上只是那段上下文少了 jobId。
   */
  interaction: OriMessageInteraction.optional(),
});

/**
 * 附件必须是**我们自己的**上传/媒体域(asset-detail.ts 同一组 env)。
 * 契约层只能校验到 https —— 不在这儿收口的话,绕过 UI 直接 POST 一个外站
 * URL 就能让它进事件日志、在气泡里热链外站,并原文进模型 prompt;等后续
 * 批次给 agent 接上「拉取附件」的工具,这个缺口直接变成 SSRF 面。
 */
function ownHosts(): string[] {
  return [
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
    process.env.R2_DOMAIN,
    process.env.S3_DOMAIN,
  ]
    .filter(
      (base): base is string => typeof base === 'string' && base.length > 0
    )
    .map((base) => {
      try {
        return new URL(base).host;
      } catch {
        return '';
      }
    })
    .filter((host) => host.length > 0);
}

function foreignAttachment(
  attachments: { url: string }[] | undefined
): boolean {
  if (!attachments?.length) return false;
  const hosts = ownHosts();
  // 一个域都没配 ⇒ 无从判定自家域,一律拒收附件(fail-closed)。
  if (hosts.length === 0) return true;
  return attachments.some((attachment) => {
    try {
      return !hosts.includes(new URL(attachment.url).host);
    } catch {
      return true;
    }
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = MessageInput.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      /* 分开报:引用/附件超限时说「消息不能为空」纯属误导。 */
      const field = parsed.error.issues[0]?.path[0];
      return errorJson(
        'validation',
        field === 'references'
          ? 'too many references — keep it under 20'
          : field === 'attachments'
            ? 'too many attachments — keep it under 8'
            : 'a non-empty message is required'
      );
    }
    if (foreignAttachment(parsed.data.attachments)) {
      return errorJson('validation', 'attachments must be uploaded here first');
    }

    const { id } = await params;
    const lazy = id === LAZY_SESSION_ID;

    /*
     * 已有会话先验它在不在,**在余额/配置闸门之前** —— 会话不存在却回一句
     * 「余额不足」会把人往充值页上带。懒创建那条路径没有会话可验,跳过。
     */
    let session: OriSession | null = null;
    if (!lazy) {
      session = await getOriSession(user.id, id);
      if (!session || session.status !== 'active') {
        return errorJson('validation', 'session not found');
      }
    }

    /* 大脑未配置 → 明确 validation,不进回合(与快照的 configured 同源)。 */
    const configs = await getAllConfigs();
    const apiKey = configs.openrouter_api_key;
    if (!apiKey) return errorJson('validation', 'agent not configured');
    const baseUrl = configs.openrouter_base_url || undefined;

    /*
     * 接力棒(标志 + 哨兵文本两者都成立)不过余额软闸。
     *
     * Auto 模式下单前的钱闸只保证「下单后还剩 200 分」,而下单那一回合自己
     * 的 token 费会再扣一笔 —— 余额恰好卡在线上时,收尾棒会在这里被 402
     * 拒掉,用户刚付了钱却看到一句「余额不足」,而那一单已经在跑。接力棒
     * 最多只做一次单步收尾调用(tools 为空),计费仍按可用额夹取,放行的
     * 风险有界:欠收尾的单只在通过了钱闸的回合里产生,收过尾就标 done。
     * 文本不是哨兵的「假接力」照旧过闸 —— 回合引擎会把它当普通消息跑。
     * 懒创建路径不享受例外:新会话不可能有欠收尾的单,放开只会让零余额
     * 账号拿一条 `[continue]` 无限建会话。
     */
    const relayHop =
      !lazy &&
      ((parsed.data.autoContinue === true &&
        parsed.data.text === AGENT_CONTINUE_TEXT) ||
        /* 确认卡的回执气泡(批⑦)与接力棒同理:它恰在刚扣完一单之后发出,
           且服务端只跑单步无工具的一句回应;卡在门口只会让人「刚付了钱却
           被告知余额不足」。 */
        parsed.data.interaction !== undefined);
    // 余额软闸:**可用额**(余额 − 在途生成的 HELD)口径 —— 拿冻结额当可花额
    // 会放进注定扣不满的回合(资金审查实锤)。
    const summary = await getCreditSummary(user.id);
    if (!relayHop && summary.availableCredits < AGENT_TURN_MIN_CREDITS) {
      return errorJson('insufficient_credits', 'not enough credits');
    }

    /*
     * 懒创建放在所有闸门**之后**:顺序反过来的话,每一条被拒的首条消息
     * 都会在切换器里留下一条永远空的会话,而 Ori 的会话是软删的,清不掉。
     */
    if (!session) {
      session = await createOriSession(user.id, {
        agentModel: parsed.data.agentModel,
        autoModeEnabled: parsed.data.autoModeEnabled,
      });
      if (!session) return errorJson('internal', 'could not start a chat');
    }

    // 回合互斥:双 tab/双设备并发发消息会交错 transcript(Director 同款
    // 审查实锤)。抢不到 = 有回合在跑,明确拒。
    const claimed = await claimOriTurn(user.id, session.id);
    if (!claimed) {
      return errorJson('conflict', 'ori is already working on a turn');
    }

    /*
     * 抢到锁之后就只能吐流了 —— 锁已经握在手里,任何提前 return 都得
     * 负责释放它,所以释放放在回合 promise 的 finally 里(唯一出口)。
     *
     * **回合必须先于流启动、并挂到 ctx.waitUntil 上**(Director 的生产实锤
     * 08-31):只把回合写在 stream 的 start() 里,它的生命周期就绑死在响应
     * 流上 —— 客户端一断开(切页/刷新/网络抖),workerd 取消响应流 = 连回合
     * 一起杀,现场是「最后一条 tool_start 没有配对的 tool_end,也没有终点
     * 事件」,会话卡在没有终点的状态,UI 只能等到恢复超时报「连接断开」。
     */
    const active = session;
    const turnPromise = runOriAgentTurn({
      userId: user.id,
      sessionId: active.id,
      sessionLastSeq: active.lastSeq,
      agentModel: active.agentModel,
      autoMode: active.autoMode,
      /* 标题为空才让回合顺手起名(用户改过的名字不许被覆盖)。 */
      hasTitle: Boolean(active.title?.trim()),
      text: parsed.data.text,
      references: parsed.data.references,
      attachments: parsed.data.attachments,
      answersAskId: parsed.data.answersAskId,
      autoContinue: parsed.data.autoContinue,
      interaction: parsed.data.interaction,
      apiKey,
      baseUrl,
    })
      .then(
        (result) =>
          (result
            ? { type: 'done', lastSeq: result.lastSeq }
            : { type: 'done', error: 'validation' }) as Record<string, unknown>
      )
      .catch((err: unknown) => {
        console.error('[api/ori/sessions/:id/messages] turn failed', err);
        return { type: 'done', error: 'internal' } as Record<string, unknown>;
      })
      .finally(() => releaseOriTurn(user.id, active.id).catch(() => undefined));

    keepTurnAliveAfterDisconnect(turnPromise);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let broken = false;
        const write = (frame: Record<string, unknown>): void => {
          if (broken) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
          } catch {
            // 客户端断连 / 流已 cancel —— 后续帧一律丢弃,回合继续跑完。
            broken = true;
          }
        };

        /* 首字节必须立刻出去:边缘按「多久没有字节」判死,不是按总时长。
           `sessionId` 恒带上 —— 懒创建那条路径上,这是客户端唯一能拿到
           新会话 id 的地方(它还要靠它把地址换成 /suite/chat/{id})。 */
        write({
          type: 'accepted',
          lastSeq: active.lastSeq,
          sessionId: active.id,
        });
        const heartbeat = setInterval(
          () => write({ type: 'ping' }),
          HEARTBEAT_MS
        );

        void turnPromise.then((frame) => {
          clearInterval(heartbeat);
          write(frame);
          broken = true;
          try {
            controller.close();
          } catch {
            // 已被 cancel —— 收尾幂等。
          }
        });
      },
      cancel() {
        /*
         * 客户端断开:只是不再有人听流,**回合不停**(已挂 waitUntil)。
         * 事件照旧落库,用户回来轮询快照就能看到全过程。
         */
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    });
  } catch (err) {
    console.error('[api/ori/sessions/:id/messages] failed', err);
    return errorJson('internal', 'agent turn failed');
  }
}
