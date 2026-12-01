/**
 * Agent Ori 的生成提案:落卡 → 确认 → 提交 → 断线补账(批④)。
 *
 * 表单提交**(`generation_summary` 卡里那个 formId 与我们既有的 formId 体系
 * 不发明第二条提交路径 —— 它做的只有三件事:
 *
 *   1. 把 agent 提议的表单值**存在服务端**(0067 的 `form_values` 列);
 *   2. 确认时把那份表单值原样喂给 `resolveCreationForm → safeParse →
 *      resolve → estimateCredits → submitJob`,与 `/api/forms/creations/
 *      {formId}` 那条总线同源同序;
 *   3. 回填 job_id / state,让断线回来的人也能看见结果。
 *
 * ## 五条资金纪律(全是本仓库栽过的坑,逐条对应 director-media-tools 的头注)
 *
 * 1. **模型产的对象必须过 `form.inputSchema.safeParse` 才能落地。** 不许把
 *    LLM 写的 JSON 直塞 executor —— 表单是 `looseObject`,未知键会一路透传
 *    到供应端点,那里是 422 终态失败,而那一单的钱已经扣了。
 * 2. **卡上的价与实际计价同源,且确认时重算。** 两边都走
 *    `form.estimateCredits`;重算的结果与客户端回传的 `quotedCredits` 不一致
 *    就**不提交**,回 `price_changed` 带新价让卡重发。「卡上写 A、账上扣 B」
 *    是资金级 bug,不是显示 bug。
 * 3. **表单值绝不让客户端回传。** 确认卡的 payload 刻意不带 formValues
 *    (contracts/ori.ts),这里从 `ori_generation.form_values` 读 —— 客户端
 *    能影响的只有「确不确认」与「它当时看到的价」,改不动要提交什么。
 * 4. **幂等键按内容派生,不摇 UUID。** `submitJob` 上游超时 10s 而
 *    platform-api 是 min=0 的 Cloud Run:冷启动就可能超时,**而内核那边作业
 *    与 HELD 预留已经落地**。现摇 UUID 的重试必然受理成第二单。种子取
 *    proposalId(一张卡一个,且带唯一索引),重试自然收敛成内核侧 duplicate。
 * 5. **一张卡只翻一次。** 行状态从 `proposed` 翻到 `submitted` 用条件更新
 *    (`WHERE state='proposed'`),没翻到的那一方回 `already_submitted` 带
 *    已有 jobId —— 双击不会双提交,也不会落两条追单事件。
 *
 * ## 为什么这里没有「按秒计价缺 duration」那道闸
 *
 * director 那条链路是 agent 自己给 `durationSec`,所以必须先查价目单位、
 * 缺时长就拒单(内核 `billableSeconds` 在 unit='second' 且 input 无 duration
 * 时**按 30 秒 fail-closed 收钱**)。Ori 这条链路不一样:提交的是表单值本身,
 * 而视频表单要么在 `resolve` 里把 duration 钉进 route.input
 * (`cappedParams`,config/tools/video-forms.ts),要么在 `estimateCredits`
 * 里**镜像内核那条 30 秒 fail-closed**(11 张视频工具表单就是后者,它们的
 * duration 本来就是可选的)。两种都保证「卡价 = 实扣」,再加一道
 * 「视频必须有 duration」的闸反而会把 Upscale / Lip-Sync 这类本就没有时长的
 * 面全部误拦。真相源是表单,不在这里复述。
 */
import 'server-only';

import { stableStringify } from '@/platform/kernel/ids';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';

import { db } from '@/core/db';
import { job, oriEvent, oriGeneration, oriSession } from '@/config/db/schema';
import { resolveCreationForm } from '@/config/tools';
import {
  ORI_GENERATION_STATES,
  OriGenerationMediaType,
  OriGenerationStartingBlock,
  OriGenerationSummaryBlock,
  type OriGenerationStartingBlock as OriGenerationStartingBlockShape,
  type OriGenerationState,
  type OriGenerationSubmittedBlock,
  type OriGenerationSummaryBlock as OriGenerationSummaryBlockShape,
  type OriProposalDetail,
} from '@/shared/contracts/ori';
import { getUuid, md5 } from '@/shared/lib/hash';
import { submitJob } from '@/shared/lib/platform-client';

import { getCreditSummary } from './credit';
import {
  cardParameters,
  cardReferenceUrls,
  FALLBACK_TITLE,
  foreignUrlIn,
  outputCountOf,
  resumeTextFor,
} from './ori-proposal-card';

/* ------------------------------------------------------------------ */
/* 形状                                                                */
/* ------------------------------------------------------------------ */

/** 一行提案。`input` 就是 0067 那列 `form_values`(只在服务端流动)。 */
export interface OriProposalRow {
  id: string;
  sessionId: string;
  /** 提案挂在哪条 assistant 消息上;追单事件要带同一个值才贴得回原卡。 */
  messageId: string | null;
  proposalId: string;
  jobId: string | null;
  formId: string;
  tool: string | null;
  model: string | null;
  mediaType: string | null;
  quotedCredits: number | null;
  state: OriGenerationState;
  input: Record<string, unknown> | null;
  createdAt: number;
}

