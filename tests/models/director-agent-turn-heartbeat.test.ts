/**
 * 回合锁的心跳(2026-09-06,回合搬到执行器上跑)。
 *
 * 执行器上一棒可以跑十几分钟,而锁的过期窗口是 4 分钟 —— 没有心跳,长回合
 * 跑到一半锁就"过期"、下一条 send 抢走它,两棒并发对写板面。四条纪律由
 * SQL 兑现:
 *
 * 1. 心跳把过期判据往后推(抢锁 → 假装过了很久 → 心跳 → 别人仍抢不到);
 * 2. 心跳只在锁**仍是自己的**时才写(拿着过期前的 turnStartedAt 来打心跳,
 *    锁已被别人抢走 → 回 false、不动别人的锁);
 * 3. 释放把心跳一起清掉(否则下一次 claim 的 greatest() 会被残留心跳卡住);
 * 4. `turnRunning` 看最近一次触碰,不只看抢锁时刻。
 */
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { createDirectorStory } = await import('@/shared/models/director');
const {
  claimDirectorAgentTurn,
  ensureDirectorAgentSession,
  getDirectorAgentSessionById,
  readDirectorAgentTurnStartedAt,
  releaseDirectorAgentTurn,
  touchDirectorAgentTurn,
} = await import('@/shared/models/director-agent');

let userId: string;
let sessionId: string;

/** 把便签里的 turnStartedAt 往前拨(模拟"抢锁已经过去很久了")。 */
async function backdateStartedAt(minutesAgo: number): Promise<number> {
  const stamp = Date.now() - minutesAgo * 60_000;
  await testDb.execute(
    sql`update director_agent_session set scratchpad = jsonb_set(coalesce(scratchpad, '{}'::jsonb), '{turnStartedAt}', to_jsonb(${stamp}::bigint)) where id = ${sessionId}`
  );
  return stamp;
}

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const created = await createDirectorStory(userId, {
    brief: 'heartbeat brief',
  });
  const session = await ensureDirectorAgentSession(userId, created!.story.id);
  sessionId = session!.id;
});

describe('回合锁心跳', () => {
  it('旧回合收尾不能释放已经被新回合接管的锁', async () => {
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    const old = await backdateStartedAt(10);
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    const current = await readDirectorAgentTurnStartedAt(userId, sessionId);
    await releaseDirectorAgentTurn(userId, sessionId, old);
    expect(await readDirectorAgentTurnStartedAt(userId, sessionId)).toBe(
      current
    );
    expect(await touchDirectorAgentTurn(userId, sessionId, current)).toBe(true);
    await releaseDirectorAgentTurn(userId, sessionId, current);
    expect(await readDirectorAgentTurnStartedAt(userId, sessionId)).toBe(0);
  });
  it('抢到锁后 turnStartedAt 可读回;心跳只在锁是自己的时候才写', async () => {
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    const startedAt = await readDirectorAgentTurnStartedAt(userId, sessionId);
    expect(startedAt).toBeGreaterThan(0);

    expect(await touchDirectorAgentTurn(userId, sessionId, startedAt)).toBe(
      true
    );
    // 拿着一个不是当前锁的时间戳来打心跳 → 拒绝
    expect(await touchDirectorAgentTurn(userId, sessionId, startedAt - 1)).toBe(
      false
    );
  });

  it('过期的锁能被抢走;但有新鲜心跳的过期锁抢不走', async () => {
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    // 抢锁时刻拨到 10 分钟前:按旧规则已过期
    const stale = await backdateStartedAt(10);
    // 心跳续命(锁仍是那一棒的:turnStartedAt = stale)
    expect(await touchDirectorAgentTurn(userId, sessionId, stale)).toBe(true);
    // 第二个 claim 抢不到:最近触碰是刚才
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(false);
    const session = await getDirectorAgentSessionById(userId, sessionId);
    expect(session?.turnRunning).toBe(true);

    // 没有心跳的过期锁照旧能被回收
    await releaseDirectorAgentTurn(userId, sessionId);
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    await backdateStartedAt(10);
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
  });

  it('释放把心跳一起清掉,旧棒的心跳不会续上新棒的锁', async () => {
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    const first = await readDirectorAgentTurnStartedAt(userId, sessionId);
    expect(await touchDirectorAgentTurn(userId, sessionId, first)).toBe(true);
    await releaseDirectorAgentTurn(userId, sessionId);
    expect(await readDirectorAgentTurnStartedAt(userId, sessionId)).toBe(0);
    const released = await getDirectorAgentSessionById(userId, sessionId);
    expect(released?.turnRunning).toBe(false);

    // 释放之后立刻能再抢(残留心跳没有把 greatest() 卡住)
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    const second = await readDirectorAgentTurnStartedAt(userId, sessionId);
    expect(second).toBeGreaterThanOrEqual(first);
    // 旧棒拿着 first 来打心跳 → 拒绝(锁是 second 那一棒的)
    if (second !== first) {
      expect(await touchDirectorAgentTurn(userId, sessionId, first)).toBe(
        false
      );
    }
  });
});
