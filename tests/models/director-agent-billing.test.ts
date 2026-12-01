/**
 * Director agent 对话计费(P4c)的 SQL 半边(PGlite,真实迁移链):
 * 费率纯函数、真扣账(FIFO 核销授予行)、余额不足吞错不掀回合、
 * ledger 白名单(agent 行进 spent 面、capability=director.agent,
 * 且不夹带其它 CONSUME 场景)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const {
  AGENT_TURN_FALLBACK_CREDITS,
  AGENT_TURN_MIN_CREDITS,
  chargeDirectorAgentTurn,
  creditsForAgentUsage,
} = await import('@/shared/models/director-agent-billing');
const {
  consumeCredits,
  getCreditLedger,
  getRemainingCredits,
  grantCreditsForUser,
} = await import('@/shared/models/credit');

let userId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
});

describe('creditsForAgentUsage 费率', () => {
  const usage = { inputTokens: 8000, outputTokens: 500 };

  it('按大脑分费率:OpenRouter 公开价 × 4 ÷ 积分面额,向上取整', () => {
    // Sonnet 5.5 $2/$10:8000 × 0.0028283 + 500 × 0.0141413 = 29.70 → 30
    expect(creditsForAgentUsage(usage, 'anthropic/claude-sonnet-5.5')).toBe(30);
    // Opus 5.5 $4/$20:恰好两倍 → 59.40 → 60
    expect(creditsForAgentUsage(usage, 'anthropic/claude-opus-5.5')).toBe(60);
    // GPT 6 Luna $0.1/$0.5 → 1.49 → 2
    expect(creditsForAgentUsage(usage, 'openai/gpt-6-luna')).toBe(2);
    // MiniMax M3.1 Flash $0.15/$0.6 → 2.12 → 3
    expect(creditsForAgentUsage(usage, 'minimax/minimax-m3.1-flash')).toBe(3);
  });

  it('旧 id 走同槽新模型;未知 id 按最贵档收(fail-closed)', () => {
    expect(creditsForAgentUsage(usage, 'anthropic/claude-opus-5')).toBe(60);
    // 最贵档 = Fable 5.1 $10/$50 → 113.13 + 35.35 = 148.48 → 149
    expect(creditsForAgentUsage(usage, 'someone/unknown')).toBe(149);
  });

  it('至少 1;缺 usage 回兜底价', () => {
    const m = 'anthropic/claude-sonnet-5.5';
    expect(creditsForAgentUsage({ inputTokens: 1, outputTokens: 0 }, m)).toBe(
      1
    );
    expect(creditsForAgentUsage(null, m)).toBe(AGENT_TURN_FALLBACK_CREDITS);
    expect(
      creditsForAgentUsage({ inputTokens: null, outputTokens: null }, m)
    ).toBe(AGENT_TURN_FALLBACK_CREDITS);
  });
});

describe('chargeDirectorAgentTurn', () => {
  it('真扣账:余额减、ledger spent 面出 director.agent 行', async () => {
    await grantCreditsForUser({
      user: { id: userId, email: `${userId}@example.com` } as never,
      credits: 1000,
      description: 'test grant',
    });
    const billed = await chargeDirectorAgentTurn({
      userId,
      sessionId: 'das_test',
      storyId: 'dst_test',
      usage: { inputTokens: 8000, outputTokens: 500 },
      agentModel: 'anthropic/claude-sonnet-5.5',
    });
    expect(billed).toEqual({ credits: 30, charged: true });
    expect(await getRemainingCredits(userId)).toBe(970);

    const spent = await getCreditLedger({ userId, kind: 'spent' });
    expect(spent).toHaveLength(1);
    expect(spent[0]).toMatchObject({
      kind: 'spent',
      credits: 30,
      capability: 'director.agent',
      scene: 'director_agent',
      description: 'Director Agent',
    });
  });

  it('余额不足:部分核销清到零(封死无限免费回合),charged:false 留痕', async () => {
    await grantCreditsForUser({
      user: { id: userId, email: `${userId}@example.com` } as never,
      credits: 5,
      description: 'tiny grant',
    });
    const billed = await chargeDirectorAgentTurn({
      userId,
      sessionId: 'das_test',
      storyId: 'dst_test',
      usage: { inputTokens: 8000, outputTokens: 500 },
      agentModel: 'anthropic/claude-sonnet-5.5',
    });
    expect(billed).toEqual({ credits: 30, charged: false });
    expect(await getRemainingCredits(userId)).toBe(0);
    const spent = await getCreditLedger({ userId, kind: 'spent' });
    expect(spent).toHaveLength(1);
    expect(spent[0]).toMatchObject({
      credits: 5,
      description: 'Director Agent (partial)',
    });
    // 清零后软闸(可用额 < MIN)挡住下一回合 —— 免费通道不存在。
    expect(0 < AGENT_TURN_MIN_CREDITS).toBe(true);
  });

  it('HELD 保证金不被侵蚀:扣账夹到可用额', async () => {
    await grantCreditsForUser({
      user: { id: userId, email: `${userId}@example.com` } as never,
      credits: 100,
      description: 'grant',
    });
    const job = jobValues(userId, { mediaType: 'video' });
    await testDb.insert(schema.job).values(job);
    await testDb.insert(schema.creditReservation).values({
      id: testId('resv'),
      ownerType: 'user',
      ownerId: userId,
      jobId: job.id!,
      credits: 90,
      state: 'HELD',
      expiresAt: new Date(Date.now() + 3600_000),
    });

    const billed = await chargeDirectorAgentTurn({
      userId,
      sessionId: 'das_test',
      storyId: 'dst_test',
      usage: { inputTokens: 8000, outputTokens: 500 },
      agentModel: 'anthropic/claude-sonnet-5.5',
    });
    // 可用额 = 100 − 90 = 10:只扣 10,90 的保证金原封不动。
    expect(billed).toEqual({ credits: 30, charged: false });
    expect(await getRemainingCredits(userId)).toBe(90);
  });

  it('跨多张授予行的 FIFO 核销不再假抛「Too many batches」', async () => {
    for (let i = 0; i < 12; i++) {
      await grantCreditsForUser({
        user: { id: userId, email: `${userId}@example.com` } as never,
        credits: 5,
        description: `grant-${i}`,
      });
    }
    const billed = await chargeDirectorAgentTurn({
      userId,
      sessionId: 'das_test',
      storyId: 'dst_test',
      usage: { inputTokens: 8000, outputTokens: 500 },
      agentModel: 'anthropic/claude-sonnet-5.5',
    });
    expect(billed).toEqual({ credits: 30, charged: true });
    expect(await getRemainingCredits(userId)).toBe(30);
  });

  it('ledger 白名单:没登记的 CONSUME 场景不进账单(内核双显防线)', async () => {
    await grantCreditsForUser({
      user: { id: userId, email: `${userId}@example.com` } as never,
      credits: 100,
      description: 'grant',
    });
    // 旧生成器直扣路径的 scene(ai_task),不是白名单成员。
    await consumeCredits({
      userId,
      credits: 10,
      scene: 'text-to-image',
      description: 'legacy',
    });
    const spent = await getCreditLedger({ userId, kind: 'spent' });
    expect(spent).toHaveLength(0);
  });

  it('ledger 白名单:ori_agent 与 ip_safety_scan 进账单并带各自 capability(09-11 补齐)', async () => {
    await grantCreditsForUser({
      user: { id: userId, email: `${userId}@example.com` } as never,
      credits: 100,
      description: 'grant',
    });
    await consumeCredits({
      userId,
      credits: 10,
      scene: 'ip_safety_scan',
      description: 'scan',
    });
    await consumeCredits({
      userId,
      credits: 7,
      scene: 'ori_agent',
      description: 'ori turn',
    });
    const spent = await getCreditLedger({ userId, kind: 'spent' });
    expect(spent.map((row) => [row.capability, row.credits]).sort()).toEqual(
      [
        ['asset.ip_scan', 10],
        ['ori.agent', 7],
      ].sort()
    );
  });
});
