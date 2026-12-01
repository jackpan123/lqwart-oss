import { directorEditorSessionId } from '@/shared/contracts/director-editor-session';
import {
  DirectorProductionSettings,
  type DirectorProductionInput,
} from '@/shared/contracts/director-production';

/**
 * Director agent 会话与事件日志读写面(P4a,0057)。
 *
 * 纪律沿 director-board.ts:属主校验全部在 where(别人的 id 与不存在同为
 * null/false);事件顺序性靠 (session_id, seq) 唯一索引 + session.last_seq
 * 原子分配,不靠 created_at。
 *
 * P4a 只有数据层与重放;agent 环(OpenRouter 工具环)P4b 接入,写事件
 * 一律经 appendDirectorAgentEvents 拿 seq。
 */
import 'server-only';

import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorAgentEvent,
  directorAgentSession,
  directorEpisodePreparation,
  directorProductionRun,
  directorStory,
} from '@/config/db/schema';
import {
  AgentPendingResume,
  resolveAgentBrainModelId,
} from '@/shared/contracts/agent-chat';
import {
  DirectorAgentAutoMode as AutoModeSchema,
  type DirectorAgentAutoMode,
  type DirectorAgentEvent,
  type DirectorAgentSession,
} from '@/shared/contracts/director';
import { getUuid } from '@/shared/lib/hash';

import { publishAgentEvents } from './agent-relay-publish';
import { getDirectorStory } from './director';

/**
 * 默认 agent 大脑(OpenRouter 模型 id;owner 拍板大脑走 OpenRouter)。
 */
export const DEFAULT_DIRECTOR_AGENT_MODEL = 'anthropic/claude-sonnet-5.5';

const DEFAULT_AUTO_MODE: DirectorAgentAutoMode = {
  enabled: false,
  level: 'full',
  gatePolicy: { soft: 'ask', credit: 'ask' },
};

interface SessionRow {
  title?: string | null;
  isPrimary?: boolean;
  id: string;
  storyId: string;
  status: string;
  agentModel: string;
  autoMode: unknown;
  lastSeq: number;
  /** 会话便签:回合锁(turnStartedAt)与停止请求(stopRequestedAt)都住这儿。 */
  scratchpad: unknown;
  createdAt: Date;
  updatedAt: Date;
}