export type OriConfirmFailureReason =
  | 'not_found'
  | 'already_submitted'
  | 'price_changed'
  | 'insufficient_credits'
  | 'invalid_input'
  | 'upstream';

export type OriConfirmOutcome =
  | {
      ok: true;
      jobId: string;
      credits: number;
      outputCount: number;
      /**
       * 已提交卡。路由把它原样落成一条 `ui_block` 事件 —— 由这里给出而不是
       * 路由自己拼:标题/张数/媒体类型的取值口径(优先复用原卡)只该有一处。
       */
      block: OriGenerationSubmittedBlock;
      /**
       * 占位砖(批⑦):确认之后聊天里先出砖再出追单 —— Ask 模式收敛到 Auto
       * 模式已有的「砖 + 接力收尾」机制上,两块的标题/张数必须同源,所以
       * 与 `block` 一起在这里拼好。
       */
      startingBlock: OriGenerationStartingBlockShape;
      /**
       * `Create 4 images`)。文案在这里定 —— 卡、砖、气泡说的是同一单。
       */
      resumeText: string;
      messageId: string | null;
    }
  | {
      ok: false;
      reason: OriConfirmFailureReason;
      /** price_changed = 重算后的新价;insufficient_credits = 这一单要多少。 */
      credits?: number;
      /** already_submitted 时带上已有的 jobId,让前端直接去追那一单。 */
      jobId?: string;
      message?: string;
    };

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 积分归一:非有限数 / 负数一律判废(返回 null),其余向上取整成整数。
 *
 * 向上取整而不是四舍五入:`quoted_credits` 是 integer 列,而报价要跟内核实扣
 * 比对 —— 取整方向必须在出卡、比价、下单三处**同一条规则**,否则半分钱的差
 * 会让每一张卡都被判成 price_changed。
 */
function normalizeCredits(value: unknown): number | null {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw < 0) return null;
  return Math.ceil(raw);
}

function toState(value: unknown): OriGenerationState {
  return (ORI_GENERATION_STATES as readonly string[]).includes(String(value))
    ? (value as OriGenerationState)
    : 'proposed';
}

