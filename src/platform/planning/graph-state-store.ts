/**
 * graph_state 持久化(ADR 0010 §4,设计稿 §4;M5,2026-10-17)。
 *
 * `director_agent_session.graph_state`(迁移 0140 加性 jsonb 列)存的是
 * graph-state.ts 的 `PlanningGraphSnapshot` —— 只有业务 ID 引用 + 有界摘要
 * + stage + pendingGate。**不用 LangGraph PostgresSaver 存消息/channel
 * 历史**(那会成为第二份消息真相);消息永远从事件日志重建。
 *
 * 读面失败容忍(设计稿 §4 末):列缺失(旧库未迁移)、JSON 损坏、schema
 * 版本不符,一律回 `corrupt`/`missing`,由 runner 按无快照从头规划,
 * 会话读面与聊天不 500。
 *
 * 写面用裸 SQL 而不是 drizzle 表定义:与 M4a 的 director_spend_quote 同姿态
 * (首轮不把新列接进 schema.postgres.ts,避免并行施工期 schema 漂移;后续
 * 批次可补登)。
 */
import 'server-only';

import { sql } from 'drizzle-orm';

import { db } from '@/core/db';

import {
  PlanningGraphSnapshot,
  type PlanningGraphSnapshot as PlanningGraphSnapshotType,
} from './graph-state';

export type PlanningGraphStateRead =
  | { outcome: 'ok'; state: PlanningGraphSnapshotType }
  /** 没有快照(从未跑过图回合/已被清)= 正常首跑,不是故障。 */
  | { outcome: 'missing' }
  /** 有值但解析不过(版本漂移/截断/脏写):从头规划,绝不 500。 */
  | { outcome: 'corrupt' };

/** 读快照(属主谓词在 where;别人的会话与不存在同为 missing)。 */
export async function readPlanningGraphState(
  userId: string,
  sessionId: string
): Promise<PlanningGraphStateRead> {
  try {
    const result = await db().execute(sql`
      SELECT graph_state FROM director_agent_session
      WHERE id = ${sessionId} AND user_id = ${userId}
      LIMIT 1
    `);
    const rows = Array.isArray(result)
      ? result
      : ((result as { rows?: unknown[] } | null)?.rows ?? []);
    const row = rows[0] as { graph_state?: unknown } | undefined;
    if (!row || row.graph_state == null) return { outcome: 'missing' };
    const raw =
      typeof row.graph_state === 'string'
        ? JSON.parse(row.graph_state)
        : row.graph_state;
    const parsed = PlanningGraphSnapshot.safeParse(raw);
    if (!parsed.success) return { outcome: 'corrupt' };
    return { outcome: 'ok', state: parsed.data };
  } catch (err) {
    /* 列不存在(旧库未跑 0140)等 SQL 故障同样按 corrupt 回退,不炸会话。 */
    console.warn('[planning] graph_state read failed, starting fresh', err);
    return { outcome: 'corrupt' };
  }
}

/**
 * interrupt 与回合终点把快照序列化落列(整列覆盖写:快照是自洽全量,
 * 不做字段级合并 —— 合并会让被清空的 pendingGate 永远清不掉)。
 */
export async function writePlanningGraphState(
  userId: string,
  sessionId: string,
  state: PlanningGraphSnapshotType
): Promise<void> {
  await db().execute(sql`
    UPDATE director_agent_session
    SET graph_state = ${JSON.stringify(state)}::jsonb
    WHERE id = ${sessionId} AND user_id = ${userId}
  `);
}