/** 便签里的一个毫秒时间戳(jsonb 里可能是 number 也可能是字符串)。 */
function scratchpadStamp(scratchpad: unknown, key: string): number {
  if (!scratchpad || typeof scratchpad !== 'object') return 0;
  const raw = (scratchpad as Record<string, unknown>)[key];
  const value = typeof raw === 'string' ? Number(raw) : raw;
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function sessionToContract(row: SessionRow): DirectorAgentSession {
  const parsedMode = AutoModeSchema.safeParse(row.autoMode);
  const production = DirectorProductionSettings.safeParse(
    (row.scratchpad as Record<string, unknown> | null)?.productionSettings
  );
  const startedAt = scratchpadStamp(row.scratchpad, 'turnStartedAt');
  /* 长回合(执行器上跑,可到十几分钟)每 30s 在便签上打一次心跳;锁的
     "还活着"判据看最近一次触碰,不然 4 分钟窗口一到就被下一条 send 抢走。 */
  const touchedAt = Math.max(
    startedAt,
    startedAt > 0 ? scratchpadStamp(row.scratchpad, 'turnHeartbeatAt') : 0
  );
  return {
    id: row.id,
    title: row.title ?? null,
    isPrimary: row.isPrimary ?? true,
    storyId: row.storyId,
    status: row.status === 'ended' ? 'ended' : 'active',
    agentModel: resolveAgentBrainModelId(row.agentModel),
    autoMode: parsedMode.success ? parsedMode.data : null,
    productionSettings: production.success ? production.data : null,
    lastSeq: row.lastSeq,
    /*
     * 回合锁没过期 = 服务端此刻真有一棒在跑。客户端拿它决定「还等不等」——
     * 此前只能靠「90 秒没有新事件就判死」猜,而一个正常的回合完全可以
     * 90 秒不写事件(等一单视频渲染就够了),于是把还活着的回合报成
     * 「Lost the live connection」并把用户刚发的话退回输入框(J-1)。
     * 判据与 claimDirectorAgentTurn 的抢占条件**同一个窗口**,不另开一套。
     */
    turnRunning: touchedAt > Date.now() - TURN_CLAIM_STALE_MS,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

const sessionSelection = {
  title: directorAgentSession.title,
  isPrimary: directorAgentSession.isPrimary,
  id: directorAgentSession.id,
  storyId: directorAgentSession.storyId,
  status: directorAgentSession.status,
  agentModel: directorAgentSession.agentModel,
  autoMode: directorAgentSession.autoMode,
  lastSeq: directorAgentSession.lastSeq,
  scratchpad: directorAgentSession.scratchpad,
  createdAt: directorAgentSession.createdAt,
  updatedAt: directorAgentSession.updatedAt,
};

async function findActiveSession(
  userId: string,
  storyId: string
): Promise<SessionRow | null> {
  const [row] = (await db()
    .select(sessionSelection)
    .from(directorAgentSession)
    .where(
      and(
        eq(directorAgentSession.storyId, storyId),
        eq(directorAgentSession.userId, userId),
        eq(directorAgentSession.status, 'active'),
        eq(directorAgentSession.isPrimary, true)
      )
    )
    .limit(1)) as SessionRow[];
  return row ?? null;
}

/**
 * 取(或建)story 的活跃会话。并发首访下两个 INSERT 只有一个过
 * uq_director_agent_session_active,输家吞冲突后重查(0056 同款哲学:
 * 幂等由唯一索引背书,不靠 SELECT 复查)。
 *
 * `autoModeEnabled` 只在**新建**时生效:落地页的 `Review each step` / `Run to the end`
 * 是随 brief 一起做的选择,建 story 时就该定死。会话已存在时一律不动 ——
 * 用户后来在控制台里改过的模式不能被一次刷新覆盖回去。
 */
export async function ensureDirectorAgentSession(
  userId: string,
  storyId: string,
  autoModeEnabled?: boolean
): Promise<DirectorAgentSession | null> {
  const story = await getDirectorStory(userId, storyId);
  if (!story) return null;

  const existing = await findActiveSession(userId, storyId);
  if (existing) return sessionToContract(existing);

  const inserted = (await db()
    .insert(directorAgentSession)
    .values({
      id: `das_${getUuid()}`,
      userId,
      storyId,
      status: 'active',
      agentModel: DEFAULT_DIRECTOR_AGENT_MODEL,
      autoMode:
        autoModeEnabled === undefined
          ? DEFAULT_AUTO_MODE
          : { ...DEFAULT_AUTO_MODE, enabled: autoModeEnabled },
    })
    .onConflictDoNothing()
    .returning(sessionSelection)) as SessionRow[];
  if (inserted.length > 0) return sessionToContract(inserted[0]);

  const raced = await findActiveSession(userId, storyId);
  return raced ? sessionToContract(raced) : null;
}

/**
 * 会话偏好写面(批②):模型/模式选择器落库,只许动这两列。
 * 属主 + active 校验在 where(别人的会话与不存在同为 null)。
 */
export async function updateDirectorAgentSession(
  userId: string,
  sessionId: string,
  patch: {
    agentModel?: string;
    autoMode?: DirectorAgentAutoMode;
    productionSettings?: DirectorProductionInput;
  }
): Promise<DirectorAgentSession | null> {
  if (
    patch.agentModel === undefined &&
    patch.autoMode === undefined &&
    patch.productionSettings === undefined
  ) {
    return getDirectorAgentSessionById(userId, sessionId);
  }
  let production: DirectorProductionSettings | undefined;
  if (patch.productionSettings !== undefined) {
    const current = await getDirectorAgentSessionById(userId, sessionId);
    if (!current || current.turnRunning) return null;
    const previous = current.productionSettings;
    const limit = patch.productionSettings.creditLimit;
    production = {
      ...patch.productionSettings,
      budgetStartedAt:
        limit === null
          ? null
          : (previous?.budgetStartedAt ?? new Date().toISOString()),
    };
  }
  const [row] = (await db()
    .update(directorAgentSession)
    .set({
      ...(production
        ? {
            scratchpad: sql`jsonb_set(coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb), '{productionSettings}', ${JSON.stringify(production)}::jsonb)`,
          }
        : {}),
      ...(patch.agentModel !== undefined
        ? { agentModel: patch.agentModel }
        : {}),
      ...(patch.autoMode !== undefined ? { autoMode: patch.autoMode } : {}),
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId),
        eq(directorAgentSession.status, 'active'),
        ...(production
          ? [
              sql`greatest(
          coalesce((${directorAgentSession.scratchpad}->>'turnStartedAt')::bigint, 0),
          coalesce((${directorAgentSession.scratchpad}->>'turnHeartbeatAt')::bigint, 0)
        ) < ${Date.now() - TURN_CLAIM_STALE_MS}`,
            ]
          : [])
      )
    )
    .returning(sessionSelection)) as SessionRow[];
  return row ? sessionToContract(row) : null;
}

/**
 * 回合互斥(对抗审查实锤):同一会话并发两个回合会让 transcript 交错
 * 碎片化、两个 LLM 基于互相过期的板面快照对写。抢占 = 条件更新
 * scratchpad.turnStartedAt(仅当空位或已过期),READ COMMITTED 下同一行
 * 的两个 UPDATE 串行化,恰好一个满足 where —— 天然互斥,零迁移。
 * 过期回收兜「回合崩了没释放」:锁不死,慢回合超过窗口时互斥退化为不保证,
 * 所以窗口必须**大于回合硬超时** —— GAP-1 起回合可跑满 4min
 * (director-agent-turn.ts 的 TURN_TIMEOUT_MS),窗口相应给到 6min,
 * 免得长回合还在等视频渲染就被下一条 send 抢走锁。
 */
const TURN_CLAIM_STALE_MS = 4 * 60_000;

export async function claimDirectorAgentTurn(
  userId: string,
  sessionId: string
): Promise<boolean> {
  const now = Date.now();
  return db().transaction(async (tx: any) => {
    const [session] = await tx
      .select({ storyId: directorAgentSession.storyId })
      .from(directorAgentSession)
      .where(
        and(
          eq(directorAgentSession.id, sessionId),
          eq(directorAgentSession.userId, userId)
        )
      );
    if (!session) return false;
    await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(
          eq(directorStory.id, session.storyId),
          eq(directorStory.userId, userId)
        )
      )
      .for('update');
    // Every session shares the same story assets. The story row lock serializes
    // claims across conversations, so two agents cannot edit a shot concurrently.
    const [otherTurn] = await tx
      .select({ id: directorAgentSession.id })
      .from(directorAgentSession)
      .where(
        and(
          eq(directorAgentSession.storyId, session.storyId),
          eq(directorAgentSession.status, 'active'),
          ne(directorAgentSession.id, sessionId),
          sql`greatest(coalesce((${directorAgentSession.scratchpad}->>'turnStartedAt')::bigint, 0), coalesce((${directorAgentSession.scratchpad}->>'turnHeartbeatAt')::bigint, 0)) >= ${now - TURN_CLAIM_STALE_MS}`
        )
      )
      .limit(1);
    if (otherTurn) return false;
    const [run] = await tx
      .select({ id: directorProductionRun.id })
      .from(directorProductionRun)
      .where(
        and(
          eq(directorProductionRun.storyId, session.storyId),
          inArray(directorProductionRun.status, [
            'running',
            'waiting_review',
            'paused',
          ])
        )
      );
    if (run) return false;
    const [preparation] = await tx
      .select({ id: directorEpisodePreparation.id })
      .from(directorEpisodePreparation)
      .where(
        and(
          eq(directorEpisodePreparation.storyId, session.storyId),
          inArray(directorEpisodePreparation.state, ['preparing', 'failed'])
        )
      );
    if (preparation) return false;
    const rows = (await tx
      .update(directorAgentSession)
      .set({
        /*
         * 抢锁的同一笔 UPDATE 里把上一棒留下的停止请求清零 —— 不清的话
         * 用户按过一次停止之后,**下一条消息一开跑就被自己停掉**(而且
         * 一个字都不吐,看起来像 agent 死了)。清与抢必须原子,分两笔写
         * 就有窗口:抢到锁、还没清,恰好这时来的 stop 会被下一棒吃掉。
         */
        scratchpad: sql`jsonb_set(
        coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb) - 'stopRequestedAt' - 'turnHeartbeatAt',
        '{turnStartedAt}',
        to_jsonb(${now}::bigint)
      )`,
      })
      .where(
        and(
          eq(directorAgentSession.id, sessionId),
          eq(directorAgentSession.userId, userId),
          eq(directorAgentSession.status, 'active'),
          /* 过期判据 = 最近一次触碰(抢锁时刻或最近心跳)。心跳只有在锁被握着
           时才有意义:释放把 turnStartedAt 清零,同时也清心跳。 */
          sql`greatest(
          coalesce((${directorAgentSession.scratchpad}->>'turnStartedAt')::bigint, 0),
          coalesce((${directorAgentSession.scratchpad}->>'turnHeartbeatAt')::bigint, 0)
        ) < ${now - TURN_CLAIM_STALE_MS}`
        )
      )
      .returning({ id: directorAgentSession.id })) as { id: string }[];
    return rows.length > 0;
  });
}

/**
 * 回合心跳:执行器上的长回合每 30s 打一次,把锁的"存活"往后推。
 * 只在锁**仍是本回合的**(turnStartedAt 与抢锁时刻一致)时才写 —— 锁被
 * 过期回收并被别人抢走之后,旧回合的心跳不许把别人的锁续上。
 */
export async function touchDirectorAgentTurn(
  userId: string,
  sessionId: string,
  turnStartedAt: number
): Promise<boolean> {
  const now = Date.now();
  const rows = (await db()
    .update(directorAgentSession)
    .set({
      scratchpad: sql`jsonb_set(coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb), '{turnHeartbeatAt}', to_jsonb(${now}::bigint))`,
    })
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId),
        sql`coalesce((${directorAgentSession.scratchpad}->>'turnStartedAt')::bigint, 0) = ${turnStartedAt}`
      )
    )
    .returning({ id: directorAgentSession.id })) as { id: string }[];
  return rows.length > 0;
}