function issueMessage(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid input';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * 回捞这张提案当初那条确认卡。
 *
 * 标题/张数/媒体类型直接沿用原卡 —— 确认后卡面从「确认卡」换成「已提交卡」,
 * 两张卡的标题不一致会让人以为下的是另一单。查不到(卡被清过 / 事件还没落)
 * 就走兜底,**不因此拒单**:这一步在钱已经花出去之后,拒单只会让用户既掏了
 * 钱又看不到单。
 */
async function originalSummaryBlock(
  userId: string,
  sessionId: string,
  proposalId: string
): Promise<OriGenerationSummaryBlockShape | null> {
  try {
    const rows = (await db()
      .select({ payload: oriEvent.payload })
      .from(oriEvent)
      .where(
        and(
          eq(oriEvent.userId, userId),
          eq(oriEvent.sessionId, sessionId),
          eq(oriEvent.kind, 'ui_block'),
          /* payload 是 jsonb;`->>` 遇 NULL 回 NULL,不会报错。本会话的事件量
             很小且 (session_id, seq) 有索引,不值得为它再加一条索引。 */
          sql`${oriEvent.payload}->>'blockType' = 'generation_summary'`,
          sql`${oriEvent.payload}->>'proposalId' = ${proposalId}`
        )
      )
      .orderBy(desc(oriEvent.seq))
      .limit(1)) as { payload: unknown }[];
    const parsed = OriGenerationSummaryBlock.safeParse(rows[0]?.payload);
    return parsed.success ? parsed.data : null;
  } catch (err) {
    console.error('[ori-generation] summary block lookup failed', err);
    return null;
  }
}

/**
 * 回捞 Auto 模式那枚占位砖(`generation_starting`)—— 与 `originalSummaryBlock`
 * 同法。收尾消息要用它的标题:接力那一棒离下单已经隔了一两回合,
 * `ori_generation` 行上只有 formId,人话标题只在这块 ui_block 里。
 * 查不到就回 null,调用方按媒体类型兜底,**不因此放弃收尾**。
 */
export async function originalStartingBlock(
  userId: string,
  sessionId: string,
  proposalId: string
): Promise<OriGenerationStartingBlockShape | null> {
  try {
    const rows = (await db()
      .select({ payload: oriEvent.payload })
      .from(oriEvent)
      .where(
        and(
          eq(oriEvent.userId, userId),
          eq(oriEvent.sessionId, sessionId),
          eq(oriEvent.kind, 'ui_block'),
          sql`${oriEvent.payload}->>'blockType' = 'generation_starting'`,
          sql`${oriEvent.payload}->>'proposalId' = ${proposalId}`
        )
      )
      .orderBy(desc(oriEvent.seq))
      .limit(1)) as { payload: unknown }[];
    const parsed = OriGenerationStartingBlock.safeParse(rows[0]?.payload);
    return parsed.success ? parsed.data : null;
  } catch (err) {
    console.error('[ori-generation] starting block lookup failed', err);
    return null;
  }
}

/**
 * 幂等键。**不是**一次性 UUID —— 见文件头注第 4 条。
 *
 * 种子是 proposalId(一张确认卡一个,库里带唯一索引),外加 formId 与真正
 * 下发的 route.input:内核对「同键不同 requestHash」回 409,把 input 一起进
 * 键就让这种冲突不可能发生。
 */
function idempotencyKeyFor(
  proposalId: string,
  material: Record<string, unknown>
): string {
  return `ori_${md5(stableStringify({ seed: proposalId, ...material }))}`;
}

/* ------------------------------------------------------------------ */
/* 落卡                                                                */
/* ------------------------------------------------------------------ */

/**
 * 落一条提案(agent 的 `propose_generation` 工具调它)。
 *
 * 返回 false = **没落成**,调用方不该再出第二张卡:要么 proposalId 撞了
 * `uq_ori_generation_proposal`(同一个 tool_call 重放),要么价/表单值不成形。
 * 与 director 的工具同一条纪律:**绝不 throw** —— 调用方是 agent 工具的
 * `execute`,抛出去整个回合走 catch 路径,等于白送一轮 LLM。
 *
 * 这里**不**跑 `inputSchema.safeParse`:出卡侧本来就得先解析才算得出
 * `quotedCredits`,再来一遍是重复。真正不可绕过的那道校验在 `confirm` ——
 * 一张参数不成形的卡在那里 fail-closed(拒单、不花钱),而不是错扣一笔。
 */
export async function recordOriProposal(params: {
  userId: string;
  sessionId: string;
  messageId: string | null;
  proposalId: string;
  formId: string;
  tool: string;
  model: string;
  mediaType: string;
  input: Record<string, unknown>;
  quotedCredits: number;
}): Promise<boolean> {
  const credits = normalizeCredits(params.quotedCredits);
  if (credits === null) return false;
  if (!isPlainObject(params.input)) return false;
  if (!params.proposalId || !params.formId) return false;

  try {
    const rows = (await db()
      .insert(oriGeneration)
      .values({
        id: `ogn_${getUuid()}`,
        userId: params.userId,
        sessionId: params.sessionId,
        messageId: params.messageId,
        proposalId: params.proposalId,
        formId: params.formId,
        toolSlug: params.tool,
        modelSlug: params.model,
        mediaType: params.mediaType,
        quotedCredits: credits,
        formValues: params.input as never,
        state: 'proposed',
      })
      /* 显式指到 proposal_id 那条唯一索引:主键(uuid)撞车是不可能事件,
         真撞上要炸出来,不该被同一个 DO NOTHING 一起吞掉。 */
      .onConflictDoNothing({ target: oriGeneration.proposalId })
      .returning({ id: oriGeneration.id })) as { id: string }[];
    return rows.length > 0;
  } catch (err) {
    // 会话不存在/已被删(FK)也走这里 —— 对调用方等价于「这张卡没落成」。
    console.error('[ori-generation] record proposal failed', err);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* 读盘                                                                */
/* ------------------------------------------------------------------ */

/**
 * 按 proposalId 取一行。属主与会话归属**全在 where** —— 别人的提案 id 与
 * 不存在的 id 在这里是同一件事(返回 null),不给探测面。
 *
 * 收摊),而软删是不级联的。
 */
export async function getOriProposal(
  userId: string,
  sessionId: string,
  proposalId: string
): Promise<OriProposalRow | null> {
  const rows = (await db()
    .select({
      id: oriGeneration.id,
      sessionId: oriGeneration.sessionId,
      messageId: oriGeneration.messageId,
      proposalId: oriGeneration.proposalId,
      jobId: oriGeneration.jobId,
      formId: oriGeneration.formId,
      tool: oriGeneration.toolSlug,
      model: oriGeneration.modelSlug,
      mediaType: oriGeneration.mediaType,
      quotedCredits: oriGeneration.quotedCredits,
      state: oriGeneration.state,
      formValues: oriGeneration.formValues,
      createdAt: oriGeneration.createdAt,
    })
    .from(oriGeneration)
    .innerJoin(
      oriSession,
      and(
        eq(oriSession.id, oriGeneration.sessionId),
        eq(oriSession.userId, oriGeneration.userId)
      )
    )
    .where(
      and(
        eq(oriGeneration.proposalId, proposalId),
        eq(oriGeneration.userId, userId),
        eq(oriGeneration.sessionId, sessionId),
        isNull(oriSession.deletedAt)
      )
    )
    .limit(1)) as {
    id: string;
    sessionId: string;
    messageId: string | null;
    proposalId: string;
    jobId: string | null;
    formId: string;
    tool: string | null;
    model: string | null;
    mediaType: string | null;
    quotedCredits: number | null;
    state: string;
    formValues: unknown;
    createdAt: Date;
  }[];

  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    sessionId: row.sessionId,
    messageId: row.messageId,
    proposalId: row.proposalId,
    jobId: row.jobId,
    formId: row.formId,
    tool: row.tool,
    model: row.model,
    mediaType: row.mediaType,
    quotedCredits: row.quotedCredits,
    state: toState(row.state),
    input: isPlainObject(row.formValues) ? row.formValues : null,
    createdAt: row.createdAt.getTime(),
  };
}

/* ------------------------------------------------------------------ */
/* 确认并提交                                                          */
/* ------------------------------------------------------------------ */

/**
 * 确认一张提案卡:重算报价 → 余额闸 → 提交 → 回填 jobId/state。
 *
 * 与 `/api/forms/creations/{formId}` 那条总线同源同序,只是把 HTTP 那一层
 * (Idempotency-Key 头、限流中间件)换成进程内等价物:幂等键在这里按内容
 * 派生,逐卡的点击防抖在路由层(见路由头注)。
 *
 * **绝不 loopback fetch 自家 HTTP 口**:wrangler 开着
 * `global_fetch_strictly_public`,按 URL 自调会出公网再进来一次,既没有会话
 * cookie 也白烧一次 invocation。
 */
export async function confirmOriProposal(params: {
  userId: string;
  sessionId: string;
  proposalId: string;
  quotedCredits: number;
}): Promise<OriConfirmOutcome> {
  const { userId, sessionId, proposalId } = params;
  try {
    const row = await getOriProposal(userId, sessionId, proposalId);
    if (!row) {
      return { ok: false, reason: 'not_found', message: 'proposal not found' };
    }

    /*
     * 幂等第一道:行已经不在 proposed 上就绝不再提交一次。
     * (第二道是下面那个条件更新,挡的是「两次点击同时读到 proposed」。)
     */
    if (row.state !== 'proposed') {
      return {
        ok: false,
        reason: 'already_submitted',
        ...(row.jobId ? { jobId: row.jobId } : {}),
        ...(row.quotedCredits !== null ? { credits: row.quotedCredits } : {}),
        message: 'this generation was already submitted',
      };
    }

    if (!row.input) {
      return {
        ok: false,
        reason: 'invalid_input',
        message:
          'this card lost its parameters — ask Ori to propose the generation again',
      };
    }

    const form = await resolveCreationForm(row.formId);
    if (!form) {
      // 卡还在,但那张表单已经下架/改名 —— 让用户重新问一次,而不是猜一个
      // 近似的:猜错的那一单钱照扣。
      return {
        ok: false,
        reason: 'invalid_input',
        message: `${row.formId} is no longer available — ask Ori for a new proposal`,
      };
    }

    /* 纪律 1:模型产的对象必须过表单自己的 schema 才能落地。 */
    const parsed = form.inputSchema.safeParse(row.input);
    if (!parsed.success) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: issueMessage(parsed.error),
      };
    }
    const formInput = parsed.data as Record<string, unknown>;

    /*
     * 纪律 2:重算报价。用的是**同一个** `form.estimateCredits`(出卡时也是
     * 它),所以差异只可能来自「这中间价表改了」—— 那就必须重发卡,而不是按
     * 旧价下单或者按新价偷扣。
     */
    let priced: number | null;
    try {
      priced = normalizeCredits(form.estimateCredits(formInput));
    } catch (err) {
      console.error('[ori-generation] estimate failed', err);
      priced = null;
    }
    if (priced === null) {
      // 算不出价就不下单:director 那里 estimateCredits 只是展示预估,这里它
      // 是「用户屏幕上那个数」的唯一出处,算不出来就没法承诺账实一致。
      return {
        ok: false,
        reason: 'upstream',
        message: 'could not re-price this generation — please try again',
      };
    }
    if (priced !== params.quotedCredits) {
      return {
        ok: false,
        reason: 'price_changed',
        credits: priced,
        message: `price changed: this generation now costs ${priced} credits`,
      };
    }

    /*
     * 余额闸。**可用额 = 余额 − HELD**,不是 balance:排队中的单子已经把钱
     * 冻住了,按 balance 判会让「看起来够、下单即 402」。
     *
     * 这道闸只为一句人话的错误文案;权威判定在内核受理(402),下面照样映射。
     * 也**不需要** director 那条 `reserveCredits`:那是「下单的和收费的是同一
     * 个回合」才有的自噬问题,而确认是用户点出来的独立请求,不背 token 账。
     */
    const summary = await getCreditSummary(userId).catch(() => null);
    if (summary && summary.availableCredits < priced) {
      return {
        ok: false,
        reason: 'insufficient_credits',
        credits: priced,
        message: `not enough credits: ${priced} needed, ${summary.availableCredits} available`,
      };
    }

    let route;
    try {
      route = form.resolve(formInput);
    } catch (err) {
      // Auto 候选池为空(AutoModelUnavailableError)与其余 resolve 异常对用户
      // 是同一件事:这条路现在走不通。
      return {
        ok: false,
        reason: 'upstream',
        message: err instanceof Error ? err.message : 'model route unavailable',
      };
    }

    const idempotencyKey = idempotencyKeyFor(proposalId, {
      formId: row.formId,
      input: route.input,
    });

    const upstream = await submitJob({
      ownerId: userId,
      createdByUserId: userId,
      idempotencyKey,
      capability: route.capability,
      canonicalModelId: route.canonicalModelId,
      input: route.input,
      // ADR 0006:tool 级供应商覆盖随受理透传(与 BFF 总线同一取值)。
      tool: row.tool ?? form.tool,
      ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
    });

    /* 状态码映射照 accept-envelope.ts 的冻结表,只是终点是结构化对象。 */
    let jobId: string;
    switch (upstream.status) {
      case 200:
      case 202: {
        const body = upstream.body as { jobId?: unknown } | null;
        /* 200 = 内核 duplicate(冻结映射:accepted 是 202)。对我们是同一件
           事:那一单已经在跑,jobId 照收 —— 重试拿回 jobId 正是幂等键存在的
           理由。 */
        if (typeof body?.jobId !== 'string' || !body.jobId) {
          return {
            ok: false,
            reason: 'upstream',
            message: 'accepted without a jobId',
          };
        }
        jobId = body.jobId;
        break;
      }
      case 402:
        return {
          ok: false,
          reason: 'insufficient_credits',
          credits: priced,
          message: 'not enough credits for this generation',
        };
      case 422: {
        const body = upstream.body as { result?: { reason?: unknown } } | null;
        const reason = body?.result?.reason;
        return {
          ok: false,
          reason: 'upstream',
          message: `model unavailable${reason ? ` (${String(reason)})` : ''}`,
        };
      }
      case 503:
        return {
          ok: false,
          reason: 'upstream',
          message: 'job submissions are temporarily paused',
        };
      case 409:
        return {
          ok: false,
          reason: 'upstream',
          message: 'idempotency key collided — ask Ori to propose again',
        };
      default:
        return {
          ok: false,
          reason: 'upstream',
          message: `submission failed (${upstream.status})`,
        };
    }

    /*
     * 纪律 5:一张卡只翻一次。条件更新(`state='proposed' AND job_id IS NULL`)
     * 是双击的第二道闸 —— 两次点击拿到的是同一个 jobId(幂等键相同,内核回
     * duplicate、零新预留),但只有翻到行的那一方返回 ok,也就只落一条追单
     * 事件、只在聊天里出现一格。
     */
    let flipped: { id: string }[] = [];
    try {
      flipped = (await db()
        .update(oriGeneration)
        .set({
          jobId,
          state: 'submitted',
          /* 记下**真正下单时**的价:卡上那个数与它相等(上面刚比过),但账要
             对得上的是这一笔。 */
          quotedCredits: priced,
          /*
           * View、产物以砖出现、agent 回一句),所以**每一单**都记
           * `follow_up='pending'`,接力那一棒据此查还欠哪些单要收尾。与翻
           * 状态**同一条 UPDATE**:分两条写的话,中间断掉就是一单永远没人
           * 收尾的「幽灵单」。
           */
          followUp: 'pending',
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(oriGeneration.proposalId, proposalId),
            eq(oriGeneration.userId, userId),
            eq(oriGeneration.sessionId, sessionId),
            eq(oriGeneration.state, 'proposed'),
            isNull(oriGeneration.jobId)
          )
        )
        .returning({ id: oriGeneration.id })) as { id: string }[];
    } catch (err) {
      console.error('[ori-generation] job_id write failed', err);
    }

    if (flipped.length === 0) {
      /* 没翻到:并发的那一次已经把这张卡记上了(同一个 jobId,钱只花了一笔)。
         回 already_submitted,由前端去追既有那一单。 */
      const current = await getOriProposal(userId, sessionId, proposalId).catch(
        () => null
      );
      if (current?.jobId) {
        return {
          ok: false,
          reason: 'already_submitted',
          jobId: current.jobId,
          credits: current.quotedCredits ?? priced,
          message: 'this generation was already submitted',
        };
      }
      /* 行没了或者写不进去(极端):钱已经花出去了,jobId 必须交到用户手上,
         否则这一单彻底失联。事件与追单格照常给,只是库里没有归属标 ——
         reconcile 认不出它,而前端的实时追单仍然有效。 */
      console.error(
        '[ori-generation] submitted but not recorded',
        proposalId,
        jobId
      );
    }

    const summaryBlock = await originalSummaryBlock(
      userId,
      sessionId,
      proposalId
    );
    const mediaTypeParsed = OriGenerationMediaType.safeParse(row.mediaType);
    const mediaType = mediaTypeParsed.success
      ? mediaTypeParsed.data
      : (summaryBlock?.mediaType ?? 'image');
    const outputCount = outputCountOf(route.input, summaryBlock?.outputCount);
    const title = summaryBlock?.title ?? FALLBACK_TITLE[mediaType];

    const block: OriGenerationSubmittedBlock = {
      blockType: 'generation_submitted',
      proposalId,
      jobId,
      mediaType,
      title,
      credits: priced,
      outputCount,
      /* 批⑦:`auto` 的语义扩为「砖模式」—— 消息列据此把 jobId 挂到
         `generation_starting` 那枚砖上,而不是另起一张追单卡。Ask/Auto 两条
         路现在形态一致,所以恒为 true(字段保留是为了老事件仍能解析)。 */
      auto: true,
    };
    const startingBlock: OriGenerationStartingBlockShape = {
      blockType: 'generation_starting',
      proposalId,
      mediaType,
      title,
      expectedCount: outputCount,
    };

    return {
      ok: true,
      jobId,
      credits: priced,
      outputCount,
      block,
      startingBlock,
      resumeText: resumeTextFor(mediaType, outputCount),
      messageId: row.messageId,
    };
  } catch (err) {
    // 本函数对调用方的承诺是「永不抛」(路由要把它映射成信封,agent 侧调用也
    // 不能因此炸掉整个回合)。
    console.error('[ori-generation] confirm failed', err);
    return {
      ok: false,
      reason: 'upstream',
      message: err instanceof Error ? err.message : 'submission failed',
    };
  }
}

