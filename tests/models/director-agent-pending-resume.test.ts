/**
 * 可续跑的积分门:会话便签 `scratchpad.pendingResume` 的 SQL 半边
 * (PGlite,真实迁移链)。`agent-contract-08`。
 *
 * 为什么这几条值得单测:它是**资金链路的授权源** —— 续跑端点凭它决定
 * 「要不要再开一棒(花钱)」。三条纪律必须由 SQL 兑现,不是靠调用方自律:
 *
 * 1. 一条会话只留一件欠账(再落一次覆盖前一条);
 * 2. 销账是**认领式**的 —— 历史里翻出来的老门点「不用了」,不许把刚落下的
 *    新门一起抹掉(点第 3 张和点第 7 张必须是两件事);
 * 3. 属主隔离全在 where 里(别人的会话与不存在同为「没有」)。
 *
 * 另外还要证明它与既有的两个便签位(回合锁 turnStartedAt / 停止请求
 * stopRequestedAt)**互不打架** —— 三者住同一格 jsonb,jsonb_set 与 `-`
 * 写错一个路径就会把回合锁抹掉,现场是「谁都抢不到锁」或「锁永远在」。
 */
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
  clearDirectorAgentPendingResume,
  ensureDirectorAgentSession,
  readDirectorAgentPendingResume,
  readDirectorAgentTurnStop,
  requestDirectorAgentTurnStop,
  writeDirectorAgentPendingResume,
} = await import('@/shared/models/director-agent');

let userId: string;
let otherUserId: string;
let sessionId: string;

const gate = (gateId: string, note: string) => ({
  gateId,
  kind: 'credit_topup' as const,
  requiredCredits: 8000,
  resumeAtCredits: 8200,
  note,
  messageId: `msg_${gateId}`,
  createdAt: 1_700_000_000_000,
});

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'gate brief' });
  const session = await ensureDirectorAgentSession(userId, created!.story.id);
  sessionId = session!.id;
});

describe('pendingResume 落账与销账', () => {
  it('没落过账时读回 null', async () => {
    expect(await readDirectorAgentPendingResume(userId, sessionId)).toBeNull();
  });

  it('落一条读得回来,字段逐个往返(jsonb)', async () => {
    await writeDirectorAgentPendingResume(
      userId,
      sessionId,
      gate('gate_3', 'Recording the calm intimate voiceover')
    );
    const read = await readDirectorAgentPendingResume(userId, sessionId);
    expect(read).toEqual(gate('gate_3', 'Recording the calm intimate voiceover'));
  });

  it('再落一次覆盖前一条 —— 一条会话只留一件欠账', async () => {
    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_3', 'a'));
    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_7', 'b'));
    const read = await readDirectorAgentPendingResume(userId, sessionId);
    expect(read?.gateId).toBe('gate_7');
    expect(read?.note).toBe('b');
  });

  it('销账认领 gateId:老门销不掉新门(点第 3 张 ≠ 点第 7 张)', async () => {
    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_7', 'b'));
    /* 用户在历史里翻到第 3 道门点「不用了」—— 不许把刚落下的第 7 道抹掉。 */
    expect(
      await clearDirectorAgentPendingResume(userId, sessionId, 'gate_3')
    ).toBe(false);
    expect((await readDirectorAgentPendingResume(userId, sessionId))?.gateId).toBe(
      'gate_7'
    );

    expect(
      await clearDirectorAgentPendingResume(userId, sessionId, 'gate_7')
    ).toBe(true);
    expect(await readDirectorAgentPendingResume(userId, sessionId)).toBeNull();
  });

  it('不带 gateId 的无条件销账;没账可销时回 false(不谎报)', async () => {
    expect(await clearDirectorAgentPendingResume(userId, sessionId)).toBe(false);
    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_9', 'c'));
    expect(await clearDirectorAgentPendingResume(userId, sessionId)).toBe(true);
    expect(await readDirectorAgentPendingResume(userId, sessionId)).toBeNull();
  });

  it('属主隔离:别人的会话读不到、写不进、销不掉', async () => {
    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_3', 'a'));
    expect(
      await readDirectorAgentPendingResume(otherUserId, sessionId)
    ).toBeNull();

    await writeDirectorAgentPendingResume(
      otherUserId,
      sessionId,
      gate('gate_evil', 'x')
    );
    expect((await readDirectorAgentPendingResume(userId, sessionId))?.gateId).toBe(
      'gate_3'
    );

    expect(
      await clearDirectorAgentPendingResume(otherUserId, sessionId, 'gate_3')
    ).toBe(false);
    expect((await readDirectorAgentPendingResume(userId, sessionId))?.gateId).toBe(
      'gate_3'
    );
  });
});

describe('同一格便签上的三个位互不打架', () => {
  it('落账 / 销账都不动回合锁与停止请求', async () => {
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    const stop = await requestDirectorAgentTurnStop(userId, sessionId);
    expect(stop).not.toBeNull();

    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_3', 'a'));
    let signal = await readDirectorAgentTurnStop(userId, sessionId);
    expect(signal.turnStartedAt).toBeGreaterThan(0);
    expect(signal.stopRequestedAt).toBe(stop!.requestedAt);

    await clearDirectorAgentPendingResume(userId, sessionId, 'gate_3');
    signal = await readDirectorAgentTurnStop(userId, sessionId);
    expect(signal.turnStartedAt).toBeGreaterThan(0);
    expect(signal.stopRequestedAt).toBe(stop!.requestedAt);
  });

  it('抢下一棒的锁会清掉停止请求,但**不动**还没销的欠账', async () => {
    await writeDirectorAgentPendingResume(userId, sessionId, gate('gate_3', 'a'));
    await requestDirectorAgentTurnStop(userId, sessionId);
    /* 这条会话还没人抢过锁(turnStartedAt 缺省 → 0),所以这一抢必成。
       关键在于:抢锁那一笔 UPDATE 会重写整格 scratchpad(清 stop + 写
       turnStartedAt),**欠账不能被它顺手抹掉** —— 抹掉了,充值后那张
       Continue 就点不动了。 */
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);

    const signal = await readDirectorAgentTurnStop(userId, sessionId);
    expect(signal.stopRequestedAt).toBe(0);
    expect((await readDirectorAgentPendingResume(userId, sessionId))?.gateId).toBe(
      'gate_3'
    );
  });
});