/** 抢锁那一刻的时间戳(执行器任务据此确认锁还是自己的)。 */
export async function readDirectorAgentTurnStartedAt(
  userId: string,
  sessionId: string
): Promise<number> {
  const [row] = (await db()
    .select({ scratchpad: directorAgentSession.scratchpad })
    .from(directorAgentSession)
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId)
      )
    )
    .limit(1)) as { scratchpad: unknown }[];
  return scratchpadStamp(row?.scratchpad, 'turnStartedAt');
}

export async function releaseDirectorAgentTurn(
  userId: string,
  sessionId: string,
  expectedStartedAt?: number
): Promise<void> {
  await db()
    .update(directorAgentSession)
    .set({
      scratchpad: sql`jsonb_set(coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb) - 'turnHeartbeatAt', '{turnStartedAt}', '0'::jsonb)`,
    })
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId),
        expectedStartedAt === undefined
          ? undefined
          : sql`coalesce((${directorAgentSession.scratchpad}->>'turnStartedAt')::bigint, 0) = ${expectedStartedAt}`
      )
    );
}

/**
 * 用户按了停止(资金级:跑起来的回合此前**停不掉**,只能等它把积分烧完)。
 *
 * 落一个毫秒时间戳到会话便签上,正在跑的回合每隔几秒查一次这一位,读到
 * 就中止自己、落 `stopped` 终态事件收尾(director-agent-turn.ts)。
 * 走便签而不是新开一张表:抢锁本来就写这一格,零迁移、同一行、天然串行。
 *
 * 返回值 = 请求有没有落下(会话不存在 / 不是本人的 → false;属主校验全在
 * where 里,别人的会话与不存在同为 false)。**不判断此刻有没有回合在跑**:
 * 判了就有竞态(判完到写之间刚好开跑),而多余的一次停止请求会被下一次
 * claim 清掉,无害。
 */