/* ------------------------------------------------------------------ */
/* 改设置(批⑦):读回表单值 → 改完重算重定价 → 重发一张确认卡           */
/* ------------------------------------------------------------------ */

/** formId 的 `{tool}:{model}` 两段(creationFormId 的逆;tool slug 不含冒号)。 */
function splitFormId(formId: string): { tool: string; model: string } {
  const colon = formId.indexOf(':');
  return colon < 0
    ? { tool: formId, model: '' }
    : { tool: formId.slice(0, colon), model: formId.slice(colon + 1) };
}

/**
 * 一行提案 → 给卡主看的 `OriProposalDetail`。表单值原样给:批④「表单值不给
 * 客户端」针对的是**提交路径**,读回来预填表单、改完再经 PATCH 重算重定价,
 * 资金闸一道不少。tool / model 缺列时从 formId 拆(0067 之前的老行)。
 */
export function proposalDetailOf(row: OriProposalRow): OriProposalDetail {
  const parts = splitFormId(row.formId);
  const mediaType = OriGenerationMediaType.safeParse(row.mediaType);
  return {
    proposalId: row.proposalId,
    formId: row.formId,
    tool: row.tool ?? parts.tool,
    model: row.model ?? parts.model,
    mediaType: mediaType.success ? mediaType.data : 'image',
    input: row.input ?? {},
    credits: row.quotedCredits ?? 0,
    state: row.state,
  };
}

