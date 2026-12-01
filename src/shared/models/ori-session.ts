/**
 * Agent Ori 会话与事件日志读写面(0066)。
 *
 * 纪律沿 director-agent.ts:属主校验全部在 where(别人的 id 与不存在同为
 * null/false);事件顺序性靠 (session_id, seq) 唯一索引 + session.last_seq
 * 原子分配,不靠 created_at。
 *
 * 与 Director 的两处**语义差别**(不是疏忽):
 * 1. 一个用户可以并存多条会话 —— 没有「一 story 一活跃会话」那条部分唯一
 *    索引,取而代之的是按 last_activity_at 倒序的列表。
 *    连 ori_generation 的归属标一起级联掉,右栏「Current chat」就再也查不
 *    回那批产物了。
 */
import 'server-only';

import { and, asc, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { oriEvent, oriSession } from '@/config/db/schema';
import {
  AgentAutoMode as AutoModeSchema,
  resolveAgentBrainModelId,
  type AgentAutoMode,
  type AgentEvent,
} from '@/shared/contracts/agent-chat';
import type { OriSession, OriSessionListItem } from '@/shared/contracts/ori';
import { getUuid } from '@/shared/lib/hash';

import { publishAgentEvents } from './agent-relay-publish';

/**
 * 默认 agent 大脑(OpenRouter 模型 id)。与 Director 同一款 —— 名单本身在
 * contracts/agent-chat.ts 的 AGENT_BRAIN_MODELS。
 */
export const DEFAULT_ORI_AGENT_MODEL = 'anthropic/claude-sonnet-5.5';

const DEFAULT_AUTO_MODE: AgentAutoMode = {
  enabled: false,
  level: 'full',
  gatePolicy: { soft: 'ask', credit: 'ask' },
};

interface SessionRow {
  id: string;
  title: string | null;
  titleSource: string;
  status: string;
  agentModel: string;
  autoMode: unknown;
  lastSeq: number;
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

function sessionToContract(row: SessionRow): OriSession {
  const parsedMode = AutoModeSchema.safeParse(row.autoMode);
  return {
    id: row.id,
    title: row.title,
    titleSource: row.titleSource === 'user' ? 'user' : 'agent',
    status: row.status === 'ended' ? 'ended' : 'active',
    agentModel: resolveAgentBrainModelId(row.agentModel),
    autoMode: parsedMode.success ? parsedMode.data : null,
    lastSeq: row.lastSeq,
    lastActivityAt: row.lastActivityAt.getTime(),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

const sessionSelection = {
  id: oriSession.id,
  title: oriSession.title,
  titleSource: oriSession.titleSource,
  status: oriSession.status,
  agentModel: oriSession.agentModel,
  autoMode: oriSession.autoMode,
  lastSeq: oriSession.lastSeq,
  lastActivityAt: oriSession.lastActivityAt,
  createdAt: oriSession.createdAt,
  updatedAt: oriSession.updatedAt,
};

/**
 * 建一条会话。
 *
 * /suite/chat/{id})。所以这个函数由发消息路由调用,不由页面调用 ——
 * 否则每次刷新页面都堆一条空会话。
 */
export async function createOriSession(
  userId: string,
  init?: { autoModeEnabled?: boolean; agentModel?: string }
): Promise<OriSession | null> {
  const [row] = (await db()
    .insert(oriSession)
    .values({
      id: `ori_${getUuid()}`,
      userId,
      status: 'active',
      agentModel: init?.agentModel ?? DEFAULT_ORI_AGENT_MODEL,
      autoMode:
        init?.autoModeEnabled === undefined
          ? DEFAULT_AUTO_MODE
          : { ...DEFAULT_AUTO_MODE, enabled: init.autoModeEnabled },
    })
    .returning(sessionSelection)) as SessionRow[];
  return row ? sessionToContract(row) : null;
}

/** 按 id 取会话(属主 + 未软删都在 where)。 */
export async function getOriSession(
  userId: string,
  sessionId: string
): Promise<OriSession | null> {
  const [row] = (await db()
    .select(sessionSelection)
    .from(oriSession)
    .where(
      and(
        eq(oriSession.id, sessionId),
        eq(oriSession.userId, userId),
        isNull(oriSession.deletedAt)
      )
    )
    .limit(1)) as SessionRow[];
  return row ? sessionToContract(row) : null;
}

/**
 * 会话列表(切换器)。游标是 last_activity_at —— 用它而不是 offset,
 * 因为列表在用户说话时会实时重排,offset 分页会漏行/重行。
 */
export async function listOriSessions(
  userId: string,
  opts?: { limit?: number; before?: number }
): Promise<OriSessionListItem[]> {
  const limit = Math.min(Math.max(opts?.limit ?? 30, 1), 100);
  const rows = (await db()
    .select({
      id: oriSession.id,
      title: oriSession.title,
      lastActivityAt: oriSession.lastActivityAt,
      createdAt: oriSession.createdAt,
    })
    .from(oriSession)
    .where(
      and(
        eq(oriSession.userId, userId),
        isNull(oriSession.deletedAt),
        opts?.before
          ? lt(oriSession.lastActivityAt, new Date(opts.before))
          : undefined
      )
    )
    .orderBy(desc(oriSession.lastActivityAt))
    .limit(limit)) as {
    id: string;
    title: string | null;
    lastActivityAt: Date;
    createdAt: Date;
  }[];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    lastActivityAt: r.lastActivityAt.getTime(),
    createdAt: r.createdAt.getTime(),
  }));
}

/**
 * 会话偏好写面:标题 / 模型 / Ask-Auto。
 *
 * 改完名再发消息,标题不会被 agent 悄悄改回去)。传空串 = 清回自动起名。
 */
export async function updateOriSession(
  userId: string,
  sessionId: string,
  patch: {
    title?: string;
    titleSource?: 'agent' | 'user';
    agentModel?: string;
    autoMode?: AgentAutoMode;
  }
): Promise<OriSession | null> {
  if (
    patch.title === undefined &&
    patch.agentModel === undefined &&
    patch.autoMode === undefined
  ) {
    return getOriSession(userId, sessionId);
  }
  const trimmed = patch.title?.trim();
  const [row] = (await db()
    .update(oriSession)
    .set({
      ...(patch.title !== undefined
        ? {
            title: trimmed ? trimmed : null,
            titleSource: patch.titleSource ?? (trimmed ? 'user' : 'agent'),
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
        eq(oriSession.id, sessionId),
        eq(oriSession.userId, userId),
        isNull(oriSession.deletedAt)
      )
    )
    .returning(sessionSelection)) as SessionRow[];
  return row ? sessionToContract(row) : null;
}

/**
 * agent 自动起名:**只在还没被用户改过时**才写。
 * 条件放在 where 里而不是先读后写 —— 并发下「用户正在改名」与「agent 起名」
 * 撞上时,读后写会让用户刚敲的名字被覆盖。
 */
export async function setOriSessionAgentTitle(
  userId: string,
  sessionId: string,
  title: string
): Promise<boolean> {
  const trimmed = title.trim().slice(0, 200);
  if (!trimmed) return false;
  const rows = (await db()
    .update(oriSession)
    .set({ title: trimmed, updatedAt: sql`now()` })
    .where(
      and(
        eq(oriSession.id, sessionId),
        eq(oriSession.userId, userId),
        eq(oriSession.titleSource, 'agent'),
        isNull(oriSession.deletedAt)
      )
    )
    .returning({ id: oriSession.id })) as { id: string }[];
  return rows.length > 0;
}

/** 软删。产物与归属标都留着 —— 见本文件头注。 */
export async function deleteOriSession(
  userId: string,
  sessionId: string
): Promise<boolean> {
  const rows = (await db()
    .update(oriSession)
    .set({ deletedAt: sql`now()`, status: 'ended' })
    .where(
      and(
        eq(oriSession.id, sessionId),
        eq(oriSession.userId, userId),
        isNull(oriSession.deletedAt)
      )
    )
    .returning({ id: oriSession.id })) as { id: string }[];
  return rows.length > 0;
}

export interface OriEventInput {
  kind: AgentEvent['kind'];
  payload?: unknown;
  messageId?: string;
  rendered?: boolean;
}

/**
 * 追加一批事件,seq 原子分配:UPDATE last_seq = last_seq + N RETURNING。
 * 并发两批各拿到不重叠的区间,唯一索引永不冲突;会话不存在/非属主/已软删
 * → null(不写)。
 *
 * 顺带把 last_activity_at 推到现在 —— 会话列表按它排序,不推的话一条聊了
 * 一小时的会话会沉在列表底下。
 */
export async function appendOriEvents(
  userId: string,
  sessionId: string,
  events: readonly OriEventInput[]
): Promise<AgentEvent[] | null> {
  if (events.length === 0) return [];
  const [claimed] = (await db()
    .update(oriSession)
    .set({
      lastSeq: sql`${oriSession.lastSeq} + ${events.length}`,
      lastActivityAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(oriSession.id, sessionId),
        eq(oriSession.userId, userId),
        eq(oriSession.status, 'active'),
        isNull(oriSession.deletedAt)
      )
    )
    .returning({ lastSeq: oriSession.lastSeq })) as { lastSeq: number }[];
  if (!claimed) return null;

  /* RETURNING 拿到的是**加完之后**的值,所以本批的首个 seq 要往回推。 */
  const firstSeq = claimed.lastSeq - events.length + 1;
  const rows = events.map((event, i) => ({
    id: `oev_${getUuid()}`,
    userId,
    sessionId,
    seq: firstSeq + i,
    messageId: event.messageId ?? null,
    kind: event.kind,
    payload: (event.payload ?? null) as never,
    rendered: event.rendered ?? false,
  }));
  const inserted = (await db().insert(oriEvent).values(rows).returning({
    id: oriEvent.id,
    seq: oriEvent.seq,
    messageId: oriEvent.messageId,
    kind: oriEvent.kind,
    payload: oriEvent.payload,
    rendered: oriEvent.rendered,
    createdAt: oriEvent.createdAt,
  })) as {
    id: string;
    seq: number;
    messageId: string | null;
    kind: string;
    payload: unknown;
    rendered: boolean;
    createdAt: Date;
  }[];
  const appended: AgentEvent[] = inserted.map((row) => ({
    id: row.id,
    seq: row.seq,
    messageId: row.messageId,
    kind: row.kind as AgentEvent['kind'],
    payload: row.payload ?? null,
    rendered: row.rendered,
    createdAt: row.createdAt.getTime(),
  }));
  /* 快路(批⑨):落库成功后推给 WS 中枢。无 binding 静默、失败只 warn、
     不 await —— 事件真相是上面那条 INSERT,不是这一行。 */
  publishAgentEvents('ori', sessionId, appended);
  return appended;
}

/** 按 seq 重放(after>0 即增量)。属主在 where。 */
export async function listOriEvents(
  userId: string,
  sessionId: string,
  after = 0
): Promise<AgentEvent[]> {
  const rows = (await db()
    .select({
      id: oriEvent.id,
      seq: oriEvent.seq,
      messageId: oriEvent.messageId,
      kind: oriEvent.kind,
      payload: oriEvent.payload,
      rendered: oriEvent.rendered,
      createdAt: oriEvent.createdAt,
    })
    .from(oriEvent)
    .where(
      and(
        eq(oriEvent.sessionId, sessionId),
        eq(oriEvent.userId, userId),
        after > 0 ? gt(oriEvent.seq, after) : undefined
      )
    )
    .orderBy(asc(oriEvent.seq))) as {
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
    kind: row.kind as AgentEvent['kind'],
    payload: row.payload ?? null,
    rendered: row.rendered,
    createdAt: row.createdAt.getTime(),
  }));
}

/**
 * 回合互斥(Director 同款,0057 那批的对抗审查实锤):同一会话并发两个回合
 * 会让 transcript 交错碎片化、两个 LLM 基于互相过期的状态对写。抢占 =
 * 条件更新 scratchpad.turnStartedAt(仅当空位或已过期),READ COMMITTED 下
 * 同一行的两个 UPDATE 串行化,恰好一个满足 where —— 天然互斥,零迁移。
 *
 * 过期回收窗口**必须大于回合硬超时**,否则长回合还在等生成就被下一条
 * send 抢走锁。
 */
const ORI_TURN_CLAIM_STALE_MS = 6 * 60_000;

export async function claimOriTurn(
  userId: string,
  sessionId: string
): Promise<boolean> {
  const now = Date.now();
  const rows = (await db()
    .update(oriSession)
    .set({
      scratchpad: sql`jsonb_set(coalesce(${oriSession.scratchpad}, '{}'::jsonb), '{turnStartedAt}', to_jsonb(${now}::bigint))`,
    })
    .where(
      and(
        eq(oriSession.id, sessionId),
        eq(oriSession.userId, userId),
        eq(oriSession.status, 'active'),
        isNull(oriSession.deletedAt),
        sql`coalesce((${oriSession.scratchpad}->>'turnStartedAt')::bigint, 0) < ${now - ORI_TURN_CLAIM_STALE_MS}`
      )
    )
    .returning({ id: oriSession.id })) as { id: string }[];
  return rows.length > 0;
}

export async function releaseOriTurn(
  userId: string,
  sessionId: string
): Promise<void> {
  await db()
    .update(oriSession)
    .set({
      scratchpad: sql`jsonb_set(coalesce(${oriSession.scratchpad}, '{}'::jsonb), '{turnStartedAt}', '0'::jsonb)`,
    })
    .where(and(eq(oriSession.id, sessionId), eq(oriSession.userId, userId)));
}