export async function requestDirectorAgentTurnStop(
  userId: string,
  sessionId: string
): Promise<{ requestedAt: number } | null> {
  const now = Date.now();
  const rows = (await db()
    .update(directorAgentSession)
    .set({
      scratchpad: sql`jsonb_set(coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb), '{stopRequestedAt}', to_jsonb(${now}::bigint))`,
    })
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId),
        eq(directorAgentSession.status, 'active')
      )
    )
    .returning({ id: directorAgentSession.id })) as { id: string }[];
  return rows.length > 0 ? { requestedAt: now } : null;
}

/**
 * 正在跑的回合读停止请求。只回时间戳,**要不要认由调用方比**:
 * 只有 `stopRequestedAt >= 本回合的 turnStartedAt` 才是冲这一棒来的
 * (claim 已经清过一次,这是第二道保险 —— 清与写之间那一瞬的竞态)。
 *
 * 一条 SQL、只取一列。回合里每 STOP_POLL_MS 查一次,150s 的回合 ≈ 30 次,
 * 距子请求预算(1000)有两个数量级余量。
 */
export async function readDirectorAgentTurnStop(
  userId: string,
  sessionId: string
): Promise<{ stopRequestedAt: number; turnStartedAt: number }> {
  const [row] = (await db()
    .select({ scratchpad: directorAgentSession.scratchpad })
    .from(directorAgentSession)
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId)
      )
    )
    .limit(1)) as { scratchpad: unknown }[];
  return {
    stopRequestedAt: scratchpadStamp(row?.scratchpad, 'stopRequestedAt'),
    turnStartedAt: scratchpadStamp(row?.scratchpad, 'turnStartedAt'),
  };
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 * 「回合跑到一半积分不够」留下的欠账。**权威真相就是这一格**:
 * 聊天流里那张 `credit_topup_gate` 卡只是入口,能不能续跑由这里说了算。
 *
 * 走会话便签而不是新开一张表:回合锁与停止请求本来就住这儿,同一行、
 * 天然串行、零迁移(与 `requestDirectorAgentTurnStop` 同款理由)。
 *
 * 一条会话同时只留**一件**欠账:再挡一次就覆盖前一条 —— 两条并存的话
 * 「Continue」到底续哪一件全靠猜,而猜错等于花钱做错事。
 */