export type OriPatchFailureReason =
  | 'not_found'
  | 'already_submitted'
  | 'invalid_input'
  | 'unavailable'
  | 'upstream';

export type OriPatchOutcome =
  | {
      ok: true;
      /** 重发的确认卡(同 proposalId、新价/参数/模型/提示词)。 */
      block: OriGenerationSummaryBlockShape;
      messageId: string | null;
    }
  | {
      ok: false;
      reason: OriPatchFailureReason;
      jobId?: string;
      message?: string;
    };

/**
 * 「Change settings」改完提交:重 safeParse + 重定价 + 条件更新 + 拼新卡。
 *
 * 与 `confirmOriProposal` 同一套零件、同一条纪律:
 * - 客户端给的表单值必须过 `form.inputSchema.safeParse` 才落地(looseObject
 *   拦不住未知键,拦的是必填/类型/「这个面不收这个键」);
 * - URL 只认自家媒体域(与 agent 出卡同一道闸,fail-closed):PATCH 是客户端
 *   直写表单值的唯一入口,不收口这里就是绕过 propose_generation 域校验的后门;
 * - 只改**还在 proposed** 的行(`WHERE state='proposed' AND job_id IS NULL`):
 *   已经下了单的卡不能再改 —— 那一单的钱按旧值扣了;
 * - 价用同一个 `estimateCredits` + `normalizeCredits`:新卡上的数就是接下来
 *   confirm 会重算出来的数,否则每一次改完确认都会被判 price_changed。
 *
 * 不落事件:调用方(路由)拿 `block` 去 append,messageId 用行上的,新卡才会
 * 出现在原卡的位置。永不抛。
 */