function pendingResumeOf(scratchpad: unknown): AgentPendingResume | null {
  if (!scratchpad || typeof scratchpad !== 'object') return null;
  const raw = (scratchpad as Record<string, unknown>).pendingResume;
  if (!raw) return null;
  const parsed = AgentPendingResume.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function readDirectorAgentPendingResume(
  userId: string,
  sessionId: string
): Promise<AgentPendingResume | null> {
  const [row] = (await db()
    .select({ scratchpad: directorAgentSession.scratchpad })
    .from(directorAgentSession)
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId)
      )
    )
    .limit(1)) as { scratchpad: unknown }[];
  return pendingResumeOf(row?.scratchpad);
}

/** 落一条欠账(回合被余额闸挡住时写)。 */
export async function writeDirectorAgentPendingResume(
  userId: string,
  sessionId: string,
  record: AgentPendingResume
): Promise<void> {
  await db()
    .update(directorAgentSession)
    .set({
      scratchpad: sql`jsonb_set(
        coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb),
        '{pendingResume}',
        ${JSON.stringify(record)}::jsonb
      )`,
    })
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId),
        eq(directorAgentSession.status, 'active')
      )
    );
}

/**
 * 销账。**认领式**:只有 gateId 对得上才清 ——
 * 用户在历史记录里翻出上上个门点了「不用了」,不该把刚刚新落的那件欠账
 * 一起抹掉(点第 3 张和点第 7 张必须是两件事)。不传 gateId = 无条件清
 * (回合成功续跑完自己收尾用)。
 *
 * 返回真 = 确实清掉了一条。
 */
export async function clearDirectorAgentPendingResume(
  userId: string,
  sessionId: string,
  gateId?: string
): Promise<boolean> {
  const rows = (await db()
    .update(directorAgentSession)
    .set({
      scratchpad: sql`coalesce(${directorAgentSession.scratchpad}, '{}'::jsonb) - 'pendingResume'`,
    })
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId),
        /* `?` 是 jsonb 的存在操作符,但它在参数化驱动里是个雷 ——
           用 `-> … is not null` 表达同一件事,零歧义。 */
        gateId
          ? sql`${directorAgentSession.scratchpad}->'pendingResume'->>'gateId' = ${gateId}`
          : sql`${directorAgentSession.scratchpad}->'pendingResume' is not null`
      )
    )
    .returning({ id: directorAgentSession.id })) as { id: string }[];
  return rows.length > 0;
}

/** 按 id 取会话(属主在 where;发消息路由用)。 */
export async function getDirectorAgentSessionById(
  userId: string,
  sessionId: string
): Promise<DirectorAgentSession | null> {
  const [row] = (await db()
    .select(sessionSelection)
    .from(directorAgentSession)
    .where(
      and(
        eq(directorAgentSession.id, sessionId),
        eq(directorAgentSession.userId, userId)
      )
    )
    .limit(1)) as SessionRow[];
  return row ? sessionToContract(row) : null;
}

export interface DirectorAgentEventInput {
  kind: DirectorAgentEvent['kind'];
  payload?: unknown;
  messageId?: string;
  rendered?: boolean;
}

/** INSERT … RETURNING 拿回来的一行事件(列名同 listDirectorAgentEvents)。 */
interface InsertedEventRow {
  id: string;
  seq: number;
  messageId: string | null;
  kind: string;
  payload: unknown;
  rendered: boolean;
  createdAt: Date;
}

/**
 * 追加一批事件,seq 原子分配:UPDATE last_seq = last_seq + N RETURNING。
 * 并发两批各拿到不重叠的区间,唯一索引永不冲突;会话不存在/非属主/已
 * 结束 → null(不写)。
 */
export async function appendDirectorAgentEvents(
  userId: string,
  sessionId: string,
  events: readonly DirectorAgentEventInput[]
): Promise<{ firstSeq: number; lastSeq: number } | null> {
  if (events.length === 0) return null;

  const committed: {
    firstSeq: number;
    lastSeq: number;
    inserted: InsertedEventRow[];
  } | null = await db().transaction(async (tx: any) => {
    const updated = (await tx
      .update(directorAgentSession)
      .set({
        lastSeq: sql`${directorAgentSession.lastSeq} + ${events.length}`,
      })
      .where(
        and(
          eq(directorAgentSession.id, sessionId),
          eq(directorAgentSession.userId, userId),
          eq(directorAgentSession.status, 'active')
        )
      )
      .returning({ lastSeq: directorAgentSession.lastSeq })) as {
      lastSeq: number;
    }[];
    if (updated.length === 0) return null;

    const lastSeq = updated[0].lastSeq;
    const firstSeq = lastSeq - events.length + 1;
    /* RETURNING 整行:WS 快路(批⑨)要推的是**库里那份**(id / seq /
       created_at 都是 DB 分配的),而不是入参再拼一遍。 */
    const inserted = (await tx
      .insert(directorAgentEvent)
      .values(
        events.map((event, index) => ({
          id: `dae_${getUuid()}`,
          userId,
          sessionId,
          seq: firstSeq + index,
          messageId: event.messageId ?? null,
          kind: event.kind,
          payload: event.payload ?? null,
          rendered: event.rendered ?? false,
        }))
      )
      .returning({
        id: directorAgentEvent.id,
        seq: directorAgentEvent.seq,
        messageId: directorAgentEvent.messageId,
        kind: directorAgentEvent.kind,
        payload: directorAgentEvent.payload,
        rendered: directorAgentEvent.rendered,
        createdAt: directorAgentEvent.createdAt,
      })) as InsertedEventRow[];
    return { firstSeq, lastSeq, inserted };
  });
  if (!committed) return null;

  /* 快路(批⑨):事务**提交之后**才发布 —— 发早了客户端会看到一条库里
     (还)没有的事件。无 binding 静默、失败只 warn、不 await,回合永远
     看不到这里的错误;事件真相是上面那笔事务。 */
  publishAgentEvents(
    'director',
    sessionId,
    committed.inserted.map((row) => ({
      id: row.id,
      seq: row.seq,
      messageId: row.messageId,
      kind: row.kind as DirectorAgentEvent['kind'],
      payload: row.payload ?? null,
      rendered: row.rendered,
      createdAt: row.createdAt.getTime(),
    }))
  );
  return { firstSeq: committed.firstSeq, lastSeq: committed.lastSeq };
}