export async function patchOriProposal(params: {
  userId: string;
  sessionId: string;
  proposalId: string;
  formId?: string;
  input: Record<string, unknown>;
}): Promise<OriPatchOutcome> {
  const { userId, sessionId, proposalId } = params;
  try {
    const row = await getOriProposal(userId, sessionId, proposalId);
    if (!row) {
      return { ok: false, reason: 'not_found', message: 'proposal not found' };
    }
    if (row.state !== 'proposed') {
      return {
        ok: false,
        reason: 'already_submitted',
        ...(row.jobId ? { jobId: row.jobId } : {}),
        message: 'this generation was already submitted',
      };
    }

    /* Inline start frames use the existing executable i2v form. Only this
     * verified video-mode transition may cross a tool prefix; other domains
     * retain the original contract. Schema, route and pricing are revalidated. */
    const formId = params.formId?.trim() || row.formId;
    const { tool: toolSlug, model: modelId } = splitFormId(formId);
    const previousTool = splitFormId(row.formId).tool;
    const startFrameTransition = previousTool === 'create-video' &&
      toolSlug === 'animate-video' && row.mediaType === 'video';
    if ((toolSlug !== previousTool && !startFrameTransition) || !modelId) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: `formId must stay on ${splitFormId(row.formId).tool}`,
      };
    }
    const form = await resolveCreationForm(formId).catch(() => null);
    if (!form) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: `${formId} is not a live form`,
      };
    }

    if (!isPlainObject(params.input)) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: 'input must be an object of form values',
      };
    }
    /* tool 由服务端按 formId 注入(每张表单都用 tool 做 literal 闸)。 */
    const merged: Record<string, unknown> = { ...params.input, tool: toolSlug };

    const foreign = foreignUrlIn(merged);
    if (foreign) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: `${foreign} is not a file from this workspace`,
      };
    }

    const parsed = form.inputSchema.safeParse(merged);
    if (!parsed.success) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: issueMessage(parsed.error),
      };
    }
    const values = parsed.data as Record<string, unknown>;

    let routeInput: Record<string, unknown>;
    try {
      const route = form.resolve(values);
      if (startFrameTransition && route.capability !== 'video.i2v') {
        return { ok: false, reason: 'invalid_input', message: 'start frames require an image-to-video route' };
      }
      const resolved = route.input;
      routeInput = isPlainObject(resolved) ? resolved : {};
    } catch (err) {
      return {
        ok: false,
        reason: 'unavailable',
        message: err instanceof Error ? err.message : 'model route unavailable',
      };
    }

    let credits: number | null;
    try {
      credits = normalizeCredits(form.estimateCredits(values));
    } catch (err) {
      console.error('[ori-generation] patch estimate failed', err);
      credits = null;
    }
    if (credits === null) {
      /* 报不出价就不改:一张没有价的确认卡是在让人闭着眼睛付钱。 */
      return {
        ok: false,
        reason: 'upstream',
        message: 'could not price this combination — try another model',
      };
    }

    const prompt =
      typeof values.prompt === 'string' ? values.prompt.slice(0, 4000) : '';
    const referenceUrls = cardReferenceUrls(routeInput);
    /* 空提示词 + 没有源图 = 拿用户的积分换一段噪声(与出卡侧同一道闸)。 */
    if (prompt.trim() === '' && referenceUrls.length === 0) {
      return {
        ok: false,
        reason: 'invalid_input',
        message: 'write a prompt or add a picture first',
      };
    }

    /* 纪律 5 的镜像:只改还没翻过的行。并发的 confirm 先到,这次改动就作废。 */
    const updated = (await db()
      .update(oriGeneration)
      .set({
        formId,
        toolSlug,
        modelSlug: modelId,
        quotedCredits: credits,
        formValues: values as never,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(oriGeneration.proposalId, proposalId),
          eq(oriGeneration.userId, userId),
          eq(oriGeneration.sessionId, sessionId),
          eq(oriGeneration.state, 'proposed'),
          isNull(oriGeneration.jobId)
        )
      )
      .returning({ id: oriGeneration.id })) as { id: string }[];
    if (updated.length === 0) {
      const current = await getOriProposal(userId, sessionId, proposalId).catch(
        () => null
      );
      return {
        ok: false,
        reason: 'already_submitted',
        ...(current?.jobId ? { jobId: current.jobId } : {}),
        message: 'this generation was already submitted',
      };
    }

    /* 标题与媒体类型沿用原卡:改的是设置,不是「另一单」。 */
    const summaryBlock = await originalSummaryBlock(
      userId,
      sessionId,
      proposalId
    );
    const mediaTypeParsed = OriGenerationMediaType.safeParse(row.mediaType);
    const mediaType = mediaTypeParsed.success
      ? mediaTypeParsed.data
      : (summaryBlock?.mediaType ?? 'image');

    const block: OriGenerationSummaryBlockShape = {
      blockType: 'generation_summary',
      proposalId,
      tool: toolSlug,
      model: modelId,
      mediaType,
      title: summaryBlock?.title ?? FALLBACK_TITLE[mediaType],
      prompt,
      parameters: cardParameters(routeInput),
      referenceUrls,
      credits,
      outputCount: outputCountOf(routeInput),
    };
    return { ok: true, block, messageId: row.messageId };
  } catch (err) {
    console.error('[ori-generation] patch failed', err);
    return {
      ok: false,
      reason: 'upstream',
      message: err instanceof Error ? err.message : 'could not update proposal',
    };
  }
}

/* ------------------------------------------------------------------ */
/* Auto 模式的收尾簿记(批⑤)                                          */
/* ------------------------------------------------------------------ */

/** 一条还欠收尾的单(批⑦起 Ask 模式确认的单也在内,不只 Auto)。 */
export interface OriFollowUp {
  proposalId: string;
  jobId: string;
  mediaType: string | null;
  state: OriGenerationState;
  messageId: string | null;
}

/** 一棒最多收几单。会话里同时在跑的自动单本来就是个位数;封顶只是防扫表。 */
const FOLLOW_UP_MAX = 20;

/**
 * 本会话还欠收尾的自动单(`follow_up='pending'` 且已有 jobId)。
 *
 * 只看 follow_up 不看 state:断线补账(reconcile)会把 state 翻成
 * succeeded/failed,但收尾与否是另一件事 —— 翻过状态的单照样要 agent 回来
 * 说一句。按 createdAt 升序,收尾消息里的顺序与下单顺序一致。
 */
export async function listOriFollowUps(
  userId: string,
  sessionId: string
): Promise<OriFollowUp[]> {
  try {
    const rows = (await db()
      .select({
        proposalId: oriGeneration.proposalId,
        jobId: oriGeneration.jobId,
        mediaType: oriGeneration.mediaType,
        state: oriGeneration.state,
        messageId: oriGeneration.messageId,
      })
      .from(oriGeneration)
      .where(
        and(
          eq(oriGeneration.userId, userId),
          eq(oriGeneration.sessionId, sessionId),
          eq(oriGeneration.followUp, 'pending'),
          isNotNull(oriGeneration.jobId)
        )
      )
      .orderBy(asc(oriGeneration.createdAt))
      .limit(FOLLOW_UP_MAX)) as {
      proposalId: string;
      jobId: string | null;
      mediaType: string | null;
      state: string;
      messageId: string | null;
    }[];
    return rows.flatMap((row) =>
      row.jobId
        ? [
            {
              proposalId: row.proposalId,
              jobId: row.jobId,
              mediaType: row.mediaType,
              state: toState(row.state),
              messageId: row.messageId,
            },
          ]
        : []
    );
  } catch (err) {
    // 查不到就当没有欠单:接力棒会直接收尾,砖自己仍会出图。
    console.error('[ori-generation] follow-up lookup failed', err);
    return [];
  }
}