/** 重放窗口上限:一轮拉太多不如让客户端按 after 续拉。 */
const EVENT_PAGE_MAX = 500;

export async function listDirectorAgentEvents(
  userId: string,
  sessionId: string,
  afterSeq = 0
): Promise<DirectorAgentEvent[]> {
  const rows = (await db()
    .select({
      id: directorAgentEvent.id,
      seq: directorAgentEvent.seq,
      messageId: directorAgentEvent.messageId,
      kind: directorAgentEvent.kind,
      payload: directorAgentEvent.payload,
      rendered: directorAgentEvent.rendered,
      createdAt: directorAgentEvent.createdAt,
    })
    .from(directorAgentEvent)
    .where(
      and(
        eq(directorAgentEvent.sessionId, sessionId),
        eq(directorAgentEvent.userId, userId),
        gt(directorAgentEvent.seq, afterSeq),
        isNull(directorAgentEvent.rewoundAt)
      )
    )
    .orderBy(asc(directorAgentEvent.seq))
    .limit(EVENT_PAGE_MAX)) as {
    id: string;
    seq: number;
    messageId: string | null;
    kind: string;
    payload: unknown;
    rendered: boolean;
    createdAt: Date;
  }[];

  return rows.map((row) => ({
    id: row.id,
    seq: row.seq,
    messageId: row.messageId,
    kind: row.kind as DirectorAgentEvent['kind'],
    payload: row.payload ?? null,
    rendered: row.rendered,
    createdAt: row.createdAt.getTime(),
  }));
}

/** Read-only production policy for shared Director generation submissions. */
export async function getDirectorProductionSettingsForStory(
  userId: string,
  storyId: string
): Promise<DirectorProductionSettings | null> {
  const row = await findActiveSession(userId, storyId);
  return row ? (sessionToContract(row).productionSettings ?? null) : null;
}

export type DirectorAgentRewindResult =
  | { outcome: 'ok'; rewound: number }
  | { outcome: 'busy' }
  | { outcome: 'not_found' };

/**
 * 刚落下的时刻 —— 它之后的事件软隐藏(rewound_at),卡重新变成未答;规划快照
 * 清掉(快照里的阶段/待决门属于被回退的那段),余额闸便签一并清。
 *
 * 借回合锁做互斥:有回合在跑(或制作/备料在跑)时不许回退,否则正在写的
 * 事件会落在被隐藏区间之后、把对话接歪。已花的积分与已生成的素材不回滚,
 * 它们留在资产库里。
 */
export async function rewindDirectorAgentSession(
  userId: string,
  sessionId: string,
  askId: string
): Promise<DirectorAgentRewindResult> {
  if (!(await claimDirectorAgentTurn(userId, sessionId))) {
    return { outcome: 'busy' };
  }
  try {
    const [anchor] = (await db()
      .select({ seq: directorAgentEvent.seq })
      .from(directorAgentEvent)
      .where(
        and(
          eq(directorAgentEvent.sessionId, sessionId),
          eq(directorAgentEvent.userId, userId),
          eq(directorAgentEvent.kind, 'ui_block'),
          isNull(directorAgentEvent.rewoundAt),
          sql`${directorAgentEvent.payload}->>'askId' = ${askId}`
        )
      )
      .orderBy(asc(directorAgentEvent.seq))
      .limit(1)) as { seq: number }[];
    if (!anchor) return { outcome: 'not_found' };
    const rewound = (await db()
      .update(directorAgentEvent)
      .set({ rewoundAt: new Date() })
      .where(
        and(
          eq(directorAgentEvent.sessionId, sessionId),
          eq(directorAgentEvent.userId, userId),
          gt(directorAgentEvent.seq, anchor.seq),
          isNull(directorAgentEvent.rewoundAt)
        )
      )
      .returning({ id: directorAgentEvent.id })) as { id: string }[];
    await db().execute(sql`
      UPDATE director_agent_session
      SET graph_state = NULL,
          scratchpad = coalesce(scratchpad, '{}'::jsonb) - 'pendingResume'
      WHERE id = ${sessionId} AND user_id = ${userId}
    `);
    return { outcome: 'ok', rewound: rewound.length };
  } finally {
    await releaseDirectorAgentTurn(userId, sessionId);
  }
}

/** Conversation management never runs a model or changes project assets. */
export async function listDirectorAgentSessions(
  userId: string,
  storyId: string
) {
  if (!(await ensureDirectorAgentSession(userId, storyId))) return null;
  const rows = await db()
    .select(sessionSelection)
    .from(directorAgentSession)
    .where(
      and(
        eq(directorAgentSession.userId, userId),
        eq(directorAgentSession.storyId, storyId),
        eq(directorAgentSession.status, 'active')
      )
    )
    .orderBy(asc(directorAgentSession.createdAt), asc(directorAgentSession.id));
  return rows.map(sessionToContract);
}

export async function createDirectorAgentConversation(
  userId: string,
  storyId: string,
  id: string,
  title: string
) {
  if (!(await ensureDirectorAgentSession(userId, storyId))) return null;
  return db().transaction(async (tx: any) => {
    await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(eq(directorStory.id, storyId), eq(directorStory.userId, userId))
      )
      .for('update');
    const rows = await tx
      .select(sessionSelection)
      .from(directorAgentSession)
      .where(
        and(
          eq(directorAgentSession.storyId, storyId),
          eq(directorAgentSession.userId, userId),
          eq(directorAgentSession.status, 'active')
        )
      );
    const existing = rows.find((row: SessionRow) => row.id === id);
    if (existing) return sessionToContract(existing);
    const editorId = directorEditorSessionId(storyId);
    if (
      id !== editorId &&
      rows.filter((row: SessionRow) => row.id !== editorId).length >= 20
    )
      return null;
    const [row] = await tx
      .insert(directorAgentSession)
      .values({
        id,
        userId,
        storyId,
        title,
        isPrimary: false,
        status: 'active',
        agentModel: DEFAULT_DIRECTOR_AGENT_MODEL,
        autoMode: DEFAULT_AUTO_MODE,
      })
      .onConflictDoNothing()
      .returning(sessionSelection);
    return row ? sessionToContract(row) : null;
  });
}

export async function manageDirectorAgentConversation(
  userId: string,
  storyId: string,
  id: string,
  action: { title: string } | { archive: true }
) {
  return db().transaction(async (tx: any) => {
    // Same lock as claimDirectorAgentTurn: archive cannot race a new paid turn.
    const [story] = await tx
      .select({ id: directorStory.id })
      .from(directorStory)
      .where(
        and(eq(directorStory.id, storyId), eq(directorStory.userId, userId))
      )
      .for('update');
    if (!story) return null;
    const [row] = await tx
      .select(sessionSelection)
      .from(directorAgentSession)
      .where(
        and(
          eq(directorAgentSession.id, id),
          eq(directorAgentSession.storyId, storyId),
          eq(directorAgentSession.userId, userId),
          eq(directorAgentSession.status, 'active')
        )
      );
    if (!row) return null;
    const session = sessionToContract(row);
    if (
      'archive' in action &&
      (session.isPrimary ||
        session.turnRunning ||
        id === directorEditorSessionId(storyId))
    )
      return null;
    const [updated] = await tx
      .update(directorAgentSession)
      .set({
        ...('archive' in action
          ? { status: 'ended' }
          : { title: action.title }),
        updatedAt: sql`now()`,
      })
      .where(eq(directorAgentSession.id, id))
      .returning(sessionSelection);
    return sessionToContract(updated);
  });
}