/**
 * 把这些单标成已收尾。**先标再说话**(调用方纪律):收尾的 LLM 调用炸了
 * 也不会在下一棒被二次收尾 —— 少说一句比说两遍、扣两笔 token 强。
 * 返回真正翻到的行数(已经是 done 的不重复计)。
 */
export async function markOriFollowUpsDone(
  userId: string,
  sessionId: string,
  proposalIds: readonly string[]
): Promise<number> {
  if (proposalIds.length === 0) return 0;
  try {
    const rows = (await db()
      .update(oriGeneration)
      .set({ followUp: 'done', updatedAt: sql`now()` })
      .where(
        and(
          eq(oriGeneration.userId, userId),
          eq(oriGeneration.sessionId, sessionId),
          eq(oriGeneration.followUp, 'pending'),
          inArray(oriGeneration.proposalId, [...proposalIds])
        )
      )
      .returning({ id: oriGeneration.id })) as { id: string }[];
    return rows.length;
  } catch (err) {
    console.error('[ori-generation] mark follow-ups done failed', err);
    return 0;
  }
}

/* ------------------------------------------------------------------ */
/* 断线补账                                                            */
/* ------------------------------------------------------------------ */

/**
 * 补账窗口。状态收口按 job_id 幂等,窗口只是控查询量 —— 给 7 天,覆盖
 * 「点了确认就关标签页、周末回来」;更老的单不值得每次进会话都扫。
 */
const RECONCILE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const RECONCILE_MAX = 100;

/** 内核终态词表 → 提案状态。CANCELED 单独成一档,用户看得出是自己撤的。 */
const JOB_STATE_TO_GENERATION_STATE: Record<string, OriGenerationState> = {
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  EXPIRED: 'failed',
  /* QUARANTINED(隔离待人工)在内核状态机里不是终态,但对一条会话而言等价:
     人工介入之前它不会再动,一直挂着「还在跑」只会让卡永远转圈。 */
  QUARANTINED: 'failed',
  CANCELED: 'cancelled',
};

/**
 * 断线补账:把本会话里还标着 `submitted` 的行按 job 的真实状态收口。
 *
 * 为什么要有它:追单格是客户端订 `/api/jobs/[id]/events` 看的,人一关标签页
 * 就没人接终态了 —— 下次进会话时这里把账补平,卡才不会永远停在「生成中」。
 * 幂等、可重入(条件更新只认还在 `submitted` 的行)。
 *
 * 返回收口了几行。
 */
export async function reconcileOriGenerations(
  userId: string,
  sessionId: string
): Promise<number> {
  try {
    const since = new Date(Date.now() - RECONCILE_WINDOW_MS);
    const pending = (await db()
      .select({ jobId: oriGeneration.jobId })
      .from(oriGeneration)
      .where(
        and(
          eq(oriGeneration.userId, userId),
          eq(oriGeneration.sessionId, sessionId),
          eq(oriGeneration.state, 'submitted'),
          isNotNull(oriGeneration.jobId),
          gt(oriGeneration.createdAt, since)
        )
      )
      .limit(RECONCILE_MAX)) as { jobId: string | null }[];

    const jobIds = pending
      .map((p) => p.jobId)
      .filter((id): id is string => typeof id === 'string');
    if (jobIds.length === 0) return 0;

    /* 一条查询查完所有在等的单(Worker 单次 invocation 的子请求预算是 1000,
       每条 db() 都算一条 —— 逐单查会随会话变长线性烧预算)。属主在 where。 */
    const jobs = (await db()
      .select({ id: job.id, state: job.state })
      .from(job)
      .where(and(eq(job.ownerId, userId), inArray(job.id, jobIds)))) as {
      id: string;
      state: string;
    }[];

    /* 按目标状态分桶,一个状态一条 UPDATE —— 而不是一行一条。 */
    const buckets = new Map<OriGenerationState, string[]>();
    for (const row of jobs) {
      const next = JOB_STATE_TO_GENERATION_STATE[row.state];
      if (!next) continue; // 还在跑:不动它。
      const bucket = buckets.get(next);
      if (bucket) bucket.push(row.id);
      else buckets.set(next, [row.id]);
    }

    let updated = 0;
    for (const [state, ids] of buckets) {
      const written = (await db()
        .update(oriGeneration)
        .set({ state, updatedAt: sql`now()` })
        .where(
          and(
            eq(oriGeneration.userId, userId),
            eq(oriGeneration.sessionId, sessionId),
            /* 仍在 submitted 才写:并发的另一次补账已经收口过的行不重复计数,
               也不会把别处写下的状态覆盖回去。 */
            eq(oriGeneration.state, 'submitted'),
            inArray(oriGeneration.jobId, ids)
          )
        )
        .returning({ id: oriGeneration.id })) as { id: string }[];
      updated += written.length;
    }
    return updated;
  } catch (err) {
    // 补账是尽力而为:失败不该让调用它的快照/确认请求跟着挂掉。
    console.error('[ori-generation] reconcile failed', err);
    return 0;
  }
}
